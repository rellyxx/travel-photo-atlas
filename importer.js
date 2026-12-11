import { loadSavedPlaces, storeImport } from './photo-store.js';

export { loadSavedPlaces };
let activeDialog;

// Read EXIF from the JPEG APP1 segment. Offsets in TIFF are relative to its
// header. A malformed tag or a missing directory must not block photo import.
function parseExif(segment) {
  try {
    const view = new DataView(segment);
    if (view.getUint32(0) !== 0x45786966 || view.getUint16(4) !== 0) return {};
    const little = view.getUint16(6) === 0x4949;
    if (!little && view.getUint16(6) !== 0x4d4d) return {};
    const u16 = pos => view.getUint16(6 + pos, little);
    const u32 = pos => view.getUint32(6 + pos, little);
    if (u16(2) !== 42) return {};
    function directory(offset) {
      const result = new Map();
      if (!offset) return result;
      const count = u16(offset);
      if (offset + 2 + count * 12 > view.byteLength - 6) return result;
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
      const bytes = new Uint8Array(segment, 6 + pos, entry.size);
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

async function readMetadata(file) {
  if (file.type !== 'image/jpeg' && !/\.jpe?g$/i.test(file.name)) return {};
  // JPEG metadata lives before the first scan. APP segments are at most 64 KiB.
  // Skip large profiles by length instead of reading the image or all its bytes.
  let offset = 2;
  for (let i = 0; i < 128 && offset + 4 <= file.size; i++) {
    const header = new DataView(await file.slice(offset, offset + 4).arrayBuffer());
    if (header.getUint8(0) !== 0xff) break;
    const marker = header.getUint8(1);
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0xff) { offset++; continue; }
    const length = header.getUint16(2);
    if (length < 2 || offset + 2 + length > file.size) break;
    if (marker === 0xe1) {
      const result = parseExif(await file.slice(offset + 4, offset + 2 + length).arrayBuffer());
      if (result.date || Number.isFinite(result.lat)) return result;
    }
    offset += 2 + length;
  }
  return {};
}

// Decode one file at a time and reuse its small preview in the picker and
// library. Older records and formats without a useful thumbnail use the source.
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

function uniqueId(prefix) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return prefix + Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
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

/** A local import writes to IndexedDB. Only the separate public entry point
 * supplies a publisher, and each original requires explicit consent. */
export function openImport({ places = [], onSave, onPublish, onPublished, initialFiles = [] } = {}) {
  if (activeDialog?.open) return activeDialog;
  const publishing = typeof onPublish === 'function';
  const opener = document.activeElement;
  const dialog = document.createElement('dialog');
  activeDialog = dialog;
  dialog.className = 'pm-import';
  dialog.setAttribute('aria-labelledby', 'pm-import-title');
  dialog.innerHTML = `
    <form class="pmi-form">
      <header class="pmi-head"><div><h2 id="pm-import-title">${publishing ? '发布到公共地图' : '导入照片'}</h2><p>${publishing ? '每次发布一张 JPEG、PNG 或 WebP 照片，最大 10 MiB。' : '照片保存在当前浏览器中。'}</p></div>
        <button type="button" class="pmi-icon-button" data-close aria-label="关闭">${closeIcon}</button></header>
      <div class="pmi-body">
        <input type="file" ${publishing ? 'accept="image/jpeg,image/png,image/webp"' : 'multiple accept="image/*"'} data-files hidden>
        <button class="pmi-upload" type="button" data-pick>${uploadIcon}<span data-pick-label>选择或拖入照片</span></button>
        <div data-file-box hidden><div class="pmi-file-heading"><span data-count></span><button type="button" class="pmi-link" data-clear>清空</button></div>
          <ul class="pmi-files" data-list></ul></div>
        ${publishing ? '<label class="pmi-field">公开标题<input data-title required maxlength="100" placeholder="给这张照片起个名字"></label>' : ''}
        <label class="pmi-field">照片地点<select data-mode></select></label>
        <div class="pmi-location" data-existing>
          <label class="pmi-field">选择已有地点<select data-place></select></label>
        </div>
        <div class="pmi-location" data-new hidden>
          <label class="pmi-field">地点名称<input data-name maxlength="100" placeholder="例如，大理古城" autocomplete="off"></label>
          <div class="pmi-pair">
            <label class="pmi-field">纬度<input data-lat type="number" min="-90" max="90" step="any" placeholder="−90 至 90"></label>
            <label class="pmi-field">经度<input data-lon type="number" min="-180" max="180" step="any" placeholder="−180 至 180"></label>
          </div><div class="pmi-pair">
            <label class="pmi-field">国家 / 地区 <small>选填</small><input data-country maxlength="60" placeholder="例如，中国"></label>
            <label class="pmi-field">大洲<select data-region></select></label>
          </div>
        </div>
        <p data-gps-text class="pmi-help" hidden>根据照片的 GPS 坐标归入附近 500 米内的地点，或创建坐标地点。</p>
        <label class="pmi-field">拍摄日期 <small>选填</small><input data-date type="date">
          <span class="pmi-help">留空时优先使用照片的拍摄日期，其次使用文件日期。</span></label>
        ${publishing ? '<label class="pmi-consent"><input type="checkbox" data-consent required><span>我同意公开这张照片、标题、日期和地点。所有人都可以查看和下载原图，原图可能包含 GPS 坐标等 EXIF 信息。</span></label>' : ''}
        <p data-status role="status" aria-live="polite" class="pmi-status" hidden></p>
      </div>
      <footer class="pmi-foot"><button data-cancel type="button" class="pmi-secondary">取消</button><button type="submit" data-save class="pmi-primary" disabled>导入照片</button></footer>
    </form>`;
  document.body.append(dialog);
  const get = attribute => dialog.querySelector('[data-' + attribute + ']');
  const picker = get('files');
  const mode = get('mode');
  const known = get('place');
  const latitude = get('lat');
  const longitude = get('lon');
  const name = get('name');
  const save = get('save');
  const consent = get('consent');
  const title = get('title');
  const gpsOption = new Option('使用照片 GPS', 'gps');
  mode.add(gpsOption);
  if (places.length) mode.add(new Option('加入已有地点', 'existing'));
  mode.add(new Option('创建新地点', 'new'));
  mode.value = places.length ? 'existing' : 'new';
  known.add(new Option('请选择地点', ''));
  places.forEach((place, index) => known.add(new Option(place.name, String(index))));
  for (const region of ['其他', '亚洲', '欧洲', '北美洲', '南美洲', '非洲', '大洋洲', '南极洲']) get('region').add(new Option(region, region));
  let choices = [];
  let reading = false;
  let writing = false;
  let touchedMode = false;
  let previewUrls = [];
  let lastSubmission;

  function status(message = '') {
    get('status').textContent = message;
    get('status').hidden = !message;
  }
  function updateFields() {
    const canUseGps = choices.length > 0 && choices.every(choice => Number.isFinite(choice.metadata.lat));
    gpsOption.disabled = !canUseGps;
    gpsOption.text = canUseGps ? '使用照片 GPS' : '使用照片 GPS（需每张照片含坐标）';
    if (!touchedMode || (mode.value === 'gps' && !canUseGps)) {
      mode.value = canUseGps ? 'gps' : places.length ? 'existing' : 'new';
    }
    const manual = mode.value === 'new';
    const existing = mode.value === 'existing';
    get('existing').hidden = !existing;
    get('new').hidden = !manual;
    get('gps-text').hidden = mode.value !== 'gps';
    if (publishing && mode.value === 'gps' && canUseGps) {
      const place = placeForGps(choices[0].metadata, places);
      get('gps-text').textContent = '公开地标：' + place.name + '（纬度 ' + place.lat.toFixed(5) + '，经度 ' + place.lon.toFixed(5) + '）';
    }
    for (const input of [name, latitude, longitude]) input.disabled = !manual || writing;
    for (const input of [name, latitude, longitude]) input.required = manual;
    known.disabled = !existing || writing;
    known.required = existing;
    if (manual && !latitude.value && !longitude.value) {
      const point = choices.find(choice => Number.isFinite(choice.metadata.lat))?.metadata;
      if (point) { latitude.value = point.lat.toFixed(6); longitude.value = point.lon.toFixed(6); }
    }
    if (publishing) {
      title.disabled = writing;
      consent.disabled = writing;
    }
    mode.disabled = writing;
    get('date').disabled = writing;
    get('country').disabled = writing;
    get('region').disabled = writing;
    save.disabled = reading || writing || !choices.length || (publishing && !consent.checked);
    save.textContent = publishing ? (writing ? '正在发布…' : '发布到公共地图')
      : writing ? '正在保存…' : choices.length ? '导入 ' + choices.length + ' 张照片' : '导入照片';
    get('pick').disabled = reading || writing;
    get('pick-label').textContent = reading ? '正在读取照片…' : !choices.length ? '选择或拖入照片'
      : publishing ? '更换照片' : '继续添加照片';
    get('clear').disabled = reading || writing;
    get('cancel').disabled = writing;
    get('close').disabled = writing;
  }
  function clearPreviews() {
    previewUrls.forEach(url => URL.revokeObjectURL(url));
    previewUrls = [];
  }
  function renderFiles() {
    clearPreviews();
    get('file-box').hidden = !choices.length;
    get('count').textContent = '已选择 ' + choices.length + ' 张照片';
    const list = get('list');
    list.replaceChildren();
    // Keep image decoding bounded even when an entire album is dragged in.
    for (const { file, thumbnail } of choices.slice(0, 5)) {
      const li = document.createElement('li');
      const img = document.createElement('img');
      const url = URL.createObjectURL(thumbnail || file);
      img.src = url;
      img.alt = file.name;
      img.title = file.name;
      previewUrls.push(url);
      li.append(img);
      list.append(li);
    }
    if (choices.length > 5) {
      const remaining = document.createElement('li');
      remaining.textContent = '+' + (choices.length - 5);
      list.append(remaining);
    }
    updateFields();
  }
  function clearSelection() {
    choices = [];
    if (publishing) { title.value = ''; consent.checked = false; lastSubmission = undefined; }
    status(); renderFiles();
  }
  async function addFiles(files) {
    if (reading || writing || !files.length) return;
    if (publishing) {
      clearSelection();
      if (files.length !== 1) { status('每次可发布一张照片，请重新选择。'); return; }
      const [file] = files;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 ** 2 || !file.size) {
        status('请选择不超过 10 MiB 的 JPEG、PNG 或 WebP 照片。'); return;
      }
    }
    reading = true;
    status();
    updateFields();
    const keys = new Set(choices.map(choice => choice.key));
    let skipped = 0;
    try {
      for (const file of files) {
        if (!dialog.open) return;
        const key = JSON.stringify([file.name, file.size, file.lastModified]);
        if (!publishing && keys.has(key)) continue;
        const supported = /^(image\/(jpeg|pjpeg|png|gif|avif|webp|bmp|heic|heif|tiff)|)$/i.test(file.type);
        const preview = supported && await preparePhoto(file);
        if (!preview) { skipped++; continue; }
        const metadata = await readMetadata(file).catch(() => ({}));
        if (publishing) {
          title.value = file.name.replace(/\.[^.]+$/, '').slice(0, 100);
        }
        choices.push({ file, key, metadata, ...preview });
        keys.add(key);
      }
      if (skipped) status(skipped + ' 个文件无法在此浏览器中显示，已跳过。可选择 JPEG、PNG 或 WebP 照片。');
    } catch {
      status('部分文件读取失败，请重新选择照片。');
    } finally {
      reading = false;
      if (dialog.open) renderFiles();
    }
  }
  function close() { if (!writing) dialog.close(); }
  get('close').onclick = close;
  get('cancel').onclick = close;
  get('pick').onclick = () => picker.click();
  picker.onchange = () => { void addFiles(Array.from(picker.files)); picker.value = ''; };
  get('clear').onclick = clearSelection;
  if (publishing) consent.onchange = updateFields;
  mode.onchange = () => { touchedMode = true; updateFields(); };
  dialog.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();
  });
  dialog.addEventListener('dragover', event => {
    event.preventDefault(); event.stopPropagation();
    if (!writing) get('pick').classList.add('pmi-drag');
  });
  dialog.addEventListener('dragleave', event => {
    if (!dialog.contains(event.relatedTarget)) get('pick').classList.remove('pmi-drag');
  });
  dialog.addEventListener('drop', event => {
    event.preventDefault(); event.stopPropagation();
    get('pick').classList.remove('pmi-drag');
    void addFiles(Array.from(event.dataTransfer.files));
  });
  dialog.addEventListener('close', () => {
    clearPreviews();
    dialog.remove();
    if (activeDialog === dialog) activeDialog = undefined;
    if (opener?.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
  }, { once: true });
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (reading || writing || !choices.length || (publishing && !consent.checked)) return;
    if (publishing && !title.value.trim()) { title.focus(); status('请填写公开标题。'); return; }
    if (mode.value === 'new' && !name.value.trim()) {
      name.focus(); status('请填写地点名称。'); return;
    }
    const date = get('date').value;
    const locations = new Map();
    const candidates = [...places];
    let destination;
    if (mode.value === 'new') {
      destination = { id: uniqueId('local-'), name: name.value.trim(),
        lat: latitude.valueAsNumber, lon: longitude.valueAsNumber,
        country: get('country').value.trim(), region: get('region').value };
    } else if (mode.value === 'existing') {
      destination = places[Number(known.value)];
    }
    const photos = choices.map(({ file, metadata, thumbnail }) => {
      const place = destination || placeForGps(metadata, candidates);
      if (!locations.has(place.id)) {
        locations.set(place.id, place);
        if (!candidates.includes(place)) candidates.push(place);
      }
      return { id: uniqueId('photo-'), placeId: place.id, blob: file, thumbnail,
        title: file.name.replace(/\.[^.]+$/, '') || file.name, date: date || metadata.date || localDate(file.lastModified),
        lat: metadata.lat, lon: metadata.lon };
    });
    writing = true;
    updateFields();
    status();
    if (publishing) {
      const photo = photos[0];
      const place = locations.get(photo.placeId);
      // Keep the same request identifier when the network loses a reply.
      const signature = JSON.stringify([title.value.trim(),photo.date,place.name,place.lat,place.lon,place.country,place.region]);
      if (lastSubmission?.signature !== signature) lastSubmission = { signature, id: crypto.randomUUID() };
      let publishedPhoto;
      try {
        publishedPhoto = await onPublish({
          file: photo.blob, thumbnail: photo.thumbnail?.size <= 256 * 1024 ? photo.thumbnail : undefined,
          title: title.value.trim(), date: photo.date, place,
          requestId: lastSubmission.id
        });
      } catch (error) {
        writing = false; updateFields();
        status(error?.message || '发布失败，请检查网络后重试。');
        return;
      }
      dialog.close();
      await onPublished?.(publishedPhoto);
      return;
    }
    try {
      await storeImport(locations, photos);
    } catch (error) {
      writing = false;
      updateFields();
      status(error?.name === 'QuotaExceededError' ? '浏览器存储空间不足，请减少照片数量或释放空间后重试。' : '照片保存失败，请检查浏览器的本地存储权限后重试。');
      return;
    }
    try {
      const saved = await loadSavedPlaces();
      dialog.close();
      await onSave?.(saved, photos.at(-1).placeId);
    } catch (error) {
      console.error('Unable to refresh the photo library', error);
      if (dialog.open) {
        writing = false;
        choices = [];
        renderFiles();
        status('照片已保存。请刷新页面以查看。');
      }
    }
  };
  updateFields();
  dialog.showModal();
  if (initialFiles?.length) void addFiles(Array.from(initialFiles));
  return dialog;
}
