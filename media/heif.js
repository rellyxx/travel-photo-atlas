// ISO BMFF meta boxes describe HEIF item locations, not the order of image bytes.
// Resolve the primary item, its associated dimensions and the EXIF item for it.
const hevcBrands = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);

export function parseHeif(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 24 || bytes[4] !== 102 || bytes[5] !== 116 || bytes[6] !== 121 || bytes[7] !== 112) return null;
  let budget = 64000;
  function consume(n = 1) {
    budget -= n;
    if (budget < 0) throw new RangeError('HEIF structure is too complex');
  }
  function cursor(start, end) {
    return {
      pos: start,
      uint(width) {
        if (width > 8 || this.pos + width > end) throw new RangeError('Invalid HEIF field');
        let value = 0;
        for (let i = 0; i < width; i++) value = value * 256 + bytes[this.pos++];
        if (!Number.isSafeInteger(value)) throw new RangeError('Invalid HEIF offset');
        return value;
      },
      fourcc() {
        if (this.pos + 4 > end) throw new RangeError('Invalid box type');
        const p = this.pos;
        this.pos += 4;
        return String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
      }
    };
  }
  function boxes(start, end) {
    const out = [], c = cursor(start, end);
    while (c.pos < end) {
      consume();
      const pos = c.pos;
      let size = c.uint(4);
      const type = c.fourcc();
      if (size === 1) size = c.uint(8);
      if (!size) size = end - pos;
      const stop = pos + size;
      if (stop <= pos || stop < c.pos || stop > end) throw new RangeError('Invalid HEIF box');
      out.push({type, data: c.pos, end: stop});
      c.pos = stop;
    }
    return out;
  }
  function itemLocations(box, idat, mdats) {
    const c = cursor(box.data, box.end), version = c.uint(1);
    if (version > 2) throw new RangeError('Unknown iloc version');
    c.uint(3);
    const lengths = c.uint(1), bases = c.uint(1), count = c.uint(version < 2 ? 2 : 4);
    const locations = new Map();
    for (let i = 0; i < count; i++) {
      consume();
      const id = c.uint(version < 2 ? 2 : 4), method = version ? c.uint(2) & 15 : 0;
      const ref = c.uint(2), base = c.uint(bases >> 4), extents = c.uint(2);
      const parts = [];
      for (let j = 0; j < extents; j++) {
        consume();
        if (version) c.uint(bases & 15);
        const offset = base + c.uint(lengths >> 4), size = c.uint(lengths & 15);
        if (method > 1 || ref) continue;
        const p = method === 1 ? idat.data + offset : offset;
        // Location extents may not escape their own data box.
        let dataBox = idat;
        if (method === 0) {
          let lo = 0, hi = mdats.length;
          while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            if (mdats[mid].end <= p) lo = mid + 1; else hi = mid;
          }
          dataBox = mdats[lo];
        }
        if (!dataBox || !size || p < dataBox.data || p + size > dataBox.end) throw new RangeError('Invalid item extent');
        parts.push(bytes.subarray(p, p + size));
      }
      if (parts.length) locations.set(id, parts);
    }
    return locations;
  }
  function readItem(parts, max) {
    if (!parts) return null;
    const length = parts.reduce((s, part) => s + part.length, 0);
    if (length > max) return null;
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }
  try {
    const top = boxes(0, bytes.length);
    const ftyp = top[0], brands = new Set(), f = cursor(ftyp.data, ftyp.end);
    brands.add(f.fourcc());
    f.uint(4);
    while (f.pos < ftyp.end) { consume(); brands.add(f.fourcc()); }
    const heic = [...brands].some(brand => hevcBrands.has(brand));
    if (!heic && !brands.has('mif1')) return null;
    const meta = top.find(box => box.type === 'meta');
    const children = boxes(meta.data + 4, meta.end);
    const find = name => children.find(box => box.type === name);
    const pitm = find('pitm'), pit = cursor(pitm.data + 4, pitm.end);
    const primary = pit.uint(bytes[pitm.data] ? 4 : 2);

    const types = new Map(), iinf = find('iinf');
    for (const item of boxes(iinf.data + (bytes[iinf.data] === 0 ? 6 : 8), iinf.end)) {
      if (item.type !== 'infe') continue;
      const version = bytes[item.data];
      if (version !== 2 && version !== 3) continue;
      const c = cursor(item.data + 4, item.end), id = c.uint(version === 2 ? 2 : 4);
      if (c.uint(2) === 0) types.set(id, c.fourcc());
    }
    if (!['hvc1', 'grid'].includes(types.get(primary))) return null;

    const iprp = find('iprp'), props = boxes(iprp.data, iprp.end);
    const ipco = props.find(box => box.type === 'ipco');
    const properties = [null, ...boxes(ipco.data, ipco.end)];
    const associations = new Map();
    for (const box of props.filter(b => b.type === 'ipma')) {
      const c = cursor(box.data, box.end), version = c.uint(1), flags = c.uint(3), entries = c.uint(4);
      for (let i = 0; i < entries; i++) {
        consume();
        const id = c.uint(version ? 4 : 2), count = c.uint(1);
        const items = associations.get(id) || [];
        consume(count);
        for (let j = 0; j < count; j++) {
          const index = flags & 1 ? c.uint(2) & 0x7fff : c.uint(1) & 0x7f;
          if (index && !properties[index]) throw new RangeError('Unknown property');
          if (index) items.push(properties[index]);
        }
        associations.set(id, items);
      }
    }
    const primaryProps = associations.get(primary) || [];
    const ispe = primaryProps.find(p => p.type === 'ispe');
    const dims = cursor(ispe.data + 4, ispe.end);
    const width = dims.uint(4), height = dims.uint(4);
    if (!width || !height) return null;

    const loc = itemLocations(find('iloc'), find('idat'), top.filter(b => b.type === 'mdat'));
    const validTile = id => types.get(id) === 'hvc1' && loc.has(id) &&
      associations.get(id)?.some(p => p.type === 'hvcC' && p.end - p.data >= 23 && bytes[p.data] === 1);
    const iref = find('iref'), tileIds = [], exifIds = [], linkedExif = new Set();
    if (iref) {
      const idWidth = bytes[iref.data] ? 4 : 2;
      for (const box of boxes(iref.data + 4, iref.end)) {
        if (!['cdsc', 'dimg'].includes(box.type)) continue;
        const c = cursor(box.data, box.end), from = c.uint(idWidth), count = c.uint(2);
        if (box.type === 'cdsc' && types.get(from) === 'Exif') linkedExif.add(from);
        consume(count);
        for (let i = 0; i < count; i++) {
          const to = c.uint(idWidth);
          if (box.type === 'dimg' && from === primary) tileIds.push(to);
          if (box.type === 'cdsc' && to === primary && types.get(from) === 'Exif') exifIds.push(from);
        }
      }
    }
    if (types.get(primary) === 'grid') {
      const grid = readItem(loc.get(primary), 32);
      if (!grid || grid.length < 8 || grid[0] !== 0 || tileIds.length !== (grid[2] + 1) * (grid[3] + 1)) return null;
      const g = new DataView(grid.buffer, grid.byteOffset, grid.byteLength), wide = grid[1] & 1;
      if ((wide ? g.getUint32(4) : g.getUint16(4)) !== width || (wide ? g.getUint32(8) : g.getUint16(6)) !== height) return null;
      if (!tileIds.every(validTile)) return null;
    } else if (!validTile(primary)) return null;

    // Some writers omit the cdsc reference for their single EXIF item.
    const allExif = [...types].filter(([, type]) => type === 'Exif');
    const exifId = exifIds[0] ?? (allExif.length === 1 && !linkedExif.has(allExif[0][0]) ? allExif[0][0] : null);
    const raw = readItem(loc.get(exifId), 1024 * 1024);
    let exif = null;
    if (raw?.length >= 8) {
      const r = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const tiff = offset => offset >= 0 && offset <= raw.length - 8 &&
        (r.getUint32(offset) === 0x49492a00 || r.getUint32(offset) === 0x4d4d002a);
      const offset = 4 + r.getUint32(0);
      if (tiff(offset)) exif = raw.subarray(offset);
      else if (tiff(0)) exif = raw;
      else if (r.getUint32(0) === 0x45786966 && tiff(6)) exif = raw.subarray(6);
    }
    return {type: heic ? 'image/heic' : 'image/heif', width, height, exif};
  } catch {
    return null;
  }
}
