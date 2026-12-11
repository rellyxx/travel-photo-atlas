// Shared public album. D1 decides what is visible. R2 has no public bucket endpoint.
const MiB = 1024 * 1024;
const MAX_FILE = 10 * MiB;
const MAX_THUMB = 256 * 1024;
const MAX_BODY = MAX_FILE + MAX_THUMB + 64 * 1024;
const PAGE_SIZE = 48;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PUBLIC_COLUMNS = 'seq,id,title,taken,place_name,country,region,lat,lon,has_thumb';
const json = (body, status = 200, headers = {}) => Response.json(body, {
  status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }
});
class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function field(form, name, max, required = false) {
  const raw = form.get(name) ?? '';
  if (typeof raw !== 'string') throw new Problem(400, '文字字段格式有误');
  const value = raw.trim();
  if (value.length > max || (required && !value) || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Problem(400, '请检查地点、日期和照片标题');
  }
  return value;
}
function coordinate(form, key, limit) {
  const raw = field(form, key, 32, true);
  const value = Number(raw);
  if (!Number.isFinite(value) || Math.abs(value) > limit) throw new Problem(400, '请输入有效的经纬度');
  return value;
}
async function readForm(request) {
  if (!/^multipart\/form-data\s*;/i.test(request.headers.get('content-type') || '')) {
    throw new Problem(415, '请使用照片投稿表单');
  }
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new Problem(413, '照片文件过大');
  if (!request.body) throw new Problem(400, '没有收到照片');
  let bytes = 0;
  const capped = request.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > MAX_BODY) throw new Error('payload limit');
      controller.enqueue(chunk);
    }
  }));
  try {
    return await new Response(capped, {headers: {'content-type': request.headers.get('content-type')}}).formData();
  } catch {
    throw new Problem(bytes > MAX_BODY ? 413 : 400, bytes > MAX_BODY ? '照片文件过大' : '无法读取照片表单');
  }
}
const tag = (bytes, i) => String.fromCharCode(...bytes.subarray(i, i+4));
function imageHeader(b) {
  const n = b.length;
  if (n < 20) return null;
  const d = new DataView(b.buffer, b.byteOffset, n);
  if (d.getUint32(0) === 0x89504e47 && d.getUint32(4) === 0x0d0a1a0a) {
    if (n < 45 || d.getUint32(8) !== 13 || tag(b, 12) !== 'IHDR') return null;
    let pixelData = false;
    for (let i = 8; i+12 <= n;) {
      const len = d.getUint32(i), end = i+12+len;
      if (end > n) break;
      const type = tag(b, i+4);
      if (type === 'IDAT' && len) pixelData = true;
      if (type === 'IEND') return pixelData && !len && end === n ? ['image/png', d.getUint32(16), d.getUint32(20)] : null;
      i = end;
    }
  } else if (tag(b,0) === 'RIFF' && tag(b,8) === 'WEBP' && d.getUint32(4,true) === n-8) {
    let dims;
    for (let i=12;i+8<=n;) {
      const len=d.getUint32(i+4,true), p=i+8, end=p+len;
      if (end>n) return null;
      const kind=tag(b,i);
      if (kind==='VP8X' && len===10) dims=[1+b[p+4]+256*b[p+5]+65536*b[p+6],1+b[p+7]+256*b[p+8]+65536*b[p+9]];
      if (kind==='VP8 ' && len>=10 && b[p+3]===0x9d && b[p+4]===1 && b[p+5]===0x2a) {
        return ['image/webp', ...(dims || [d.getUint16(p+6,true)&16383,d.getUint16(p+8,true)&16383])];
      }
      if (kind==='VP8L' && len>=5 && b[p]===0x2f) {
        const bits=d.getUint32(p+1,true);
        return ['image/webp',...(dims || [(bits&16383)+1,((bits>>>14)&16383)+1])];
      }
      if (kind==='ANMF' && dims && len>=24) return ['image/webp',...dims];
      i=end+(len%2);
    }
  } else if (b[0]===255 && b[1]===216 && b[n-2]===255 && b[n-1]===217) {
    let dims;
    for (let i=2; i+3<n;) {
      if (b[i++]!==255) break;
      while(i<n && b[i]===255) i++;
      const marker=b[i++];
      if (marker===0xda) return dims && ['image/jpeg',...dims];
      if (i+2>n) break;
      const len = d.getUint16(i);
      if (len<2 || i+len>n) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && len>=8) {
        dims=[d.getUint16(i+5),d.getUint16(i+3)];
      }
      i+=len;
    }
  }
  return null;
}
async function inspect(file, limit, isThumb=false) {
  if (!file || typeof file.arrayBuffer !== 'function' || !file.size) throw new Problem(400,'请选择照片');
  if (file.size > limit) throw new Problem(413, isThumb ? '缩略图超过 256 KiB' : '单张原图不能超过 10 MiB');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = imageHeader(bytes);
  if (!info) throw new Problem(415, '请使用有效的 JPEG、PNG 或 WebP 图片');
  const [type, w, h] = info;
  if (!w || !h || Math.max(w,h) > (isThumb?1024:20000) || w*h > 64e6) throw new Problem(413, '图片尺寸过大或无效');
  return {type,bytes};
}
function entry(row) {
  const src = '/api/media/' + row.id;
  return {id:row.id, title:row.title, date:row.taken, place:{name:row.place_name, country:row.country,
    region:row.region, lat:row.lat, lon:row.lon}, src, preview:row.has_thumb ? src+'/thumb' : src};
}
function keys(id) { return ['album/'+id+'/original','album/'+id+'/thumb']; }
function sqlLimit(env,key,fallback) {
  const v=Number(env[key]);
  return Number.isSafeInteger(v) && v>0 ? v : fallback;
}
async function list(url,db) {
  const cursor=url.searchParams.get('cursor');
  if (cursor && (!/^\d{1,16}$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))) throw new Problem(400,'分页游标无效');
  const requested=Number(url.searchParams.get('limit'));
  const limit=Number.isSafeInteger(requested) && requested>0 ? Math.min(requested,256) : PAGE_SIZE;
  const {results}=await db.prepare('SELECT '+PUBLIC_COLUMNS+" FROM photos WHERE state='ready' AND seq<? ORDER BY seq DESC LIMIT ?")
    .bind(cursor ? Number(cursor) : Number.MAX_SAFE_INTEGER, limit+1).all();
  const rows=results.slice(0,limit);
  return json({photos:rows.map(entry),nextCursor:results.length>limit ? String(rows.at(-1).seq) : null});
}
async function serve(request,env,id,thumb) {
  const row=await env.ALBUM.prepare("SELECT has_thumb FROM photos WHERE id=? AND state='ready'").bind(id).first();
  if (!row || (thumb && !row.has_thumb)) throw new Problem(404,'照片不存在');
  const key=keys(id)[thumb?1:0];
  const object=request.method==='HEAD' ? await env.PHOTOS.head(key) : await env.PHOTOS.get(key);
  if (!object) throw new Problem(404,'照片不存在');
  const headers=new Headers({'content-type':object.httpMetadata.contentType,'cache-control':'public, max-age=3600',
    'content-length':String(object.size),etag:object.httpEtag,'x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; sandbox"});
  if(request.headers.get('if-none-match')===object.httpEtag) return new Response(null,{status:304,headers});
  return new Response(request.method==='HEAD' ? null : object.body,{headers});
}
async function discardPending(env,id) {
  // Remove objects before releasing reserved storage. An interrupted cleanup is retryable.
  await env.PHOTOS.delete(keys(id));
  await env.ALBUM.prepare("DELETE FROM photos WHERE id=? AND state='pending'").bind(id).run();
}
async function reap(env,now) {
  const {results}=await env.ALBUM.prepare("SELECT id FROM photos WHERE state='pending' AND created<? ORDER BY created LIMIT 4")
    .bind(now-3600).all();
  for(const row of results) await discardPending(env,row.id);
}
async function hash(data) {
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
}
async function publish(request,env) {
  const origin=request.headers.get('origin');
  if ((origin && origin!==new URL(request.url).origin) || request.headers.get('sec-fetch-site')==='cross-site') {
    throw new Problem(403,'请从本站的公共地图投稿');
  }
  const form=await readForm(request);
  if(form.get('consent')!=='public') throw new Problem(400,'请确认公开发布照片及地点');
  const meta=[field(form,'title',160),field(form,'date',10),field(form,'name',100,true),
    field(form,'country',100),field(form,'region',64),coordinate(form,'lat',90),coordinate(form,'lon',180)];
  if (meta[1] && (!/^\d{4}-\d\d-\d\d$/.test(meta[1]) || !Number.isFinite(Date.parse(meta[1])) ||
      new Date(meta[1]).toISOString().slice(0,10)!==meta[1])) throw new Problem(400,'请输入有效的拍摄日期');
  const requestKey=form.get('requestId') || crypto.randomUUID();
  if(typeof requestKey!=='string' || !UUID.test(requestKey)) throw new Problem(400,'投稿编号无效');
  const photo=await inspect(form.get('file'),MAX_FILE);
  const thumb=form.get('thumbnail') ? await inspect(form.get('thumbnail'),MAX_THUMB,true) : null;
  const size=photo.bytes.length+(thumb?.bytes.length || 0);
  const fp=await hash(new TextEncoder().encode(JSON.stringify([...meta,await hash(photo.bytes),thumb?await hash(thumb.bytes):null])));
  const db=env.ALBUM, now=Math.floor(Date.now()/1000),day=now-now%86400;
  const lookup=()=>db.prepare('SELECT '+PUBLIC_COLUMNS+',state,fingerprint FROM photos WHERE request_key=?').bind(requestKey).first();
  function existing(row) {
    if(row.fingerprint!==fp) throw new Problem(409,'同一投稿编号已经用于另一张照片');
    if(row.state!=='ready') return json({error:'这张照片正在发布，请稍后重试'},409,{'retry-after':'5'});
    return json({photo:entry(row)});
  }
  await reap(env,now);
  const prior=await lookup();
  if(prior) return existing(prior);
  const id=crypto.randomUUID();
  const maxTotal=sqlLimit(env,'ALBUM_MAX_BYTES',1024*MiB),maxDaily=sqlLimit(env,'ALBUM_DAILY_BYTES',128*MiB);
  const maxCount=sqlLimit(env,'ALBUM_DAILY_PHOTOS',200);
  // One atomic statement reserves bytes AND a daily slot across concurrent requests.
  const write=await db.prepare(`INSERT INTO photos
    (id,request_key,fingerprint,created,state,bytes,has_thumb,title,taken,place_name,country,region,lat,lon)
    SELECT ?,?,?,?,'pending',?,?,?,?,?,?,?,?,? WHERE
      (SELECT COALESCE(SUM(bytes),0) FROM photos)+?<=? AND
      (SELECT COALESCE(SUM(bytes),0) FROM photos WHERE created>=?)+?<=? AND
      (SELECT COUNT(*) FROM photos WHERE created>=?)<? AND
      (SELECT COUNT(*) FROM photos)<10000
    ON CONFLICT(request_key) DO NOTHING`)
    .bind(id,requestKey,fp,now,size,thumb?1:0,...meta,size,maxTotal,day,size,maxDaily,day,maxCount).run();
  if (!write.meta.changes) {
    const concurrent=await lookup(); if(concurrent) return existing(concurrent);
    const usage=await db.prepare('SELECT count(*) n,coalesce(sum(bytes),0) used FROM photos').first();
    if(usage.used+size>maxTotal || usage.n>=10000) throw new Problem(507,'公共相册空间已满');
    throw new Problem(429,'今天的公共投稿额度已用完，请明天再来');
  }
  const paths=keys(id);
  try {
    await env.PHOTOS.put(paths[0],photo.bytes,{httpMetadata:{contentType:photo.type}});
    if(thumb) await env.PHOTOS.put(paths[1],thumb.bytes,{httpMetadata:{contentType:thumb.type}});
  } catch(error) {
    await discardPending(env,id);
    throw error;
  }
  // If this commit has an ambiguous result, keep the bytes. Retrying the same
  // request ID will return the committed row; abandoned pending rows are reaped.
  const saved=await db.prepare("UPDATE photos SET state='ready' WHERE id=? AND state='pending' RETURNING "+PUBLIC_COLUMNS).bind(id).first();
  if(!saved) throw new Error('reservation unavailable');
  return json({photo:entry(saved)},201);
}
export async function onRequest({request,env}) {
  const url=new URL(request.url), path=url.pathname;
  try {
    if(!env.PHOTOS || !env.ALBUM) throw new Problem(503,'公共相册暂未连接');
    if(path==='/api/status' && request.method==='GET') {
      await env.ALBUM.prepare('SELECT seq FROM photos LIMIT 1').first();
      return json({status:'ok',access:'public'});
    }
    if(path==='/api/photos') {
      if(request.method==='GET') return await list(url,env.ALBUM);
      if(request.method==='POST') return await publish(request,env);
      return json({error:'不支持此操作'},405,{allow:'GET, POST'});
    }
    const media=path.match(/^\/api\/media\/([^/]+)(\/thumb)?$/);
    if(media && UUID.test(media[1])) {
      if(['GET','HEAD'].includes(request.method)) return await serve(request,env,media[1],!!media[2]);
      return json({error:'不支持此操作'},405,{allow:'GET, HEAD'});
    }
    return json({error:'未找到接口'},404);
  } catch(error) {
    if(error instanceof Problem) return json({error:error.message},error.status);
    console.error('Album service failure',error.name);
    return json({error:'公共相册暂时无法访问，请重试'},503);
  }
}
