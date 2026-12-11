import { createGlobe } from './globe.js';
import { createPlaceDetail } from './detail.js';
import { demoPlaces } from './demo.js';
import { loadSavedPlaces } from './photo-store.js';
import { fetchPublicPhotos, groupPublicPlaces, publishPhoto } from './public-album.js';

const $ = id => document.getElementById(id);
const icons = {
  plus: 'M5 12h14m-7-7v14', minus:'M5 12h14',
  reset:'M4 10a8 8 0 1 1 1.8 7.3M4 5v5h5',
  arrow:'M4 12h15m-6-6 6 6-6 6', chevron:'m6 9 6 6 6-6',
  'chevron-left':'m15 5-7 7 7 7','chevron-right':'m9 5 7 7-7 7',
  x:'m6 6 12 12M18 6 6 18', search:'M20.5 20.5 16 16m2-5.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
  images:'M7 4h13v13H7zM3 8v13h13M8 15l4-5 3 3 2-2 3 4',
  pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0zm-5.5 0a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0'
};
const icon = name => '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateText = date => (date || '').slice(0,10).replaceAll('-','.');
const join = (...items) => items.filter(Boolean).join(' · ');
const countryCodes = new Map([['日本','JP'],['冰岛','IS'],['瑞士','CH'],['法国','FR'],['意大利','IT'],['美国','US'],['中国','CN']]);
document.querySelectorAll('[data-icon]').forEach(el => el.outerHTML = icon(el.dataset.icon));

function paintStars() {
  const canvas = $('stars');
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1,2);
  canvas.width = Math.round(width*dpr); canvas.height = Math.round(height*dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr,dpr);
  let seed = 6031;
  const random = () => (seed = seed*16807 % 2147483647) / 2147483647;
  for (let i=0; i<Math.round(width*height/1800); i++) {
    const x=random()*width, y=random()*height, brightness=random()**2;
    const color = random()>.76 ? '85,167,252' : '218,230,246';
    const r = .24+brightness*.83;
    if (brightness>.76) {
      const glow=ctx.createRadialGradient(x,y,0,x,y,r*4);
      glow.addColorStop(0,'rgba('+color+',.34)'); glow.addColorStop(1,'rgba('+color+',0)');
      ctx.fillStyle=glow; ctx.fillRect(x-r*4,y-r*4,r*8,r*8);
    }
    ctx.fillStyle='rgba('+color+','+(.17+.76*brightness)+')';
    ctx.beginPath(); ctx.arc(x,y,r,0,2*Math.PI); ctx.fill();
    if(brightness>.988) {
      ctx.strokeStyle='rgba('+color+',.38)'; ctx.lineWidth=.45;
      ctx.beginPath(); ctx.moveTo(x-2.7,y); ctx.lineTo(x+2.7,y); ctx.moveTo(x,y-3.3); ctx.lineTo(x,y+3.3); ctx.stroke();
    }
  }
}
new ResizeObserver(paintStars).observe($('stars'));

