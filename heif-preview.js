const DISPLAY_EDGE = 2560;
let decoderWorker, idleTimer;
let work = Promise.resolve();

function releaseDecoder() {
  clearTimeout(idleTimer);
  decoderWorker?.terminate();
  decoderWorker = undefined;
}

function decodeInWorker(file) {
  return new Promise((resolve, reject) => {
    clearTimeout(idleTimer);
    decoderWorker ??= new Worker(new URL('./heif-worker.js', import.meta.url));
    function fail(message) {
      clearTimeout(timeout);
      releaseDecoder();
      reject(new Error(message));
    }
    const timeout = setTimeout(() => fail('照片解码超时'), 120000);
    decoderWorker.onerror = () => fail('HEIC 解码器无法加载');
    decoderWorker.onmessageerror = () => fail('HEIC 解码器无法返回照片');
    decoderWorker.onmessage = ({data}) => {
      if (data.error) { fail(data.error); return; }
      clearTimeout(timeout);
      idleTimer = setTimeout(releaseDecoder, 4000);
      resolve(data);
    };
    decoderWorker.postMessage({file, maxEdge:DISPLAY_EDGE});
  });
}

function canvas(width,height) {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  return image;
}

function resize(source, maxEdge) {
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  const ratio = Math.min(1, maxEdge / Math.max(width,height));
  const out = canvas(Math.max(1,Math.round(width*ratio)), Math.max(1,Math.round(height*ratio)));
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,out.width,out.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source,0,0,out.width,out.height);
  return out;
}

async function jpeg(source, cap) {
  // Sizes vary with noise/detail. Keep the explicit API limits even for noisy photos.
  for (const quality of [.88,.74,.58,.42]) {
    const blob = await new Promise(resolve => source.toBlob(resolve,'image/jpeg',quality));
    if (!blob || blob.type !== 'image/jpeg') throw new Error('浏览器无法生成照片预览');
    if (blob.size <= cap) return blob;
  }
  const smaller = resize(source, Math.max(1, Math.floor(Math.max(source.width,source.height)*.65)));
  try { return await jpeg(smaller, cap); }
  finally { smaller.width = smaller.height = 1; }
}

async function nativeSurface(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    try { await image.decode(); } catch { return null; }
    if (!image.naturalWidth || !image.naturalHeight) return null;
    if (image.naturalWidth*image.naturalHeight > 64e6 || Math.max(image.naturalWidth,image.naturalHeight)>20000) {
      throw new Error('照片尺寸过大');
    }
    return resize(image,DISPLAY_EDGE);
  } finally {
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

async function makePreviews(file) {
  let displaySurface = await nativeSurface(file);
  let thumbSurface;
  try {
    if (!displaySurface) {
      const {width,height,pixels} = await decodeInWorker(file);
      displaySurface = canvas(width,height);
      const ctx = displaySurface.getContext('2d');
      ctx.putImageData(new ImageData(pixels,width,height),0,0);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0,0,width,height);
    }
    thumbSurface = resize(displaySurface,512);
    const display = await jpeg(displaySurface,3*1024**2);
    const thumbnail = await jpeg(thumbSurface,256*1024);
    return {thumbnail,display};
  } finally {
    if (displaySurface) displaySurface.width = displaySurface.height = 1;
    if (thumbSurface) thumbSurface.width = thumbSurface.height = 1;
  }
}

export function makeHeifPreviews(file) {
  // This includes native decoding and canvas encoding, so even simultaneous
  // imports keep only one full-sized photo in the conversion pipeline.
  const job = work.then(() => makePreviews(file));
  work = job.catch(() => {});
  return job;
}
