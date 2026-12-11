// Read a self-contained, non-fragmented Live Photo companion. All offsets are
// checked against the enclosing box before use; no pixel data is decoded here.
const fourcc = (b, p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxDuration = 8;
const maxPixels = 12_000_000;

function readBoxes(b, view, offset, end) {
  const boxes = [];
  while (offset < end) {
    if (offset + 8 > end || boxes.length >= 8192) throw Error('Invalid movie boxes');
    let length = view.getUint32(offset);
    let data = offset + 8;
    if (length === 1) {
      if (data + 8 > end || view.getUint32(data)) throw Error('Movie box too large');
      length = view.getUint32(data + 4);
      data += 8;
    } else if (length === 0) {
      length = end - offset;
    }
    const next = offset + length;
    if (next < data || next > end) throw Error('Incomplete movie box');
    boxes.push({type: fourcc(b, offset + 4), code: view.getUint32(offset + 4), data, end: next});
    offset = next;
  }
  return boxes;
}

function durationOf(b, view, times, limit = maxDuration) {
  if (!times || b[times.data] > 1) return null;
  const wide = b[times.data] === 1;
  const offset = times.data + (wide ? 20 : 12);
  if (offset + (wide ? 12 : 8) > times.end || (wide && view.getUint32(offset + 4))) return null;
  const duration = view.getUint32(offset + (wide ? 8 : 4)) / view.getUint32(offset);
  return Number.isFinite(duration) && duration > 0 && duration <= limit ? duration : null;
}

// An mp4a entry can also describe MPEG audio other than AAC. Inspect its
// elementary stream descriptor before using the copy as browser playback.
function isAac(b, view, desc, getBoxes) {
  const version = view.getUint16(desc.data + 8);
  if (version > 1) return false;
  const children = getBoxes(desc, version === 1 ? 44 : 28);
  const wave = children.find(box => box.type === 'wave');
  const esds = [...children, ...(wave ? getBoxes(wave) : [])].find(box => box.type === 'esds');
  if (!esds) return false;
  function descriptor(offset, end, tag) {
    if (offset >= end || b[offset++] !== tag) return null;
    let size = 0;
    for (let i = 0; i < 4 && offset < end; i++) {
      const value = b[offset++];
      size = size * 128 + (value & 127);
      if (value < 128) return offset + size <= end ? {data:offset,end:offset + size} : null;
    }
    return null;
  }
  const es = descriptor(esds.data + 4, esds.end, 3);
  if (!es || es.data + 3 > es.end) return false;
  const flags = b[es.data + 2];
  let pos = es.data + 3;
  if (flags & 0x80) pos += 2;
  if (flags & 0x40) pos += 1 + (b[pos] || 0);
  if (flags & 0x20) pos += 2;
  const config = descriptor(pos, es.end, 4);
  if (!config || config.data + 13 > config.end) return false;
  const type = b[config.data];
  if (type >= 0x66 && type <= 0x68) return true; // MPEG-2 AAC
  if (type !== 0x40) return false;
  const asc = descriptor(config.data + 13, config.end, 5);
  return !!asc && asc.data < asc.end && [1,2,3,4,5,29].includes(b[asc.data] >> 3);
}

function contentId(b, view, meta, getBoxes) {
  if (!meta) return '';
  // QuickTime and ISO meta differ in whether they carry FullBox flags.
  const offset = view.getUint32(meta.data) === 0 ? 4 : 0;
  const children = getBoxes(meta, offset);
  const keys = children.find(box => box.type === 'keys');
  const ilst = children.find(box => box.type === 'ilst');
  if (!keys || !ilst || keys.data + 8 > keys.end) return '';
  const count = view.getUint32(keys.data + 4);
  if (count > 4096) return '';
  let pos = keys.data + 8;
  const decoder = new TextDecoder();
  for (let i = 1; i <= count && pos + 8 <= keys.end; i++) {
    const size = view.getUint32(pos);
    if (size < 8 || size > keys.end - pos) return '';
    if (size === 46 && fourcc(b,pos + 4) === 'mdta' &&
        decoder.decode(b.subarray(pos + 8, pos + size)) === 'com.apple.quicktime.content.identifier') {
      const field = getBoxes(ilst).find(box => box.code === i);
      const value = field && getBoxes(field).find(box => box.type === 'data');
      if (!value || value.end - value.data < 44 || value.end - value.data > 46) return '';
      const text = decoder.decode(b.subarray(value.data + 8, value.end)).replace(/\0+$/, '');
      return uuid.test(text) ? text.toLowerCase() : '';
    }
    pos += size;
  }
  return '';
}

export function inspectLiveContainer(input) {
  try {
    const b = input instanceof Uint8Array ? input : new Uint8Array(input);
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const getBoxes = (parent, skip = 0) => readBoxes(b, view, parent.data + skip, parent.end);
    const top = readBoxes(b, view, 0, b.length);
    const ftyp = top.find(box => box.type === 'ftyp');
    const moov = top.find(box => box.type === 'moov');
    const dataBoxes = top.filter(box => box.type === 'mdat' && box.end > box.data);
    if (!ftyp || ftyp.data + 8 > ftyp.end || !moov || !dataBoxes.length) return null;
    const brand = fourcc(b, ftyp.data);
    const kind = brand === 'qt  ' ? 'mov' : ['isom','iso2','iso4','iso5','iso6','mp41','mp42','avc1','M4V '].includes(brand) ? 'mp4' : '';
    if (!kind) return null;
    const movie = getBoxes(moov);
    const duration = durationOf(b, view, movie.find(box => box.type === 'mvhd'));
    if (!duration) return null;
    const tracks = movie.filter(box => box.type === 'trak');
    if (!tracks.length || tracks.length > 32) return null;
    let videoCodec = '', audioCodec = '', width = 0, height = 0, portableAvc = false;
    for (const track of tracks) {
      const child = (parent, type) => parent && getBoxes(parent).find(box => box.type === type);
      const mdia = child(track, 'mdia'), hdlr = child(mdia, 'hdlr');
      if (!hdlr || hdlr.data + 12 > hdlr.end) return null;
      const handler = fourcc(b, hdlr.data + 8);
      if (handler !== 'vide' && handler !== 'soun') continue;
      // The media timeline can include AAC priming trimmed by a movie edit.
      if (!durationOf(b, view, child(mdia, 'mdhd'), maxDuration + 0.25)) return null;
      const stbl = child(child(mdia, 'minf'), 'stbl');
      const tables = stbl && getBoxes(stbl);
      const stsd = tables?.find(box => box.type === 'stsd');
      const offsets = tables?.find(box => box.type === 'stco' || box.type === 'co64');
      const sizes = tables?.find(box => box.type === 'stsz' || box.type === 'stz2');
      if (!stsd || stsd.data + 8 > stsd.end || view.getUint32(stsd.data + 4) !== 1 ||
          !offsets || offsets.data + 8 > offsets.end || !sizes || sizes.data + 12 > sizes.end) return null;
      const count = view.getUint32(offsets.data + 4), stride = offsets.type === 'co64' ? 8 : 4;
      if (!count || offsets.data + 8 + stride * count > offsets.end) return null;
      // Verify at least the first and last chunks reference this file's media data.
      for (const index of [0, count - 1]) {
        const off = offsets.data + 8 + index * stride;
        if (stride === 8 && view.getUint32(off)) return null;
        const start = view.getUint32(off + stride - 4);
        if (!dataBoxes.some(box => box.data <= start && start < box.end)) return null;
      }
      const sampleCount = view.getUint32(sizes.data + 8);
      if (!sampleCount || (handler === 'vide' && sampleCount > 1920)) return null;
      const [desc] = getBoxes(stsd, 8);
      if (!desc) return null;
      if (handler === 'vide') {
        if (videoCodec || !['avc1','avc3','hvc1','hev1'].includes(desc.type) || desc.data + 78 > desc.end) return null;
        videoCodec = desc.type;
        if (videoCodec === 'avc1' || videoCodec === 'avc3') {
          const avcC = getBoxes(desc,78).find(box => box.type === 'avcC');
          portableAvc = !!avcC && avcC.data + 4 <= avcC.end && [66,77,88,100].includes(b[avcC.data+1]);
        }
        width = view.getUint16(desc.data + 24);
        height = view.getUint16(desc.data + 26);
        if (!width || !height || Math.max(width,height) > 8192 || width * height > maxPixels) return null;
      } else {
        if (audioCodec || desc.data + 28 > desc.end) return null;
        audioCodec = desc.type === 'mp4a' && !isAac(b,view,desc,getBoxes) ? 'unknown' : desc.type;
      }
    }
    if (!videoCodec) return null;
    const meta = movie.find(box => box.type === 'meta');
    const udta = movie.find(box => box.type === 'udta');
    const nested = udta && getBoxes(udta).find(box => box.type === 'meta');
    const assetId = contentId(b, view, meta, getBoxes) || contentId(b, view, nested, getBoxes);
    return {kind, duration, videoCodec, audioCodec, width, height, assetId, portableAvc};
  } catch {
    return null;
  }
}
