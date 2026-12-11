// Classic worker: keep the unmodified libheif / libde265 WebAssembly binaries
// off the UI thread. The caller reuses this worker while processing a batch.
importScripts('./vendor/heif/libheif.js');
let codecPromise;

async function codec() {
  if (!codecPromise) {
    codecPromise = (async () => {
      const response = await fetch('./vendor/heif/libheif.wasm');
      if (!response.ok) throw new Error('HEIC 解码器加载失败');
      return libheif({wasmBinary: await response.arrayBuffer()});
    })().catch(error => { codecPromise = undefined; throw error; });
  }
  return codecPromise;
}

function decodePrimary(h, data, maxEdge) {
  // Bind to libheif's exported C API so the full-resolution RGBA surface stays
  // in WASM. Only the resized primary image crosses into browser memory.
  const input = h._malloc(data.length);
  // In the wasm32 C ABI the 12-byte heif_error struct precedes a pointer slot.
  const result = h._malloc(16);
  const slot = result + 12;
  const context = h._heif_context_alloc();
  let handle = 0, image = 0, scaled = 0;
  function checked(call, ...args) {
    call(result, ...args);
    if (h.HEAP32[result / 4]) throw new Error('无法解码这张 HEIC / HEIF 照片');
  }
  try {
    if (!input || !result || !context) throw new Error('设备内存不足');
    h.HEAPU8.set(data, input);
    checked(h._heif_context_read_from_memory_without_copy, context, input, data.length, 0);
    checked(h._heif_context_get_primary_image_handle, context, slot);
    handle = h.HEAPU32[slot / 4];
    const width = h._heif_image_handle_get_width(handle);
    const height = h._heif_image_handle_get_height(handle);
    if (width <= 0 || height <= 0 || width * height > 64e6 || Math.max(width, height) > 20000) {
      throw new Error('照片尺寸过大或无效');
    }
    // Default decoding options apply the primary image's HEIF crop, rotation
    // and mirroring, including when the primary image is an iPhone tile grid.
    checked(h._heif_decode_image, handle, slot, h.heif_colorspace_RGB.value, h.heif_chroma_interleaved_RGBA.value, 0);
    image = h.HEAPU32[slot / 4];
    const decodedWidth = h._heif_image_get_primary_width(image);
    const decodedHeight = h._heif_image_get_primary_height(image);
    const scale = Math.min(1, maxEdge / Math.max(decodedWidth, decodedHeight));
    const targetWidth = Math.max(1, Math.round(decodedWidth * scale));
    const targetHeight = Math.max(1, Math.round(decodedHeight * scale));
    if (scale < 1) {
      checked(h._heif_image_scale_image, image, slot, targetWidth, targetHeight, 0);
      scaled = h.HEAPU32[slot / 4];
    }
    const plane = h._heif_image_get_plane_readonly(scaled || image, h.heif_channel_interleaved.value, slot);
    const stride = h.HEAPU32[slot / 4];
    if (!plane || stride < targetWidth * 4) throw new Error('照片像素不可用');
    const pixels = new Uint8ClampedArray(targetWidth * targetHeight * 4);
    for (let line = 0; line < targetHeight; line++) {
      const row = plane + stride * line;
      pixels.set(h.HEAPU8.subarray(row, row + targetWidth * 4), targetWidth * 4 * line);
    }
    return {width: targetWidth, height: targetHeight, pixels};
  } finally {
    if (scaled) h._heif_image_release(scaled);
    if (image) h._heif_image_release(image);
    if (handle) h._heif_image_handle_release(handle);
    if (context) h._heif_context_free(context);
    h._free(result);
    h._free(input);
  }
}

self.onmessage = async ({data:{file, maxEdge}}) => {
  try {
    const h = await codec();
    const result = decodePrimary(h, new Uint8Array(await file.arrayBuffer()), maxEdge);
    self.postMessage(result, [result.pixels.buffer]);
  } catch (error) {
    self.postMessage({error:error.message || '无法解码 HEIC / HEIF 照片'});
  }
};
