import { createGlobe } from './globe.js';
import { createPlaceDetail } from './detail.js';
import { createJourney } from './journey.js';
import { demoPlaces } from './demo.js';
import { loadSavedPlaces } from './photo-store.js';
import { fetchPublicPhotos, groupPublicPlaces, publishPhoto } from './public-album.js';

const $ = id => document.getElementById(id);
const icons = {
  play:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM10 8l6 4-6 4Z',
  pause:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM10 8v8m4-8v8',
  skip:'M5 5l10 7-10 7ZM19 5v14',
  plus: 'M5 12h14m-7-7v14', minus:'M5 12h14',
  arrow:'M4 12h15m-6-6 6 6-6 6', chevron:'m6 9 6 6 6-6',
  'chevron-left':'m15 5-7 7 7 7','chevron-right':'m9 5 7 7-7 7',
  x:'m6 6 12 12M18 6 6 18', search:'M20.5 20.5 16 16m2-5.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
  images:'M6 4h15v13H6zM2.5 8v12.5H17M6 15l5-5 3 3 2-2 5 5M16.3 7.7a.9.9 0 1 1-1.8 0 .9.9 0 1 1 1.8 0',
  globe:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM2 12h20M12 2c-6 5-6 15 0 20 6-5 6-15 0-20Z',
  upload:'M12 16V3m-5 5 5-5 5 5M4 14v5q0 1.5 1.5 1.5h13Q20 20.5 20 19v-5',
  help:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM8.9 9a3.1 3.1 0 1 1 5 2.3Q12 12.5 12 14m0 3h.01',
  users:'M15 20v-1.7A4.3 4.3 0 0 0 10.7 14H6.3A4.3 4.3 0 0 0 2 18.3V20M12.2 7.4a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 1 1 7.4 0Zm3.4-3.4a3.7 3.7 0 0 1 0 7.1M18 14.1q4 .8 4 4.4V20',
  stats:'M3 20V9m6 11V4m6 16v-7m6 7V7',
  route:'M8 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm14-10a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM8 17h9a2.5 2.5 0 1 0 0-5H7a2.5 2.5 0 1 1 0-5h9',
  list:'M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  shrink:'M9 4v5H4m11-5v5h5M4 15h5v5m11-5h-5v5',
  target:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 2v4m0 12v4M2 12h4m12 0h4m-8 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  layers:'m12 2 10 5-10 5L2 7l10-5Zm-10 10 10 5 10-5M2 17l10 5 10-5',
  flag:'M4 22V4c6-5 10 4 16-1v11c-6 5-10-4-16 1',
  pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0zm-5.5 0a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0'
};
const icon = name => '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateText = date => (date || '').slice(0,10).replaceAll('-','.');
const join = (...items) => items.filter(Boolean).join(' · ');
document.querySelectorAll('[data-icon]').forEach(el => el.outerHTML = icon(el.dataset.icon));

// Bake the blue interstellar dust once per viewport size. Coarse spatial
// noise is sampled at several scales so the sky doesn't need an animation loop.
function starDust(ctx, width, height, random) {
  const sky = document.createElement('canvas');
  sky.width = Math.min(840,Math.ceil(width*.6));
  sky.height = Math.min(640,Math.ceil(height*.6));
  const field = sky.getContext('2d');
  const pixels = field.createImageData(sky.width, sky.height);
  const wave = Float32Array.from({length:65536},random);
  function noise(x,y) {
    const i=Math.floor(x), j=Math.floor(y);
    const k=(i&255)+((j&255)<<8);
    const a=x-i, b=y-j, u=a*a*(3-2*a), v=b*b*(3-2*b);
    return (1-v)*((1-u)*wave[k]+u*wave[(k+1)&65535])
      + v*((1-u)*wave[(k+256)&65535]+u*wave[(k+257)&65535]);
  }
  for(let row=0,pos=0;row<sky.height;row++){
    const y=row/sky.height;
    for(let col=0;col<sky.width;col++,pos+=4){
      const x=col/sky.width;
      const w=noise(x*6,y*5);
      const band=(y+x*.52-.73+w*.24-.12);
      const dust=Math.exp(-band*band*54);
      if(dust<.005) continue;
      let density=0;
      for(let scale=1;scale<100;scale*=2){
        density+=(noise((x+w*.13)*12*scale,y*10*scale)-.44)/Math.sqrt(scale);
      }
      pixels.data[pos]=27+26*w;
      pixels.data[pos+1]=80+46*w;
      pixels.data[pos+2]=225;
      pixels.data[pos+3]=dust*Math.max(0,density+.24)*60;
    }
  }
  field.putImageData(pixels,0,0);
  ctx.drawImage(sky,0,0,width,height);
}

