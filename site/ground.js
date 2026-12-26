// The ground an idea stands on, in 3D. Every tested setting is a point; its height is the Sharpe ratio after costs.
// The water is whichever did better over the same days: holding, or cash. Land above water beat it.
// Written straight on WebGL2: no library, about 10,000 points, and it only draws when something moves.

const N = 8; // steps between two tested settings
const VERT = `#version 300 es
in vec3 p; in vec3 n; in float v; uniform mat4 m; out vec3 vn; out float vv; out vec3 vp;
void main(){ vn=n; vv=v; vp=p; gl_Position=m*vec4(p,1.); }`;
const FRAG = `#version 300 es
precision highp float; in vec3 vn; in float vv; in vec3 vp; out vec4 o;
uniform int kind; uniform float water, step_, alpha, dim; uniform vec3 deep, low, mid, high, line, sea;
void main(){
  vec3 L=normalize(vec3(-.55,.95,.45)), nn=normalize(vn); float d=clamp(dot(nn,L),0.,1.);
  if(kind==1){ float e=.16*pow(1.-abs(nn.y),2.); o=vec4(sea+e,alpha); return; }
  if(kind==2){ vec3 c=mix(low*.72,low*.9,clamp(vp.y+.6,0.,1.)); if(vv<water) c=mix(c,deep,.55); float s=abs(fract(vv/step_-.5)-.5)/max(fwidth(vv/step_),1e-5); c=mix(line,c,.75+.25*clamp(s,0.,1.)); o=vec4(c,1.); return; }
  float up=vv-water; vec3 c;
  if(up<0.) c=mix(low,deep,clamp(-up*1.1+.35,0.,1.));
  else c=up<.45? mix(low,mid,up/.45) : mix(mid,high,clamp((up-.45)/.6,0.,1.));
  c*=.62+.48*d;
  float w=fwidth(vv/step_), f=abs(fract(vv/step_-.5)-.5)/max(w,1e-5), thick=abs(fract(vv/(step_*4.)-.5)-.5)/max(fwidth(vv/(step_*4.)),1e-5);
  float a=(1.-smoothstep(.4,1.3,f))*.42*(1.-smoothstep(.35,.7,w)); a=max(a,(1.-smoothstep(.8,1.8,thick))*.62);
  c=mix(c,line,a);
  float shore=1.-smoothstep(1.,2.6,abs(up)/max(fwidth(vv),1e-5)); c=mix(c,vec3(1.),shore*.85);
  o=vec4(c*dim,1.);
}`;

