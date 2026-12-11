import {inspectLiveContainer} from './media/live-container.js';

const MiB = 1024 * 1024;
const appleNote = new TextEncoder().encode('Apple iOS\0');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const nameKey = file => String(file?.name || '').replace(/\.[^.]+$/, '').normalize('NFC').toLowerCase();

export function isLiveVideo(file) {
  return /\.(mov|mp4)$/i.test(file?.name || '') || /^(video\/quicktime|video\/mp4)$/i.test(file?.type || '');
}

// iOS stores the shared asset UUID in tag 17 of its TIFF-format MakerNote.
// Find the note (also inside HEIF Exif extents) and read its actual IFD entry,
// rather than mistaking another identifier in the file for a Live Photo ID.
export async function readLivePhotoIdentifier(fileOrBytes) {
  if (!fileOrBytes || fileOrBytes.size > 10 * MiB) return '';
  const raw = typeof fileOrBytes.arrayBuffer === 'function' ? await fileOrBytes.arrayBuffer() : fileOrBytes;
  const b = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let start = b.indexOf(65); start >= 0 && start + 16 <= b.length; start = b.indexOf(65, start+1)) {
    if (!appleNote.every((value,i) => b[start+i] === value)) continue;
    const order = view.getUint16(start + 12);
    if (order !== 0x4949 && order !== 0x4d4d) continue;
    const little = order === 0x4949;
    const count = view.getUint16(start + 14, little);
    if (count > 1024 || start + 16 + count*12 > b.length) continue;
    for (let i = 0; i < count; i++) {
      const off = start + 16 + i*12;
      if (view.getUint16(off,little) !== 17 || view.getUint16(off+2,little) !== 2) continue;
      const length = view.getUint32(off+4,little);
      const data = start + view.getUint32(off+8,little);
      if (length < 36 || length > 38 || data+length > b.length) continue;
      const id = new TextDecoder().decode(b.subarray(data,data+length)).replace(/\0+$/, '');
      if (uuid.test(id)) return id.toLowerCase();
    }
  }
  return '';
}

export async function inspectLiveVideo(file) {
  if (!file?.size || file.size > 20 * MiB) throw Error('实况视频每段最多 20 MiB。');
  const info = inspectLiveContainer(await file.arrayBuffer());
  if (!info) throw Error('请选择原始实况配套的 MOV 或 MP4 视频，最长 8 秒，编码为 H.264 或 HEVC。');
  return {file, ...info};
}

function byKey(entries, getKey) {
  const groups = new Map();
  for (const entry of entries) {
    const key = getKey(entry);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

export function pairLiveMedia(stills, videos) {
  const result = new Map();
  const matchedVideos = new Set();
  const id = entry => String(entry.assetId || '').toLowerCase();
  const stillIds = byKey(stills,id), videoIds = byKey(videos,id);
  for (const [key, images] of stillIds) {
    const movies = videoIds.get(key);
    if (images.length === 1 && movies?.length === 1) {
      result.set(images[0],movies[0]);
      matchedVideos.add(movies[0]);
    }
  }
  const stillNames = byKey(stills, entry => nameKey(entry.file));
  const videoNames = byKey(videos, entry => nameKey(entry.file));
  for (const [key, images] of stillNames) {
    const movies = videoNames.get(key);
    if (images.length !== 1 || movies?.length !== 1) continue;
    const [still] = images, [video] = movies;
    if (result.has(still) || matchedVideos.has(video)) continue;
    const a = id(still), b = id(video);
    if ((a && b && a !== b) || stillIds.get(a)?.length > 1 || videoIds.get(b)?.length > 1) continue;
    result.set(still, video);
  }
  return result;
}

export async function makeLivePlayback(file, inspected) {
  const info = inspected?.file === file ? inspected : await inspectLiveVideo(file);
  if (info.kind === 'mp4' && info.videoCodec === 'avc1' && info.portableAvc &&
      (!info.audioCodec || info.audioCodec === 'mp4a') && file.size <= 8 * MiB) {
    return file;
  }
  const buffer = await file.arrayBuffer();
  const worker = new Worker(new URL('./media/live-worker.js', import.meta.url), {type:'module'});
  return new Promise((resolve,reject) => {
    function finish(error, bytes) {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(Error(error));
      else resolve(new Blob([bytes], {type:'video/mp4'}));
    }
    const timer = setTimeout(() => finish('处理实况视频超时，请重试。'), 180_000);
    worker.onerror = () => finish('实况视频工具未能启动，请刷新页面后重试。');
    worker.onmessage = ({data}) => finish(data.error, data.bytes);
    worker.postMessage({buffer, canRemux:info.portableAvc && (!info.audioCodec || info.audioCodec === 'mp4a')},[buffer]);
  });
}
