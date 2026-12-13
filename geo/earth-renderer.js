// A ray/sphere intersection projects the equirectangular geography with a
// perspective camera. It also gives the atmosphere a pixel-accurate horizon.
const vertexShader = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0., 1.); }`;

const fragmentShader = `#version 300 es
precision highp float;
uniform sampler2D geography;
uniform sampler2D transport;
uniform sampler2D relief;
uniform bool showTransport;
uniform vec2 center;
uniform float radius;
uniform float focal;
uniform float cameraDistance;
uniform vec3 orientation;
uniform float pixelRatio;
out vec4 outColor;

void main() {
  vec2 disk = (gl_FragCoord.xy - center) / radius;
  float lengthOnScreen = length(disk);
  float distanceToRim = (lengthOnScreen - 1.) * radius / pixelRatio;
  float scale = clamp(radius / pixelRatio / 330., .6, 2.);
  if (distanceToRim > 120. * scale) discard;

  vec2 radial = disk / max(lengthOnScreen, .00001);
  float northLight = max(0., dot(radial, normalize(vec2(-.78, 1.))));
  float arc = .16 + .84 * northLight;
  float hot = pow(northLight, 42.);
  float d = abs(distanceToRim);
  bool exterior = distanceToRim > 0.;
  float narrow = exp(-pow(d / (1.05 * sqrt(scale)), 2.));
  float sheath = exp(-d / (exterior ? 5.2 : 3.5) / scale);
  float blue = exp(-d / (exterior ? 19. : 10.) / scale);
  float farGlow = exp(-pow(d / (exterior ? 56. : 30.) / scale, 1.4));
  vec3 halo = vec3(93. + 145. * hot, 205., 230.) * arc * narrow
       + vec3(13. + 125. * hot, 145., 165.) * sheath * arc
       + vec3(0., 94., 164.) * blue * arc
       + vec3(.0, 34., 77.) * farGlow * arc;
  halo *= 1. - smoothstep(82. * scale, 120. * scale, distanceToRim);
  float coverage = 1. - smoothstep(-.72, .72, distanceToRim * pixelRatio);
  vec3 base = vec3(0.);
  if (coverage > 0.) {
    float t = focal * (cameraDistance - sqrt(max(0., 1. - dot(disk, disk))))
                    / (focal * focal + dot(disk, disk));
    vec3 n = vec3(disk * t, cameraDistance - focal * t);
    float latitude = asin(clamp(n.y * orientation.x + n.z * orientation.y, -1., 1.));
    float longitude = orientation.z + atan(n.x, n.z * orientation.x - n.y * orientation.y);
    vec2 uv = vec2(longitude * .15915494309 + .5, .5 - latitude * .31830988618);
    // Wrap longitude derivatives at the dateline for correct mip levels.
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    dx.x -= round(dx.x);
    dy.x -= round(dy.x);
    vec3 geo = textureGrad(geography, uv, dx, dy).rgb;
    // Mix the hillshade into grazing light. The mask already includes shaded
    // relief at three scales, while specular color follows the camera.
    float terrain = textureGrad(relief,uv,dx*.72,dy*.72).r - .424;
    float sun = smoothstep(-.61, .86, dot(n, vec3(-.55, .73, -.12)));
    float limb = pow(lengthOnScreen, 5.);
    vec3 ocean = mix(vec3(1., 5., 16.), vec3(4., 43., 83.), sun);
    vec3 land = mix(vec3(4., 16., 34.), vec3(25., 87., 129.), sun);
    land += vec3(98., 155., 180.) * terrain * (.55 + .65 * sun);
    ocean += vec3(5., 24., 38.) * terrain;
    base = mix(ocean, max(vec3(1.,9.,23.),land), geo.r);
    base += limb * vec3(1., 35., 86.) * arc;
    float specular = pow(max(dot(n,normalize(vec3(-.62,.68,.45))),0.),22.);
    base += specular * vec3(44.,110.,130.) * (1.-.55*geo.r);
    // Equiangular longitude and latitude lines plus a finer matrix on land.
    // Suppress sub-pixel patterns towards the limb to avoid aliasing in motion.
    vec2 gridDegrees = vec2(longitude, latitude) * 3.81971863;
    vec2 gradient = max(fwidth(gridDegrees), vec2(.00001));
    vec2 gridDist = abs(fract(gridDegrees + .5) - .5) / gradient;
    float grid = (1. - smoothstep(.08, .88 * pixelRatio, min(gridDist.x, gridDist.y)))
               * (1. - smoothstep(.035, .22, max(gradient.x, gradient.y)));
    base += vec3(3.,17.,24.) * grid * (.45 + .55 * sun);
    vec2 cell = gridDegrees * 20.;
    vec2 cellPx = gradient * 20.;
    float dots = (1. - smoothstep(.09, .85 * pixelRatio, length((fract(cell) - .5) / cellPx)))
                 * (1. - smoothstep(.36, .72, max(cellPx.x,cellPx.y)));
    float edge = clamp(length(vec2(dFdx(geo.r),dFdy(geo.r))) * pixelRatio, 0., 1.);
    base += (geo.g * vec3(8.,39.,70.) + geo.b * vec3(-3.,8.,23.)
           + edge * vec3(17.,86.,127.) + dots * geo.r * vec3(16.,48.,86.)) * (.48 + sun * .52);
    if (showTransport) {
      vec3 rail = textureGrad(transport, uv, dx*.82, dy*.82).rgb;
      vec3 bloom = textureGrad(transport, uv, dx*4., dy*4.).rgb;
      // Subtle cold light on rails, warm pinpoints at cities and ports.
      vec2 texel = fract(floor(uv*vec2(8192.,4096.))*vec2(.1031,.0973));
      texel += dot(texel,texel.yx + 19.19);
      float grain = fract((texel.x+texel.y)*texel.x);
      float sparkle = grain*grain*grain;
      float lamps = rail.g*5. + rail.b*sparkle*2.7 + rail.r*sparkle*.76;
      float amber = rail.b*.74 + sqrt(bloom.b)*.37;
      base += rail.r * vec3(17., 76., 114.) + bloom.r * vec3(5.,32.,78.);
      base = mix(base,vec3(255., 146., 54.),min(.5,amber));
      base += lamps * vec3(254.,147.,58.) + smoothstep(.68,1.7,lamps) * vec3(0.,35.,106.);
    }
  }
  // Premultiplied output preserves the starfield under the transparent glow.
  vec3 radiance = halo / 255.;
  float atmosphereAlpha = clamp(max(radiance.r, max(radiance.g, radiance.b)), 0., 1.);
  outColor = vec4(min(vec3(1.), base * coverage / 255. + radiance),
                  coverage + (1. - coverage) * atmosphereAlpha);
}`;

function createShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  const message = gl.getShaderInfoLog(shader);
  gl.deleteShader(shader);
  throw new Error(message);
}

function makeWebGLRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: false,
    powerPreference: 'low-power'
  });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexShader], [gl.FRAGMENT_SHADER, fragmentShader]]) {
    const shader = createShader(gl, type, source);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const location = gl.getAttribLocation(program, 'corner');
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
  const uniforms = Object.fromEntries(['center', 'radius', 'focal', 'cameraDistance', 'orientation', 'pixelRatio', 'showTransport']
    .map(name => [name, gl.getUniformLocation(program, name)]));
  const textures = ['geography','transport','relief'].map((name, index) => {
    gl.activeTexture(gl.TEXTURE0 + index);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(gl.getUniformLocation(program, name), index);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([index === 2 ? 108 : 0, 0, 0, 255]));
    return texture;
  });
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  return {
    setTexture(index,image) {
      let source = image;
      if (Math.max(image.naturalWidth,image.naturalHeight) > maxSize) {
        const small = document.createElement('canvas');
        const scale = maxSize / Math.max(image.naturalWidth,image.naturalHeight);
        small.width = Math.max(1,Math.floor(image.naturalWidth * scale));
        small.height = Math.max(1,Math.floor(image.naturalHeight * scale));
        small.getContext('2d').drawImage(image,0,0,small.width,small.height);
        source = small;
      }
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D,textures[index]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    },
    render(view, dpr) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const { cx, cy, radius, focal, distance, lon, cosLat, sinLat } = view;
      const centerX = cx * dpr, centerY = canvas.height - cy * dpr;
      const halo = 120 * Math.max(.6, Math.min(2, radius / 330));
      const extent = (radius + halo) * dpr;
      const left = Math.floor(centerX - extent);
      const bottom = Math.floor(centerY - extent);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(left, bottom, Math.ceil(centerX + extent) - left, Math.ceil(centerY + extent) - bottom);
      gl.uniform2f(uniforms.center, centerX, centerY);
      gl.uniform1i(uniforms.showTransport, view.transport ? 1 : 0);
      gl.uniform1f(uniforms.radius, radius * dpr);
      gl.uniform1f(uniforms.focal, focal);
      gl.uniform1f(uniforms.cameraDistance, distance);
      gl.uniform1f(uniforms.pixelRatio, dpr);
      gl.uniform3f(uniforms.orientation, cosLat, sinLat, lon);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
    },
    destroy() {
      textures.forEach(texture => gl.deleteTexture(texture));
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    }
  };
}

// CPU renderer for browsers with WebGL disabled. The projection and geographic
// texture are shared with the shader, keeping destinations attached to the map.
function makeCanvasRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const scratch = document.createElement('canvas');
  const staging = scratch.getContext('2d');
  let map, transport, relief, image;
  return {
    setTexture(index,image) {
      const data = document.createElement('canvas');
      data.width = 2048;
      data.height = 1024;
      const context = data.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, data.width, data.height);
      const pixels = context.getImageData(0, 0, data.width, data.height).data;
      if (index === 0) map = pixels;
      else if (index === 1) transport = pixels;
      else relief = pixels;
    },
    render(view, dpr) {
      const { cx, cy, radius, focal, distance, lon, cosLat, sinLat } = view;
      const margin = Math.min(110, radius * .3), extent = radius + margin;
      const size = Math.max(2, Math.min(view.moving ? 320 : 820, Math.round(extent * 2)));
      if (image?.width !== size) {
        scratch.width = scratch.height = size;
        image = staging.createImageData(size, size);
      } else image.data.fill(0);
      const dx = extent * 2 / size, step = dx / radius, start = (-extent + dx / 2) / radius;
      const scale = Math.max(.6, Math.min(2, radius / 330));
      const innerRim = (1 - margin / radius) ** 2, outerRim = (1 + margin / radius) ** 2;
      for (let row = 0, pos = 0; row < size; row++) {
        const y = -(start + step * row);
        for (let col = 0; col < size; col++, pos += 4) {
          const x = start + step * col;
          const r2 = x * x + y * y, outer = r2 > 1;
          const northLight = y - .78 * x;
          if (r2 >= outerRim) continue;
          let red = 0, green = 0, blue = 0;
          if (!outer) {
            const t = focal * (distance - Math.sqrt(1 - r2)) / (focal * focal + r2);
            const z = distance - focal * t, north = y * t;
            const sun = Math.max(0, Math.min(1, (-.55 * x * t + .73 * north - z * .12 + .61) / 1.47));
            const illumination = sun * sun * (3 - 2 * sun);
            let hill = 0, land = 0, edge = 0, rail = 0, hub = 0, glow = 0, grid = 0, dots = 0;
            if (map) {
              const u = (lon + Math.atan2(x * t, z * cosLat - north * sinLat)) / (2 * Math.PI) + .5;
              const v = .5 - Math.asin(Math.min(1, Math.max(-1, north * cosLat + z * sinLat))) / Math.PI;
              const index = (Math.min(1023, Math.floor(v * 1024)) * 2048 + (Math.floor(u * 2048) & 2047)) * 4;
              const meridian = Math.abs((u * 24 + .5) % 1 - .5);
              const parallel = Math.abs((v * 12 + .5) % 1 - .5);
              grid = Math.max(0, 1 - Math.min(meridian, parallel) * radius * .4) * (.45 + .55 * illumination);
              land = map[index] / 255;
              if (relief) hill = (relief[index]-108)/255 * (.24+.76*land);
              if (!view.moving && land && radius>150) {
                const xDot = Math.abs((u*480 % 1 + 1) % 1 - .5);
                const yDot = Math.abs(v*240 % 1 - .5);
                dots = Math.max(0, 1 - (xDot*xDot + yDot*yDot)*17) * land;
              }
              if (view.transport && transport) {
                const grain = (Math.imul(index, 2654435761) >>> 0) / 4294967296;
                rail = transport[index] / 255 * (.85 + grain * grain);
                glow = transport[index + 2] / 255;
                hub = Math.min(1,transport[index + 1] / 64 + glow * grain);
                glow += .68 * Math.sqrt(glow);
              }
              edge = (map[index + 1] / 255 + land*(1-land)*2) * (.48 + illumination * .52);
            }
            red = 1 + 3 * land + illumination * (3 + 18 * land) + 18 * edge + 4 * grid + 30 * rail + 270 * hub + 72 * glow + 14 * dots + 82 * hill;
            green = 5 + 11 * land + illumination * (38 + 33 * land) + 50 * edge + 17 * grid + 88 * rail + 150 * hub + 40 * glow + 41 * dots + 128 * hill;
            blue = 16 + 18 * land + illumination * (67 + 28 * land) + 89 * edge + 24 * grid + 110 * rail + 45 * hub + 8 * glow + 66 * dots + 155 * hill;
          }
          let alpha = 1;
          if (r2 > innerRim) {
            const rho = Math.sqrt(r2), rim = (rho - 1) * radius;
            const light = Math.max(0, northLight / Math.max(.001, rho * 1.2682));
            const d = Math.abs(rim) / scale;
            const arc = .16 + .84 * light, hot = light ** 42;
            const narrow = Math.exp(-((d / 1.05) ** 2)) * arc;
            const sheath = Math.exp(-d / (outer ? 5.2 : 3.5)) * arc;
            const glow = Math.exp(-d / (outer ? 19 : 10)) * arc;
            const haze = Math.exp(-((d / (outer ? 56 : 30)) ** 1.4)) * arc;
            red += (93 + 145 * hot) * narrow + (13 + 70 * hot) * sheath;
            green += 205 * narrow + 128 * sheath + 74 * glow + 26 * haze;
            blue += 230 * narrow + 155 * sheath + 177 * glow + 86 * haze;
            if (outer) {
              const fade = Math.min(1, (margin - rim) / (margin * .28));
              const edge = fade * fade * (3 - 2 * fade);
              red *= edge; green *= edge; blue *= edge;
              alpha = Math.min(1, Math.max(red, green, blue) / 255);
            }
          }
          if (alpha < .001) continue;
          image.data[pos] = red / alpha;
          image.data[pos+1] = green / alpha;
          image.data[pos+2] = blue / alpha;
          image.data[pos+3] = alpha * 255;
        }
      }
      staging.putImageData(image, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
      ctx.drawImage(scratch, cx - extent, cy - extent, extent * 2, extent * 2);
    },
    destroy() { map = transport = relief = null; }
  };
}

export function createEarthRenderer(container, invalidate, signal) {
  let canvas = document.createElement('canvas');
  canvas.className = 'atlas-globe-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  container.prepend(canvas);
  let renderer;
  try { renderer = makeWebGLRenderer(canvas); } catch (error) { console.warn('WebGL globe:', error); }
  const masks = ['./world-mask.webp','./transport-mask.webp','./relief.webp'];
  const images = masks.map(() => new Image());
  function fallback() {
    const fresh = canvas.cloneNode();
    canvas.replaceWith(fresh);
    canvas = fresh;
    renderer = makeCanvasRenderer(canvas);
    canvas.dataset.renderer = 'canvas2d';
    images.forEach((image,index) => { if (image.naturalWidth) renderer.setTexture(index,image); });
    invalidate();
  }
  if (renderer) {
    canvas.dataset.renderer = 'webgl2';
    canvas.addEventListener('webglcontextlost', fallback, { once: true, signal });
  } else fallback();
  images.forEach((image,index) => {
    image.onload = () => {
      if (signal.aborted) return;
      renderer.setTexture(index,image);
      invalidate();
    };
    image.src = new URL(masks[index], import.meta.url).href;
  });
  return {
    render(view) {
      // Keep high-density displays sharp at rest. Overlays have their own
      // backing stores, so pointer targets and labels stay at native scale.
      const dpr = view.moving ? Math.min(view.dpr, 1) : view.dpr;
      const w = Math.round(view.width * dpr), h = Math.round(view.height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      renderer.render(view, dpr);
    },
    destroy() {
      images.forEach(image => image.onload = null);
      renderer.destroy();
      canvas.remove();
    }
  };
}
