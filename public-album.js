// Server media belongs to this site. Reject external URLs before creating an image.
function mediaUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const url = new URL(value, location.origin);
    return url.origin === location.origin && ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function readPhoto(row) {
  const place = row?.place;
  const src = mediaUrl(row?.src);
  if (!src || !row.id || typeof place?.name !== 'string' ||
      !Number.isFinite(place.lat) || Math.abs(place.lat) > 90 ||
      !Number.isFinite(place.lon) || Math.abs(place.lon) > 180) return null;
  return {
    id: String(row.id), title: String(row.title || place.name), date: String(row.date || ''),
    src, preview: mediaUrl(row.preview) || src,
    display: mediaUrl(row.display) || src,
    motion: mediaUrl(row.motion), motionOriginal: mediaUrl(row.motionOriginal),
    place: { name: place.name, lat: place.lat, lon: place.lon,
      country: String(place.country || ''), region: String(place.region || '其他') }
  };
}

export async function fetchPublicPhotos(cursor) {
  const url = new URL('/api/photos', location.origin);
  if (cursor) {
    url.searchParams.set('cursor', cursor);
    url.searchParams.set('limit', '256');
  }
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  if (!response.ok) throw new Error('公共相册暂时无法连接');
  const page = await response.json();
  if (!Array.isArray(page.photos)) throw new Error('公共相册返回数据异常');
  return {
    photos: page.photos.map(readPhoto).filter(Boolean),
    nextCursor: typeof page.nextCursor === 'string' && page.nextCursor !== cursor ? page.nextCursor : ''
  };
}

export function groupPublicPlaces(photos) {
  const places = new Map();
  for (const photo of photos) {
    const { name, country, lat, lon } = photo.place;
    const id = 'public-' + encodeURIComponent(JSON.stringify([name,country,lat,lon]));
    let place = places.get(id);
    if (!place) {
      place = { ...photo.place, id, date: '', photos: [] };
      places.set(id, place);
    }
    place.photos.push(photo);
    if (photo.date > place.date) place.date = photo.date;
  }
  return [...places.values()];
}

export async function publishPhoto({file,thumbnail,display,motion,playback,title,date,place,requestId}) {
  const form = new FormData();
  form.append('file', file, file.name);
  if (thumbnail && thumbnail.size <= 256 * 1024) form.append('thumbnail', thumbnail, 'preview');
  for (const [key, value] of Object.entries({title,date,name:place.name,country:place.country || '',
    region:place.region || '其他',lat:place.lat,lon:place.lon,consent:'public'})) form.append(key, String(value));
  if (display) form.append('display', display, 'display.jpg');
  if (motion) form.append('motion', motion, motion.name);
  if (playback && playback !== motion) form.append('playback', playback, 'playback.mp4');
  if (requestId) form.append('requestId', requestId);
  const response = await fetch('/api/photos', {
    method:'POST', headers: {Accept:'application/json'}, body:form
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof data.error === 'string' ? data.error : '上传失败，请稍后重试。';
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  const photo = readPhoto(data.photo || data);
  if (!photo) throw new Error('请刷新公共相册，核对作品是否已发布。');
  return photo;
}
