import { createLens } from './spacetime.js';
import { createFallback } from './journey-fallback.js';

const $ = id => document.getElementById(id);
const pad = value => String(value).padStart(2,'0');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const duration = 2850;

function progress(ms, from, to) {
  return Math.max(0, Math.min(1, (ms - from) / (to - from)));
}

function ease(ms, from, to) {
  const t = progress(ms, from, to);
  return t * t * (3 - 2 * t);
}

export function createJourney({getAnchor, finishFlight, onOpenPhoto, onDetails}) {
  const dialog = $('journey');
  const globe = $('globe');
  const film = $('journey-film');
  const photoLayer = $('journey-photo');
  let canvas = $('journey-tunnel'), renderer;
  const clock = dialog.querySelector('.journey-clock');
  const thumbs = $('journey-thumbs');
  const skip = $('journey-skip');
  const back = $('journey-back');
  let place, index, frame, request, swipe;

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    finishFlight();
    dialog.classList.remove('in-transit');
    film.disabled = false;
    film.style.removeProperty('opacity');
    photoLayer.style.removeProperty('transform');
    globe.style.removeProperty('--flight-transform');
    renderer?.clear();
    canvas.width = canvas.height = 0;
  }

  function arrive() {
    const refocus = document.activeElement === skip;
    stop();
    if (refocus) back.focus({preventScroll:true});
  }

  function close() {
    if (!dialog.open) return;
    stop();
    dialog.close();
    film.setAttribute('aria-pressed','false');
    place = request = swipe = null;
    photoLayer.replaceChildren();
    thumbs.replaceChildren();
  }

  function fallback() {
    const fresh = canvas.cloneNode();
    canvas.replaceWith(fresh);
    canvas = fresh;
    renderer = createFallback(canvas);
  }

  function fly(date) {
    if (reduced.matches || document.hidden) return arrive();
    if (!renderer) {
      try { renderer = createLens(canvas); } catch { /* Continue in 2D. */ }
      if (!renderer) fallback();
      else canvas.addEventListener('webglcontextlost',fallback,{once:true});
    }
    $('journey-date').textContent = date.replaceAll('-','.');
    const start = performance.now();
    let disc, acquired;
    film.disabled = true;
    function draw(time) {
      const ms = Math.max(0,time-start);
      if (ms >= duration) return arrive();
      const w = dialog.clientWidth, h = dialog.clientHeight;
      const dpr = Math.min(devicePixelRatio, 2, Math.sqrt(1250000/(w*h)));
      if (!disc || canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
        disc = globe.querySelector('.atlas-globe-surface').getBoundingClientRect();
        canvas.width = Math.round(w*dpr);
        canvas.height = Math.round(h*dpr);
      }
      const point = getAnchor();
      if (point?.visible && acquired === undefined) acquired = ms;
      // The receding globe and the lens use the same center and silhouette.
      // After the eclipse the camera moves along the bright side of the disk.
      const unit = Math.min(w,h);
      const startRadius = Math.max(1,disc.width/2);
      const cx = disc.left + startRadius, cy = disc.top + startRadius;
      const pull = ease(ms,230,1020);
      const x = cx + (w/2-cx)*pull;
      const y = cy + (h/2-cy-unit*.025)*pull;
      const r = startRadius*(1-pull) + unit*(.172*pull + .088*ease(ms,940,1760)
        + 1.74*ease(ms,1430,2490)**3);
      if (ms < 1100) {
        globe.style.setProperty('--flight-transform','translate('+(x-cx)+'px,'+(y-cy)+'px) scale('+r/startRadius+')');
      }
      const px = point?.visible ? x+(point.x-cx)*r/startRadius : -2*w;
      const py = point?.visible ? y+(point.y-cy)*r/startRadius : -2*h;
      const scale = 1 + .045*(1-ease(ms,1870,duration));
      const appear = Math.min(acquired ?? 400,400);
      canvas.style.opacity = ease(ms,appear,appear+170);
      renderer.draw({ms,x,y,w,h,scale,r,px,py});
      photoLayer.style.transform = 'scale('+scale+')';
      film.style.opacity = ease(ms,1200,1700);
      clock.style.opacity = ease(ms,590,1010)*(1-ease(ms,1620,2000));
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
  }

  function renderThumbs() {
    const count = place.photos.length;
    $('journey-strip').hidden = count===1;
    if (count===1) return;
    $('journey-count').textContent = pad(index+1)+' / '+pad(count);
    const first = Math.max(0,Math.min(index-1,count-3));
    const focused = thumbs.contains(document.activeElement);
    const buttons = place.photos.slice(first,first+3).map((photo,i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', '第'+(first+i+1)+'张 · '+(photo.title || place.name));
      if (index === first+i) button.setAttribute('aria-current','true');
      const img = new Image();
      img.src = photo.preview || photo.display || photo.src;
      img.alt = '';
      button.append(img);
      button.onclick = () => show(first+i);
      return button;
    });
    thumbs.replaceChildren(...buttons);
    if (focused) buttons[index-first].focus({preventScroll:true});
  }

  function show(next) {
    index = (next + place.photos.length) % place.photos.length;
    const photo = place.photos[index];
    const date = (photo.date || '').slice(0,10);
    const title = photo.title !== place.name ? photo.title : '';
    $('journey-caption').textContent = [date.replaceAll('-','.'),title].filter(Boolean).join('　·　');
    renderThumbs();

    // Render the cached thumbnail as soon as possible, then replace it with
    // the decoded display file. Ignore completions from another visit or slide.
    const status = $('journey-status');
    request = new Image();
    const full = request;
    full.alt = photo.title || place.name;
    full.src = photo.display || photo.src;
    const preview = photo.preview && photo.preview !== full.getAttribute('src') ? new Image() : null;
    if (preview) {
      preview.alt = full.alt;
      preview.src = photo.preview;
    }
    let remaining = preview ? 2 : 1;
    let loaded = false;
    status.textContent = photoLayer.childElementCount ? '' : '正在读取照片…';
    function reveal(img) {
      if (request !== full || (loaded && img !== full)) return;
      img.style.objectPosition = photo.position || 'center';
      if (frame) {
        try { renderer.setPhoto(img); } catch { fallback(); }
      }
      if (!loaded && photoLayer.childElementCount && !reduced.matches) {
        const old = photoLayer.lastElementChild;
        photoLayer.replaceChildren(old,img);
        const fade = img.animate([{opacity:0},{opacity:1}],{duration:330,easing:'ease-out'});
        fade.onfinish = () => old.remove();
      } else photoLayer.replaceChildren(img);
      loaded = true;
      status.textContent = '';
    }
    function failed() {
      if (!--remaining && request === full && !loaded) {
        photoLayer.replaceChildren();
        status.textContent = '照片暂时无法显示';
      }
    }
    if (preview) preview.decode().then(()=>reveal(preview),failed);
    full.decode().then(()=>reveal(full),failed);
    return date;
  }

  function open(destination) {
    place = destination;
    $('journey-target').textContent = place.name;
    const axis = (v,pos,neg) => Math.abs(v).toFixed(4)+'°'+(v<0?neg:pos);
    $('journey-coords').textContent = axis(place.lat,'N','S')+'  '+axis(place.lon,'E','W');
    const suffix = document.createElement('span');
    suffix.textContent = [place.country,place.en].filter(Boolean).join('  /  ');
    $('journey-name').replaceChildren(place.name,suffix);
    const date = show(place.photos[place.coverIndex] ? place.coverIndex : 0);
    clock.style.opacity = 0;
    dialog.classList.toggle('in-transit',!reduced.matches);
    dialog.showModal();
    fly(date);
  }

  back.onclick = close;
  skip.onclick = arrive;
  film.onclick = () => film.setAttribute('aria-pressed',String(film.getAttribute('aria-pressed')!=='true'));
  $('journey-view').onclick = () => onOpenPhoto(place,index);
  $('journey-details').onclick = () => { close(); onDetails(); };
  $('journey-prev').onclick = () => show(index-1);
  $('journey-next').onclick = () => show(index+1);
  dialog.oncancel = e => { e.preventDefault(); close(); };
  dialog.onkeydown = e => {
    if (frame && e.code === 'Space') {
      e.preventDefault();
      arrive();
    } else if (!frame && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      if (place.photos.length>1) show(index+(e.key==='ArrowRight' ? 1 : -1));
    }
  };
  film.ontouchstart = e => { swipe = e.touches.length===1 ? e.touches[0] : null; };
  film.ontouchend = e => {
    if (!swipe || frame || place.photos.length<2) return;
    const dx = e.changedTouches[0].clientX-swipe.clientX;
    const dy = e.changedTouches[0].clientY-swipe.clientY;
    if (Math.abs(dx)>48 && Math.abs(dx)>Math.abs(dy)) {
      if (e.cancelable) e.preventDefault();
      show(index+(dx<0?1:-1));
    }
    swipe = null;
  };
  reduced.addEventListener('change', () => { if (frame && reduced.matches) arrive(); });
  document.addEventListener('visibilitychange', () => { if (frame && document.hidden) arrive(); });
  return {open,close};
}
