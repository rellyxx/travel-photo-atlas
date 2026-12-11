import {parseHeif} from './media/heif.js';
import {inspectLiveVideo, isLiveVideo, makeLivePlayback, pairLiveMedia, readLivePhotoIdentifier} from './live-media.js';
export { loadSavedPlaces } from './photo-store.js';

let activeDialog;

// TIFF offsets are relative to the byte-order marker. JPEG APP1 (and some
// WebP writers) prefix that marker with "Exif" and two zero bytes.
function parseExif(buffer, start, length) {
  try {
    let view = new DataView(buffer, start, length);
    if (view.getUint32(0) === 0x45786966 && view.getUint16(4) === 0) {
      start += 6;
      view = new DataView(buffer, start, length - 6);
    }
    const little = view.getUint16(0) === 0x4949;
    if (!little && view.getUint16(0) !== 0x4d4d) return {};
    const u16 = pos => view.getUint16(pos, little);
    const u32 = pos => view.getUint32(pos, little);
    if (u16(2) !== 42) return {};
    function directory(offset) {
      const result = new Map();
      if (!offset) return result;
      const count = u16(offset);
      if (offset + 2 + count * 12 > view.byteLength) return result;
      for (let i = 0; i < count; i++) {
        const pos = offset + 2 + i * 12;
        result.set(u16(pos), { type: u16(pos + 2), size: u32(pos + 4), field: pos + 8 });
      }
      return result;
    }
    function child(entry) {
      return directory(entry?.type === 4 && entry.size === 1 ? u32(entry.field) : 0);
    }
    function ascii(entry) {
      if (!entry || entry.type !== 2 || entry.size > 64 || !entry.size) return '';
      const pos = entry.size <= 4 ? entry.field : u32(entry.field);
      if (pos + entry.size > view.byteLength) return '';
      const bytes = new Uint8Array(buffer, start + pos, entry.size);
      return String.fromCharCode(...bytes).split('\0')[0].trim();
    }
    function degrees(entry) {
      if (!entry || entry.type !== 5 || entry.size !== 3) return NaN;
      const pos = u32(entry.field);
      const rational = i => u32(pos + i * 8) / u32(pos + i * 8 + 4);
      return rational(0) + rational(1) / 60 + rational(2) / 3600;
    }
    const root = directory(u32(4));
    const camera = child(root.get(0x8769));
    const rawDate = ascii(camera.get(0x9003)) || ascii(camera.get(0x9004)) || ascii(root.get(0x0132));
    const match = /^(\d{4}):(\d{2}):(\d{2})/.exec(rawDate);
    const metadata = {};
    if (match) metadata.date = match.slice(1).join('-');
    const gps = child(root.get(0x8825));
    const ns = ascii(gps.get(1));
    const ew = ascii(gps.get(3));
    const lat = degrees(gps.get(2)) * (ns === 'S' ? -1 : 1);
    const lon = degrees(gps.get(4)) * (ew === 'W' ? -1 : 1);
    if (['N', 'S'].includes(ns) && ['E', 'W'].includes(ew) &&
        Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180) {
      Object.assign(metadata, { lat, lon });
    }
    return metadata;
  } catch {
    return {};
  }
}

