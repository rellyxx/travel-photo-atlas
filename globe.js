import { createEarthRenderer } from './geo/earth-renderer.js';

const RAD = Math.PI / 180;
const HOME = { lon: 65, lat: 51, zoom: 1 };
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const wrap = lon => (lon % 360 + 540) % 360 - 180;

function unitPoint(lat, lon) {
  const latitude = lat * RAD, longitude = lon * RAD;
  return [Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), Math.cos(latitude) * Math.sin(longitude)];
}

// Sample the short great-circle path just above the surface. Endpoints are the
// actual album locations, and even antipodal points have a defined tangent.
function routeTo(a, b) {
  const dot = clamp(a.reduce((sum, value, i) => sum + value * b[i], 0), -1, 1);
  const angle = Math.acos(dot);
  if (angle < .00001) return [];
  let tangent = b.map((value, i) => value - dot * a[i]);
  if (Math.hypot(...tangent) < .00001) {
    tangent = Math.abs(a[1]) < .95 ? [-a[2], 0, a[0]] : [0, -a[2], a[1]];
  }
  const length = Math.hypot(...tangent);
  const steps = Math.max(20, Math.ceil(angle * 115));
  return Array.from({length: steps + 1}, (_, i) => {
    const alpha = angle * i / steps;
    const cos = Math.cos(alpha), sin = Math.sin(alpha) / length;
    return a.map((value, k) => value * cos + tangent[k] * sin);
  });
}

// An instrument scale and inclined orbits behind the disk. The scale follows
// zoom, but its marks are independent of Earth's rotation.
function drawOrbits(canvas, view) {
  const { width, height, cx, cy, dpr, radius:r } = view;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const pen = canvas.getContext('2d');
  pen.setTransform(dpr,0,0,dpr,cx*dpr,cy*dpr);
  const step = Math.max(8, r*.045);
  function arc(radius, start, end, color, weight=1) {
    pen.beginPath();
    pen.arc(0,0,radius,start*RAD,end*RAD);
    pen.lineWidth=weight;
    pen.strokeStyle=color;
    pen.stroke();
  }
  arc(r+step,0,360,'#5fc9ff47',.7);
  arc(r+step*2,0,360,'#59b8ff26',.7);
  for(let i=0;i<360;i+=r<210?2:1) {
    const major=i%10===0;
    const x=Math.cos(i*RAD), y=Math.sin(i*RAD);
    const len=major?8:i%5===0?5:2.5;
    const start=r+step*2;
    pen.strokeStyle=major?'#78dfff99':'#67b8f654';
    pen.lineWidth=major?1:.75;
    pen.beginPath();
    pen.moveTo(x*start,y*start);
    pen.lineTo(x*(start+len),y*(start+len));
    pen.stroke();
    if (r>210 && [30,60,120,150,210,240,300,330].includes(i)) {
      pen.fillStyle='#79bce2a6';
      pen.font='10px ui-monospace, Menlo, monospace';
      pen.textAlign='center';
      pen.textBaseline='middle';
      pen.fillText((i+90)%360+'°',x*(start+25),y*(start+25));
    }
  }
  for (const [a,b] of [[-43,-25],[12,44],[136,150],[190,224]]) {
    arc(r+step*2+12,a,b,'#46c7fa61');
    arc(r+step*2+12,a,a+4,'#78eeffe0',2);
  }
  for(const [tilt,rx,ry,angle,alpha] of [[-19,1.55,.38,155,1],[22,1.38,.48,17,.67],[-42,1.28,.66,338,.53]]) {
    pen.save();
    pen.rotate(tilt*RAD);
    pen.globalAlpha=alpha;
    const gradient=pen.createLinearGradient(-rx*r,0,rx*r,0);
    gradient.addColorStop(0,'#71dcffa3');
    gradient.addColorStop(.45,'#1372f21f');
    gradient.addColorStop(1,'#68d9ffa3');
    pen.beginPath();
    pen.ellipse(0,0,r*rx,r*ry,0,0,Math.PI*2);
    pen.strokeStyle=gradient; pen.lineWidth=.8; pen.stroke();
    const x=Math.cos(angle*RAD)*r*rx,y=Math.sin(angle*RAD)*r*ry;
    const glow=pen.createRadialGradient(x,y,0,x,y,13);
    glow.addColorStop(0,'#fff'); glow.addColorStop(.14,'#aafaff'); glow.addColorStop(.26,'#26bcffb5'); glow.addColorStop(1,'#0088ff00');
    pen.fillStyle=glow;
    pen.fillRect(x-13,y-13,26,26);
    pen.restore();
  }
}