function paintStars() {
  const canvas = $('stars');
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1,2);
  canvas.width = Math.round(width*dpr); canvas.height = Math.round(height*dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr,dpr);
  let seed = 6031;
  const random = () => (seed = seed*16807 % 2147483647) / 2147483647;
  starDust(ctx,width,height,random);
  for (let i=0; i<Math.min(11000,Math.round(width*height/300)); i++) {
    const x=random()*width, y=random()*height, brightness=random()**6;
    const color = random()>.68 ? '102,188,255' : '210,235,255';
    const r = .18 + random()*.37 + brightness*.58;
    if (brightness>.79) {
      const size=r*(brightness>.98?11:4);
      const glow=ctx.createRadialGradient(x,y,0,x,y,size);
      glow.addColorStop(0,'rgba(117,190,255,.55)');
      glow.addColorStop(.28,'rgba(66,152,255,.20)');
      glow.addColorStop(1,'rgba(31,84,221,0)');
      ctx.fillStyle=glow; ctx.fillRect(x-size,y-size,size*2,size*2);
    }
    ctx.fillStyle='rgba('+color+','+(.24+.72*brightness)+')';
    ctx.beginPath(); ctx.arc(x,y,r,0,2*Math.PI); ctx.fill();
    if(brightness>.98) {
      ctx.strokeStyle='rgba('+color+',.6)'; ctx.lineWidth=.55;
      ctx.beginPath(); ctx.moveTo(x-4,y); ctx.lineTo(x+4,y); ctx.moveTo(x,y-5); ctx.lineTo(x,y+5); ctx.stroke();
    }
  }
}
new ResizeObserver(paintStars).observe($('stars'));

let places = [], savedPlaces = [], selectedId, selectedRegion = '', collection = 'demo';
let lastAnchor = null, filteredPhotos = [], viewerItems = [], viewerIndex = 0;
let noticeTimer;
let publicRows = new Map(), publicPlaces = [], publicCursor = '', publicError = '';
let publicLoading = false, publicRequest = 0, userChoseCollection = false;
let inFlightUploads = null;
const collectionNames = {demo:'示例相册',personal:'我的相册',public:'公共相册'};
const layers = $('layers-dialog'), library = $('library-dialog'), picker = $('picker-dialog'), lightbox = $('lightbox');
const detail = createPlaceDetail({
  onOpenPhoto(place,index) { openViewer(place.photos.map(photo => ({place,photo})),index); },
  onClose() {
    if (document.activeElement===document.body) $('trip-picker').focus({preventScroll:true});
  }
});
const globe = createGlobe($('globe'), {
  windowFrame: $('orbit-window'), preview: $('place-preview'),
  onSelect: enterPlace,
  onViewChange(point) {
    lastAnchor = point;
    if (detail.isOpen()) detail.setAnchor?.(point);
  }
});
const journey = createJourney({
  getAnchor: () => lastAnchor,
  finishFlight: globe.finishFlight,
  onOpenPhoto(place,index) { openViewer(place.photos.map(photo=>({place,photo})),index); },
  onDetails() { choose(selectedId,{showCard:true}); }
});
const latestFirst = (a,b) => (b.date || '').localeCompare(a.date || '');