function readMetadata(buffer) {
  const view = new DataView(buffer);
  const size = view.byteLength;
  if (size < 12) return {};
  if (view.getUint16(0) === 0xffd8) {
    const metadata = {};
    for (let offset = 2; offset + 4 <= size;) {
      if (view.getUint8(offset) !== 0xff) break;
      const marker = view.getUint8(offset + 1);
      if (marker === 0xff) { offset++; continue; }
      if (marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(offset + 2);
      if (length < 2 || offset + 2 + length > size) break;
      if (marker === 0xe1) Object.assign(metadata,parseExif(buffer, offset + 4, length - 2));
      if (metadata.date && Number.isFinite(metadata.lat)) break;
      offset += 2 + length;
    }
    return metadata;
  }
  const png = view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a;
  const webp = view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250;
  if (!png && !webp) return {};
  // PNG eXIf and WebP EXIF each contain the same TIFF profile. Skip pixel data
  // by its chunk length. PNG chunks end in a CRC; RIFF chunks align to 2 bytes.
  for (let offset = png ? 8 : 12; offset + 8 <= size;) {
    const type = view.getUint32(offset + (png ? 4 : 0));
    const length = view.getUint32(offset + (png ? 0 : 4), webp);
    const data = offset + 8;
    if (length > size - data) break;
    if (type === (png ? 0x65584966 : 0x45584946)) return parseExif(buffer, data, length);
    offset = data + length + (png ? 4 : length % 2);
  }
  return {};
}

// Decode one selected file at a time. Its preview is reused by the queue and the public album.
async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  const loaded = new Promise(resolve => {
    image.onload = () => resolve(image.naturalWidth > 0);
    image.onerror = () => resolve(false);
  });
  image.src = url;
  try {
    if (!await loaded) return null;
    const scale = 512 / Math.max(image.naturalWidth, image.naturalHeight);
    if (scale >= 1) return {};
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const thumbnail = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .82));
    return thumbnail && thumbnail.size < file.size ? { thumbnail } : {};
  } catch {
    // A preview encoder failure should still allow importing a readable image.
    return {};
  } finally {
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

function localDate(value) {
  const date = new Date(value);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, i) => String(part).padStart(i === 0 ? 4 : 2, '0')).join('-');
}

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = Math.sin((b.lat - a.lat) * rad / 2);
  const dLon = Math.sin((b.lon - a.lon) * rad / 2);
  const h = dLat ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * dLon ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function placeForGps(point, candidates) {
  let best;
  let radius = 0.5;
  for (const place of candidates) {
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) continue;
    const distance = distanceKm(point, place);
    if (distance < radius) { radius = distance; best = place; }
  }
  if (best) return best;
  const { lat, lon } = point;
  const name = Math.abs(lat).toFixed(3) + '°' + (lat < 0 ? 'S' : 'N') + ' · ' +
    Math.abs(lon).toFixed(3) + '°' + (lon < 0 ? 'W' : 'E');
  return { id: 'gps-' + lat.toFixed(4) + ',' + lon.toFixed(4), name, lat, lon, region: '其他' };
}

const uploadIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-4.5 4.5L12 3l4.5 4.5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>';
const closeIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';

