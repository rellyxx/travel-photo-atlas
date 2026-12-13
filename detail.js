const atlasImage = new Image();
atlasImage.src = new URL('./geo/world-mask.webp', import.meta.url).href;
const RAD = Math.PI / 180;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

function hasCoordinates(place) {
  return place && Number.isFinite(place.lat) && Number.isFinite(place.lon)
    && Math.abs(place.lat) <= 90 && Math.abs(place.lon) <= 180;
}

function connection(previous, place) {
  if (!hasCoordinates(previous) || previous.id === place.id) {
    return { points: [[place.lon, place.lat]], distanceKm: null };
  }
  const startLat = previous.lat * RAD;
  const endLat = place.lat * RAD;
  const deltaLon = (place.lon - previous.lon) * RAD;
  const bearingX = Math.cos(endLat) * Math.sin(deltaLon);
  const bearingY = Math.cos(startLat) * Math.sin(endLat)
    - Math.sin(startLat) * Math.cos(endLat) * Math.cos(deltaLon);
  const dot = Math.sin(startLat) * Math.sin(endLat) + Math.cos(startLat) * Math.cos(endLat) * Math.cos(deltaLon);
  const angle = Math.atan2(Math.hypot(bearingX, bearingY), dot);
  const distanceKm = angle * 6371.0088;
  if (angle < 0.00001) return { points: [[place.lon, place.lat]], distanceKm };
  const bearing = Math.atan2(bearingX, bearingY);
  const count = Math.max(2, Math.ceil(angle / (2 * RAD)));
  const points = [[previous.lon, previous.lat]];
  for (let i = 1; i <= count; i++) {
    const arc = angle * i / count;
    const lat = Math.asin(clamp(Math.sin(startLat) * Math.cos(arc)
      + Math.cos(startLat) * Math.sin(arc) * Math.cos(bearing), -1, 1));
    const longitude = previous.lon + Math.atan2(Math.sin(bearing) * Math.sin(arc) * Math.cos(startLat),
      Math.cos(arc) - Math.sin(startLat) * Math.sin(lat)) / RAD;
    const rawLon = i === count ? place.lon : longitude;
    const lastLon = points[i - 1][0];
    points.push([lastLon + ((rawLon - lastLon + 540) % 360) - 180, i === count ? place.lat : lat / RAD]);
  }
  return { points, distanceKm };
}