function activePlace() {
  return places.find(place => place.id===selectedId);
}
function previousPlace(place) {
  return places[places.indexOf(place)-1];
}
function distanceKm(a,b) {
  const radians = n => n*Math.PI/180;
  const phi = radians(b.lat-a.lat), lambda = radians(b.lon-a.lon);
  const h = Math.sin(phi/2)**2 + Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(lambda/2)**2;
  return Math.round(12742*Math.asin(Math.sqrt(Math.min(1,h))));
}
function renderChart(place) {
  const width=340, height=67, pad=5;
  const stride=places.length===1 ? 0 : (width-pad*2)/(places.length-1);
  const low=places.reduce((min,p)=>Math.min(min,p.lat),90)-6;
  const high=places.reduce((max,p)=>Math.max(max,p.lat),-90)+6;
  const points=places.map((p,i)=>({x:places.length===1 ? width/2 : pad+i*stride,y:9+(high-p.lat)/(high-low)*45}));
  const p=points[places.indexOf(place)];
  const start=points[0],end=points.at(-1);
  let trace='M '+start.x+' '+start.y;
  for(let i=1;i<points.length;i++) {
    const prev=points[i-1],next=points[i],between=(prev.x+next.x)/2;
    trace+=' C '+between+' '+prev.y+' '+between+' '+next.y+' '+next.x+' '+next.y;
  }
  const svg=$('journey-chart');
  svg.innerHTML='<defs><linearGradient id="trace-fill" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#30d9ff" stop-opacity=".23"/><stop offset="1" stop-color="#30d9ff" stop-opacity="0"/></linearGradient><linearGradient id="trace-ink"><stop stop-color="#2996e0"/><stop offset=".23" stop-color="#38c6fc"/><stop offset=".82" stop-color="#66f7ff"/><stop offset="1" stop-color="#61edff"/></linearGradient><filter id="dot-light" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="2.8"/></filter></defs>'+
    '<path d="M0 14H340 M0 36H340 M0 58H340" fill="none" stroke="#6399bb" stroke-dasharray="1 4" opacity=".63"/>'+
    '<path d="'+trace+' L '+end.x+' '+height+' H '+start.x+' Z" fill="url(#trace-fill)"/>'+
    '<path d="'+trace+'" fill="none" stroke="url(#trace-ink)" stroke-width="2"/>'+
    (points.length>20 ? '' : points.map(point=>'<circle cx="'+point.x+'" cy="'+point.y+'" r="2.6" stroke="#52dfff" stroke-width="1.4" fill="#06243b"/>').join(''))+
    '<path d="M'+p.x+' '+p.y+'V63" stroke="#7bbdf2" stroke-opacity=".2"/>'+
    '<circle cx="'+p.x+'" cy="'+p.y+'" r="4.6" fill="#4ceaff" filter="url(#dot-light)"/><circle cx="'+p.x+'" cy="'+p.y+'" r="3.3" stroke="#82faff" stroke-width="1" fill="#fff"/>';
  $('chart-value').innerHTML='<b>'+Math.abs(place.lat).toFixed(1)+'° '+(place.lat<0?'S':'N')+'</b> · '+esc(place.name);
  $('chart-start').textContent=places[0].name;
  $('chart-end').textContent=places.length>1?places.at(-1).name:'';
  svg.setAttribute('aria-label','按行程排列的纬度，当前地点'+place.name+'，纬度'+Number(place.lat).toFixed(1)+'度');
}