let places = [], savedPlaces = [], selectedId, selectedRegion = '', collection = 'demo';
let stopsExpanded = false, lastAnchor = null, filteredPhotos = [], viewerItems = [], viewerIndex = 0;
let noticeTimer;
let publicRows = new Map(), publicPlaces = [], publicCursor = '', publicError = '';
let publicLoading = false, publicRequest = 0, userChoseCollection = false;
let inFlightUploads = null;
const collectionNames = {demo:'示例相册',personal:'我的相册',public:'公共相册'};
const library = $('library-dialog'), picker = $('picker-dialog'), lightbox = $('lightbox');
const detail = createPlaceDetail({
  onOpenPhoto(place,index) { openViewer(place.photos.map(photo => ({place,photo})),index); },
  onClose() {
    if (document.activeElement===document.body) $('trip-picker').focus({preventScroll:true});
  }
});
const globe = createGlobe($('globe'), {
  onSelect(id) { choose(id,{showCard:true}); },
  onViewChange(point) {
    lastAnchor = point;
    if (detail.isOpen()) detail.setAnchor?.(point);
  }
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
function endpoint(place) {
  const code = countryCodes.get(place.country);
  return '<span class="endpoint">'+(code?'<b>'+code+'</b>':'')+'<span class="loc">'+esc(place.name)+'</span></span>';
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
  svg.innerHTML='<defs><linearGradient id="trace-fill" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#399dff" stop-opacity=".23"/><stop offset="1" stop-color="#399dff" stop-opacity="0"/></linearGradient><linearGradient id="trace-ink"><stop stop-color="#393e4b"/><stop offset=".23" stop-color="#438cc6"/><stop offset=".82" stop-color="#62bfff"/><stop offset="1" stop-color="#405067"/></linearGradient><filter id="dot-light" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="2.8"/></filter></defs>'+
    '<path d="M0 14H340 M0 36H340 M0 58H340" fill="none" stroke="#39404f" stroke-dasharray="1 4" opacity=".63"/>'+
    '<path d="'+trace+' L '+end.x+' '+height+' H '+start.x+' Z" fill="url(#trace-fill)"/>'+
    '<path d="'+trace+'" fill="none" stroke="url(#trace-ink)" stroke-width="1.45"/>'+
    '<path d="M'+p.x+' '+p.y+'V63" stroke="#7bbdf2" stroke-opacity=".2"/>'+
    '<circle cx="'+p.x+'" cy="'+p.y+'" r="4.6" fill="#59baff" filter="url(#dot-light)"/><circle cx="'+p.x+'" cy="'+p.y+'" r="2.4" stroke="#87d4ff" stroke-width="1" fill="#fff"/>';
  $('chart-value').innerHTML='<b>'+Math.abs(place.lat).toFixed(1)+'° '+(place.lat<0?'S':'N')+'</b> · '+esc(place.name);
  $('chart-start').textContent=places[0].name;
  $('chart-end').textContent=places.length>1?places.at(-1).name:'';
  svg.setAttribute('aria-label','按行程排列的纬度，当前地点'+place.name+'，纬度'+Number(place.lat).toFixed(1)+'度');
}

function renderStops(place) {
  const toggle=$('itinerary-toggle');
  toggle.setAttribute('aria-expanded',String(stopsExpanded));
  $('stop-count').textContent=places.length;
  const shown=stopsExpanded ? [...places].reverse() : [place];
  $('stops').innerHTML=shown.map(p=>
    '<button class="stop" data-id="'+esc(p.id)+'" aria-label="查看'+esc(p.name)+'的地点相册"><span class="dot"></span><span class="stop-name">'+esc(p.name)+'</span><span class="stop-meta">'+p.photos.length+' 张</span>'+icon('images')+'</button>'
  ).join('');
}
function renderHud() {
  const place=activePlace(), prev=previousPlace(place);
  const from=prev || place, to=prev ? place : (places[1] || place);
  const pair=from.id!==to.id;
  $('trip-picker').innerHTML=(pair?endpoint(from)+icon('arrow'):'')+endpoint(to);
  $('leg-distance').textContent=pair ? distanceKm(from,to).toLocaleString('en-US') : place.photos.length;
  $('leg-unit').textContent=pair ? 'km' : '张';
  $('leg-meta').textContent=pair ? from.name+' → '+to.name+' · 两地直线距离' : join(place.name,dateText(place.date));
  $('mobile-route').textContent=pair ? from.name+' → '+to.name : place.name;
  $('mobile-status').textContent=join(pair ? distanceKm(from,to).toLocaleString('en-US')+' km' : '', place.photos.length+' 张照片',dateText(place.date));
  renderChart(place);
  renderStops(place);
}
function renderCounts() {
  const count=places.reduce((n,p)=>n+p.photos.length,0);
  const countries=new Set(places.map(p=>p.country).filter(Boolean));
  const regions=new Set(places.map(p=>p.region).filter(r=>r && r!=='其他'));
  const entries=[[count,'照片'],[places.length,'拍摄地点'],[countries.size,'国家 / 地区'],[regions.size,'大洲']];
  $('stats').innerHTML=entries.map(([value,label])=>'<div class="stat"><b>'+value.toLocaleString('en-US')+'</b><span>'+label+'</span></div>').join('');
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
function choose(id,{focus=false,showCard=false}={}) {
  const place=places.find(p=>p.id===id);
  if (!place) return;
  const same=selectedId===place.id;
  selectedId=id;
  globe.select(id,{focus});
  renderHud();
  if(showCard) {
    setSheet(false);
    detail.open(place,previousPlace(place),same ? lastAnchor : null);
  }
}
function refresh(saved,focusId,preserveSelection=false) {
  savedPlaces=saved;
  libraryIndex=null;
  const list=collection==='public' ? publicPlaces : collection==='personal' ? saved : demoPlaces;
  document.querySelector('.world').dataset.collection=collection;
  const publicLink=document.querySelector('.public-link');
  if(collection==='public') publicLink.setAttribute('aria-current','true');
  else publicLink.removeAttribute('aria-current');
  $('stops-label').textContent=collection==='public'?'拍摄地点':'行程节点';
  $('routes-label').textContent=collection==='public'?'按拍摄日期连接地点':'显示旅行连线';
  places=[...list].filter(p=>p.photos?.length).sort((a,b)=>latestFirst(b,a));
  const preferred = focusId || (preserveSelection ? selectedId : '');
  const place=places.find(p=>p.id===preferred) || places.at(-1);
  if (!preserveSelection || place?.id!==selectedId) detail.close();
  selectedId=place?.id || '';
  globe.setPlaces(places,selectedId);
  document.querySelector('.chart-block').hidden=!place;
  $('trip-picker').disabled=!place;
  $('itinerary-toggle').disabled=!place;
  if(place) choose(selectedId,{focus:Boolean(focusId)});
  else {
    $('trip-picker').textContent=collectionNames[collection];
    $('leg-distance').textContent='0'; $('leg-unit').textContent='张';
    $('leg-meta').textContent='公共照片'; $('mobile-route').textContent='公共相册';
    $('mobile-status').textContent='0 张照片'; $('stop-count').textContent='0';
    $('stops').replaceChildren();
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
    if (!userChoseCollection && publicRows.size && !detail.isOpen() && !picker.open && !lightbox.open) {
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
  if(collection==='demo') globe.reset();
  refresh(savedPlaces, focusId);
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
  if(picker.open) picker.close();
  detail.close();
  setSheet(false);
  renderLibrary();
  if(!library.open) library.showModal();
}
function setSheet(open) {
  $('docks').classList.toggle('is-open',open);
  $('sheet-toggle').setAttribute('aria-expanded',String(open));
  $('sheet-toggle').setAttribute('aria-label',open?'收起旅行信息':'展开旅行信息');
}
new ResizeObserver(()=>document.documentElement.style.setProperty('--sheet-h',$('docks').offsetHeight+'px')).observe($('docks'));
$('sheet-toggle').onclick=()=>setSheet(!$('docks').classList.contains('is-open'));
document.querySelectorAll('.mobile-tabs [data-tab]').forEach(button=>button.onclick=()=>{
  $('docks').dataset.tab=button.dataset.tab;
  document.querySelectorAll('.mobile-tabs [data-tab]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab===button)));
});
$('trip-picker').onclick=()=>{
  detail.close();
  renderPicker();
  picker.showModal();
};
$('picker-places').onclick=e=>{
  const button=e.target.closest('[data-id]');
  if(button) { picker.close(); choose(button.dataset.id,{focus:true,showCard:true}); }
};
$('itinerary-toggle').onclick=()=>{ stopsExpanded=!stopsExpanded; renderStops(activePlace()); };
$('stops').onclick=e=>{ const button=e.target.closest('[data-id]'); if(button) choose(button.dataset.id,{focus:true,showCard:true}); };
$('zoom-in').onclick=()=>globe.zoomBy(1.18);
$('zoom-out').onclick=()=>globe.zoomBy(1/1.18);
$('reset-view').onclick=()=>{ detail.close(); globe.reset(); };
$('routes-toggle').onchange=e=>globe.setRoutes(e.target.checked);
$('transport-toggle').onchange=e=>globe.setTransport(e.target.checked);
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
for(const dialog of [picker,library,lightbox]) dialog.addEventListener('click',e=>{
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