export function createGlobe(container, { windowFrame, preview, onSelect, onViewChange } = {}) {
  container.classList.add('atlas-globe');
  const events = new AbortController();
  const { signal } = events;
  const camera = { ...HOME };
  const view = { width: 0, height: 0, transport: true };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0, animation = null, pulseTimer = 0, wheelTimer = 0;
  let cameraDirty = true, earthDirty = true, markersDirty = true, routesDirty = true;
  let places = [], routes = [], selectedId, activeRoute, customHome = false;
  let showRoutes = true, suspended = false, modalOpen = false, dragging = false;
  const pointers = new Map();
  let routeBounds;

  function requestDraw() {
    if (!frame && !signal.aborted && !suspended && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function invalidateCamera() { cameraDirty = true; requestDraw(); }
  function invalidateEarth() { earthDirty = true; requestDraw(); }
  const earth = createEarthRenderer(container, invalidateEarth, signal);
  const orbits = document.createElement('canvas');
  orbits.className = 'atlas-orbits';
  orbits.setAttribute('aria-hidden','true');
  container.prepend(orbits);
  const wires = document.createElementNS('http://www.w3.org/2000/svg','svg');
  wires.setAttribute('class','atlas-leaders');
  wires.setAttribute('aria-hidden','true');
  const labelLines = document.createElementNS(wires.namespaceURI,'path');
  const leader = document.createElementNS(wires.namespaceURI,'path');
  wires.append(labelLines,leader);
  const tracks = document.createElement('canvas');
  tracks.className = 'atlas-route-canvas';
  tracks.setAttribute('aria-hidden', 'true');
  const ctx = tracks.getContext('2d');
  const pulse = document.createElement('canvas');
  pulse.className = 'atlas-route-pulse';
  pulse.setAttribute('aria-hidden', 'true');
  pulse.hidden = true;
  pulse.width = pulse.height = 1;
  const ink = pulse.getContext('2d');
  const surface = document.createElement('div');
  surface.className = 'atlas-globe-surface';
  surface.tabIndex = 0;
  surface.setAttribute('role', 'group');
  surface.setAttribute('aria-label', '旅行地球仪。拖动旋转，滚动缩放。方向键旋转，加减键缩放，Home 键复位。');
  const markers = document.createElement('div');
  markers.className = 'atlas-globe-markers';
  const readout = document.createElement('div');
  readout.className = 'atlas-readout';
  readout.setAttribute('aria-hidden','true');
  container.append(tracks, pulse, wires, surface, markers, readout);
  let readoutTimer = 0;
  function trackCamera() {
    surface.classList.add('tracking');
    clearTimeout(readoutTimer);
    readoutTimer = setTimeout(() => surface.classList.remove('tracking'), 1200);
  }

  function project(point) {
    const forward = point[0] * view.cosLon + point[2] * view.sinLon;
    const east = point[2] * view.cosLon - point[0] * view.sinLon;
    const north = point[1] * view.cosLat - forward * view.sinLat;
    const depth = forward * view.cosLat + point[1] * view.sinLat;
    const scale = view.radius * view.focal / (view.distance - depth);
    return { x: view.cx + scale * east, y: view.cy - scale * north, visible: depth * view.distance > 1 };
  }

  function updateProjection() {
    const radius = view.homeRadius * camera.zoom;
    // A longer lens makes room for the polar leg between Iceland and Japan.
    Object.assign(view, {
      radius,
      lon: camera.lon * RAD, cosLon: Math.cos(camera.lon * RAD), sinLon: Math.sin(camera.lon * RAD),
      cosLat: Math.cos(camera.lat * RAD), sinLat: Math.sin(camera.lat * RAD)
    });
    container.classList.toggle('is-zoomed', camera.zoom>1.14);
    container.classList.toggle('compact-globe', radius<215 || view.width<700);
    if (surface.classList.contains('tracking')) {
      const axis = (v,positive,negative)=>Math.abs(v).toFixed(2)+'°'+(v<0?negative:positive);
      readout.textContent = axis(camera.lat,'N','S')+'  '+axis(wrap(camera.lon),'E','W')+'   /   '+camera.zoom.toFixed(2)+'×';
    }
    view.focal = 5 / camera.zoom;
    view.distance = Math.hypot(view.focal, 1);
    if (view.orbitRadius !== radius) {
      container.style.setProperty('--disk-left',view.cx-radius+'px');
      container.style.setProperty('--disk-top',view.cy-radius+'px');
      container.style.setProperty('--disk-size',radius*2+'px');
      drawOrbits(orbits, view);
      view.orbitRadius = radius;
    }
  }

  function positionLabels(selected) {
    const {cx, width, radius, card, inset} = view;
    const small = radius<215 || width<700;
    const occupied = [];
    let lines = '';
    const connected = selected?.visible && card && selected.x < card.left - 12;
    if (connected) {
      // Join the current photo to its geographic point without moving the photo.
      const y = card.top + card.height*.44;
      const elbow = Math.max(selected.x+10,card.left - Math.min(44,(card.left-selected.x)*.45));
      leader.setAttribute('d','M'+selected.x+' '+selected.y+' L'+elbow+' '+y+' H'+card.left+' m0 -3 h-4 v6 h4 Z');
    } else leader.removeAttribute('d');
    // Keep labels in geographic order so their leaders don't cross in
    // closely spaced groups. Limit the number of callouts in large albums.
    const candidates = [];
    for (const place of places) {
      const p = place.projection;
      if (!p?.visible) continue;
      const active = place.id === selectedId;
      if ((active && connected) || (!active && candidates.length >= 14)) {
        place.label.hidden = true;
        continue;
      }
      const w = Math.min(100,place.name.length * (small ? 11 : 13) + 12);
      const offset = small ? 17 : clamp(radius*.135,25,46);
      const fitsLeft = p.x - offset - w > inset;
      const fitsRight = p.x + offset + w < width-4;
      const left = (p.x < cx && fitsLeft) || !fitsRight;
      const dir = left ? -1 : 1;
      const dx = dir * offset;
      const end = p.x + dx;
      candidates.push({p, label:place.label, dir, dx, end, startX:left ? end-w : end, endX:left ? end : end+w});
    }
    candidates.sort((a,b) => a.p.y-b.p.y);
    const gap = small ? 24 : 35;
    for (const {p,label,dir,dx,end,startX,endX} of candidates) {
      let y = p.y;
      for (const other of occupied) {
        if (other.endX+4 > startX && other.startX-4 < endX) y = Math.max(y,other.y+gap);
      }
      const behindCard = card && endX > card.left-5 && y > card.top-14 && y < card.bottom+14;
      label.hidden = behindCard || y-p.y>gap*1.6 || y>view.height-18 || startX<3 || endX>width-3;
      if (label.hidden) continue;
      occupied.push({startX,endX,y});
      label.style.transform='translate('+dx+'px,'+(y-p.y)+'px) translate('+(dir<0?'-100%':'0')+',-50%)';
      lines+='M'+p.x+' '+p.y+' L'+(end-dir*6)+' '+y+' H'+end;
    }
    labelLines.setAttribute('d',lines);
  }

  function updateMarkers() {
    const { width, height } = view;
    let selectedProjection = null;
    for (const place of places) {
      const p = project(place.unit);
      p.visible = p.visible && p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height;
      place.projection = p;
      place.button.hidden = !p.visible;
      if (p.visible) {
        place.button.style.transform = 'translate3d(' + p.x.toFixed(2) + 'px,' + p.y.toFixed(2) + 'px,0)';
      }
      if (place.id === selectedId) selectedProjection = p;
    }
    positionLabels(selectedProjection);
    onViewChange?.(selectedProjection);
  }

  function stroke(path, width, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(path);
  }

  function routePath(route, stride, bounds) {
    // A short great-circle arc intersects the visible spherical cap in one
    // interval. Find its exact ends before thinning the interior samples.
    const { sinLat, cosLat, sinLon, cosLon, distance } = view;
    const dx = cosLon * cosLat, dz = sinLon * cosLat, horizon = 1 / distance;
    const visible = u => u[0] * dx + u[1] * sinLat + u[2] * dz > horizon;
    const { samples } = route;
    let first = 0, last = samples.length - 1;
    while (first <= last && !visible(samples[first])) first++;
    while (last >= first && !visible(samples[last])) last--;
    route.firstVisible = first;
    route.lastVisible = first <= last ? last : -1;
    if (first > last) return null;

    const path = new Path2D();
    for (let i = first;; i = Math.min(last, i + stride)) {
      const point = project(samples[i]);
      bounds.left = Math.min(bounds.left, point.x); bounds.right = Math.max(bounds.right, point.x);
      bounds.top = Math.min(bounds.top, point.y); bounds.bottom = Math.max(bounds.bottom, point.y);
      if (i === first) path.moveTo(point.x, point.y);
      else path.lineTo(point.x, point.y);
      if (i === last) break;
    }
    return path;
  }

  function drawRoutes() {
    tracks.hidden = !showRoutes;
    if (!showRoutes) return;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    if (routeBounds) {
      const { left, top, right, bottom } = routeBounds;
      ctx.clearRect(left, top, right - left, bottom - top);
    }
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    ctx.lineCap = 'round';
    // Samples are at most 1/115 radian apart. Tighten the drawing interval
    // as pixels per radian increase with zoom or screen density.
    const pixelsPerRadian = view.dpr * view.radius * view.focal / (view.distance - 1);
    const stride = view.moving ? clamp(Math.floor(115 * Math.sqrt(.5 / pixelsPerRadian)), 1, 6) : 1;
    for (const route of routes) {
      if (route === activeRoute) continue;
      const path = routePath(route, stride, bounds);
      if (!path) continue;
      stroke(path, 4, 'rgba(48,162,255,.24)');
      stroke(path, 1.25, 'rgba(159,230,255,.91)');
    }
    if (activeRoute) {
      const path = routePath(activeRoute, stride, bounds);
      if (path) {
        stroke(path, 9, 'rgba(0,211,255,.15)');
        stroke(path, 4, 'rgba(18,246,255,.56)');
        stroke(path, 1.65, '#c6ffff');
      }
    }
    // Include the widest stroke, its round cap and antialiasing at the edge.
    routeBounds = bounds.left === Infinity ? null : {
      left: Math.floor(bounds.left) - 7, right: Math.ceil(bounds.right) + 7,
      top: Math.floor(bounds.top) - 7, bottom: Math.ceil(bounds.bottom) + 7
    };
  }

  const plane = new Path2D('M12 0 Q11 -1.8 8 -1.8 H3 L-3 -11 H-5 L-2 -1.8 L-8 -1.3 L-10 -4 H-11 L-10 0 L-11 4 H-10 L-8 1.3 L-2 1.8 L-5 11 H-3 L3 1.8 H8 Q11 1.8 12 0Z');
  function paintPulse(head, tail, fraction) {
    const { samples, firstVisible, lastVisible } = activeRoute;
    const start = Math.max(0, head - tail, firstVisible);
    const end = Math.min(head, lastVisible);
    if (end < start) { pulse.hidden = true; return; }
    const points = [];
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let i = start; i <= end; i++) {
      const point = project(samples[i]);
      points.push(point);
      left = Math.min(left, point.x); right = Math.max(right, point.x);
      top = Math.min(top, point.y); bottom = Math.max(bottom, point.y);
    }
    if (right < -8 || left > view.width + 8 || bottom < -8 || top > view.height + 8) {
      pulse.hidden = true;
      return;
    }
    const { dpr } = view;
    const x = Math.floor((left - 22) * dpr), y = Math.floor((top - 22) * dpr);
    const w = Math.ceil((right + 22) * dpr) - x, h = Math.ceil((bottom + 22) * dpr) - y;
    // Retain a small backing store across frames. Align it to device pixels
    // so its gradient and trail line up exactly with the stationary path.
    if (pulse.width < w) pulse.width = Math.ceil(w / 16) * 16;
    if (pulse.height < h) pulse.height = Math.ceil(h / 16) * 16;
    pulse.style.width = pulse.width / dpr + 'px';
    pulse.style.height = pulse.height / dpr + 'px';
    pulse.style.transform = 'translate3d(' + x / dpr + 'px,' + y / dpr + 'px,0)';
    pulse.hidden = false;
    ink.resetTransform();
    ink.clearRect(0, 0, pulse.width, pulse.height);
    ink.setTransform(dpr, 0, 0, dpr, -x, -y);
    ink.lineCap = 'round';
    for (let j = 1; j < points.length; j++) {
      const a = points[j - 1], b = points[j];
      const fade = 1 - (head - start - j) / tail;
      ink.beginPath(); ink.moveTo(a.x, a.y); ink.lineTo(b.x, b.y);
      ink.strokeStyle = 'rgba(132,210,255,' + fade * .9 + ')';
      ink.lineWidth = .9 + fade * .55;
      ink.stroke();
    }
    if (end !== head) return;
    const p = points.at(-1);
    if (samples.length>85 && head<lastVisible) {
      const next = project(samples[head+1]);
      const dx = next.x-p.x, dy = next.y-p.y;
      ink.save();
      ink.translate(p.x+dx*fraction,p.y+dy*fraction);
      ink.rotate(Math.atan2(dy,dx));
      if (view.radius<215) ink.scale(.8,.8);
      ink.globalAlpha = Math.min(1, (head-firstVisible)/12, (lastVisible-head)/12);
      ink.fillStyle = '#f2ffff';
      ink.shadowBlur = 8*dpr;
      ink.shadowColor = '#00c9ff';
      ink.fill(plane);
      ink.restore();
      return;
    }
    const bloom = ink.createRadialGradient(p.x,p.y,.2,p.x,p.y,7);
    bloom.addColorStop(0,'#fff');
    bloom.addColorStop(.19,'#a9e5ff');
    bloom.addColorStop(.4,'rgba(54,164,255,.55)');
    bloom.addColorStop(1,'rgba(54,135,255,0)');
    ink.fillStyle = bloom;
    ink.fillRect(p.x - 7, p.y - 7, 14, 14);
  }

  function updatePulse(time) {
    clearTimeout(pulseTimer);
    if (!showRoutes || reduced.matches || !activeRoute || activeRoute.lastVisible < 0) {
      pulse.hidden = true;
      return;
    }
    const { samples, firstVisible, lastVisible } = activeRoute;
    const tail = Math.min(14, Math.ceil(samples.length / 10));
    const count = samples.length + tail * 2;
    const step = 11000 / count;
    const phase = ((time+2900) % 11000) / step;
    const head = Math.floor(phase);
    paintPulse(head, tail, phase - head);
    if (modalOpen || animation || suspended || document.hidden) return;
    // Wake when the visible trail next changes, including across a hidden
    // stretch or the gap between successive trips along the path.
    const next = head < firstVisible ? firstVisible
      : head > lastVisible + tail ? count + firstVisible : head + 1;
    pulseTimer = setTimeout(() => {
      if (!frame && !document.hidden && !suspended && !modalOpen) updatePulse(performance.now());
    }, samples.length>85 && head>=firstVisible && head<=lastVisible ? 32 : Math.max(32, Math.ceil((next - phase) * step)));
  }

  function draw(time) {
    frame = 0;
    if (!view.width || !view.height || document.hidden || suspended) return;
    // The destination dialog is transparent during the initial camera move.
    const canMove = !modalOpen || animation?.flight;
    if (animation && canMove) {
      const fraction = clamp((time - animation.start) / animation.duration, 0, 1);
      const eased = fraction * fraction * (3 - 2 * fraction);
      for (const key of Object.keys(camera)) camera[key] = animation.from[key] + (animation.to[key] - animation.from[key]) * eased;
      if (fraction === 1) animation = null;
      cameraDirty = true;
    }
    if (cameraDirty) updateProjection();
    if (cameraDirty || markersDirty) updateMarkers();
    const wasMoving = view.moving;
    view.moving = Boolean((animation && canMove) || dragging || wheelTimer);
    if (cameraDirty || earthDirty) earth.render(view);
    if (cameraDirty || routesDirty || (wasMoving && !view.moving)) drawRoutes();
    updatePulse(performance.now());
    cameraDirty = markersDirty = earthDirty = routesDirty = false;
    if (animation && canMove) requestDraw();
  }

  function resize() {
    view.width = container.clientWidth;
    view.height = container.clientHeight;
    const frame = (windowFrame || container).getBoundingClientRect();
    const rect = container.getBoundingClientRect();
    view.homeRadius = Math.max(1,Math.min(frame.width*.49, frame.height*.46));
    view.cx = frame.left - rect.left + frame.width/2;
    view.cy = frame.top - rect.top + frame.height/2;
    view.inset = Math.max(4, frame.left - rect.left - 30);
    view.orbitRadius = 0;
    const box = preview?.getBoundingClientRect();
    view.card = box?.height && box.left > view.cx ? box : null;
    // Limit fill rate on large Retina displays, without sacrificing UI text.
    view.dpr = Math.min(devicePixelRatio || 1, 2, Math.max(1, Math.sqrt(3000000 / Math.max(1, view.width * view.height))));
    const w = Math.round(view.width * view.dpr), h = Math.round(view.height * view.dpr);
    if (tracks.width !== w) tracks.width = w;
    if (tracks.height !== h) tracks.height = h;
    invalidateCamera();
  }

  function animateTo(target, duration = 620, flight = false) {
    const from = { ...camera }, to = { ...from, ...target };
    to.lon = from.lon + wrap(to.lon - from.lon);
    if (reduced.matches || !view.width) {
      Object.assign(camera, to);
      animation = null;
    } else animation = { from, to, start: performance.now(), duration, flight };
    invalidateCamera();
  }

  function finishFlight() {
    if (!animation?.flight) return;
    Object.assign(camera, animation.to);
    animation = null;
    invalidateCamera();
  }

  function zoomBy(factor) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    animation = null;
    trackCamera();
    camera.zoom = clamp(camera.zoom * factor, .62, 3.2);
    invalidateCamera();
  }

  function select(id, { focus = false, duration, flight = false } = {}) {
    selectedId = id;
    activeRoute = routes.find(route => route.end === id) || routes.find(route => route.start === id);
    markersDirty = routesDirty = true;
    const selected = places.find(place => place.id === id);
    for (const place of places) {
      place.button.setAttribute('aria-pressed', String(place === selected));
      place.button.style.zIndex = place === selected ? 2 : 1;
    }
    if (focus && selected) animateTo({lat: selected.lat, lon: selected.lon}, duration, flight);
    else requestDraw();
  }

  function reset() {
    const selected = customHome && places.find(place => place.id === selectedId);
    animateTo(selected ? {lat:selected.lat, lon:selected.lon, zoom:1} : HOME);
  }

  function setPlaces(list, id, { centerOnSelection = false } = {}) {
    customHome = centerOnSelection;
    places = [];
    routes = [];
    markers.replaceChildren();
    for (const item of list) {
      if (item.lat == null || item.lon == null || item.lat === '' || item.lon === '') continue;
      const lat = Number(item.lat), lon = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'atlas-place';
      button.hidden = true;
      button.setAttribute('aria-label', '选择' + item.name);
      const label = document.createElement('span');
      label.className = 'atlas-place-label';
      label.textContent = item.name;
      button.append(label);
      markers.append(button);
      const unit = unitPoint(lat, lon);
      const last = places.at(-1);
      if (last) routes.push({ start: last.id, end: item.id, samples: routeTo(last.unit, unit) });
      places.push({ id: item.id, name: item.name, lat, lon, unit, button, label });
    }
    select(id);
  }

  markers.addEventListener('click', e => {
    let place = places.find(p => p.button === e.target.closest('.atlas-place'));
    if (!place) return;
    if (e.detail > 0 && e.target === place.button) {
      // Overlapping hit areas are common in neighboring cities. A tap selects
      // the closest visible light; keyboard activation uses the focused button.
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      let nearest = Infinity;
      for (const candidate of places) {
        const p = candidate.projection;
        if (!p?.visible) continue;
        const distance = Math.hypot(x - p.x,y - p.y);
        if (distance < nearest) { nearest = distance; place = candidate; }
      }
    }
    select(place.id);
    onSelect?.(place.id);
  }, { signal });
  surface.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (animation) { animation = null; invalidateEarth(); }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    surface.setPointerCapture(e.pointerId);
    surface.classList.add('is-dragging');
  }, { signal });
  surface.addEventListener('pointermove', e => {
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    const next = [e.clientX, e.clientY];
    dragging = true;
    if (pointers.size === 1) {
      trackCamera();
      const sensitivity = 62 / Math.max(60, view.radius);
      camera.lon = wrap(camera.lon - (next[0] - previous[0]) * sensitivity);
      camera.lat = clamp(camera.lat + (next[1] - previous[1]) * sensitivity, -90, 90);
      invalidateCamera();
    } else if (pointers.size === 2) {
      const anchor = [...pointers].find(([id]) => id !== e.pointerId)[1];
      const original = Math.hypot(previous[0] - anchor[0], previous[1] - anchor[1]);
      if (original > 1) zoomBy(Math.hypot(next[0] - anchor[0], next[1] - anchor[1]) / original);
    }
    pointers.set(e.pointerId, next);
  }, { signal });
  function release(e) {
    pointers.delete(e.pointerId);
    if (!pointers.size) {
      surface.classList.remove('is-dragging');
      if (dragging) { dragging = false; invalidateEarth(); }
    }
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) surface.addEventListener(name, release, { signal });
  surface.addEventListener('wheel', e => {
    e.preventDefault();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { wheelTimer = 0; invalidateEarth(); }, 120);
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.height : 1);
    zoomBy(Math.exp(clamp(-delta * .0015, -.5, .5)));
  }, { passive: false, signal });
  surface.addEventListener('keydown', e => {
    const keys = {ArrowLeft:[-12,0], ArrowRight:[12,0], ArrowUp:[0,10], ArrowDown:[0,-10]};
    const rotation = keys[e.key];
    if (rotation) {
      trackCamera();
      animateTo({lon:camera.lon + rotation[0], lat:clamp(camera.lat + rotation[1],-90,90)},190);
    }
    else if (e.key === '+' || e.key === '=') zoomBy(1.2);
    else if (e.key === '-') zoomBy(1 / 1.2);
    else if (e.key === 'Home') reset();
    else return;
    e.preventDefault();
  }, { signal });
  const sizeObserver = new ResizeObserver(resize);
  sizeObserver.observe(container);
  if (windowFrame) sizeObserver.observe(windowFrame);
  if (preview) sizeObserver.observe(preview);
  function visibilityChanged() {
    clearTimeout(pulseTimer);
    if (document.hidden || suspended) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else requestDraw();
  }
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    suspended = !entry.isIntersecting;
    visibilityChanged();
  });
  visibilityObserver.observe(container);
  document.addEventListener('visibilitychange', visibilityChanged, { signal });
  // Keep the background still behind native album and import dialogs.
  const dialogs = new MutationObserver(() => {
    modalOpen = Boolean(document.querySelector('dialog:modal'));
    if (modalOpen) clearTimeout(pulseTimer);
    else requestDraw();
  });
  dialogs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  reduced.addEventListener('change', requestDraw, { signal });
  resize();
  return {
    select, setPlaces, zoomBy, finishFlight,
    reset,
    setRoutes(value) { showRoutes = Boolean(value); routesDirty = true; requestDraw(); },
    setTransport(value) { view.transport = Boolean(value); invalidateEarth(); },
    destroy() {
      events.abort();
      sizeObserver.disconnect();
      visibilityObserver.disconnect();
      dialogs.disconnect();
      clearTimeout(pulseTimer);
      clearTimeout(wheelTimer);
      clearTimeout(readoutTimer);
      cancelAnimationFrame(frame);
      earth.destroy();
      orbits.remove(); wires.remove(); readout.remove(); tracks.remove(); pulse.remove(); surface.remove(); markers.remove();
      container.classList.remove('atlas-globe');
    }
  };
}