function renderStops() {
  const stops = $('stops');
  stops.innerHTML = [...places].reverse().map(place => {
    const cover = place.photos[place.coverIndex ?? 0] || place.photos[0];
    return '<button class="stop" data-id="'+esc(place.id)+'" aria-label="'+esc(place.name)+'，'+place.photos.length+' 张照片">'+
      '<img loading="lazy" decoding="async" src="'+esc(cover.preview || cover.src)+'" alt="">'+
      '<span class="stop-count">'+icon('images')+place.photos.length+'</span>'+
      '<span class="stop-name">'+esc(place.name)+'</span><time>'+esc(dateText(place.date))+'</time></button>';
  }).join('');
  stops.hidden = !places.length;
  $('empty-stops').hidden = Boolean(places.length);
  $('tour').disabled = $('step-back').disabled = $('step-next').disabled = places.length < 2;
}
function markStop(place) {
  const rail = $('stops');
  const old = rail.querySelector('[aria-current]');
  const next = rail.children[places.length - places.indexOf(place) - 1];
  if (!next || old === next) return;
  old?.removeAttribute('aria-current');
  next.setAttribute('aria-current','true');
  const left = next.offsetLeft, right = left + next.offsetWidth;
  if (left < rail.scrollLeft || right > rail.scrollLeft + rail.clientWidth) {
    const smooth = old && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.scrollTo({left:left - (rail.clientWidth-next.offsetWidth)/2, behavior:smooth?'smooth':'instant'});
  }
}
function renderHud() {
  const place=activePlace(), prev=previousPlace(place);
  const from=prev || place, to=prev ? place : (places[1] || place);
  const pair=from.id!==to.id;
  $('leg-heading').textContent=pair ? '当前行程' : '当前地点';
  $('leg-distance').textContent=pair ? distanceKm(from,to).toLocaleString('en-US') : place.photos.length;
  $('leg-unit').textContent=pair ? 'km' : '张';
  $('leg-meta').innerHTML=pair ? '<span>'+esc(from.name)+'</span>'+icon('arrow')+'<span>'+esc(to.name)+'</span>' : esc(join(place.name,dateText(place.date)));
  $('leg-meta').title=pair ? from.name+' → '+to.name+' · 两地直线距离' : place.name;
  const preview = place.photos[0];
  const photo = $('preview-photo');
  if (photo.hasAttribute('src') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    photo.onload=()=>photo.animate([{opacity:.55,transform:'scale(1.04)'},{opacity:1,transform:'scale(1)'}],{duration:360,easing:'ease-out'});
  } else photo.onload=null;
  photo.src=preview.preview || preview.src;
  $('preview-image').setAttribute('aria-label','查看'+place.name+'的照片');
  $('preview-info').setAttribute('aria-label','穿梭到'+place.name);
  $('preview-count').textContent=place.photos.length;
  $('preview-name').textContent=place.name;
  $('preview-country').textContent=place.country;
  $('preview-coords').textContent=Math.abs(place.lat).toFixed(4)+'° '+(place.lat<0?'S':'N')+'  '+Math.abs(place.lon).toFixed(4)+'° '+(place.lon<0?'W':'E');
  $('place-preview').hidden=false;
  renderChart(place);
  markStop(place);
}
function renderCounts() {
  const count=places.reduce((n,p)=>n+p.photos.length,0);
  const countries=new Set(places.map(p=>p.country).filter(Boolean));
  const regions=new Set(places.map(p=>p.region).filter(r=>r && r!=='其他'));
  const entries=[[count,'照片','images'],[places.length,'拍摄地点','pin'],[countries.size,'国家 / 地区','flag'],[regions.size,'大洲','globe']];
  $('stats').innerHTML=entries.map(([value,label,symbol])=>'<div class="stat'+(value>=1000?' is-large':'')+'"><b>'+value.toLocaleString('en-US')+'</b><span>'+icon(symbol)+label+'</span></div>').join('');
  $('library-count').textContent=places.length+' 个地点 · '+count+' 张照片';
  $('collection-name').textContent=collectionNames[collection];
  $('collection-switch').querySelector('[value=personal]').disabled=!savedPlaces.length;
  $('collection-switch').value=collection;
}
function renderPicker() {
  $('picker-places').innerHTML=[...places].reverse().map(p=>
    '<button class="picker-place" data-id="'+esc(p.id)+'" aria-current="'+(p.id===selectedId)+'"><img loading="lazy" decoding="async" src="'+esc(p.photos[0].preview || p.cover || p.photos[0].src)+'" alt=""><strong>'+esc(p.name)+'</strong><small>'+esc(p.country)+' · '+p.photos.length+' 张</small></button>'
  ).join('');
}
function enterPlace(id) {
  const place = places.find(p=>p.id===id);
  if (!place) return;
  stopTour();
  userChoseCollection = true;
  detail.close();
  setSheet(false);
  choose(id,{focus:true, flight:true, duration:700});
  journey.open(place);
}
function choose(id,{focus=false,showCard=false,duration,flight=false}={}) {
  const place=places.find(p=>p.id===id);
  if (!place) return;
  const same=selectedId===place.id;
  selectedId=id;
  globe.select(id,{focus,duration,flight});
  renderHud();
  if(showCard) {
    setSheet(false);
    detail.open(place,previousPlace(place),same ? lastAnchor : null);
  }
}
function refresh(saved,focusId,preserveSelection=false) {
  stopTour();
  savedPlaces=saved;
  libraryIndex=null;
  const list=collection==='public' ? publicPlaces : collection==='personal' ? saved : demoPlaces;
  document.querySelector('.world').dataset.collection=collection;
  const publicLink=document.querySelector('.public-link');
  if(collection==='public') publicLink.setAttribute('aria-current','true');
  else publicLink.removeAttribute('aria-current');
  $('stops-label').textContent=collection==='public'?'拍摄地点':'旅行足迹';
  $('routes-label').textContent=collection==='public'?'按拍摄日期连接地点':'显示旅行连线';
  places=[...list].filter(p=>p.photos?.length).sort((a,b)=>latestFirst(b,a));
  const preferred = focusId || (preserveSelection ? selectedId : '');
  const match=places.find(p=>p.id===preferred);
  const place=match || places.at(-1);
  if (!preserveSelection || place?.id!==selectedId) {
    journey.close();
    detail.close();
  }
  selectedId=place?.id || '';
  globe.setPlaces(places,selectedId,{centerOnSelection:collection!=='demo'});
  document.querySelector('.chart-block').hidden=!place;
  $('trip-picker').disabled=!place;
  renderStops();
  if(place) choose(selectedId,{focus:Boolean(focusId) || (collection==='public' && !match)});
  else {
    $('place-preview').hidden=true;
    $('leg-heading').textContent='公共相册';
    $('leg-distance').textContent='0'; $('leg-unit').textContent='张';
    $('leg-meta').textContent='公开照片';
  }
  renderCounts();
  if(library.open) renderLibrary();
}
let libraryIndex = null;
let paintedPhotos = 0;
let lastTile = null;
const grid = $('photo-grid');
const morePhotos = new IntersectionObserver(entries => {
  if (library.open && entries.some(entry => entry.target === lastTile && entry.isIntersecting)) {
    appendPhotoTiles();
  }
}, {root:library, rootMargin:'300px'});

