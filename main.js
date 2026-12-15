// Réglages principaux
const CONFIG = {
  baseSpeed: 0.045,       // vitesse 1 du décor, en hauteurs d'écran par seconde
  fishSpeed: [1.2, 4.5],  // multiplicateur des poissons par rapport au décor (du flâneur au fonceur)
  fishCount: 30,
  fishVeil: 0.25,         // voile bleu sur tous les poissons (0 = aucun, 1 = tout bleu)
  frontFishEvery: [7, 14],// secondes entre deux gros poissons flous au premier plan
  colours: 4,             // couleurs par canal du tramage (beanlette ≈ 3, plus = plus doux)
  pixel: 1,               // taille d'un point de trame en pixels CSS
  mouse: 0.025,           // amplitude du parallaxe à la souris
  fleeRadius: 0.2,        // rayon de peur autour du curseur, en hauteur d'écran
  fleeForce: 3.5,         // vivacité de la fuite
  fleeMax: 0.35,          // vitesse de fuite maximale, en hauteurs d'écran par seconde
};

const REEF_SRC = 'assets/photo/reef.webp';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const screen = document.getElementById('screen');
const scene = document.createElement('canvas');
const ctx = scene.getContext('2d');
const bloom = document.createElement('canvas');
const bctx = bloom.getContext('2d');

let W = 0;
let H = 0;
let reef;
let fishArt = [];
let bubbleArt;
const mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
// Curseur en pixels de scène, pour la fuite des poissons et les bulles
const pointer = { x: 0, y: 0, inside: false, visible: false, pressing: false, trail: 0, bursts: [] };

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// Variante pré-rendue d'un poisson : flou + teinte d'eau selon la profondeur
function variant(img, width, blur, tint) {
  const pad = Math.ceil(blur * 3);
  const h = Math.round((width * img.naturalHeight) / img.naturalWidth);
  const c = document.createElement('canvas');
  c.width = width + pad * 2;
  c.height = h + pad * 2;
  const x = c.getContext('2d');
  if (blur) x.filter = `blur(${blur}px)`;
  x.drawImage(img, pad, pad, width, h);
  x.filter = 'none';
  x.globalCompositeOperation = 'source-atop';
  // Voile commun, en plus de la teinte propre à la profondeur
  const veil = 1 - (1 - tint) * (1 - CONFIG.fishVeil);
  x.fillStyle = `rgba(90, 180, 240, ${veil})`;
  x.fillRect(0, 0, c.width, c.height);
  return { canvas: c, pad, ratio: h / width };
}