const rgb = (s) => { const m = s.trim().match(/^#(..)(..)(..)$/); return m ? m.slice(1).map((x) => parseInt(x, 16) / 255) : [0.5, 0.5, 0.5]; };
const smooth = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Smooth surface through every tested point, never above or below its four neighbours. */
function fill(h, w) {
  const size = (w - 1) * N + 1, out = new Float32Array(size * size), at = (x, y) => h[Math.max(0, Math.min(w - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = Math.min(w - 2, Math.floor(i / N)), y = Math.min(w - 2, Math.floor(j / N)), u = i / N - x, v = j / N - y;
    const row = (k) => smooth(at(x - 1, y + k), at(x, y + k), at(x + 1, y + k), at(x + 2, y + k), u);
    const four = [at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)];
    out[j * size + i] = Math.max(Math.min(...four), Math.min(Math.max(...four), smooth(row(-1), row(0), row(1), row(2), v)));
  }
  return out;
}

/** Draw into `box`. Returns { show, flood, select, destroy } or null when there is no WebGL2. */
export function createGround(box, { onPick = () => {}, label = '' } = {}) {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const compile = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  const U = Object.fromEntries(['m', 'kind', 'water', 'step_', 'alpha', 'dim', 'deep', 'low', 'mid', 'high', 'line', 'sea'].map((k) => [k, gl.getUniformLocation(prog, k)]));
  const A = ['p', 'n', 'v'].map((k) => gl.getAttribLocation(prog, k)), buffer = () => gl.createBuffer();
  const land = { data: buffer(), index: buffer() }, wall = buffer(), sea = buffer();

  canvas.tabIndex = 0; canvas.setAttribute('role', 'application');
  const layer = document.createElement('div'); layer.className = 'marks'; layer.setAttribute('aria-hidden', 'true');
  const pin = tag('pin'), tip = tag('tip'), axes = ['ax a0', 'ax a1', 'ax an', 'ax b0', 'ax b1', 'ax bn', 'ax wl'].map(tag), say = document.createElement('p');
  say.className = 'sr'; say.setAttribute('aria-live', 'polite');
  box.replaceChildren(canvas, layer, say);
  function tag(c) { const e = document.createElement('span'); e.className = c; layer.append(e); return e; }

  let M = null, t = 0, goal = 0, yaw = -0.62, pitch = 0.62, vy = 0, W = 0, H = 0, mat = null, frame = 0, dirty = true, pickAt = null, anim = null, intro = 1, lost = false, C = null;
  const w = 13, size = (w - 1) * N + 1, verts = new Float32Array(size * size * 7);
  {
    const idx = new Uint32Array((size - 1) * (size - 1) * 6); let k = 0;
    for (let j = 0; j < size - 1; j++) for (let i = 0; i < size - 1; i++) { const a = j * size + i; idx.set([a, a + size, a + 1, a + 1, a + size, a + size + 1], k); k += 6; }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, land.index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  }
  const X = (i) => i / (size - 1) * 2 - 1, y3 = (v) => ((v - M.lo) / (M.hi - M.lo) - 0.5) * 0.95;
  const level = () => (M.b ? M.a.water + (M.b.water - M.a.water) * t : M.a.water), value = (k) => (M.b ? M.fa[k] + (M.fb[k] - M.fa[k]) * t : M.fa[k]);
  const own = () => (M.b ? M.a.own + (M.b.own - M.a.own) * t : M.a.own);

  function build() {
    const hs = new Float32Array(size * size);
    for (let k = 0; k < hs.length; k++) hs[k] = y3(value(k)) * intro + (1 - intro) * -0.475;
    const d = 2 / (size - 1);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const k = j * size + i, l = hs[j * size + Math.max(0, i - 1)], r = hs[j * size + Math.min(size - 1, i + 1)], u = hs[Math.max(0, j - 1) * size + i], n = hs[Math.min(size - 1, j + 1) * size + i];
      const nx = (l - r) / (2 * d), nz = (u - n) / (2 * d), q = 1 / Math.hypot(nx, 1, nz);
      verts.set([X(i), hs[k], X(j), nx * q, q, nz * q, value(k)], k * 7);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, land.data); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
    const s = [], base = -0.62, edge = (pick, n) => { for (let i = 0; i < size - 1; i++) { const a = pick(i), b = pick(i + 1), A3 = [X(a[0]), 0, X(a[1])], B3 = [X(b[0]), 0, X(b[1])], ka = a[1] * size + a[0], kb = b[1] * size + b[0], put = (P, y, v) => s.push(P[0], y, P[2], ...n, v); put(A3, base, M.lo); put(B3, base, M.lo); put(A3, hs[ka], value(ka)); put(B3, base, M.lo); put(B3, hs[kb], value(kb)); put(A3, hs[ka], value(ka)); } };
    edge((i) => [i, size - 1], [0, 0, 1]); edge((i) => [i, 0], [0, 0, -1]); edge((i) => [0, i], [-1, 0, 0]); edge((i) => [size - 1, i], [1, 0, 0]);
    M.walls = s.length / 7; gl.bindBuffer(gl.ARRAY_BUFFER, wall); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(s), gl.DYNAMIC_DRAW);
    const y = y3(level()), e = 1.002, q = [], face = (a, b, c, f, n) => [a, b, c, a, c, f].forEach((P) => q.push(...P, ...n, level()));
    face([-e, y, -e], [-e, y, e], [e, y, e], [e, y, -e], [0, 1, 0]);
    if (y > base) for (const [a, b, n] of [[[-e, e], [e, e], [0, 0, 1]], [[e, -e], [-e, -e], [0, 0, -1]], [[-e, -e], [-e, e], [-1, 0, 0]], [[e, e], [e, -e], [1, 0, 0]]]) face([a[0], base, a[1]], [b[0], base, b[1]], [b[0], y, b[1]], [a[0], y, a[1]], n);
    M.sea = q.length / 7; gl.bindBuffer(gl.ARRAY_BUFFER, sea); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(q), gl.DYNAMIC_DRAW);
    dirty = false;
  }

  function camera() {
    const wide = W / H, f = 1 / Math.tan(0.31), far = Math.max(wide > 1.05 ? 4.8 : 4.95, 5.4 / Math.min(1.25, wide)), cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), near = 0.5, end = 20;
    const R = [cy, sy * sp, -sy * cp, 0, cp, sp, sy, -cy * sp, cy * cp]; // column by column
    const P = [f / wide, f, (end + near) / (near - end), (2 * end * near) / (near - end)], up = 0.24;
    const tr = [0, up * cp, up * sp - far], m = new Float32Array(16);
    for (let c = 0; c < 3; c++) { m[c * 4] = P[0] * R[c * 3]; m[c * 4 + 1] = P[1] * R[c * 3 + 1]; m[c * 4 + 2] = P[2] * R[c * 3 + 2]; m[c * 4 + 3] = -R[c * 3 + 2]; }
    m[12] = P[0] * tr[0]; m[13] = P[1] * tr[1]; m[14] = P[2] * tr[2] + P[3]; m[15] = -tr[2];
    return m;
  }
  const project = (x, y, z) => { const q = mat[3] * x + mat[7] * y + mat[11] * z + mat[15]; return [((mat[0] * x + mat[4] * y + mat[8] * z + mat[12]) / q * 0.5 + 0.5) * W, (0.5 - (mat[1] * x + mat[5] * y + mat[9] * z + mat[13]) / q * 0.5) * H, q]; };
  const put = (e, [x, y], text) => { e.hidden = false; if (text !== undefined && e.textContent !== text) e.textContent = text; e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; };

  function draw() {
    frame = 0;
    if (!M || lost || !canvas.isConnected) return;
    const box2 = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, box2.width < 700 ? 1.75 : 2);
    if (!box2.width) return;
    if (W !== box2.width || H !== box2.height || canvas.width !== Math.round(box2.width * dpr)) { W = box2.width; H = box2.height; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    let more = false; const now = performance.now();
    if (anim) { const k = Math.min(1, (now - anim.at) / anim.ms); if (anim.what === 'intro') intro = ease(k); else t = anim.from + (goal - anim.from) * ease(k); dirty = true; if (k < 1) more = true; else { const done = anim.done; anim = null; done?.(); } }
    if (Math.abs(vy) > 0.0004) { yaw += vy; vy *= 0.93; more = true; }
    if (dirty) build();
    if (!C) { const s = getComputedStyle(box), g = (k) => rgb(s.getPropertyValue(k)); C = { deep: g('--land-deep'), low: g('--land-low'), mid: g('--land-mid'), high: g('--land-high'), line: g('--land-line'), sea: g('--sea') }; }
    mat = camera();
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
    gl.useProgram(prog); gl.uniformMatrix4fv(U.m, false, mat); gl.uniform1f(U.water, level()); gl.uniform1f(U.step_, M.step); gl.uniform1f(U.dim, 1);
    for (const k of ['deep', 'low', 'mid', 'high', 'line', 'sea']) gl.uniform3fv(U[k], C[k]);
    const use = (b) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); [[0, 3, 0], [1, 3, 12], [2, 1, 24]].forEach(([i, n, off]) => { if (A[i] < 0) return; gl.enableVertexAttribArray(A[i]); gl.vertexAttribPointer(A[i], n, gl.FLOAT, false, 28, off); }); };
    gl.disable(gl.BLEND); gl.uniform1i(U.kind, 0); use(land.data); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, land.index); gl.drawElements(gl.TRIANGLES, (size - 1) * (size - 1) * 6, gl.UNSIGNED_INT, 0);
    gl.uniform1i(U.kind, 2); use(wall); gl.drawArrays(gl.TRIANGLES, 0, M.walls);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.uniform1i(U.kind, 1); gl.uniform1f(U.alpha, 0.62); use(sea); gl.drawArrays(gl.TRIANGLES, 0, M.sea); gl.depthMask(true);
    labels();
    if (more) ask();
  }
  function ask() { frame ||= requestAnimationFrame(draw); }

  const spot = (x, y) => [x / (w - 1) * 2 - 1, y / (w - 1) * 2 - 1];
  /** Where a setting between two tested ones sits on the grid. */
  const along = (grid, v) => { let k = 0; while (k < grid.length - 2 && grid[k + 1] < v) k++; return Math.max(0, Math.min(grid.length - 1, k + (v - grid[k]) / (grid[k + 1] - grid[k]))); };
  function labels() {
    const { A: ga, B: gb } = M, [x, z] = spot(along(ga.grid, M.at[0]), along(gb.grid, M.at[1])), h = y3(own()) * intro + (1 - intro) * -0.475, foot = project(x, h, z);
    put(pin, foot, M.name); pin.style.setProperty('--s', `${Math.max(0, Math.round(foot[0] - 14 + pin.offsetWidth + 6 - W))}px`); pin.classList.toggle('under', own() <= level());
    const front = Math.cos(yaw) >= 0 ? 1 : -1, side = Math.sin(yaw) >= 0 ? -1 : 1, base = -0.7;
    put(axes[0], project(-0.94, base, front * 1.1), String(ga.grid[0])); put(axes[1], project(0.86, base, front * 1.12), String(ga.grid.at(-1))); put(axes[2], project(0, base - 0.05, front * 1.24), ga.name);
    put(axes[3], project(side * 1.1, base, -0.94), String(gb.grid[0])); put(axes[4], project(side * 1.12, base, 0.86), String(gb.grid.at(-1))); put(axes[5], project(side * 1.2, base - 0.05, 0), gb.name);
    put(axes[6], project(-side * 1.02, y3(level()), front * 1.02), 'Water line'); axes[6].hidden = intro < 0.99;
    for (const e of axes) { const x = Number(e.style.transform.match(/\(([-\d.]+)/)?.[1]), wide = e.offsetWidth, off = parseFloat(getComputedStyle(e).marginLeft) || 0, min = 2 - off, max = W - wide - 2 - off; if (x < min || x > max) e.style.transform = e.style.transform.replace(/\([-\d.]+/, `(${Math.max(min, Math.min(max, x)).toFixed(1)}`); }
    if (pickAt) { const [i, j] = pickAt, k = j * N * size + i * N, [px, pz] = spot(i, j); const at = project(px, y3(value(k)), pz); at[0] = Math.max(-8, Math.min(at[0], W - tip.offsetWidth - 18)); put(tip, at); } else tip.hidden = true;
  }
  const num = (v) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
  function describe([i, j]) { const v = value(j * N * size + i * N), up = v - level(); return `${M.words(M.A.grid[i], M.B.grid[j])}: Sharpe ${num(v)}, ${up > 0 ? 'above' : 'under'} water by ${Math.abs(up).toFixed(2)}`; }
  function pick(at, aloud) { pickAt = at; if (at) { const text = describe(at); tip.textContent = text; if (aloud) say.textContent = text; } onPick(at && { a: M.A.grid[at[0]], b: M.B.grid[at[1]] }); ask(); }
  function nearest(e) { const r = canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; let best = null, d = 34 ** 2, depth = 99; for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) { const [x, z] = spot(i, j), q = project(x, y3(value(j * N * size + i * N)), z), far = (q[0] - px) ** 2 + (q[1] - py) ** 2; if (far < d - 60 || (far < 34 ** 2 && Math.abs(far - d) < 60 && q[2] < depth)) { d = far; depth = q[2]; best = [i, j]; } } return best; }

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0, id: e.pointerId, touch: e.pointerType === 'touch' }; vy = 0; canvas.setPointerCapture?.(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!M || !mat) return;
    if (!drag) { if (e.pointerType === 'mouse') pick(nearest(e)); return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.moved > 5) { yaw += dx * 0.0075; vy = dx * 0.0075; if (!drag.touch) pitch = Math.max(0.22, Math.min(1.45, pitch + dy * 0.006)); if (pickAt) pick(null); ask(); }
  });
  const up = (e) => { if (drag && drag.moved <= 5 && M && mat) pick(nearest(e), true); if (still()) vy = 0; drag = null; ask(); };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerleave', () => { if (!drag && document.activeElement !== canvas) pick(null); });
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (step && M) { e.preventDefault(); const [i, j] = pickAt ?? [Math.round(along(M.A.grid, M.at[0])), Math.round(along(M.B.grid, M.at[1]))]; pick([Math.max(0, Math.min(w - 1, i + step[0])), Math.max(0, Math.min(w - 1, j + step[1]))], true); }
    if (e.key === ',' || e.key === '.') { yaw += e.key === ',' ? -0.2 : 0.2; ask(); }
    if (e.key === 'Escape') pick(null);
  });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (lost) return; lost = true; box.dispatchEvent(new CustomEvent('ground-lost')); });
  const watch = new ResizeObserver(ask); watch.observe(box);
  const theme = new MutationObserver(() => { C = null; ask(); }); theme.observe(document.documentElement, { attributes: true });
  const dark = matchMedia('(prefers-color-scheme: dark)'), flip = () => { C = null; ask(); }; dark.addEventListener('change', flip);

  return {
    /** a, b: { heights, water, own } on the search and the unseen prices. b may be missing. */
    show({ A: ga, B: gb, a, b = null, at, name, words, flooded = false, grow = false }) {
      const all = [...a.heights, a.own, a.water, ...(b ? [...b.heights, b.own, b.water] : [])], lo = Math.min(...all, 0), hi = Math.max(...all, 0.5), span = hi - lo;
      M = { A: ga, B: gb, a, b, at, name, words, lo: lo - span * 0.04, hi: hi + span * 0.04, step: span > 3 ? 0.2 : 0.1, fa: fill(a.heights, w), fb: b && fill(b.heights, w), walls: 0, sea: 0 };
      t = goal = flooded && b ? 1 : 0; dirty = true; pickAt = null; anim = null; intro = 1;
      canvas.setAttribute('aria-label', `${label} Use the arrow keys to read each setting, and comma or full stop to turn it.`);
      if (grow && !still()) { intro = 0; anim = { what: 'intro', at: performance.now(), ms: 1100 }; }
      ask();
    },
    flood(on, done) { if (!M?.b) return; goal = on ? 1 : 0; if (still()) { t = goal; dirty = true; ask(); done?.(); return; } anim = { what: 'flood', from: t, at: performance.now(), ms: 2600, done }; ask(); },
    select: (a, b) => { const i = M.A.grid.indexOf(a), j = M.B.grid.indexOf(b); pick(i >= 0 && j >= 0 ? [i, j] : null); },
    get flooded() { return goal === 1; },
    destroy() { lost = true; watch.disconnect(); theme.disconnect(); dark.removeEventListener('change', flip); cancelAnimationFrame(frame); gl.getExtension('WEBGL_lose_context')?.loseContext(); box.replaceChildren(); },
  };
}