function appendPhotoTiles() {
  morePhotos.disconnect();
  lastTile = null;
  const end = Math.min(paintedPhotos + 36, filteredPhotos.length);
  let html = '';
  for (let i = paintedPhotos; i < end; i++) {
    const {photo,place} = filteredPhotos[i];
    html += '<button class="photo-tile" data-index="'+i+'"><img loading="lazy" decoding="async" src="'+esc(photo.preview || photo.src)+'" alt=""><strong>'+esc(photo.title || place.name)+'</strong><small>'+esc(join(photo.motion ? '实况' : '',place.name,dateText(photo.date)))+'</small></button>';
  }
  grid.insertAdjacentHTML('beforeend',html);
  paintedPhotos = end;
  if (end < filteredPhotos.length) {
    lastTile = grid.lastElementChild;
    morePhotos.observe(lastTile);
  }
}

function filterPhotos() {
  const term = $('photo-search').value.trim().toLocaleLowerCase();
  filteredPhotos = libraryIndex.filter(({place,searchText}) =>
    (!selectedRegion || place.region === selectedRegion) && searchText.includes(term)
  );
  grid.replaceChildren();
  paintedPhotos = 0;
  appendPhotoTiles();
  $('empty-search').hidden = filteredPhotos.length > 0 || (collection==='public' && !places.length);
}

function renderLibrary() {
  if (!libraryIndex) {
    libraryIndex = places.flatMap(place => place.photos.map(photo => ({
      place, photo,
      searchText: [place.name,place.en,place.country,place.region,photo.title,photo.date].join('\n').toLocaleLowerCase()
    }))).sort((a,b) => latestFirst(a.photo,b.photo));
  }
  const regions = [...new Set(places.map(p=>p.region).filter(Boolean))];
  $('region-filters').innerHTML = ['',...regions].map(region =>
    '<button data-region="'+esc(region)+'" aria-pressed="'+(region===selectedRegion)+'">'+esc(region || '全部地区')+'</button>'
  ).join('');
  filterPhotos();
  renderPublicControls();
}
function renderPublicControls() {
  const active = collection==='public';
  $('public-actions').hidden=!active;
  $('public-more').hidden=!active || !publicCursor;
  $('public-more').disabled=publicLoading;
  $('public-retry').hidden=!publicError;
  $('public-map').disabled=!places.length;
  $('public-state').textContent=publicLoading ? '正在读取公共照片…' :
    publicError || (!publicRows.size ? '公共地图上还没有照片。发布第一张，所有访客都能看到。' :
    publicCursor ? '已加载 '+publicRows.size+' 张公开照片，可继续加载。' : '任何人均可查看公开照片和拍摄地点。');
}
async function loadPublicPage(append=false) {
  if (append && (!publicCursor || publicLoading)) return;
  const request=++publicRequest;
  const uploads = new Map();
  inFlightUploads = uploads;
  const rows = append ? new Map(publicRows) : new Map();
  let cursor = append ? publicCursor : '';
  let received = false;
  let displayed = false;
  publicLoading=true; publicError=''; renderPublicControls();

  function updateMap() {
    // Uploads can finish while this snapshot is in flight. Keep their markers
    // even if the snapshot was taken before the server committed that batch.
    publicRows = new Map([...rows, ...uploads]);
    publicPlaces = groupPublicPlaces(publicRows.values());
    publicCursor = cursor;
    if (!userChoseCollection && publicRows.size && !detail.isOpen() && !document.querySelector('dialog:modal')) {
      collection='public';
    }
    if (collection!=='public') return;
    const previousTiles = library.open ? paintedPhotos : 0;
    const scroll = library.scrollTop;
    refresh(savedPlaces, undefined, true);
    while (paintedPhotos<Math.min(previousTiles,filteredPhotos.length)) appendPhotoTiles();
    if (library.open) library.scrollTop=scroll;
  }
  try {
    // Paint the first page promptly, then complete the map using metadata only.
    // A batch can span API pages; do not require a gallery click to see its pins.
    do {
      const result=await fetchPublicPhotos(cursor);
      if(request!==publicRequest) return;
      for (const photo of result.photos) rows.set(photo.id,photo);
      cursor=result.nextCursor;
      received=true;
      displayed=!cursor || !publicRows.size;
      if (displayed) updateMap();
    } while(cursor);
  } catch {
    if(request!==publicRequest) return;
    if(received && !displayed) updateMap();
    publicError='公共相册暂时无法完整读取，请重试。';
  } finally {
    if(request===publicRequest) {
      inFlightUploads=null;
      publicLoading=false;
      renderPublicControls();
    }
  }
}

