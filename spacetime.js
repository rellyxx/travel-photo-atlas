// One fullscreen triangle. Coordinates are measured in units of the lens
// radius, so the camera can fly past the disk without resizing geometry.
const vertex = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(p, 0., 1.);
}`;

const fragment = `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec2 origin;
uniform vec2 marker;
uniform float radius;
uniform float t;
uniform float zoom;
uniform float ready;
uniform vec4 crop;
uniform sampler2D field;
uniform sampler2D photo;
out vec4 color;

// The same progression as the globe's atmosphere, in linear light.
const vec3 cobalt = vec3(.018,.19,.72);
const vec3 azure = vec3(.038,.46,1.);
const vec3 ice = vec3(.38,.86,1.);
const vec3 silver = vec3(.76,.96,1.);

float sat(float x) { return clamp(x,0.,1.); }
float sq(float x) { return x*x; }
mat2 turn(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
float noise(vec2 p) {
  vec2 f = fract(p);
  float n = textureLod(field,(floor(p)+f*f*(3.-2.*f)+.5)/512.,0.).r;
  // Fade sub-pixel filaments before they can flicker during the dive.
  vec2 footprint = fwidth(p);
  return mix(n,.5,smoothstep(.54,1.75,max(footprint.x,footprint.y)));
}
float cloud(vec2 p) {
  mat2 m = mat2(1.65,-1.34,1.34,1.65);
  float a = noise(p)*.52;
  p=m*p; a+=noise(p)*.26;
  p=m*p; a+=noise(p)*.14;
  return a + noise(m*p)*.08;
}

vec3 space(vec2 ray, float d) {
  // Deflected background light leaves an arc of dust around the shadow.
  vec2 s = ray*(1.-.94/max(.5,d*d));
  s *= 1.03-.10*t;
  vec2 n = turn(.46)*s;
  float gas = cloud(n*vec2(3.,8.) + 14.);
  float haze = cloud(n*19. + gas*2.);
  float density = pow(gas,3.)*(.24+haze*1.6);
  vec3 sky = vec3(.00055,.003,.011)+vec3(.014,.086,.235)*density;
  sky += cobalt*.14*density*exp(-abs(n.y)*4.);
  vec2 stars = textureLod(field,s*1.32,0.).gb + textureLod(field,turn(-.5)*s*2.11,0.).gb*.44;
  sky += (stars.x*1.12+stars.y*.12)*vec3(.78,.86,1.)*(.45+gas);
  return sky;
}

// The foreground side is viewed almost edge-on. The far side is sampled
// along bent rays. Differential rotation shears small eddies into filaments.
vec3 disk(vec2 p, float farSide) {
  float r = max(1.,length(p));
  float a = atan(p.y,p.x+.00001);
  float spin = t*(.14+.63/pow(r,1.5));
  vec2 flow = vec2(log(r), a+spin);
  flow.x += .018*noise(flow*vec2(13.,8.));
  float billow = cloud(flow*vec2(8.,4.));
  float streak = noise(flow*vec2(57.,5.)+billow*2.);
  float grit = noise(flow*vec2(128.,14.)+streak);
  float dust = noise(flow*vec2(192.,27.)+billow*2.);
  float u = r + r*.09*(billow-.5);
  float band = smoothstep(1.16,1.57,u)*pow(1.52/u,2.46);
  float textureLight = pow(.16 + .85*billow + .57*streak + .35*grit + .18*dust, 3.4);
  float doppler = pow(1.-.45*p.x/r,2.);
  float radiance = band*(.23 + .9*textureLight) * doppler;
  vec3 nearLight = mix(cobalt,ice,sat(2.63-u));
  vec3 farLight = mix(vec3(.052,.12,.53),vec3(.40,.63,1.),sat(2.5-u));
  vec3 tint = mix(nearLight,farLight,smoothstep(-.1,.8,p.x/r));
  tint = mix(tint,silver,.6*smoothstep(1.6,4.6,radiance));
  return tint * radiance * mix(1.,.78,farSide);
}

vec3 flare(vec2 q) {
  float d = length(q);
  float glow = .003/(.00065+d*d);
  float streak = exp(-abs(q.y)*123.)*exp(-abs(q.x)*3.);
  return ice*glow + silver*streak*1.7;
}

void main() {
  vec2 uv = gl_FragCoord.xy / size;
  float span = min(size.x,size.y);
  vec2 screen = (uv-origin)*size/span;
  float roll = .115 + .36*(1.-smoothstep(.44,2.42,t));
  vec2 q = turn(-roll)*screen;
  float dive = smoothstep(1.26,2.2,t);
  vec2 p = q/radius - vec2(1.34,.092)*dive;
  float d = max(.01,length(p));
  float pitch = .072 + .033*(1.-dive);
  float mask = smoothstep(.985,1.017,d);
  vec3 sky = space(p*radius,d);
  // Inverse radial lens mapping for the secondary image of the disk.
  float h = abs(p.y)*(1.-1./(d*d));
  vec2 rear = vec2(p.x,h/(p.y>0.?pitch:pitch*.49));
  vec3 arc = disk(rear,1.) * mix(.14,1.,smoothstep(-.33,.17,p.y));
  vec2 nearPlane = vec2(p.x,-p.y/pitch+.04*sin(p.x*1.8+t));
  vec3 front = disk(nearPlane,0.) * (1.-smoothstep(-.03,.03,p.y));
  vec3 rim = ice*.91/(1.+sq((d-1.)*260.)) + azure*.103/(1.+sq((d-1.)*24.));
  float mist = exp(-abs(h)*2.65)*exp(-d*.42);
  vec3 bloom = mix(azure,vec3(.13,.26,.85),smoothstep(-1.,1.,p.x));
  vec3 hole = (sky + arc + bloom*mist*.175)*mask + rim*smoothstep(-.54,.18,p.y)/(1.+front*12.) + front;
  hole += bloom*(.095/(1.+sq(9.*p.y)) + .05/(1.+sq(1.3*p.y)))*exp(-abs(p.x)*.61)*smoothstep(.32,1.16,d);
  vec2 glint = p+vec2(1.43,.065);
  hole += ice*(.018/(.008+dot(glint,glint)) + .22*exp(-abs(glint.y)*95.-3.5*abs(glint.x)));
  float entry = smoothstep(.46,1.06,t + .115*sat(.5*(d-1.)));
  // Keep the lit rim in register with Earth during the hand-off.
  entry = max(entry, smoothstep(.41,.88,t)*exp(-abs(d-1.)*7.));
  float spark = smoothstep(.06,.38,t)*(1.-smoothstep(.39,.79,t));
  float crossing = smoothstep(1.58,2.07,t)*(1.-smoothstep(2.07,2.68,t));
  vec3 light = flare((uv-marker)*size/span*2.4)*spark + flare(q+vec2(.22,.065)*(1.-dive))*crossing*.48;
  // Let the destination's sky color the light only as the photo comes into focus.
  vec3 skyColor = textureLod(photo,vec2(.5,.22),7.).rgb;
  vec3 tint = (skyColor+.18)/(dot(skyColor,vec3(.28,.55,.17))+.18);
  hole *= mix(vec3(1.),clamp(tint,.6,1.4),ready*smoothstep(1.77,2.33,t)*.35);
  vec3 radiance = hole*smoothstep(.44,.89,t)+light;
  vec3 scene = pow(max(vec3(0.),1.-exp(-radiance*1.36)),vec3(.615));
  float vignette = 1.-.65*smoothstep(.3,1.28,length(uv-.5)*1.45);
  scene *= vignette;
  float alpha = max(entry,sqrt(sat(light.b))*spark);
  // Anamorphic light from the approaching disk gives way to the actual
  // landscape. At the end, sampling matches CSS object-fit: cover exactly.
  float bend = (1.-smoothstep(1.84,2.58,t));
  float fog = cloud(q*vec2(3.,9.) + vec2(t*.37,0.));
  float reveal = smoothstep(1.72,2.39,t + .18*(fog-.5) - min(.26,length(q)*.21));
  vec2 offset = vec2(q.x*(.16+.32*fog),q.y*.64 + .042*(fog-.5));
  vec2 delta = turn(roll)*offset*span/size*bend;
  vec2 st = .5 + (uv-.5)/zoom + delta*.42*uv*(1.-uv);
  vec2 photoUV = crop.xy+crop.zw*vec2(st.x,1.-st.y);
  float focus = bend*(4.7+length(q));
  vec2 blur = delta*vec2(1.,-1.)*crop.zw*.17;
  vec3 image = textureLod(photo,photoUV,focus).rgb*.52;
  image += .24*(textureLod(photo,photoUV-blur,focus).rgb+textureLod(photo,photoUV+blur,focus).rgb);
  vec3 afterglow = mix(ice,vec3(1.),smoothstep(1.86,2.33,t));
  image += (1.-image)*crossing*afterglow*.52*(.38+fog);
  scene = mix(scene,image,ready*reveal);
  alpha *= 1.-smoothstep(2.52,2.84,t);
  alpha *= 1.-(1.-ready)*reveal;
  float grain = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584)) + floor(t*24.)*.024));
  scene += (grain-.5)*.021*(1.-reveal);
  color = vec4(scene,alpha);
}`;

// Pack repeatable smooth noise, stars and their scattered light into one map.
function makeField() {
  const data = new Uint8Array(512*512*4);
  let seed = 812;
  const random = () => ((seed = Math.imul(seed,1664525)+1013904223>>>0) / 4294967296);
  for (let i=0; i<data.length; i+=4) data[i] = random()*256;
  for (let i=0; i<1080; i++) {
    const x = Math.floor(random()*512), y = Math.floor(random()*512);
    const luminance = 6+241*random()**6;
    data[4*(x+512*y)+1] = luminance;
    for (let j=-4; j<=4; j++) for (let k=-4; k<=4; k++) {
      const o = 4*(((x+k)&511) + ((y+j)&511)*512)+2;
      data[o] = Math.max(data[o],luminance/(1+j*j+k*k));
    }
  }
  return data;
}

export function createLens(canvas) {
  const gl = canvas.getContext('webgl2',{alpha:true,antialias:false,premultipliedAlpha:false,depth:false});
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader,src);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
    console.warn('Journey lens:',gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);
  function texture(unit,wrap) {
    gl.activeTexture(unit);
    const map = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,map);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,wrap);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,wrap);
    return map;
  }
  texture(gl.TEXTURE0,gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,makeField());
  const uniform = name => gl.getUniformLocation(program,name);
  const origin = uniform('origin'), size = uniform('size'), time = uniform('t');
  const marker = uniform('marker'), radius = uniform('radius');
  const zoom = uniform('zoom'), ready = uniform('ready'), crop = uniform('crop');
  gl.uniform1i(uniform('photo'),1);
  const maxSize = Math.min(2048,gl.getParameter(gl.MAX_TEXTURE_SIZE));
  let ratio, fx, fy, loaded, picture;
  function clear() {
    if (picture && !loaded) return;
    if (picture) gl.deleteTexture(picture);
    picture = texture(gl.TEXTURE1,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    loaded = 0;
  }
  clear();
  return {
    clear,
    setPhoto(img) {
      let source = img;
      ratio = img.naturalWidth/img.naturalHeight;
      [fx,fy] = img.style.objectPosition.split(' ').map(v=>parseFloat(v)/100);
      if (!Number.isFinite(fx) || !Number.isFinite(fy)) fx = fy = .5;
      const scale = maxSize/Math.max(img.naturalWidth,img.naturalHeight);
      if (scale<1) {
        source = document.createElement('canvas');
        source.width = Math.max(1,Math.round(img.naturalWidth*scale));
        source.height = Math.max(1,Math.round(img.naturalHeight*scale));
        source.getContext('2d').drawImage(img,0,0,source.width,source.height);
      }
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
      gl.generateMipmap(gl.TEXTURE_2D);
      loaded = 1;
    },
    draw({ms,x,y,w,h,scale,r,px,py}) {
      const {width,height} = canvas;
      gl.viewport(0,0,width,height);
      gl.uniform2f(size,width,height);
      gl.uniform2f(origin,x/w,1-y/h);
      gl.uniform2f(marker,px/w,1-py/h);
      gl.uniform1f(radius,r/Math.min(w,h));
      gl.uniform1f(time,ms*.001);
      gl.uniform1f(zoom,scale);
      gl.uniform1f(ready,loaded);
      if (loaded) {
        const a = w/(h*ratio);
        const cw = Math.min(1,a), ch = Math.min(1,1/a);
        gl.uniform4f(crop,fx*(1-cw),fy*(1-ch),cw,ch);
      }
      gl.drawArrays(gl.TRIANGLES,0,3);
    }
  };
}