function makeBubbleArt() {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  let g = x.createRadialGradient(s / 2, s / 2, s * 0.3, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.75, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(210,245,255,0.85)');
  x.fillStyle = g;
  x.beginPath();
  x.arc(s / 2, s / 2, s / 2 - 1, 0, Math.PI * 2);
  x.fill();
  g = x.createRadialGradient(s * 0.36, s * 0.32, 0, s * 0.36, s * 0.32, s * 0.2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, s, s);
  return c;
}

// --- Poissons ---
const fishes = [];
const frontFishes = [];
let frontClock = rand(...CONFIG.frontFishEvery) * 0.5;

function resetFish(f, initial) {
  f.art = pick(fishArt);
  f.depth = Math.random();                                  // 0 = loin, 1 = proche
  f.v = f.depth < 0.45 ? f.art.far : f.art.near;
  f.w = H * (0.07 + f.depth * 0.13) * f.art.scale;
  f.h = f.w * f.v.ratio;
  // Tirage au carré : beaucoup de nageurs tranquilles, quelques rapides
  const [slow, fast] = CONFIG.fishSpeed;
  f.mult = (slow + (fast - slow) * Math.random() ** 2) * (0.9 + f.depth * 0.15);
  f.x = initial ? rand(-f.w, W) : W + rand(f.w, W * 0.4);
  f.y0 = rand(0.08, 0.78) * H;
  f.amp = rand(0.006, 0.025) * H;
  f.freq = rand(0.25, 0.7);
  f.phase = rand(0, Math.PI * 2);
  f.wiggle = (2 + f.mult * 2.2) * rand(0.85, 1.15);          // plus rapide = queue plus vive
  f.tail = 0;
  f.vx = 0;               // vitesse de fuite, s'ajoute à la nage normale
  f.vy = 0;
  f.panic = 0;
  f.face = 1;             // 1 = vers la gauche, -1 = demi-tour
}

// Pousse les poissons proches du curseur dans la direction opposée
function scare(f, cx, cy, radius, strength) {
  const dx = cx - pointer.x;
  const dy = cy - pointer.y;
  const dist = Math.hypot(dx, dy) || 1;
  if (dist > radius) return;
  const k = (1 - dist / radius) ** 2 * strength * H;
  f.vx += (dx / dist) * k;
  f.vy += (dy / dist) * k;
  const v = Math.hypot(f.vx, f.vy);
  const max = CONFIG.fleeMax * H;
  if (v > max) {
    f.vx *= max / v;
    f.vy *= max / v;
  }
  f.panic = Math.min(1, f.panic + (1 - dist / radius));
}

function spawnFrontFish() {
  const art = pick(fishArt);
  const w = H * rand(0.45, 0.7) * art.scale;
  frontFishes.push({
    art, w, h: w * art.blurred.ratio,
    x: W + w * 0.2,
    y: rand(0.1, 0.7) * H,
    mult: rand(2.6, 3.2),
    phase: rand(0, Math.PI * 2),
  });
}

function drawFish(ctx, v, x, y, w, h, flip, tilt) {
  const k = w / (v.canvas.width - v.pad * 2);
  const pw = v.canvas.width * k;
  const ph = v.canvas.height * k;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(tilt);
  ctx.scale(flip, 1);
  ctx.drawImage(v.canvas, -pw / 2, -ph / 2, pw, ph);
  ctx.restore();
}

// --- Curseur : dessiné par nous, car le curseur natif passe toujours au-dessus de la page ---
const CURSORS = {
  arrow: { src: 'assets/cursor/arrow.svg', x: 3, y: 2 },   // x, y : point actif
  hand: { src: 'assets/cursor/hand.svg', x: 11, y: 3 },
};
const CURSOR_SIZE = 32;
const cursorCanvas = document.createElement('canvas');
const cctx = cursorCanvas.getContext('2d');
cursorCanvas.id = 'cursor';

function drawCursor() {
  cursorCanvas.hidden = !pointer.visible;
  if (!pointer.visible) return;
  const c = pointer.pressing ? CURSORS.hand : CURSORS.arrow;
  const left = pointer.x * CONFIG.pixel - c.x;
  const top = pointer.y * CONFIG.pixel - c.y;
  const dpr = devicePixelRatio || 1;
  const size = Math.ceil(CURSOR_SIZE * dpr);
  if (cursorCanvas.width !== size) cursorCanvas.width = cursorCanvas.height = size;
  cursorCanvas.style.transform = `translate(${left}px, ${top}px)`;

  cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cctx.clearRect(0, 0, CURSOR_SIZE, CURSOR_SIZE);
  cctx.drawImage(c.img, 0, 0, CURSOR_SIZE, CURSOR_SIZE);

  // Les poissons du premier plan effacent la partie du curseur qu'ils recouvrent
  cctx.translate(-left, -top);
  cctx.scale(CONFIG.pixel, CONFIG.pixel);
  cctx.globalCompositeOperation = 'destination-out';
  for (const f of frontFishes) drawFish(cctx, f.art.blurred, f.sx, f.sy, f.w, f.h, f.art.flip, 0);
  cctx.globalCompositeOperation = 'source-over';
}

// --- Particules : poussières lumineuses et bulles, à plusieurs profondeurs ---
const motes = [];
const bubbles = [];
let bubbleClock = 0;

function resetMote(m, initial) {
  m.depth = rand(0.1, 1.3);
  m.x = initial ? rand(0, W) : W + 10;
  m.y = rand(0, H);
  m.r = 0.6 + m.depth * 1.6;
  m.a = rand(0.15, 0.55);
  m.phase = rand(0, Math.PI * 2);
}

function spawnBubble() {
  const depth = rand(0.3, 1.2);
  bubbles.push({
    depth,
    size: rand(5, 16) * (0.5 + depth),
    x: rand(0, W),
    y: H + 20,
    rise: rand(35, 70) * (0.6 + depth * 0.6),
    sway: rand(4, 12),
    phase: rand(0, Math.PI * 2),
  });
}

// Bulle émise depuis le curseur, en coordonnées écran (sans parallaxe)
function cursorBubble(size, spread) {
  bubbles.push({
    depth: 0.9,
    fixed: true,
    size,
    x: pointer.x + rand(-spread, spread),
    y: pointer.y + rand(-spread, spread) * 0.5,
    rise: rand(50, 110),
    sway: rand(2, 7),
    phase: rand(0, Math.PI * 2),
  });
}

// --- Post-traitement WebGL : ondulation, caustiques, halo, tramage ---
const VERT = `#version 300 es
in vec2 p;
out vec2 v_uv;
void main() { v_uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform vec2 u_res;
uniform float u_time;
uniform float u_colours;
in vec2 v_uv;
out vec4 o;

const mat4 BAYER = mat4(
  0.0, 8.0, 2.0, 10.0,
  12.0, 4.0, 14.0, 6.0,
  3.0, 11.0, 1.0, 9.0,
  15.0, 7.0, 13.0, 5.0) / 16.0;

// Motif de caustiques par repliement de sinus
float caustic(vec2 uv, float t) {
  vec2 p = uv * vec2(u_res.x / u_res.y, 1.0) * 4.0;
  for (int i = 1; i < 5; i++) {
    float fi = float(i);
    p += vec2(0.7 / fi * sin(fi * p.y + t * 0.45 + 0.3 * fi) + 0.8,
              0.5 / fi * sin(fi * p.x + t * 0.35 + 0.3 * fi) - 0.6);
  }
  return pow(0.5 + 0.5 * sin(p.x + p.y), 8.0);
}

void main() {
  vec2 uv = v_uv;
  uv.x += sin(uv.y * 16.0 + u_time * 1.1) * 0.0014;
  uv.y += cos(uv.x * 12.0 + u_time * 0.8) * 0.0011;

  vec3 c = texture(u_scene, uv).rgb;
  vec3 b = texture(u_bloom, uv).rgb;

  // Lumière qui danse, plus forte vers la surface
  float k = caustic(uv * 0.9, u_time) * mix(0.1, 0.3, smoothstep(0.1, 1.0, uv.y));
  c += k * vec3(0.8, 0.97, 1.0);

  // Couleurs franches et ombres débouchées, façon Aero
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, 1.2);
  c = c * 0.9 + 0.06 + vec3(0.0, 0.02, 0.04) * (1.0 - l);

  // Halo : les zones claires débordent, voile laiteux général
  c += max(b - 0.62, 0.0) * 1.1 + b * 0.08;

  // Brume lumineuse vers la surface, touche rosée façon Aero
  c = mix(c, vec3(0.92, 0.97, 1.0), 0.08 * smoothstep(0.55, 1.0, uv.y));
  c = mix(c, vec3(1.0, 0.86, 0.96), 0.05 * smoothstep(0.6, 1.0, uv.y) * (0.5 + 0.5 * sin(uv.x * 3.0 + u_time * 0.1)));

  vec2 d = v_uv - 0.5;
  c *= 1.0 - dot(d, d) * 0.5;
  c = clamp(c, 0.0, 1.0);

  // Tramage ordonné 4x4 et réduction des couleurs
  ivec2 px = ivec2(gl_FragCoord.xy) % 4;
  float stepSize = 1.0 / (u_colours - 1.0);
  c += (BAYER[px.x][px.y] - 0.5) * stepSize;
  c = floor(c * (u_colours - 1.0) + 0.5) / (u_colours - 1.0);

  o = vec4(c, 1.0);
}`;

let gl;
let uniforms;
let texScene;
let texBloom;

function setupGL() {
  gl = screen.getContext('webgl2', { antialias: false, depth: false, alpha: false });
  if (!gl) return false;
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const makeTex = (unit) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  texScene = makeTex(0);
  texBloom = makeTex(1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

  uniforms = {};
  for (const n of ['u_scene', 'u_bloom', 'u_res', 'u_time', 'u_colours']) {
    uniforms[n] = gl.getUniformLocation(prog, n);
  }
  gl.uniform1i(uniforms.u_scene, 0);
  gl.uniform1i(uniforms.u_bloom, 1);
  return true;
}

function resize() {
  W = Math.max(1, Math.floor(innerWidth / CONFIG.pixel));
  H = Math.max(1, Math.floor(innerHeight / CONFIG.pixel));
  scene.width = screen.width = W;
  scene.height = screen.height = H;
  bloom.width = Math.max(1, Math.round(W / 6));
  bloom.height = Math.max(1, Math.round(H / 6));
  if (gl) gl.viewport(0, 0, W, H);
}

// --- Boucle ---
let reefPos = Math.random() * 10000;
let last = performance.now();
let t = 0;

function render(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  t += dt;
  const base = CONFIG.baseSpeed * H;
  mouse.x += (mouse.tx - mouse.x) * Math.min(1, dt * 3);
  mouse.y += (mouse.ty - mouse.y) * Math.min(1, dt * 3);
  const mx = (mouse.x - 0.5) * CONFIG.mouse * W;
  const my = (mouse.y - 0.5) * CONFIG.mouse * H;

  // Décor : panorama 360° qui boucle sans raccord, vitesse 1
  const th = H * 1.08;
  const tw = (reef.naturalWidth * th) / reef.naturalHeight;
  reefPos = (reefPos + base * dt) % tw;
  const rx = -reefPos - mx * 0.5;
  const ry = (H - th) / 2 - my * 0.5;
  for (let x = rx - tw; x < W; x += tw) ctx.drawImage(reef, x, ry, tw, th);

  // Poussières lointaines
  ctx.fillStyle = '#ffffff';
  for (const m of motes) {
    m.x -= base * (0.3 + m.depth * 0.9) * dt;
    if (m.x < -10) resetMote(m, false);
    const y = m.y + Math.sin(t * 0.6 + m.phase) * 6 - my * m.depth;
    ctx.globalAlpha = m.a * (0.6 + 0.4 * Math.sin(t * 2 + m.phase));
    ctx.beginPath();
    ctx.arc(m.x - mx * m.depth, y, m.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Poissons, du plus loin au plus proche
  fishes.sort((a, b) => a.depth - b.depth);
  const fleeR = CONFIG.fleeRadius * H;
  for (const b of pointer.bursts) {
    for (const f of fishes) {
      const px = f.x - mx * (0.6 + f.depth) + f.w / 2;
      const py = f.y0 - my * (0.6 + f.depth) + f.h / 2;
      scare(f, px, py, fleeR * 2, 0.6);
    }
  }
  for (const f of fishes) {
    const s = Math.sin(t * f.freq + f.phase);
    const sx = f.x - mx * (0.6 + f.depth);
    const y = f.y0 + s * f.amp - my * (0.6 + f.depth);
    if (pointer.inside) scare(f, sx + f.w / 2, y + f.h / 2, fleeR + f.w * 0.4, CONFIG.fleeForce * dt);

    const damp = Math.exp(-dt * 1.2);
    f.vx *= damp;
    f.vy *= damp;
    f.panic *= Math.exp(-dt * 1.2);
    f.x += (f.vx - base * f.mult) * dt;
    f.y0 = Math.min(H * 0.86, Math.max(H * 0.02, f.y0 + f.vy * dt));
    if (f.x < -f.w * 1.3 || f.x > W + f.w * 2) resetFish(f, false);

    // Demi-tour si la fuite l'emporte sur la nage vers la gauche
    const dir = f.vx - base * f.mult > 0 ? -1 : 1;
    f.face += (dir - f.face) * Math.min(1, dt * 6);
    f.tail += dt * f.wiggle * (1 + f.panic * 2.5);
    const tilt = -Math.cos(t * f.freq + f.phase) * f.amp * f.freq * 0.004
      - Math.max(-0.5, Math.min(0.5, f.vy / H)) * f.face;
    const tail = 1 + Math.sin(f.tail + f.phase) * (0.02 + f.panic * 0.03);
    drawFish(ctx, f.v, sx, y, f.w, f.h, f.art.flip * tail * f.face, tilt);
  }

  // Bulles
  bubbleClock += dt;
  if (bubbleClock > 0.3) {
    bubbleClock = 0;
    spawnBubble();
  }
  // Traînée de bulles derrière le curseur, gerbe au clic
  if (pointer.inside && pointer.trail > 26) {
    pointer.trail = 0;
    cursorBubble(rand(3, 8), 0);
  }
  for (const b of pointer.bursts) {
    for (let i = 0; i < 12; i++) cursorBubble(rand(4, 14), 18);
  }
  pointer.bursts.length = 0;
  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    b.y -= b.rise * dt;
    b.x -= base * (0.5 + b.depth) * dt;
    if (b.y < -b.size) {
      bubbles.splice(i, 1);
      continue;
    }
    const sx = Math.sin(t * 2 + b.phase) * b.sway;
    const p = b.fixed ? 0 : b.depth;
    ctx.globalAlpha = Math.min(1, 0.5 + b.depth * 0.4);
    ctx.drawImage(bubbleArt, b.x + sx - mx * p - b.size / 2, b.y - my * p - b.size / 2, b.size, b.size);
  }
  ctx.globalAlpha = 1;

  // Gros poissons flous au premier plan (profondeur de champ)
  frontClock -= dt;
  if (frontClock < 0) {
    frontClock = rand(...CONFIG.frontFishEvery);
    spawnFrontFish();
  }
  for (let i = frontFishes.length - 1; i >= 0; i--) {
    const f = frontFishes[i];
    f.x -= base * f.mult * dt;
    if (f.x < -f.w * 1.5) {
      frontFishes.splice(i, 1);
      continue;
    }
    f.sx = f.x - mx * 2;
    f.sy = f.y + Math.sin(t * 0.4 + f.phase) * H * 0.02 - my * 2;
    drawFish(ctx, f.art.blurred, f.sx, f.sy, f.w, f.h, f.art.flip, 0);
  }
  drawCursor();

  if (gl) {
    bctx.filter = 'blur(4px)';
    bctx.drawImage(scene, 0, 0, bloom.width, bloom.height);
    bctx.filter = 'none';
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texScene);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scene);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texBloom);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bloom);
    gl.uniform2f(uniforms.u_res, W, H);
    gl.uniform1f(uniforms.u_time, t);
    gl.uniform1f(uniforms.u_colours, CONFIG.colours);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  requestAnimationFrame(render);
}

