function ease(ms, from, to) {
  const t = Math.max(0, Math.min(1, (ms - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

// A low, curved band of dust sweeps past the camera. The actual photograph
// stays in the layer below, so the fallback never needs to read its pixels.
export function createFallback(canvas) {
  const ctx = canvas.getContext('2d');
  const random = Math.random;
  const stars = Array.from({length: 92}, () => [random(), random(), random()]);
  const dust = Array.from({length: 840}, () => [
    (random() - .5) * 3.4, (random() - .5) * (.012 + .36 * random() ** 3), random() ** 3
  ]);
  const glow = ctx?.createRadialGradient(0, 0, 0, 0, 0, 1);
  glow?.addColorStop(0, '#f6fcff');
  glow?.addColorStop(.07, '#e2fbfff2');
  glow?.addColorStop(.20, '#a0f2ffad');
  glow?.addColorStop(.46, '#278eff40');
  glow?.addColorStop(.70, '#205ee31a');
  glow?.addColorStop(1, '#164bd900');

  function light(x, y, width, height, angle, opacity) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(width, height);
    ctx.globalAlpha = opacity;
    ctx.fillStyle = glow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  function clear() {
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }

  function draw({ms, x, y, w, h, alpha = 1}) {
    clear();
    if (!ctx || !w || !h || ms <= 300 || ms >= 2550 || alpha <= 0) return;
    const veil = alpha * ease(ms, 300, 1300) * (1 - ease(ms, 1700, 2550));
    const travel = ease(ms, 440, 2360);
    const span = Math.sqrt(w * h) * (.45 + .93 * travel ** 2);
    const sunrise = ease(ms, 1170, 1980);
    ctx.save();
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    ctx.globalAlpha = veil;
    ctx.fillStyle = '#030812';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#e6f6ff';
    for (const [u, v, z] of stars) {
      const p = 1 + z * travel * .36;
      ctx.globalAlpha = veil * (.12 + .48 * z);
      ctx.fillRect(x + (u * w - x) * p, y + (v * h - y) * p, p, p);
    }

    ctx.translate(x, y + (.12 - .21 * travel) * span);
    ctx.rotate(-.54 + .38 * travel);
    ctx.scale(span, span);
    // Overlap soft patches along tangents to keep the arc diffuse.
    for (let i = -14; i <= 14; i++) {
      const u = i * .09;
      const slope = Math.atan(.92 * u);
      light(u, .46 * u * u, .26, .17, slope, veil * .14);
      light(u, .46 * u * u, .23, .026, slope, veil * .29);
    }
    for (const [a, b, z] of dust) {
      const u = a + travel * (.32 + .28 * z);
      const v = .46 * u * u + b;
      const size = (.6 + 1.5 * z) * (.64 + travel) / span;
      ctx.globalAlpha = veil * (.15 + .78 * z);
      ctx.fillRect(u, v, size, size);
    }

    const sun = -.33 + .64 * travel;
    const level = .46 * sun * sun;
    const slope = Math.atan(.92 * sun);
    light(sun, level, .6 + sunrise, .34 + sunrise, slope, veil * (.42 + .53 * sunrise));
    light(sun, level, .32, .065, slope, veil * .88);
    light(sun, level, .1, .1, 0, veil);
    ctx.restore();
  }

  return {draw, setPhoto() {}, clear};
}