function paintMap(canvas, points, width, height, ratio) {
  const pixelWidth = Math.round(width * ratio), pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;

  const lons = points.map(p => p[0]), lats = points.map(p => p[1]);
  const west = Math.min(...lons), east = Math.max(...lons);
  const south = Math.min(...lats), north = Math.max(...lats);
  const centerLon = (west + east) / 2, centerLat = (south + north) / 2;
  const lonRatio = Math.max(0.23, Math.cos(centerLat * RAD));
  const scale = Math.min(width * 0.70 / Math.max(12, (east - west) * lonRatio),
    height * 0.53 / Math.max(8, north - south));
  const toX = lon => width * 0.50 + (lon - centerLon) * scale * lonRatio;
  const toY = lat => height * 0.44 - (lat - centerLat) * scale;

  ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  ctx.fillStyle = '#081525';
  ctx.fillRect(0, 0, width, height);
  if (atlasImage.complete && atlasImage.naturalWidth) {
    const worldWidth = 360 * scale * lonRatio;
    const leftEdge = toX(-180);
    const start = Math.floor(-leftEdge / worldWidth);
    for (let i = start; leftEdge + i * worldWidth < width; i++) {
      ctx.drawImage(atlasImage, leftEdge + i * worldWidth, toY(90), worldWidth, scale * 180);
    }
    const pixels = ctx.getImageData(0, 0, pixelWidth, pixelHeight);
    const channels = pixels.data;
    let i = 0;
    for (let y = 0; y < pixelHeight; y++) {
      const fade = clamp((1 - y / pixelHeight) / 0.26, 0, 1);
      const rowEnd = i + pixelWidth * 4;
      for (; i < rowEnd; i += 4) {
        const land = channels[i] / 255, border = channels[i + 1] / 255, river = channels[i + 2] / 255;
        const relief = land * (1 - 0.65 * border - 0.33 * river);
        channels[i] = 8 + fade * (2 + 11 * relief);
        channels[i + 1] = 21 + fade * (9 + 41 * relief);
        channels[i + 2] = 37 + fade * (19 + 54 * relief);
        channels[i + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }

  // Match the graticule to the projection at both local and intercontinental scales.
  const interval = pixels => [1, 2, 5, 10, 15, 30, 45, 90].find(step => step * pixels > 30) || 90;
  const lonStep = interval(scale * lonRatio), latStep = interval(scale);
  ctx.beginPath();
  for (let x = toX(0) % (lonStep * scale * lonRatio); x < width; x += lonStep * scale * lonRatio) {
    ctx.moveTo(x, 0); ctx.lineTo(x, height);
  }
  for (let lat = -90; lat <= 90; lat += latStep) {
    ctx.moveTo(0, toY(lat)); ctx.lineTo(width, toY(lat));
  }
  ctx.lineWidth = 0.6;
  ctx.strokeStyle = 'rgba(100,215,255,.17)';
  ctx.stroke();
  const stops = points.map(([lon, lat]) => [toX(lon), toY(lat)]);
  if (stops.length > 1) {
    ctx.beginPath();
    ctx.moveTo(...stops[0]);
    for (const stop of stops.slice(1)) ctx.lineTo(...stop);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(28,202,255,.32)';
    ctx.lineWidth = 5;
    ctx.shadowColor = '#16bfff';
    ctx.shadowBlur = 7 * ratio;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#83f4ff';
    ctx.stroke();
  }
  for (const [x, y] of stops.length === 1 ? stops : [stops[0], stops.at(-1)]) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 17);
    glow.addColorStop(0, '#62e8ff');
    glow.addColorStop(0.4, 'rgba(42,214,255,.45)');
    glow.addColorStop(1, 'rgba(22,117,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 17, y - 17, 34, 34);
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, 2 * Math.PI);
    ctx.fillStyle = '#f7fbff';
    ctx.fill();
  }
  const [x, y] = stops.at(-1);
  ctx.beginPath();
  ctx.arc(x, y, 8.5, 0, Math.PI * 2);
  ctx.strokeStyle = '#74edff';
  ctx.lineWidth = 1;
  ctx.stroke();
  return true;
}

function dateCaption(dates, placeDate) {
  const first = dates[0] || placeDate?.slice(0, 10);
  const last = dates.at(-1);
  if (!first) return '';
  if (!last || last === first) return first.replaceAll('-', '.');
  const shorter = last.slice(first.slice(0, 4) === last.slice(0, 4) ? 5 : 0);
  return first.replaceAll('-', '.') + ' – ' + shorter.replaceAll('-', '.');
}

function coordinateLabel(place) {
  const lat = Math.abs(place.lat).toFixed(1) + '°' + (place.lat < 0 ? 'S' : 'N');
  const lon = Math.abs(place.lon).toFixed(1) + '°' + (place.lon < 0 ? 'W' : 'E');
  return lat + '  ' + lon;
}

const svgIcon = shape => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + shape + '</svg>';
const closeIcon = svgIcon('<path d="m7 7 10 10M17 7 7 17"/>');
const arrowIcon = svgIcon('<path d="M5 12h14m-5-5 5 5-5 5"/>');
const calendarIcon = svgIcon('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M7.5 3.5v4m9-4v4m-13 3h17"/>');

export function createPlaceDetail({ onOpenPhoto, onClose } = {}) {
  const layer = document.createElement('div');
  layer.className = 'place-detail-layer';
  layer.hidden = true;
  layer.innerHTML = `
    <div class="place-detail-scrim"></div>
    <svg class="place-detail-leader" aria-hidden="true"><path></path></svg>
    <section class="place-detail-card" role="dialog" aria-labelledby="place-detail-name" tabindex="-1">
      <button type="button" class="place-detail-close" aria-label="关闭地点详情">${closeIcon}</button>
      <div class="place-detail-map">
        <canvas role="img"></canvas>
        <div class="place-detail-map-footer"><div class="place-detail-tags"></div><span class="place-detail-coordinates"></span></div>
      </div>
      <div class="place-detail-content">
        <header class="place-detail-heading"><h2 id="place-detail-name"></h2><span class="place-detail-latin"></span></header>
        <p class="place-detail-date">${calendarIcon}<span></span></p>
        <dl class="place-detail-stats">
          <div><dt>照片数量</dt><dd><b data-count></b><small>张</small></dd></div>
          <div><dt>拍摄天数</dt><dd><b data-days></b><small>天</small></dd></div>
          <div class="place-detail-leg"><dt>距上一站</dt><dd><b data-distance></b><small></small></dd></div>
        </dl>
        <div class="place-detail-thumbs"></div>
        <button type="button" class="place-detail-open">查看照片${arrowIcon}</button>
      </div>
    </section>`;
  document.body.append(layer);
  const get = selector => layer.querySelector(selector);
  const card = get('.place-detail-card'), canvas = get('canvas');
  const leader = get('.place-detail-leader'), leaderPath = leader.querySelector('path');
  const mobile = matchMedia('(max-width: 780px), (max-height: 540px)');
  let place = null, route = [], anchor = null, opener = null;
  let lastPosition = null, paintedMap = '';
  let viewportWidth = innerWidth, viewportHeight = innerHeight;
  let cardWidth = 0, cardHeight = 0;

  function refreshMap() {
    if (layer.hidden || !route.length) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    // The great-circle path is determined by its endpoints. The canvas retains
    // its pixels when closed or moved, including across ResizeObserver reports.
    const key = [route[0], route.at(-1), width, height, ratio, atlasImage.naturalWidth].join('|');
    if (paintedMap === key) return;
    if (paintMap(canvas, route, width, height, ratio)) paintedMap = key;
  }

  function position() {
    if (layer.hidden) return;
    const compact = mobile.matches;
    if (card.getAttribute('aria-modal') !== String(compact)) card.setAttribute('aria-modal', String(compact));
    if (compact) {
      if (card.style.transform) card.style.removeProperty('transform');
      leader.toggleAttribute('hidden', true);
      return;
    }
    const margin = 16, gap = 38;
    const limitX = Math.max(margin, viewportWidth - cardWidth - margin);
    const limitY = Math.max(margin, viewportHeight - cardHeight - margin);
    let x = lastPosition?.x ?? viewportWidth * 0.50;
    let y = lastPosition?.y ?? (viewportHeight - cardHeight) / 2;
    if (anchor) {
      x = anchor.x + gap <= limitX ? anchor.x + gap : anchor.x - cardWidth - gap;
      y = (viewportHeight - cardHeight) / 2 + (anchor.y - viewportHeight / 2) * 0.25;
    }
    x = Math.round(clamp(x, margin, limitX));
    y = Math.round(clamp(y, margin, limitY));
    if (x !== lastPosition?.x || y !== lastPosition?.y || !card.style.transform) {
      card.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      lastPosition = { x, y };
    }
    const showLeader = anchor && (anchor.x < x || anchor.x > x + cardWidth);
    leader.toggleAttribute('hidden', !showLeader);
    if (showLeader) {
      const edgeX = anchor.x < x ? x : x + cardWidth;
      const edgeY = clamp(anchor.y - 14, y + 25, y + cardHeight - 25);
      leaderPath.setAttribute('d', 'M' + anchor.x + ' ' + anchor.y + 'L' + edgeX + ' ' + edgeY);
    }
  }

  function setAnchor(point) {
    const valid = point && point.visible !== false && Number.isFinite(point.x) && Number.isFinite(point.y)
      && point.x >= 0 && point.x <= viewportWidth && point.y >= 0 && point.y <= viewportHeight;
    if (!valid && !anchor) return;
    if (valid && anchor && Math.abs(point.x - anchor.x) < 1 && Math.abs(point.y - anchor.y) < 1) return;
    anchor = valid ? { x: point.x, y: point.y } : null;
    position();
  }

  function open(nextPlace, previousPlace, point) {
    if (!nextPlace) return;
    if (layer.hidden || !card.contains(document.activeElement)) opener = document.activeElement;
    place = nextPlace;
    anchor = null;
    lastPosition = null;
    layer.hidden = false;
    get('h2').textContent = place.name;
    const latin = get('.place-detail-latin');
    latin.textContent = place.en || '';
    latin.hidden = !place.en || place.en === place.name;
    const geo = hasCoordinates(place);
    const map = get('.place-detail-map');
    map.hidden = !geo;
    const leg = geo ? connection(previousPlace, place) : { points: [], distanceKm: null };
    route = leg.points;
    if (geo) {
      canvas.setAttribute('aria-label', route.length > 1
        ? previousPlace.name + '至' + place.name + '的地点连线' : place.name + '的地理位置');
      get('.place-detail-coordinates').textContent = coordinateLabel(place);
      const tags = get('.place-detail-tags');
      tags.replaceChildren();
      for (const name of new Set([place.country, place.region].filter(Boolean))) {
        const badge = document.createElement('span');
        badge.textContent = name;
        tags.append(badge);
      }
    }
    const days = [...new Set(place.photos.map(photo => photo.date?.slice(0, 10)).filter(Boolean))].sort();
    const date = get('.place-detail-date');
    const caption = dateCaption(days, place.date);
    date.hidden = !caption;
    date.querySelector('span').textContent = caption;
    get('[data-count]').textContent = place.photos.length.toLocaleString('zh-CN');
    get('[data-days]').textContent = days.length || (place.photos.length ? '—' : '0');
    const legStat = get('.place-detail-leg');
    legStat.hidden = leg.distanceKm === null;
    if (!legStat.hidden) {
      const metres = leg.distanceKm > 0 && leg.distanceKm < 1;
      const value = Math.round(leg.distanceKm * (metres ? 1000 : 1));
      get('[data-distance]').textContent = value.toLocaleString('zh-CN');
      legStat.querySelector('small').textContent = metres ? 'm' : 'km';
      legStat.title = '与' + previousPlace.name + '之间的大圆距离';
    }
    const thumbs = get('.place-detail-thumbs');
    thumbs.replaceChildren();
    for (const [index, photo] of place.photos.slice(0, 3).entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', (photo.motion ? '查看实况照片 ' : '查看') + (photo.title || '第 ' + (index + 1) + ' 张照片'));
      const img = new Image();
      img.src = photo.preview || photo.src;
      img.alt = '';
      button.append(img);
      if (photo.motion) {
        const badge = document.createElement('span');
        badge.textContent = '实况';
        button.append(badge);
      }
      button.onclick = () => onOpenPhoto?.(nextPlace, index);
      thumbs.append(button);
    }
    thumbs.hidden = !place.photos.length;
    get('.place-detail-open').disabled = !place.photos.length;
    // Read after filling the card, once. Anchor changes only move the card.
    cardWidth = card.offsetWidth;
    cardHeight = card.offsetHeight;
    setAnchor(point);
    if (!anchor) position();
    refreshMap();
    card.focus({ preventScroll: true });
  }

  function close() {
    if (layer.hidden) return;
    layer.hidden = true;
    place = null;
    route = [];
    const returnTo = opener;
    opener = null;
    if (returnTo?.isConnected && typeof returnTo.focus === 'function') returnTo.focus({ preventScroll: true });
    onClose?.();
  }

  get('.place-detail-close').onclick = close;
  get('.place-detail-scrim').onclick = close;
  get('.place-detail-open').onclick = () => { if (place?.photos.length) onOpenPhoto?.(place, 0); };
  window.addEventListener('keydown', event => {
    if (layer.hidden || event.defaultPrevented || document.querySelector('dialog:modal')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab' && mobile.matches) {
      const buttons = Array.from(card.querySelectorAll('button:not(:disabled)'));
      if (event.shiftKey && (document.activeElement === buttons[0] || document.activeElement === card)) {
        event.preventDefault();
        buttons.at(-1)?.focus();
      } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
        event.preventDefault();
        buttons[0]?.focus();
      }
    }
  });
  new ResizeObserver(([entry]) => {
    if (layer.hidden) return;
    const box = entry.borderBoxSize?.[0];
    cardWidth = box ? Math.round(box.inlineSize) : card.offsetWidth;
    cardHeight = box ? Math.round(box.blockSize) : card.offsetHeight;
    position();
    refreshMap();
  }).observe(card);
  window.addEventListener('resize', () => {
    viewportWidth = innerWidth;
    viewportHeight = innerHeight;
    position();
    refreshMap();
  });
  canvas.addEventListener('contextrestored', () => {
    paintedMap = '';
    refreshMap();
  });
  atlasImage.addEventListener('load', refreshMap);
  return { open, close, isOpen: () => !layer.hidden, setAnchor };
}