function trackPointer(e) {
  const x = e.clientX / CONFIG.pixel;
  const y = e.clientY / CONFIG.pixel;
  if (pointer.inside) pointer.trail += Math.hypot(x - pointer.x, y - pointer.y);
  pointer.x = x;
  pointer.y = y;
  pointer.inside = true;
  pointer.visible = e.pointerType !== 'touch';
  mouse.tx = e.clientX / innerWidth;
  mouse.ty = e.clientY / innerHeight;
}

addEventListener('pointermove', trackPointer);
addEventListener('pointerdown', (e) => {
  trackPointer(e);
  pointer.bursts.push(1);
  pointer.pressing = true;
});
addEventListener('pointerup', () => { pointer.pressing = false; });
addEventListener('pointercancel', () => { pointer.pressing = false; });
document.documentElement.addEventListener('pointerleave', () => { pointer.inside = pointer.visible = false; });
addEventListener('blur', () => { pointer.inside = false; });

let resizeTimer;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resize();
    for (const f of fishes) resetFish(f, true);
    for (const m of motes) resetMote(m, true);
  }, 150);
});

async function start() {
  // Sans WebGL 2, on affiche la scène brute à la place
  if (!setupGL()) {
    scene.id = 'screen';
    screen.replaceWith(scene);
  }
  resize();

  const [reefImg, ...imgs] = await Promise.all([
    loadImage(REEF_SRC),
    ...FISH.map((f) => loadImage(f.src)),
  ]);
  reef = reefImg;
  fishArt = imgs.map((img, i) => ({
    flip: FISH[i].facing === 'right' ? -1 : 1,
    scale: FISH[i].scale || 1,
    near: variant(img, 300, 0, 0.06),
    far: variant(img, 200, 1.2, 0.42),
    blurred: variant(img, 420, 0, 0.1),
  }));
  bubbleArt = makeBubbleArt();

  for (const c of Object.values(CURSORS)) c.img = await loadImage(c.src);
  document.body.append(cursorCanvas);
  document.body.classList.add('drawn-cursor');   // masque le curseur natif

  for (let i = 0; i < CONFIG.fishCount; i++) {
    const f = {};
    resetFish(f, true);
    fishes.push(f);
  }
  for (let i = 0; i < 70; i++) {
    const m = {};
    resetMote(m, true);
    motes.push(m);
  }

  last = performance.now();
  requestAnimationFrame(render);
}

start();