/** The same ground as a flat map of buttons: for no WebGL, and for anyone who wants the numbers. */
export function flatGround(box, { A: ga, B: gb, a, b = null, at, words, flooded = false }) {
  const src = flooded && b ? b : a, table = document.createElement('table'), cap = document.createElement('caption'), near = (g, v) => g.reduce((k, x, i) => (Math.abs(x - v) < Math.abs(g[k] - v) ? i : k), 0), me = [near(ga.grid, at[0]), near(gb.grid, at[1])];
  cap.textContent = `Sharpe ratio of each version. Across: ${ga.name.toLowerCase()}. Down: ${gb.name.toLowerCase()}. The water line is ${src.water.toFixed(2)}.`;
  const head = document.createElement('tr'); head.append(document.createElement('td'), ...ga.grid.map((v) => cell('th', v)));
  const body = [...gb.grid.keys()].reverse().map((j) => { const r = document.createElement('tr'); r.append(cell('th', gb.grid[j]), ...ga.grid.map((v, i) => { const h = src.heights[j * ga.grid.length + i], c = cell('td', h.toFixed(1).replace('-', '−')); c.className = `${h > src.water ? 'dry' : 'wet'}${me[0] === i && me[1] === j ? ' me' : ''}`; c.title = words(v, gb.grid[j]); return c; })); return r; });
  function cell(tag, v) { const e = document.createElement(tag); e.textContent = v; return e; }
  table.className = 'flat'; table.append(cap, head, ...body);
  const scroll = document.createElement('div'); scroll.className = 'scroll'; scroll.append(table); box.replaceChildren(scroll);
}