function switchCollection(next,focusId) {
  userChoseCollection=true;
  collection=next;
  selectedRegion=''; $('photo-search').value='';
  refresh(savedPlaces, focusId);
  if(collection==='demo') globe.reset();
}
function showPublicLibrary() {
  const entering=collection!=='public' || !library.open;
  if(collection!=='public') switchCollection('public');
  showLibrary();
  if(entering) void loadPublicPage();
}
const liveVideo = $('live-video');
const liveButton = $('play-live');
function stopLive() {
  liveButton.textContent = '▶ 播放实况';
  if (!liveVideo.hidden || liveVideo.hasAttribute('src')) {
    liveVideo.pause();
    liveVideo.removeAttribute('src');
    liveVideo.load();
  }
  liveVideo.hidden = true;
  $('lightbox-img').hidden = false;
}
liveButton.onclick = async () => {
  const photo = viewerItems[viewerIndex]?.photo;
  if (!photo?.motion) return;
  if (!liveVideo.hidden) { stopLive(); return; }
  liveVideo.poster = photo.display || photo.src;
  liveVideo.src = photo.motion;
  liveVideo.hidden = false;
  $('lightbox-img').hidden = true;
  liveButton.textContent = '查看静态照片';
  try { await liveVideo.play(); }
  catch (error) {
    if (viewerItems[viewerIndex]?.photo !== photo || liveVideo.hidden || error.name === 'AbortError') return;
    stopLive(); showNotice('无法播放实况。可以下载实况原视频查看。');
  }
};
liveVideo.onended = stopLive;
liveVideo.onerror = () => {
  if (liveVideo.hidden || !liveVideo.hasAttribute('src')) return;
  stopLive(); showNotice('视频读取失败，请重试或下载实况原视频。');
};
function displayPhoto(index) {
  viewerIndex=(index+viewerItems.length)%viewerItems.length;
  const {place,photo}=viewerItems[viewerIndex];
  $('public-photo-tools').hidden=collection!=='public';
  if(collection==='public') $('download-public-photo').href=photo.src;
  else $('download-public-photo').removeAttribute('href');
  stopLive();
  liveButton.hidden = !photo.motion;
  const movieLink = $('download-motion');
  movieLink.hidden = !photo.motionOriginal;
  if (photo.motionOriginal) movieLink.href = photo.motionOriginal;
  else movieLink.removeAttribute('href');
  $('lightbox-img').src=photo.display || photo.src;
  $('lightbox-img').alt=photo.title || place.name;
  $('lightbox-title').textContent=photo.title || place.name;
  $('lightbox-place').textContent=join(place.name,place.country);
  $('lightbox-date').textContent=dateText(photo.date);
  $('lightbox-index').textContent=(viewerIndex+1)+' / '+viewerItems.length;
  $('photo-prev').disabled=$('photo-next').disabled=viewerItems.length<2;
}
function openViewer(items,index=0) {
  if(!items.length) return;
  viewerItems=items;
  displayPhoto(index);
  if(!lightbox.open) lightbox.showModal();
}
function showNotice(message) {
  clearTimeout(noticeTimer);
  $('notice').textContent=message; $('notice').hidden=false;
  noticeTimer=setTimeout(()=>$('notice').hidden=true,4000);
}
function showLibrary() {
  stopTour();
  journey.close();
  if(picker.open) picker.close();
  if(layers.open) layers.close();
  detail.close();
  setSheet(false);
  renderLibrary();
  if(!library.open) library.showModal();
}
function setSheet(open) {
  $('overview').classList.toggle('is-open',open);
  $('sheet-toggle').setAttribute('aria-expanded',String(open));
}
$('sheet-toggle').onclick=()=>setSheet(!$('overview').classList.contains('is-open'));
function closeOutsideSheet(event) {
  if ($('overview').classList.contains('is-open') && !event.target.closest('#overview,#sheet-toggle')) setSheet(false);
}
document.addEventListener('pointerdown',closeOutsideSheet);
document.addEventListener('focusin',closeOutsideSheet);
$('stops').addEventListener('focusin',event=>{
  if (event.target.matches('.stop:focus-visible')) {
    event.target.scrollIntoView({block:'nearest',inline:'center'});
  }
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape') setSheet(false);
});
$('trip-picker').onclick=()=>{
  detail.close();
  renderPicker();
  picker.showModal();
  picker.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'});
};
$('picker-places').onclick=e=>{
  const button=e.target.closest('[data-id]');
  if(button) { picker.close(); enterPlace(button.dataset.id); }
};
const tour = $('tour');
const tourInterval = 6000;
let tourTimer = null;
function setTour(playing) {
  clearInterval(tourTimer);
  tourTimer = null;
  tour.setAttribute('aria-pressed',String(playing));
  tour.title = playing ? '暂停巡游' : '自动巡游';
  tour.setAttribute('aria-label',tour.title);
  tour.innerHTML = icon(playing?'pause':'play')+'<span>'+tour.title+'</span>';
  if (!playing) return;
  userChoseCollection = true;
  detail.close();
  setSheet(false);
  const advance=()=>{
    const next=places[(places.indexOf(activePlace())-1+places.length)%places.length];
    choose(next.id,{focus:true,duration:1750});
  };
  advance();
  tourTimer=setInterval(advance,tourInterval);
}
tour.onclick=()=>setTour(!tourTimer);
function stopTour() {
  if (tourTimer) setTour(false);
}
document.querySelector('.world').style.setProperty('--tour-interval',tourInterval+'ms');
for (const event of ['pointerdown','click','wheel','keydown']) {
  document.addEventListener(event,e=>{
    if (!tourTimer) return;
    if (e.key==='Escape' || (!e.target.closest?.('#tour') && e.key!=='Tab')) stopTour();
  },{capture:true,passive:true});
}
document.addEventListener('visibilitychange',()=>{ if (document.hidden) stopTour(); });
function visit(id) {
  userChoseCollection=true;
  detail.close();
  choose(id,{focus:true});
}
$('stops').onclick=e=>{
  const button=e.target.closest('[data-id]');
  if (button) enterPlace(button.dataset.id);
};
function step(offset) {
  if(places.length) visit(places[(places.indexOf(activePlace()) + offset + places.length) % places.length].id);
}
$('step-back').onclick=()=>step(1);
$('step-next').onclick=()=>step(-1);
$('preview-image').onclick=()=>{
  const place=activePlace();
  if(place) openViewer(place.photos.map(photo=>({place,photo})));
};
$('preview-info').onclick=()=>enterPlace(selectedId);
$('show-demo').onclick=()=>switchCollection('demo');
$('zoom-in').onclick=()=>globe.zoomBy(1.18);
$('zoom-out').onclick=()=>globe.zoomBy(1/1.18);
$('reset-view').onclick=()=>{ detail.close(); globe.reset(); };
$('map-view').onclick=$('reset-view').onclick;
$('layers').onclick=()=>{ detail.close(); layers.showModal(); };
$('routes-toggle').onchange=e=>globe.setRoutes(e.target.checked);
$('transport-toggle').onchange=e=>globe.setTransport(e.target.checked);
$('labels-toggle').onchange=e=>$('globe').classList.toggle('no-labels',!e.target.checked);
$('orbits-toggle').onchange=e=>$('globe').classList.toggle('no-orbits',!e.target.checked);
$('fullscreen').hidden=!document.fullscreenEnabled;
$('fullscreen').onclick=async()=>{
  try {
    if(document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { showNotice('此浏览器无法切换全屏'); }
};
document.addEventListener('fullscreenchange',()=>{
  const full=Boolean(document.fullscreenElement);
  const title=full?'退出全屏':'全屏';
  $('fullscreen').title=title;
  $('fullscreen').setAttribute('aria-label',title);
  $('fullscreen').innerHTML=icon(full?'shrink':'expand');
});
document.querySelectorAll('[data-library]').forEach(button=>button.onclick=()=>{
  showLibrary();
  if(location.hash!=='#photos') location.hash='photos';
});
window.addEventListener('hashchange',()=>{
  if(location.hash==='#public') {
    showPublicLibrary();
  } else if(location.hash==='#photos') {
    if(!library.open) showLibrary();
  } else if(library.open) library.close();
});
library.addEventListener('close',()=>{
  if (library.open) return;
  morePhotos.disconnect();
  lastTile = null;
  grid.replaceChildren();
  if(['#photos','#public'].includes(location.hash)) history.replaceState(null,'',location.pathname+location.search+'#map');
});
$('collection-switch').onchange=e=>{
  const next=e.target.value;
  switchCollection(next,next==='personal'?savedPlaces[0]?.id:null);
  history.replaceState(null,'',next==='public'?'#public':'#photos');
  if(next==='public') void loadPublicPage();
};
document.querySelector('.public-link').addEventListener('click', e=>{
  if(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  if(location.hash!=='#public') location.hash='public';
  else showPublicLibrary();
});
$('public-retry').onclick=()=>loadPublicPage();
$('public-more').onclick=()=>loadPublicPage(true);
$('public-map').onclick=()=>{ library.close(); if(places.length) choose(selectedId,{focus:true}); };
function showUploadedPhotos(photos) {
  if (!photos.length) return;
  for (const photo of photos) {
    publicRows.set(photo.id, photo);
    if (inFlightUploads) inFlightUploads.set(photo.id, photo);
  }
  publicPlaces = groupPublicPlaces(publicRows.values());
  const lastId = photos.at(-1).id;
  const target = publicPlaces.find(place => place.photos.some(photo => photo.id === lastId));
  if (library.open) library.close();
  setSheet(false);
  switchCollection('public', target?.id);
  showNotice('已将 ' + photos.length + ' 张照片标在公共地图上');
}

async function openUploader() {
  let openImport;
  try {
    ({openImport} = await import('./importer.js'));
  } catch {
    showNotice('上传工具加载失败，请重试');
    return;
  }
  const catalog = new Map();
  for (const place of [...demoPlaces, ...publicPlaces]) {
    const key = JSON.stringify([place.name, place.country, place.lat, place.lon]);
    catalog.set(key, place);
  }
  openImport({places:[...catalog.values()], onPublish:publishPhoto, onPublished:showUploadedPhotos});
}
document.querySelectorAll('[data-upload]').forEach(button => button.onclick=openUploader);
$('region-filters').onclick=e=>{
  const btn=e.target.closest('[data-region]');
  if(btn) { selectedRegion=btn.dataset.region; renderLibrary(); }
};
$('photo-search').oninput=filterPhotos;
$('clear-search').onclick=()=>{ selectedRegion=''; $('photo-search').value=''; renderLibrary(); };
$('photo-grid').onclick=e=>{
  const tile=e.target.closest('[data-index]');
  if(tile) openViewer(filteredPhotos,Number(tile.dataset.index));
};
$('locate-photo').onclick=()=>{
  const entry=viewerItems[viewerIndex];
  if(!entry || collection!=='public') return;
  lightbox.close();
  journey.close();
  if(library.open) library.close();
  choose(entry.place.id,{focus:true,showCard:true});
};
$('photo-prev').onclick=()=>displayPhoto(viewerIndex-1);
$('photo-next').onclick=()=>displayPhoto(viewerIndex+1);
lightbox.onkeydown=e=>{
  if (e.target === liveVideo) return;
  if(e.key==='ArrowLeft'||e.key==='ArrowRight') {
    e.preventDefault(); displayPhoto(viewerIndex+(e.key==='ArrowLeft'?-1:1));
  }
};
let touchStart=null;
const stage=document.querySelector('.lightbox-stage');
stage.ontouchstart=e=>{ touchStart=e.touches.length===1?e.touches[0].clientX:null; };
stage.ontouchend=e=>{
  if(touchStart!==null && liveVideo.hidden) {
    const dx=e.changedTouches[0].clientX-touchStart;
    if(Math.abs(dx)>55) displayPhoto(viewerIndex+(dx<0?1:-1));
  }
  touchStart=null;
};
lightbox.onclose=()=>{
  if (!lightbox.open) { stopLive(); $('lightbox-img').removeAttribute('src'); }
};
document.querySelectorAll('[data-dismiss]').forEach(btn=>btn.onclick=()=>btn.closest('dialog').close());
for(const dialog of [picker,layers,library,lightbox]) dialog.addEventListener('click',e=>{
  if(e.target!==dialog) return;
  const r=dialog.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) dialog.close();
});

refresh([]);
document.querySelector('.world').setAttribute('aria-busy','false');
if(location.hash==='#public') showPublicLibrary();
else if(location.hash==='#photos') showLibrary();
// Historical albums remain available in the collection picker, independent of the public map.
loadSavedPlaces().then(saved => {
  savedPlaces=saved;
  renderCounts();
}).catch(()=>showNotice('无法读取历史本机相册'));

if (location.hash!=='#public') void loadPublicPage();