const acceptedTypes = new Set(['image/jpeg', 'image/pjpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
const maxFileSize = 10 * 1024 * 1024;
const regions = ['其他', '亚洲', '欧洲', '北美洲', '南美洲', '非洲', '大洋洲', '南极洲'];

async function contentHash(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
}

function newPlace(fields) {
  const name = fields.name.value.trim();
  const lat = fields.lat.valueAsNumber;
  const lon = fields.lon.valueAsNumber;
  if (!name || !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
  return {name, lat, lon, country: fields.country.value.trim(), region: fields.region.value};
}

export function openImport({ places = [], onPublish, onPublished, initialFiles = [] } = {}) {
  if (activeDialog?.open) return activeDialog;
  const opener = document.activeElement;
  const dialog = document.createElement('dialog');
  activeDialog = dialog;
  dialog.className = 'pm-import';
  dialog.setAttribute('aria-labelledby', 'pm-import-title');
  dialog.innerHTML = `
    <form class="pmi-form" novalidate>
      <header class="pmi-head"><div><h2 id="pm-import-title">上传照片</h2><p>选多张照片，按拍摄地点放上公共地图。</p></div>
        <button type="button" class="pmi-icon-button" data-close aria-label="关闭上传窗口">${closeIcon}</button></header>
      <div class="pmi-body">
        <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,video/quicktime,video/mp4,.heic,.heif,.mov,.mp4" data-files hidden>
        <button class="pmi-upload" type="button" data-pick>${uploadIcon}<span data-pick-label>选择或拖入照片</span>
          <small>JPEG、PNG、WebP、HEIC、HEIF · 每张最多 10 MiB</small></button>
        <p class="pmi-help">上传 iPhone 实况照片时，可一次选中多张原片和配套的 MOV 或 MP4。<a href="/guide/#live" target="_blank" rel="noopener">如何从 iPhone 导出</a></p>
        <div data-file-box hidden>
          <div class="pmi-file-heading"><span data-count></span></div>
          <ul class="pmi-queue" data-list></ul>
        </div>
        <div data-unpaired hidden><p class="pmi-status" data-unpaired-note></p>
          <button class="pmi-link" type="button" data-discard>移除未配对视频</button></div>
        <p data-status role="status" class="pmi-status" hidden></p>
        <label class="pmi-consent" data-consent-wrap hidden><input type="checkbox" data-consent>
          <span>我同意公开照片、拍摄地点和日期，以及所选实况的视频和声音。任何人都能下载原片，原片可能含有 GPS 等拍摄信息。</span></label>
      </div>
      <footer class="pmi-foot">
        <span data-progress class="pmi-progress" role="status"></span>
        <button data-cancel type="button" class="pmi-secondary">取消</button>
        <button type="submit" data-save class="pmi-primary" disabled>上传照片</button>
      </footer>
    </form>`;
  document.body.append(dialog);
  const get = name => dialog.querySelector('[data-' + name + ']');
  const picker = get('files');
  const list = get('list');
  const consent = get('consent');
  const save = get('save');
  const rowTemplate = document.createElement('template');
  rowTemplate.innerHTML = `<li data-row><details>
    <summary><img alt="" decoding="async" loading="lazy"><span class="pmi-summary">
      <strong class="pmi-filename"></strong><span data-summary></span></span><span class="pmi-chevron" aria-hidden="true">⌄</span></summary>
    <div class="pmi-edit"><fieldset>
      <label class="pmi-field">照片标题<input data-title maxlength="100"></label>
      <label class="pmi-field" data-motion-wrap hidden>实况视频<select data-motion></select></label>
      <label class="pmi-field">拍摄地点<select data-mode></select></label>
      <p data-gps-text class="pmi-help" hidden></p>
      <label class="pmi-field" data-existing hidden>已有地点<select data-place></select></label>
      <div class="pmi-location" data-new hidden>
        <label class="pmi-field">地点名称<input data-name maxlength="100" placeholder="例如，大理古城"></label>
        <div class="pmi-pair"><label class="pmi-field">纬度<input data-lat type="number" min="-90" max="90" step="any" placeholder="−90 至 90"></label>
          <label class="pmi-field">经度<input data-lon type="number" min="-180" max="180" step="any" placeholder="−180 至 180"></label></div>
        <div class="pmi-pair"><label class="pmi-field">国家 / 地区 <small>选填</small><input data-country maxlength="60"></label>
          <label class="pmi-field">大洲<select data-region></select></label></div>
      </div>
      <button type="button" class="pmi-link" data-apply hidden>应用到其他待补地点的照片</button>
      <label class="pmi-field">拍摄日期<input data-date type="date"></label>
    </fieldset><button type="button" class="pmi-link" data-remove>移除这张照片</button></div>
  </details></li>`;
  const placesOption = document.createDocumentFragment();
  placesOption.append(new Option('请选择地点', ''));
  places.forEach((p, i) => placesOption.append(new Option(p.name, String(i))));
  const choices = [];
  const videos = [];
  let unpaired = [];
  const fileHashes = new Set();
  let reading = false;
  let writing = false;
  let uploadedThisPass = 0;
  let passTotal = 0;

  function status(message = '') {
    get('status').textContent = message;
    get('status').hidden = !message;
  }
  function destination(row) {
    const f = row.fields;
    if (f.mode.value === 'gps') return row.gps;
    if (f.mode.value === 'existing') return f.place.value ? places[Number(f.place.value)] : null;
    return newPlace(f);
  }
  function ready(row) {
    return !row.done && (row.submission || (destination(row) && row.fields.title.value.trim()));
  }
  function needsManual(row) { return !row.gps && !row.done && !row.submission && !destination(row); }
  function renderVideoOptions(row) {
    const f = row.fields;
    f['motion-wrap'].hidden = !videos.length && !row.assetId;
    if (f['motion-wrap'].hidden || !row.details.open) return;
    const auto = row.video && row.motionChoice === 'auto' ? '自动配对 · ' + row.video.file.name : '自动配对';
    f.motion.replaceChildren(new Option(auto, 'auto'), new Option('仅上传静态照片', 'none'));
    for (const video of (row.video ? [row.video, ...unpaired] : unpaired)) {
      if (row.assetId && video.assetId && row.assetId !== video.assetId) continue;
      const label = video.file.name + ' · ' + video.duration.toFixed(1) + ' 秒';
      f.motion.add(new Option(label, video.key));
    }
    f.motion.value = row.motionChoice;
  }
  function refreshPairs() {
    // A failed request may already have reached storage. Keep its original pairing on retry.
    const editable = choices.filter(row => !row.done && !row.submission);
    const reserved = new Set(choices.filter(row => row.done || row.submission).map(row => row.video));
    const byKey = new Map(videos.map(video => [video.key, video]));
    for (const row of editable) {
      row.video = byKey.get(row.motionChoice);
      if (row.video) reserved.add(row.video);
    }
    const available = videos.filter(video => !reserved.has(video));
    const matches = pairLiveMedia(editable.filter(row => row.motionChoice === 'auto'), available);
    for (const [row, video] of matches) row.video = video;
    const used = new Set(choices.map(row => row.video));
    unpaired = videos.filter(video => !used.has(video));
    get('unpaired').hidden = !unpaired.length;
    get('unpaired-note').textContent = unpaired.length ? '待配对视频：' + unpaired.map(video => video.file.name).join('、') +
      '。可继续添加对应照片，或展开已选照片指定视频。' : '';
    for (const row of editable) renderVideoOptions(row);
  }
  function renderRow(row, showApply = choices.some(needsManual)) {
    const {element, fields: f} = row;
    const place = destination(row);
    const mode = f.mode.value;
    f.existing.hidden = mode !== 'existing';
    f.new.hidden = mode !== 'new';
    f['gps-text'].hidden = mode !== 'gps';
    const locked = !!row.submission || row.done;
    element.querySelector('fieldset').disabled = writing || locked;
    f.remove.disabled = writing || row.done;
    f.remove.hidden = row.done;
    f.apply.hidden = !place || !showApply;
    const label = place?.name || '待补地点';
    let message = label;
    if (row.done) message = '已上传 · ' + label;
    else if (row.uploading) message = row.uploading + ' · ' + label;
    else if (row.error) message = '未上传 · ' + row.error;
    else if (mode === 'gps') message = 'GPS · ' + label;
    else if (!place) message = '待补地点 · 展开选择';
    else if (!f.title.value.trim()) message = '待补标题 · ' + label;
    const mediaLabel = row.video ? '实况 · ' : row.assetId && row.motionChoice === 'auto' && !locked ? '仅收到静态图，可补选配套视频 · ' : '';
    f.summary.textContent = mediaLabel + message;
    element.dataset.state = row.done ? 'done' : row.error || !place ? 'needs-attention' : 'ready';
  }
  function update() {
    const complete = choices.filter(row => row.done).length;
    const valid = choices.filter(ready).length;
    const remaining = choices.length - complete;
    const missing = remaining - valid;
    const failed = choices.filter(row => row.error).length;
    get('file-box').hidden = !choices.length;
    get('consent-wrap').hidden = !remaining;
    get('count').textContent = [choices.length + ' 张照片', complete ? complete + ' 张已上传' : '',
      missing ? missing + ' 张待补信息' : ''].filter(Boolean).join(' · ');
    consent.disabled = reading || writing;
    get('pick').disabled = reading || writing;
    get('discard').disabled = reading || writing;
    get('pick-label').textContent = reading ? '正在读取拍摄地点…' : choices.length ? '继续添加照片' : '选择或拖入照片';
    get('close').disabled = writing;
    get('cancel').disabled = writing;
    get('cancel').textContent = complete ? '查看地图' : '取消';
    get('progress').textContent = writing ? '已处理 ' + uploadedThisPass + ' / ' + passTotal : '';
    save.disabled = writing || reading || !consent.checked || !valid || !!unpaired.length;
    save.textContent = writing ? '正在上传…' : valid ? ((failed && valid === failed) ? '重试 ' : '上传 ') + valid + ' 张照片' : '上传照片';
  }
  function sync() {
    const showApply = choices.some(needsManual);
    for (const row of choices) renderRow(row,showApply);
    update();
  }
  function remove(row) {
    if (writing || row.done) return;
    const index = choices.indexOf(row);
    if (index < 0) return;
    choices.splice(index,1);
    fileHashes.delete(row.hash);
    URL.revokeObjectURL(row.previewUrl);
    row.element.remove();
    refreshPairs();
    if (!choices.length) { consent.checked = false; status(); }
    sync();
    (choices[Math.min(index,choices.length-1)]?.element.querySelector('summary') || get('pick')).focus();
  }
  function applyPlace(row) {
    const place = destination(row);
    if (!place || writing) return;
    for (const other of choices) {
      if (other === row || other.gps || other.submission || other.done || destination(other)) continue;
      const f = other.fields;
      if (row.fields.mode.value === 'existing') {
        f.mode.value = 'existing';
        f.place.value = row.fields.place.value;
      } else {
        f.mode.value = 'new';
        f.name.value = place.name;
        f.lat.value = place.lat; f.lon.value = place.lon;
        f.country.value = place.country || ''; f.region.value = place.region || '其他';
      }
    }
    sync();
  }
  function addRow(file, hash, metadata, {thumbnail,display}, gps, assetId) {
    const element = rowTemplate.content.firstElementChild.cloneNode(true);
    const keys = ['mode','place','gps-text','existing','new','motion-wrap','motion','title','name','lat','lon','country','region','date','summary','apply','remove'];
    const fields = Object.fromEntries(keys.map(key => [key, element.querySelector('[data-' + key + ']')]));
    const previewUrl = URL.createObjectURL(thumbnail || file);
    const details = element.querySelector('details');
    const row = {file, hash, thumbnail, display, gps, assetId, element, details, fields, previewUrl, requestId: crypto.randomUUID(),
      done:false, submission:null, uploading:'', motionChoice:'auto', error:''};
    element.querySelector('img').src = previewUrl;
    element.querySelector('.pmi-filename').textContent = file.name;
    fields.title.value = (file.name.replace(/\.[^.]+$/, '').trim() || '旅行照片').slice(0,100);
    fields.date.value = metadata.date || localDate(file.lastModified);
    if (gps) {
      fields.mode.add(new Option('使用照片 GPS','gps'));
      fields['gps-text'].textContent = gps.name + ' · 纬度 ' + gps.lat.toFixed(5) + '，经度 ' + gps.lon.toFixed(5);
    }
    if (places.length) fields.mode.add(new Option('选择已有地点','existing'));
    fields.mode.add(new Option('手动输入地点','new'));
    fields.place.append(placesOption.cloneNode(true));
    regions.forEach(region => fields.region.add(new Option(region, region)));
    if (!gps && !choices.some(item => !item.gps && !destination(item))) details.open = true;
    details.ontoggle = () => { if (details.open) renderVideoOptions(row); };
    fields.remove.onclick = () => remove(row);
    fields.apply.onclick = () => applyPlace(row);
    fields.motion.onchange = () => {
      row.motionChoice = fields.motion.value;
      consent.checked = false;
      refreshPairs(); sync();
    };
    element.addEventListener('input', () => { row.error = ''; sync(); });
    choices.push(row);
    fileHashes.add(hash);
    list.append(element);
    renderRow(row);
  }
  async function addFiles(files) {
    if (reading || writing || !files.length) return;
    reading = true; consent.checked = false; status(); update();
    let skipped = 0, duplicates = 0, firstIssue = '';
    const candidates = [...places, ...choices.map(row => row.gps).filter(Boolean)];
    try {
      for (const file of files) {
        if (!dialog.open) break;
        try {
          if (isLiveVideo(file)) {
            const info = await inspectLiveVideo(file);
            const key = await contentHash(await file.arrayBuffer());
            if (videos.some(video => video.key === key)) { duplicates++; continue; }
            videos.push({...info, key});
            continue;
          }
          const supported = acceptedTypes.has(file.type) || ((!file.type || file.type === 'application/octet-stream') &&
            /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name));
          if (!supported || !file.size || file.size > maxFileSize) { skipped++; continue; }
          // Content, rather than a camera's repeated file name, identifies duplicates in this batch.
          const buffer = await file.arrayBuffer();
          const hash = await contentHash(buffer);
          if (fileHashes.has(hash)) { duplicates++; continue; }
          const heif = parseHeif(buffer);
          if (heif && (heif.width * heif.height > 64e6 || Math.max(heif.width, heif.height) > 20000)) {
            throw Error('照片尺寸超过 6400 万像素或单边超过 20000 像素。');
          }
          if (!heif && (/\.hei[cf]$/i.test(file.name) || /^image\/hei[cf]$/.test(file.type))) {
            throw Error('此 HEIF 文件没有可读取的 HEVC 原片。');
          }
          const preview = heif ? await (await import('./heif-preview.js')).makeHeifPreviews(file, heif) : await preparePhoto(file);
          if (!preview) { skipped++; continue; }
          const exif = heif?.exif;
          const metadata = exif ? parseExif(exif.buffer, exif.byteOffset, exif.byteLength) : readMetadata(buffer);
          const assetId = await readLivePhotoIdentifier(exif || buffer);
          if (!dialog.open) break;
          const gps = Number.isFinite(metadata.lat) ? placeForGps(metadata, candidates) : null;
          if (gps && !candidates.includes(gps)) candidates.push(gps);
          addRow(file, hash, metadata, preview, gps, assetId);
        } catch (error) { skipped++; firstIssue ||= file.name + '：' + (error?.message || '无法读取文件'); }
      }
    } finally {
      reading = false;
      if (dialog.open) {
        const notes = [];
        if (skipped) notes.push(skipped + ' 个文件不符合格式、大小要求或无法读取');
        if (firstIssue) notes.push(firstIssue);
        if (duplicates) notes.push(duplicates + ' 个重复文件已跳过');
        refreshPairs(); status(notes.join('；')); sync();
      }
    }
  }
  function close() { if (!writing) dialog.close(); }
  get('close').onclick = close;
  get('cancel').onclick = close;
  get('pick').onclick = () => picker.click();
  get('discard').onclick = () => {
    for (const video of unpaired) videos.splice(videos.indexOf(video),1);
    consent.checked = false;
    refreshPairs(); sync();
  };
  picker.onchange = () => { void addFiles(Array.from(picker.files)); picker.value = ''; };
  consent.onchange = update;
  dialog.addEventListener('cancel', e => { if (writing) e.preventDefault(); });
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close();
  });
  dialog.addEventListener('dragover', e => {
    e.preventDefault();
    if (!reading && !writing) get('pick').classList.add('pmi-drag');
  });
  dialog.addEventListener('dragleave', e => {
    if (!dialog.contains(e.relatedTarget)) get('pick').classList.remove('pmi-drag');
  });
  dialog.addEventListener('drop', e => {
    e.preventDefault();
    get('pick').classList.remove('pmi-drag');
    void addFiles(Array.from(e.dataTransfer.files));
  });
  dialog.addEventListener('close', () => {
    choices.forEach(row => URL.revokeObjectURL(row.previewUrl));
    dialog.remove();
    if (activeDialog === dialog) activeDialog = undefined;
    if (opener?.isConnected && !opener.closest('dialog:not([open])')) opener.focus({preventScroll:true});
  }, {once:true});
  dialog.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    if (reading || writing || !consent.checked || unpaired.length) return;
    const queue = choices.filter(ready);
    if (!queue.length) return;
    writing = true;
    uploadedThisPass = 0; passTotal = queue.length;
    const published = [];
    status(); sync();
    try {
      for (const row of queue) {
        // After an ambiguous network failure retry exactly the same bytes,
        // metadata and UUID, even if the previous response was lost.
        row.error = ''; row.uploading = '正在上传'; renderRow(row);
        let stop = false;
        try {
          if (!row.submission) {
            let playback;
            if (row.video) {
              row.uploading = '正在准备实况视频'; renderRow(row);
              playback = await makeLivePlayback(row.video.file, row.video);
            }
            row.submission = { file:row.file, thumbnail:row.thumbnail, display:row.display, motion:row.video?.file,
              playback, place:destination(row), title:row.fields.title.value.trim(), date:row.fields.date.value, requestId:row.requestId };
          }
          row.uploading = '正在上传'; renderRow(row);
          const photo = await onPublish(row.submission);
          row.done = true;
          row.element.querySelector('details').open = false;
          published.push(photo);
        } catch (error) {
          row.error = error?.message || '网络连接失败，请重试';
          const statusCode = error?.status;
          if ((statusCode >= 400 && statusCode < 500 && statusCode !== 409) || statusCode === 507) row.submission = null;
          stop = error?.status === 429 || error?.status === 507;
        }
        row.uploading = false;
        uploadedThisPass++;
        renderRow(row); update();
        if (stop) break;
      }
    } finally {
      writing = false; refreshPairs(); sync();
    }
    if (choices.every(row => row.done)) dialog.close();
    else {
      const failed = choices.filter(row => row.error).length;
      const missing = choices.filter(row => !row.done && !ready(row)).length;
      status([published.length ? published.length + ' 张已显示在公共地图上。' : '',
        failed ? failed + ' 张上传失败，可查看原因后重试。' : '', missing ? '请给剩余照片补齐地点或标题。' : ''].join(''));
    }
    if (published.length) onPublished?.(published);
  };
  dialog.showModal();
  update();
  if (initialFiles.length) void addFiles(Array.from(initialFiles));
  return dialog;
}
