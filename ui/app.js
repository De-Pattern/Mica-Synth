// ===================== mica surface =====================
'use strict';
const $ = id => document.getElementById(id), clamp = (x, a, b) => x < a ? a : x > b ? b : x;
let ctx = null, node = null, ti = 0, T = TABLES[0].make(), P = P0(), tool = 0, hold = false, octave = 0, lvl = 0;
let G = { strike: { x: 0, y: 0, r: 0.45 }, scan: { x: 0, y: 0.4, r: 0.3 }, air: { x: 0, y: 0, r: 0.36 } };
const O = new Float32Array(NF * NP), E = new Float32Array(NF * NP); let oLive = false, page = 0, tableName = 'Shell';
const HP = {}, HU = {}, motion = {}; let armed = false, take = null, learnOn = false;   // HU: every host parameter by id (PDEF in core.js), [get, set] in its own units; HP: the same as 0 to 1, for MIDI in a browser
// Inside the plugin the engine is C++ (bridge.js): the page sends it parameters by name, the sequence, the table and recorded motion,
// and the plugin sends back the state, what the host or a MIDI control moved, and what the engine is doing.
const NATIVE = !!window.micaNative; let synced = !NATIVE, sent = {}, sentS = '', dirtyBase = false, holdSent = -1, VERSION = '', SCALE = 1; const motSent = {};
let viz = { pos: 0.3, spec: null, rms: 0, active: 0 }, dirtyP = true, dirtyT = true, dirtyDraw = true, tSent = 0;
const held = new Set(), PAINT = [];

function mkSlider(parent, o) {
  const row = document.createElement('div'); row.className = 'srow';
  row.innerHTML = '<span class="lab">' + o.label + '</span><button class="sl grab" aria-label="' + o.label + '. Drag left and right."><span class="tr"></span><span class="sf"></span><span class="sk"></span></button><span class="num sv" style="font-size:19px;width:46px;text-align:right"></span>';
  parent.appendChild(row); const el = row.querySelector('.sl');
  const to01 = v => o.log ? Math.log(v / o.min) / Math.log(o.max / o.min) : (v - o.min) / (o.max - o.min), from01 = t => o.log ? o.min * Math.pow(o.max / o.min, t) : o.min + (o.max - o.min) * t;
  const paint = () => { const v = o.get(), t = clamp(to01(v), 0, 1), x = 'calc(8px + ' + t + ' * (100% - 16px))'; row.querySelector('.sk').style.left = x; row.querySelector('.sf').style.width = x; row.querySelector('.sv').textContent = o.fmt ? o.fmt(v) : Math.round(t * 100); if (o.name) row.querySelector('.lab').textContent = o.name(); };
  let dn = false; const drag = e => { const r = el.getBoundingClientRect(), pad = 8 / el.offsetWidth; o.set(from01(clamp(((e.clientX - r.left) / r.width - pad) / (1 - 2 * pad), 0, 1))); paint(); };
  el.addEventListener('pointerdown', e => { if (e.button) return; el.setPointerCapture(e.pointerId); dn = true; drag(e); }); el.addEventListener('pointermove', e => { if (dn) drag(e); });
  el.addEventListener('pointerup', () => { dn = false; }); el.addEventListener('pointercancel', () => { dn = false; });
  if (o.def !== undefined) el.addEventListener('dblclick', () => { o.set(o.def); paint(); });
  if (o.id) HU[o.id] = [o.get, v => { (o.hset || o.set)(v); paint(); }];
  PAINT.push(paint); paint(); return paint;
}
function fit() { const s = Math.min(innerWidth / 1280, innerHeight / 830), st = $('stage'); st.style.transform = 'scale(' + s + ')'; st.style.left = Math.max(0, (innerWidth - 1280 * s) / 2) + 'px'; }
addEventListener('resize', fit); fit();

// ---------- the dials become the engine's numbers ----------
function touch() { const s = G.strike, c = G.scan, a = G.air, e = strikeEnv(s.r, s.x, s.y);
  P.atk = e.atk; P.dec = e.dec; P.rel = e.rel; P.sus = e.sus;
  P.scanRate = 0.02 * Math.pow(300, (c.x + 1) / 2); P.scanDepth = clamp((1 - c.y) / 2, 0, 1); P.pos = c.r;
  P.stretch = a.x * 0.35; P.fx.room.size = clamp(0.5 - a.y * 0.5, 0, 1); P.fx.room.on = a.r > 0.01 ? 1 : 0; P.fx.room.mix = a.r * 0.7;
  dirtyP = true; }
for (const o of ['strike', 'scan', 'air']) for (const k of ['x', 'y', 'r']) HU[o + '.' + k] = [() => G[o][k], v => { G[o][k] = v; touch(); paintOrbs(); }];
const flatU = () => { const f = {}; for (const d of PDEF) f[d[0]] = +HU[d[0]][0](); return f; };
// a recorded scan plays in the engine, so its position is not sent from here while it does
const motionPlaying = id => NATIVE && id === 'scan.r' && !!motion.scan && !!(viz.mot & 1) && !(down && tool === 0);
const seqText = () => JSON.stringify({ draw: P.seq.draw, notes: P.seq.notes, act: P.seq.act });
function push() { if (!node) return;
  if (NATIVE) { if (!synced) return; dirtyP = false; const now = performance.now(), f = flatU(); let pick = '', big = 0;
    for (const id in f) { if (f[id] === sent[id] || motionPlaying(id)) continue; const dd = sent[id] === undefined ? 1 : Math.abs(p01(id, f[id]) - p01(id, sent[id])); if (dd > big) { big = dd; pick = id; } node.port.postMessage({ type: 'set', id, v: f[id] }); sent[id] = f[id]; }
    if (learnOn === 1 && pick) learnPick(pick);
    const s = seqText(); if (s !== sentS) { sentS = s; node.port.postMessage({ type: 'S', S: JSON.parse(s) }); }
    if (dirtyBase && now - tSent > 50) { node.port.postMessage({ type: 'T', d: b64t(T), name: tableName, ti }); dirtyBase = false; tSent = now; }
    TOOL.forEach((tl, i) => { const m = motion[tl.name] || null; if (m === (motSent[tl.name] || null)) return; motSent[tl.name] = m; const st = m ? Math.ceil(m.pts.length / 500) : 1;
      node.port.postMessage({ type: 'motion', tool: i, len: m ? Math.round(m.len) : 0, pts: m ? m.pts.filter((_, k) => k % st === 0 || k === m.pts.length - 1).map(q => [Math.round(q[0]), +q[1].toFixed(4), +q[2].toFixed(4)]) : [] }); });
    const h = down && motion[TOOL[tool].name] ? tool : -1; if (h !== holdSent) { if (holdSent >= 0) node.port.postMessage({ type: 'hold', tool: holdSent, on: 0 }); if (h >= 0) node.port.postMessage({ type: 'hold', tool: h, on: 1 }); holdSent = h; }
    return; }
  if (dirtyP) { node.port.postMessage({ type: 'P', P }); dirtyP = false; } const now = performance.now(); if (dirtyT && now - tSent > 50) { node.port.postMessage({ type: 'T', T: oLive ? E : T }); dirtyT = false; tSent = now; } }

// ---------- tables ----------
$('tables').innerHTML = TABLES.map((m, i) => '<button class="mat" data-i="' + i + '" aria-pressed="' + (i === 0) + '"><i></i><b>' + m.name + '</b><span class="lab">' + m.note + '</span></button>').join('');
function setTable(i, data, name, quiet) { ti = i; T = data || TABLES[i].make(); if (data && !quiet) dirtyBase = true; document.querySelectorAll('.mat').forEach((x, n) => x.setAttribute('aria-pressed', n === ti)); tableName = name || TABLES[i].name; $('tabName').textContent = tableName; O.fill(0); oLive = false; presetName = ''; dirtyT = true; dirtyDraw = true; tSent = 0; }
$('tables').addEventListener('click', e => { const b = e.target.closest('.mat'); if (b) setTable(+b.dataset.i); });
$('bRestore').addEventListener('click', () => setTable(Math.max(0, ti)));

// ---------- import: an image is read as a picture of the table; a sound is measured into one ----------
function fft(re, im) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } } }
function fromImage(img) { const c = document.createElement('canvas'); c.width = NF; c.height = NP; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, NF, NP); g.drawImage(img, 0, 0, NF, NP); const d = g.getImageData(0, 0, NF, NP).data, out = new Float32Array(NF * NP);
  for (let j = 0; j < NF; j++) for (let k = 0; k < NP; k++) { const o = ((NP - 1 - k) * NF + j) * 4, v = (0.3 * d[o] + 0.59 * d[o + 1] + 0.11 * d[o + 2]) / 255 * (d[o + 3] / 255); out[j * NP + k] = v * v; } return out; }
function fromAudio(buf) { const x = buf.getChannelData(0), sr = buf.sampleRate, N = 4096, out = new Float32Array(NF * NP), re = new Float32Array(N), im = new Float32Array(N);
  if (x.length < N * 2) throw new Error('that sound is too short');
  // the pitch of the loudest stretch, by autocorrelation, so the partials land on its harmonics
  let best = 0, be = 0; for (let s = 0; s + N < x.length; s += N) { let e = 0; for (let i = 0; i < N; i += 4) e += x[s + i] * x[s + i]; if (e > be) { be = e; best = s; } }
  let f0 = 110, bc = 0; for (let lag = Math.floor(sr / 900); lag < Math.min(N / 2, sr / 45); lag++) { let c = 0, n0 = 0; for (let i = 0; i < N / 2; i += 2) { c += x[best + i] * x[best + i + lag]; n0 += x[best + i] * x[best + i]; } c /= n0 + 1e-9; if (c > bc * 1.03) { bc = c; f0 = sr / lag; } }
  if (bc < 0.4) f0 = 110; let mx = 1e-9;
  for (let j = 0; j < NF; j++) { const s = Math.floor(j / (NF - 1) * (x.length - N - 1)); for (let i = 0; i < N; i++) { re[i] = x[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; } fft(re, im);
    for (let k = 0; k < NP; k++) { const c = (k + 1) * f0 * N / sr, w = Math.max(1, f0 * N / sr * 0.35); let m = 0; for (let b = Math.max(1, Math.floor(c - w)); b <= Math.min(N / 2 - 1, Math.ceil(c + w)); b++) { const v = Math.hypot(re[b], im[b]); if (v > m) m = v; } out[j * NP + k] = m; if (m > mx) mx = m; } }
  for (let i = 0; i < out.length; i++) out[i] = Math.pow(out[i] / mx, 0.8); return { T: out, f0 }; }
async function importFile(f) { if (!f) return; const nm = f.name.replace(/\.[^.]+$/, '').slice(0, 22);
  try { if (f.type.indexOf('image') === 0) { const img = await createImageBitmap(f); setTable(-1, fromImage(img), nm); $('rHint').textContent = 'image read: bright is loud, up is higher'; }
    else { const ac = ctx || new (window.AudioContext || window.webkitAudioContext)(), buf = await ac.decodeAudioData(await f.arrayBuffer()), r = fromAudio(buf); setTable(-1, r.T, nm); $('rHint').textContent = 'sound measured: partials of ' + Math.round(r.f0) + ' Hz'; } }
  catch (err) { $('rHint').textContent = 'could not read that file: ' + (err && err.message ? err.message : err); } }
$('bImport').addEventListener('click', () => $('file').click()); $('file').addEventListener('change', e => { importFile(e.target.files[0]); e.target.value = ''; });
const scr = $('screen'); let dragN = 0;
scr.addEventListener('dragenter', e => { e.preventDefault(); dragN++; $('drop').style.display = 'flex'; }); scr.addEventListener('dragover', e => e.preventDefault());
scr.addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('drop').style.display = 'none'; } });
scr.addEventListener('drop', e => { e.preventDefault(); dragN = 0; $('drop').style.display = 'none'; importFile(e.dataTransfer.files[0]); });

// ---------- the screen: the table as a landscape, front frame nearest ----------
const cv = $('cv'), g2 = cv.getContext('2d'), off = document.createElement('canvas'); off.width = cv.width; off.height = cv.height; const go = off.getContext('2d');
const VW = 714, VH = 388, X0 = 84, WW = 440, SX = 130, Y0 = 344, DY = 232, HH = 64, XP = 0.62;
const px = (k, d) => X0 + Math.pow(k / (NP - 1), XP) * WW + d * SX, py = (d, m) => Y0 - d * DY - Math.sqrt(m) * HH;
function drawTable() { const V = oLive ? E : T; go.setTransform(2, 0, 0, 2, 0, 0); go.clearRect(0, 0, VW, VH); go.lineJoin = 'round';
  for (let j = NF - 1; j >= 0; j -= 2) { const d = j / (NF - 1), o = j * NP; go.beginPath(); go.moveTo(px(0, d), py(d, 0));
    for (let k = 0; k < NP; k++) go.lineTo(px(k, d), py(d, V[o + k])); go.lineTo(px(NP - 1, d), py(d, 0)); go.closePath();
    go.fillStyle = '#1b1b1c'; go.fill(); go.strokeStyle = '#2b453d'; go.lineWidth = 0.9; go.stroke(); } }
function render() { if (dirtyDraw) { drawTable(); dirtyDraw = false; } g2.setTransform(1, 0, 0, 1, 0, 0); g2.clearRect(0, 0, cv.width, cv.height); g2.drawImage(off, 0, 0); g2.setTransform(2, 0, 0, 2, 0, 0);
  const d = viz.pos, s = viz.spec; g2.strokeStyle = 'rgba(43,69,61,.8)'; g2.lineWidth = 1; g2.beginPath(); g2.moveTo(px(0, d) - 10, py(d, 0)); g2.lineTo(px(NP - 1, d) + 10, py(d, 0)); g2.stroke();
  // rest position and the reach of the scan
  const lo = clamp(P.pos - P.scanDepth / 2, 0, 1), hi = clamp(P.pos + P.scanDepth / 2, 0, 1), ex = px(NP - 1, 0) + 22; g2.strokeStyle = 'rgba(176,96,91,.55)'; g2.lineWidth = 2; g2.beginPath(); g2.moveTo(ex + lo * SX, py(lo, 0)); g2.lineTo(ex + hi * SX, py(hi, 0)); g2.stroke();
  g2.fillStyle = '#b0605b'; g2.beginPath(); g2.arc(ex + d * SX, py(d, 0), 3.5, 0, 7); g2.fill();
  if (s) { g2.beginPath(); g2.moveTo(px(0, d), py(d, 0)); for (let k = 0; k < NP; k++) g2.lineTo(px(k, d), py(d, Math.min(1.6, s[k] * 4))); g2.lineTo(px(NP - 1, d), py(d, 0));
    g2.fillStyle = 'rgba(176,96,91,' + (0.10 + 0.25 * Math.min(1, lvl * 5)).toFixed(2) + ')'; g2.fill(); g2.shadowColor = 'rgba(176,96,91,.9)'; g2.shadowBlur = 8; g2.strokeStyle = '#bc7773'; g2.lineWidth = 1.5; g2.stroke(); g2.shadowBlur = 0; }
  $('rPos').textContent = Math.round(d * 100); }
const TOOL = [
  { name: 'scan', icon: 'M4 18 L20 6 M14 6 H20 V12 M4 12 V18 H10', hint: 'drag up and down the table to choose where it is read' },
  { name: 'raise', icon: 'M4 18 C8 18 9 6 12 6 S16 18 20 18', hint: 'drag to raise partials where you touch' },
  { name: 'cut', icon: 'M4 6 C8 6 9 18 12 18 S16 6 20 6', hint: 'drag to cut partials away' },
  { name: 'smooth', icon: 'M4 9 C9 5 15 13 20 9 M4 15 C9 11 15 19 20 15', hint: 'drag to smooth the table' }
];
$('tools').innerHTML = TOOL.map((b, i) => '<button data-i="' + i + '" aria-label="' + b.name + ' tool" aria-pressed="' + (i === 0) + '"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24"><path d="' + b.icon + '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>').join('');
function paintTool() { document.querySelectorAll('#tools button').forEach((x, i) => x.setAttribute('aria-pressed', i === tool)); $('rTool').textContent = TOOL[tool].name; $('rHint').textContent = TOOL[tool].hint; }
$('tools').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; tool = +b.dataset.i; paintTool(); });
let down = false;
// one touch of a tool at (d: how far back, u: how far along the partials). A touch by hand changes the table for good;
// a recorded motion works on a layer over it that grows back, so a looping cut does not eat the table away.
function applyTool(tl, d, u, amt, temp) { if (tl === 0) { G.scan.r = d; touch(); paintOrbs(); return; }
  if (temp && !oLive) { E.set(T); oLive = true; } if (!temp) dirtyBase = true;
  const kc = Math.pow(u, 1 / XP) * (NP - 1), jc = d * (NF - 1), rk = 1.2 + kc * 0.07, src = temp ? E : T, tmp = tl === 3 ? src.slice() : null;
  for (let j = Math.max(0, Math.floor(jc - 5)); j <= Math.min(NF - 1, Math.ceil(jc + 5)); j++) for (let k = Math.max(0, Math.floor(kc - rk * 3)); k <= Math.min(NP - 1, Math.ceil(kc + rk * 3)); k++) {
    const w = Math.exp(-((j - jc) * (j - jc)) / 8 - ((k - kc) * (k - kc)) / (2 * rk * rk)) * amt, o = j * NP + k, cur = temp ? clamp(T[o] + O[o], 0, 1) : T[o]; let nv;
    if (tl === 1) nv = Math.min(1, cur + 0.1 * w); else if (tl === 2) nv = cur * (1 - Math.min(1, 0.3 * w));
    else { const a = (tmp[o] + (k > 0 ? tmp[o - 1] : tmp[o]) + (k < NP - 1 ? tmp[o + 1] : tmp[o]) + (j > 0 ? tmp[o - NP] : tmp[o]) + (j < NF - 1 ? tmp[o + NP] : tmp[o])) / 5; nv = cur + (a - cur) * Math.min(1, w); }
    if (temp) O[o] = nv - T[o]; else T[o] = nv; }
  dirtyT = true; dirtyDraw = true; }
function surf(e) { const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * VW, y = (e.clientY - r.top) / r.height * VH, d = clamp((Y0 - y) / DY, 0, 1), u = clamp((x - X0 - d * SX) / WW, 0, 1);
  if (take) take.pts.push([performance.now() - take.t0, d, u]); applyTool(tool, d, u, 1, false); }
cv.addEventListener('pointerdown', e => { if (e.button) return; cv.setPointerCapture(e.pointerId); down = true; if (armed) { delete motion[TOOL[tool].name]; take = { t0: performance.now(), pts: [] }; } surf(e); }); cv.addEventListener('pointermove', e => { if (down) surf(e); });
const surfEnd = () => { if (!down) return; down = false; if (take) { const len = performance.now() - take.t0; if (take.pts.length > 3 && len > 300) motion[TOOL[tool].name] = { pts: take.pts, len, t0: performance.now() }; take = null; armed = false; paintMotion(); } };
cv.addEventListener('pointerup', surfEnd); cv.addEventListener('pointercancel', surfEnd);
function paintMotion() { $('bRec').setAttribute('aria-pressed', armed); const n = Object.keys(motion); $('rMot').textContent = armed ? 'drag on the table now' : n.length ? 'looping: ' + n.join(', ') : ''; }
$('bRec').addEventListener('click', () => { armed = !armed; paintMotion(); }); $('bClr').addEventListener('click', () => { for (const k in motion) delete motion[k]; armed = false; paintMotion(); });
function playMotion(now, dt) { for (let i = 0; i < TOOL.length; i++) { const m = motion[TOOL[i].name]; if (!m || (down && tool === i)) continue; if (NATIVE && !(viz.mot >> i & 1)) continue; const t = NATIVE ? (viz.mt ? viz.mt[i] : 0) % m.len : (now - m.t0) % m.len, p = m.pts; let k = 1; while (k < p.length - 1 && p[k][0] < t) k++;
    const a = p[k - 1], b = p[k], f = b[0] > a[0] ? clamp((t - a[0]) / (b[0] - a[0]), 0, 1) : 0; applyTool(i, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, Math.min(2, dt * 40), true); } }
function heal(dt) { if (!oLive) return; const k = Math.exp(-dt / 1.1); let mx = 0; for (let i = 0; i < O.length; i++) { const v = O[i] * k; O[i] = v; E[i] = clamp(T[i] + v, 0, 1); if (v > mx) mx = v; else if (-v > mx) mx = -v; }
  if (mx < 0.002) { O.fill(0); oLive = false; } dirtyT = true; dirtyDraw = true; }

// ---------- three dials: a ball to roll and a ring to turn ----------
const ORB = [
  { id: 'strike', name: 'Strike', ax: 'attack trim', ay: 'length trim', ring: 'envelope' },
  { id: 'scan', name: 'Scan', ax: 'rate', ay: 'reach', ring: 'position' },
  { id: 'air', name: 'Air', ax: 'stretch', ay: 'room size', ring: 'room' }
];
const ORB0 = JSON.parse(JSON.stringify(G));
$('orbs').innerHTML = ORB.map((o, i) => { let tk = ''; for (let k = 0; k <= 20; k++) tk += '<line x1="0" y1="-58" x2="0" y2="' + (k % 5 === 0 ? -50 : -53.5) + '" stroke="#a99bd8" stroke-opacity=".7" stroke-width="' + (k % 5 === 0 ? 1.4 : 0.8) + '" transform="rotate(' + (220 + k * 14) + ')"/>';
  return '<div class="orbG"><button class="orb grab" data-i="' + i + '" aria-label="' + o.name + '. Drag the ball: ' + o.ax + ' sideways, ' + o.ay + ' up and down. Drag the outer ring for ' + o.ring + '. Double-click to centre.">' +
  '<span style="inset:0;background:radial-gradient(circle at 50% 40%,#22343a,#141e22);box-shadow:0 0 0 1px #33464d"></span><svg viewBox="-59 -59 118 118" aria-hidden="true">' + tk + '<path class="arc" fill="none" stroke="#7fe0c8" stroke-width="3" stroke-linecap="round" filter="url(#glow)"/><g class="hd"><path d="M-9 -57 L0 -44 L9 -57 Z" fill="#dde7e3" stroke="#10181b" stroke-width="1"/></g></svg>' +
  '<span class="ball" style="inset:19px;box-shadow:0 8px 16px rgba(0,0,0,.5),0 0 0 1px #05090b"></span><span class="dot" style="width:9px;height:9px;margin:-4.5px;background:#e8e6dc;box-shadow:0 0 0 1px rgba(40,15,14,.6)"></span></button>' +
  '<div class="orbT"><span style="font-family:Newsreader,serif;font-style:italic;font-size:25px;line-height:28px">' + o.name + '</span><span class="lab" style="font-size:11px">↔ ' + o.ax + '</span><span class="lab" style="font-size:11px">↕ ' + o.ay + '</span><span class="lab rv" style="color:var(--or);font-size:11px"></span></div></div>'; }).join('');
function paintOrbs() { document.querySelectorAll('.orb').forEach((el, i) => { const o = G[ORB[i].id], a0 = 220 * Math.PI / 180, a1 = (220 + o.r * 280) * Math.PI / 180, R = 55;
  el.querySelector('.arc').setAttribute('d', 'M' + (R * Math.sin(a0)).toFixed(1) + ' ' + (-R * Math.cos(a0)).toFixed(1) + 'A' + R + ' ' + R + ' 0 ' + (o.r * 280 > 180 ? 1 : 0) + ' 1 ' + (R * Math.sin(a1)).toFixed(1) + ' ' + (-R * Math.cos(a1)).toFixed(1));
  el.querySelector('.hd').setAttribute('transform', 'rotate(' + (220 + o.r * 280).toFixed(1) + ')');
  el.querySelector('.ball').style.background = 'radial-gradient(circle at ' + (38 + o.x * 22) + '% ' + (30 + o.y * 22) + '%,#d79a94 0%,#b0605b 36%,#8a4844 72%,#5c2c2a 100%)';
  const d = el.querySelector('.dot'); d.style.left = (50 + o.x * 24) + '%'; d.style.top = (50 + o.y * 24) + '%';
  el.parentNode.querySelector('.rv').textContent = (i === 0 ? (o.r < 0.12 ? 'click' : o.r < 0.4 ? 'pluck' : o.r < 0.6 ? 'long' : o.r < 0.82 ? 'swell' : 'pad') : ORB[i].ring) + ' ' + Math.round(o.r * 100); }); }
let od = null;
document.querySelectorAll('.orb').forEach((el, i) => { const o = () => G[ORB[i].id];
  const ringSet = e => { const r = el.getBoundingClientRect(), ux = (e.clientX - r.left) / r.width * 2 - 1, uy = (e.clientY - r.top) / r.height * 2 - 1, rel = ((Math.atan2(ux, -uy) * 180 / Math.PI) - 220 + 720) % 360; o().r = rel > 280 ? (rel > 320 ? 0 : 1) : rel / 280; };
  el.addEventListener('pointerdown', e => { if (e.button) return; el.setPointerCapture(e.pointerId); const r = el.getBoundingClientRect(), l = Math.hypot((e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1);
    od = { i, mode: l > 0.7 ? 'ring' : 'ball', x: e.clientX, y: e.clientY, w: r.width }; if (od.mode === 'ring') { ringSet(e); touch(); paintOrbs(); } });
  el.addEventListener('pointermove', e => { if (!od || od.i !== i) return;
    if (od.mode === 'ring') ringSet(e); else { let x = o().x + (e.clientX - od.x) / (od.w * 0.55), y = o().y + (e.clientY - od.y) / (od.w * 0.55); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } o().x = x; o().y = y; od.x = e.clientX; od.y = e.clientY; }
    touch(); paintOrbs(); });
  const end = () => { od = null; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', () => { G[ORB[i].id] = Object.assign({}, ORB0[ORB[i].id]); touch(); paintOrbs(); }); });

// ---------- voice and alterants ----------
const VS = [['part', 'partials', 0, 1], ['bell', 'bells', 0, 1], ['hit', 'hardness', 0, 1], ['bow', 'bow', 0, 1], ['breath', 'breath', 0, 1], ['ring', 'ring', 0.1, 10, 1, v => v < 1 ? v.toFixed(1) : Math.round(v)], ['uni', 'unison', 0, 1]];
for (const s of VS) mkSlider($('voiceS'), { id: s[0], label: s[1], min: s[2], max: s[3], log: !!s[4], fmt: s[5], def: P0()[s[0]], get: () => P[s[0]], set: v => { P[s[0]] = v; dirtyP = true; } });
mkSlider($('volW'), { id: 'volume', label: 'vol', min: 0, max: 1, get: () => P.master, set: v => { P.master = v; dirtyP = true; } }); $('volW').querySelector('.lab').style.width = 'auto'; $('volW').querySelector('.sv').style.display = 'none';
$('alts').innerHTML = [0, 1, 2, 3].map(i => '<div class="alt" data-i="' + i + '"><div class="hd"><button data-d="-1" aria-label="Previous kind">‹</button><b></b><button data-d="1" aria-label="Next kind">›</button></div><div class="ss"></div></div>').join('');
document.querySelectorAll('.alt').forEach((el, i) => { const a = () => P.alt[i], ss = el.querySelector('.ss');
  mkSlider(ss, { id: 'alt' + (i + 1) + '.amount', label: 'amount', min: 0, max: 1, def: 0.5, get: () => a().a, set: v => { a().a = v; dirtyP = true; } });
  mkSlider(ss, { id: 'alt' + (i + 1) + '.shape', label: 'shape', name: () => ALTP[a().t] || 'shape', min: 0, max: 1, def: 0.5, get: () => a().p, set: v => { a().p = v; dirtyP = true; } });
  mkSlider(ss, { id: 'alt' + (i + 1) + '.motion', label: 'motion', min: 0, max: 1, def: 0, get: () => a().r, set: v => { a().r = v; dirtyP = true; }, fmt: v => v < 0.005 ? 'off' : Math.round(v * 100) });
  el.querySelector('.hd').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; a().t = (a().t + +b.dataset.d + ALTN.length) % ALTN.length; dirtyP = true; paintAlts(); }); });
for (let i = 0; i < 4; i++) HU['alt' + (i + 1) + '.type'] = [() => P.alt[i].t, v => { P.alt[i].t = clamp(Math.round(v), 0, ALTN.length - 1); dirtyP = true; paintAlts(); }];
function paintAlts() { document.querySelectorAll('.alt').forEach((el, i) => { el.querySelector('b').textContent = ALTN[P.alt[i].t]; el.classList.toggle('off', !P.alt[i].t); }); for (const p of PAINT) p(); }

// ---------- keys ----------
const LOW = 36, HIGH = 72, KW = 1224 / 22, isBlack = n => [1, 3, 6, 8, 10].includes(n % 12);
(function () { let h = '', w = 0; for (let n = LOW; n <= HIGH; n++) { if (isBlack(n)) h += '<button class="bk" data-n="' + n + '" aria-label="note ' + n + '" style="left:' + (w * KW - 17) + 'px;width:34px"></button>';
  else { h += '<button class="wk" data-n="' + n + '" aria-label="note ' + n + '" style="left:' + (w * KW) + 'px;width:' + (KW - 2) + 'px">' + (n % 12 === 0 ? '<span class="lab">C' + (n / 12 - 1) + '</span>' : '') + '</button>'; w++; } } $('keys').innerHTML = h; })();
let kbOct = 0;   // the keys on screen slide by octaves with Z and X; the labels follow
function paintKeys() { document.querySelectorAll('#keys button').forEach(b => { const n = +b.dataset.n + 12 * kbOct; b.classList.toggle('on', held.has(n)); const l = b.querySelector('.lab'); if (l) l.textContent = 'C' + (n / 12 - 1); }); }
function setOct(d) { const k = clamp(kbOct + d, -2, 3); if (k === kbOct) return; kbOct = k; if (!hold) for (const n of [...held]) noteOff(n, true); paintKeys(); }
function noteOn(n, v) { if (!node) return; if (P.seq.run) { node.port.postMessage({ type: 'tr', n: n - 48 }); held.clear(); held.add(n); paintKeys(); return; } if (hold && held.has(n)) { noteOff(n, true); return; } node.port.postMessage({ type: 'on', n, v }); held.add(n); paintKeys(); }
function noteOff(n, force) { if (!node || P.seq.run || (hold && !force)) return; node.port.postMessage({ type: 'off', n }); held.delete(n); paintKeys(); }
$('keys').addEventListener('pointerdown', e => { const b = e.target.closest('button'); if (!b) return; b.setPointerCapture(e.pointerId); const r = b.getBoundingClientRect(); b.dataset.p = +b.dataset.n + 12 * kbOct; noteOn(+b.dataset.p, clamp(0.45 + 0.55 * (e.clientY - r.top) / r.height, 0.3, 1)); });
const kUp = e => { const b = e.target.closest('button'); if (b && b.dataset.p !== undefined) noteOff(+b.dataset.p); }; $('keys').addEventListener('pointerup', kUp); $('keys').addEventListener('pointercancel', kUp);
const KB = 'awsedftgyhujkolp;', kd = new Set();
addEventListener('keydown', e => { if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target && e.target.tagName === 'INPUT')) return; const k = e.key.toLowerCase(); if (k === 'z') { setOct(-1); return; } if (k === 'x') { setOct(1); return; }
  const i = KB.indexOf(k); if (i < 0 || k === '') return; const n = 48 + 12 * kbOct + i; kd.add(k + ':' + n); noteOn(n, 0.85); });
addEventListener('keyup', e => { const k = e.key.toLowerCase(); for (const d of [...kd]) if (d.indexOf(k + ':') === 0) { kd.delete(d); noteOff(+d.split(':')[1]); } });
$('bHold').addEventListener('click', () => { hold = !hold; $('bHold').setAttribute('aria-pressed', hold); if (!hold) for (const n of [...held]) noteOff(n, true); });
$('bQuiet').addEventListener('click', () => { if (node) node.port.postMessage({ type: 'panic' }); held.clear(); paintKeys(); });

// ---------- filter: drag the curve ----------
const FMIN = 40, FMAX = 18000, fx01 = f => Math.log(f / FMIN) / Math.log(FMAX / FMIN);
function paintFilter() { const F = P.flt, k = F.res * F.res * 3.85, md = F.type | 0, pts = [], mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  for (let i = 0; i <= 80; i++) { const f = FMIN * Math.pow(FMAX / FMIN, i / 80), w = f / F.cut, A = [1 / (1 + w * w), -w / (1 + w * w)], A2 = mul(A, A), A4 = mul(A2, A2), dm = (1 + k * A4[0]) * (1 + k * A4[0]) + k * A4[1] * k * A4[1];
    const num = md === 0 ? A4 : md === 1 ? [(A[0] - A2[0]) * 4 / (1 + k * 0.55), (A[1] - A2[1]) * 4 / (1 + k * 0.55)] : [(1 - 2 * A[0] + A2[0]) / (1 + k * 0.25), (-2 * A[1] + A2[1]) / (1 + k * 0.25)];
    const m = Math.sqrt((num[0] * num[0] + num[1] * num[1]) / dm) * (1 + k * 0.45), db = clamp(20 * Math.log10(m + 1e-6), -40, 26); pts.push((i * 3).toFixed(1) + ' ' + clamp(34 - db * 1.15, 2, 66).toFixed(1)); }
  $('fLine').setAttribute('d', 'M' + pts.join('L')); $('fFill').setAttribute('d', 'M0 64L' + pts.join('L') + 'L240 64Z'); $('fDot').setAttribute('cx', (fx01(F.cut) * 240).toFixed(1)); $('fDot').setAttribute('cy', (56 - F.res * 48).toFixed(1));
  $('rFlt').textContent = (F.cut < 1000 ? Math.round(F.cut) + ' Hz' : (F.cut / 1000).toFixed(1) + ' kHz') + ' · ' + Math.round(F.res * 100); $('bPost').textContent = F.post ? 'drive after' : 'drive before';
  document.querySelectorAll('#fType button').forEach((b, i) => b.setAttribute('aria-pressed', i === md)); }
$('fType').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; P.flt.type = +b.dataset.i; dirtyP = true; paintFilter(); });
(function () { const el = $('fsvg'); let dn = false; const drag = e => { const r = el.getBoundingClientRect(); P.flt.cut = FMIN * Math.pow(FMAX / FMIN, clamp((e.clientX - r.left) / r.width, 0, 1)); P.flt.res = clamp(1 - (e.clientY - r.top - 8) / (r.height - 16), 0, 1); dirtyP = true; paintFilter(); };
  el.addEventListener('pointerdown', e => { if (e.button) return; el.setPointerCapture(e.pointerId); dn = true; drag(e); }); el.addEventListener('pointermove', e => { if (dn) drag(e); }); el.addEventListener('pointerup', () => { dn = false; }); el.addEventListener('pointercancel', () => { dn = false; });
  el.addEventListener('dblclick', () => { P.flt.cut = 9000; P.flt.res = 0.15; dirtyP = true; paintFilter(); }); })();
HU['filter.cutoff'] = [() => P.flt.cut, v => { P.flt.cut = v; dirtyP = true; paintFilter(); }]; HU['filter.resonance'] = [() => P.flt.res, v => { P.flt.res = v; dirtyP = true; paintFilter(); }];
HU['filter.post'] = [() => P.flt.post ? 1 : 0, v => { P.flt.post = v > 0.5 ? 1 : 0; dirtyP = true; paintFilter(); }]; HU['filter.type'] = [() => P.flt.type | 0, v => { P.flt.type = clamp(Math.round(v), 0, 2); dirtyP = true; paintFilter(); }];
mkSlider($('fS'), { id: 'filter.drive', label: 'drive', min: 0, max: 1, def: 0, get: () => P.flt.drive, set: v => { P.flt.drive = v; dirtyP = true; } });
mkSlider($('fS'), { id: 'filter.depth', label: 'strike depth', min: -1, max: 1, def: 0, get: () => P.flt.depth, set: v => { P.flt.depth = Math.abs(v) < 0.03 ? 0 : v; dirtyP = true; }, fmt: v => Math.round(v * 100) });
$('bPost').addEventListener('click', () => { P.flt.post = P.flt.post ? 0 : 1; dirtyP = true; paintFilter(); }); PAINT.push(paintFilter);

// ---------- effects page ----------
const pct = v => Math.round(v * 100);
const FXD = [
  { k: 'tape', name: 'Tape', note: 'the reel drags on each strike, then catches up', s: [['drag', 'drag', 0, 1], ['weight', 'weight', 0, 1], ['dbl', 'double', 0, 1], ['lag', 'head gap', 0, 1, 0, v => Math.round(2 + v * 60) + 'ms'], ['pre', 'input trim', 0, 1], ['mix', 'wet', 0, 1]] },
  { k: 'taps', name: 'Taps', note: 'one line, up to sixteen taps', s: [['n', 'taps', 1, 16, 0, v => Math.round(v)], ['len', 'length', 0.05, 3, 1, v => v < 1 ? Math.round(v * 1000) + 'ms' : v.toFixed(1) + 's'], ['spread', 'spread', 0, 1], ['taper', 'taper', 0, 1], ['slurm', 'slurm', 0, 1], ['fb', 'feedback', 0, 0.9], ['width', 'width', 0, 1], ['mix', 'wet', 0, 1]] },
  { k: 'room', name: 'Room', note: 'thin, open air; fog, grain and age bend it', s: [['size', 'size', 0, 1], ['decay', 'decay', 0, 1], ['fog', 'fog', 0, 1], ['grain', 'grain', 0, 1], ['age', 'age', 0, 1], ['mix', 'wet', 0, 1]] },
  { k: 'comp', name: 'Squash', note: 'pressed like putty: it gives, and lets go slowly', s: [['squish', 'squish', 0, 1], ['thr', 'threshold', 0, 1, 0, v => Math.round(-42 + v * 36) + 'dB'], ['ratio', 'ratio', 0, 1, 0, v => Math.round(2 + v * v * 28) + ':1'], ['rel', 'release', 0, 1], ['mix', 'wet', 0, 1]] }
];
$('pgFx').innerHTML = FXD.map(d => '<div class="fx" data-k="' + d.k + '"><div class="hd"><button class="lamp" aria-label="' + d.name + ' on or off"></button><b>' + d.name + '</b><span class="lab">' + d.note + '</span></div><div class="fxS"></div>' + (d.k === 'comp' ? '<span class="lab" style="font-size:10px;margin-top:8px;color:var(--dim)">gain reduction, 0 to 40 dB</span><div class="meter"><i id="grBar"></i></div>' : '') + '</div>').join('');
function paintFx() { document.querySelectorAll('.fx').forEach(el => el.classList.toggle('off', !P.fx[el.dataset.k].on)); }
document.querySelectorAll('.fx').forEach((el, i) => { const d = FXD[i], q = () => P.fx[d.k];
  for (const s of d.s) { const room = d.k === 'room' && (s[0] === 'size' || s[0] === 'mix');   // the Air dial owns these two; the sliders move the dial
    const whole = v => s[0] === 'n' ? Math.round(v) : v;
    mkSlider(el.querySelector('.fxS'), { id: room ? undefined : d.k + '.' + s[0], label: s[1], min: s[2], max: s[3], log: !!s[4], fmt: s[5], def: FX0()[d.k][s[0]], get: () => q()[s[0]],
      set: v => { if (room) { if (s[0] === 'size') G.air.y = clamp((0.5 - v) / 0.5, -1, 1); else G.air.r = clamp(v / 0.7, 0, 1); touch(); paintOrbs(); } else { q()[s[0]] = whole(v); q().on = 1; dirtyP = true; } paintFx(); },
      hset: v => { q()[s[0]] = whole(v); dirtyP = true; paintFx(); } }); }
  el.querySelector('.lamp').addEventListener('click', () => { if (d.k === 'room') { G.air.r = q().on ? 0 : 0.36; touch(); paintOrbs(); for (const p of PAINT) p(); } else { q().on = q().on ? 0 : 1; dirtyP = true; } paintFx(); }); });
for (const k of ['tape', 'taps', 'comp']) HU[k + '.on'] = [() => P.fx[k].on ? 1 : 0, v => { P.fx[k].on = v > 0.5 ? 1 : 0; dirtyP = true; paintFx(); }];
PAINT.push(paintFx);

// ---------- sequence page: sixteen nodes; drag across them to say what order they play in ----------
const NS = 'http://www.w3.org/2000/svg', GP = 130, G0 = 85, NR = 36, NOTE = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'], SC = [[0, 2, 3, 5, 7, 8, 10], [0, 2, 4, 5, 7, 9, 11], [0, 2, 3, 5, 7, 9, 10], [0, 3, 5, 7, 10], [0, 2, 4, 7, 9], [0, 2, 4, 6, 8, 10], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]];
const nx = n => G0 + (n % 4) * GP, ny = n => G0 + (n >> 2) * GP, grid = $('grid'); let seqMode = 0, draw = null, tune = null;
grid.innerHTML = '<text id="gHint" x="280" y="535" text-anchor="middle" font-size="10.5" letter-spacing=".7" fill="#2b453d"></text><text id="gHint2" x="280" y="550" text-anchor="middle" font-size="10.5" letter-spacing=".7" fill="#2b453d" opacity=".7"></text><path id="gBack" fill="none" stroke="#b0605b" stroke-opacity=".28" stroke-width="1.6" stroke-dasharray="3 7" stroke-linecap="round"/><path id="gPath" fill="none" stroke="#b0605b" stroke-opacity=".5" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/><path id="gNew" fill="none" stroke="#bc7773" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" filter="url(#glow)"/><g id="gArr"></g>' +
  Array.from({ length: 16 }, (_, n) => '<g class="nd" data-n="' + n + '"><circle class="ring" cx="' + nx(n) + '" cy="' + ny(n) + '" r="' + (NR + 7) + '" fill="none" stroke="#b0605b" stroke-width="2.5" opacity="0" filter="url(#glow)"/><circle class="body" cx="' + nx(n) + '" cy="' + ny(n) + '" r="' + NR + '" stroke="#2b453d" stroke-width="1.6"/><rect class="sq" x="' + (nx(n) - NR) + '" y="' + (ny(n) - NR) + '" width="' + NR * 2 + '" height="' + NR * 2 + '" rx="13"/><text class="nt" x="' + nx(n) + '" y="' + (ny(n) + 7) + '" text-anchor="middle" font-family="Newsreader,serif" font-style="italic" font-size="21" fill="#ffffff" pointer-events="none"></text><text class="ord" x="' + (nx(n) + NR - 4) + '" y="' + (ny(n) - NR + 6) + '" text-anchor="middle" font-size="10" fill="#c9c5da" pointer-events="none"></text><path class="car" d="M' + (nx(n) - 5) + ' ' + (ny(n) - 19) + 'l5 -6l5 6M' + (nx(n) - 5) + ' ' + (ny(n) + 19) + 'l5 6l5 -6" fill="none" stroke="#b0605b" stroke-width="1.5" stroke-linecap="round" pointer-events="none"/></g>').join('');
const noteOf = n => { const S = P.seq, sc = SC[S.scale], dg = S.notes[n] | 0, m = S.root + sc[dg % sc.length] + 12 * Math.floor(dg / sc.length); return NOTE[m % 12] + (Math.floor(m / 12) - 1); };
const curve = list => list.length ? 'M' + list.map(n => nx(n) + ' ' + ny(n)).join('L') : '';
function paintSeq() { const S = P.seq, first = {}; S.path.forEach((n, i) => { if (!(n in first)) first[n] = i + 1; });
  document.querySelectorAll('.nd').forEach(g => { const n = +g.dataset.n; g.classList.toggle('on', !!S.act[n]); g.classList.toggle('in', !!S.act[n] && (n in first)); g.querySelector('.body').setAttribute('stroke-opacity', S.act[n] ? 1 : 0.45); const t = g.querySelectorAll('text'); t[0].textContent = noteOf(n);  t[1].textContent = first[n] || ''; });
  $('gPath').setAttribute('d', curve(S.path)); $('gBack').setAttribute('d', S.path.length > 2 ? curve([S.path[S.path.length - 1], S.path[0]]) : ''); let ar = ''; for (let i = 0; i < S.path.length - 1; i++) { const a = S.path[i], b = S.path[i + 1]; if (a === b) continue; const mx = (nx(a) + nx(b)) / 2, my = (ny(a) + ny(b)) / 2, an = Math.atan2(ny(b) - ny(a), nx(b) - nx(a)) * 180 / Math.PI; ar += '<path d="M-5 -4L4 0L-5 4" fill="none" stroke="#b0605b" stroke-opacity=".7" stroke-width="1.6" transform="translate(' + mx + ' ' + my + ') rotate(' + an + ')"/>'; } $('gArr').innerHTML = ar;
  $('bRun').setAttribute('aria-pressed', !!S.run); document.querySelectorAll('.car').forEach(c => c.setAttribute('opacity', seqMode === 1 ? 0.8 : 0)); grid.classList.toggle('tune', seqMode === 1);
  $('gHint').textContent = seqMode === 1 ? 'DRAG A NODE UP OR DOWN TO CHANGE ITS NOTE' : 'DRAG ACROSS THE NODES TO DRAW THE LINE  ·  ITS ORDER AND YOUR SPEED BECOME THE PATTERN'; $('gHint2').textContent = seqMode === 1 ? 'DOUBLE-CLICK A NODE TO SWITCH IT ON OR OFF' : 'CLICK A NODE TO SWITCH IT ON OR OFF  ·  CTRL-DRAG (CMD ON A MAC) CARRIES THE LINE ON'; paintCables(); $('bScale').textContent = SCALEN[S.scale]; document.querySelectorAll('#sRate button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.v === S.rate)); document.querySelectorAll('#sClock button').forEach((b, i) => b.setAttribute('aria-pressed', i === S.clock)); document.querySelectorAll('#sMode button').forEach((b, i) => b.setAttribute('aria-pressed', i === seqMode));
  $('rClock').textContent = ['Steps at the tempo.', 'Each turn of LFO 1 is a step; in its dust shapes, each spike is.', 'Tempo, up to four times faster as LFO 1 rises.', 'Tempo, down to a quarter as LFO 1 rises.', NATIVE ? "Follows the host's tempo and play position, or MIDI clock; tempo if there is neither." : 'Follows MIDI clock from outside (switch MIDI on in the menu); tempo if there is none.'][S.clock] + ((S.clock >= 1 && S.clock <= 3 && !P.lfo1.on) ? ' LFO 1 is off, so this is plain tempo.' : '');
  $('rSeq').textContent = S.path.length + ' steps · ×' + (S.rate < 1 ? '1/' + (1 / S.rate) : S.rate); }
const nodeAt = e => { const r = grid.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 560, y = (e.clientY - r.top) / r.height * 560; for (let n = 0; n < 16; n++) if (Math.hypot(x - nx(n), y - ny(n)) < NR + 12) return n; return -1; };
function addNode(n, t) { const d = draw, last = d.all[d.all.length - 1]; if (n === last) return;
  // a jump over nodes is joined up through the ones between
  let cx = last % 4, cy = last >> 2; const tx = n % 4, ty = n >> 2, steps = Math.max(Math.abs(tx - cx), Math.abs(ty - cy));
  for (let i = 1; i <= steps; i++) { cx += Math.sign(tx - cx); cy += Math.sign(ty - cy); const m = cy * 4 + cx; d.all.push(m); if (P.seq.act[m]) { d.nodes.push(m); d.times.push(d.times[d.times.length - 1] + (t - d.times[d.times.length - 1]) * i / steps); } }
  $('gNew').setAttribute('d', d.nodes.length ? 'M' + d.nodes.map(m => nx(m) + ' ' + ny(m)).join('L') : ''); }
grid.addEventListener('pointerdown', e => { if (e.button) return; const n = nodeAt(e); if (n < 0) return; grid.setPointerCapture(e.pointerId);
  if (seqMode === 1) { tune = { n, y: e.clientY, v: P.seq.notes[n] }; return; } const t = performance.now(), S = P.seq;
  if ((e.ctrlKey || e.metaKey) && S.draw && S.draw.length) { // carry the line on from where it ended
    draw = { start: n, all: [S.draw[S.draw.length - 1]], nodes: S.draw.slice(), times: [t], moved: false, cont: true }; if (n !== draw.all[0]) { draw.moved = true; addNode(n, t); } return; }
  draw = { start: n, all: [n], nodes: S.act[n] ? [n] : [], times: [t], moved: false, cont: false }; });
grid.addEventListener('pointermove', e => { if (tune) { P.seq.notes[tune.n] = clamp(Math.round(tune.v + (tune.y - e.clientY) / 16), 0, SCALEL[P.seq.scale] * 2); dirtyP = true; paintSeq(); return; } if (!draw) return; const n = nodeAt(e); if (n >= 0 && n !== draw.all[draw.all.length - 1]) { draw.moved = true; if (!draw.nodes.length) draw.times = [performance.now()]; addNode(n, performance.now()); } });
function setPath(list) { const S = P.seq; S.draw = list.slice(0, 64); S.path = fitPath(S.draw, S.len); dirtyP = true; paintSeq(); }
function endDraw(cancel) { tune = null; if (!draw) return; const d = draw, S = P.seq; draw = null; $('gNew').setAttribute('d', '');
  if (cancel) return; if (!d.moved) { if (!d.cont) { S.act[d.start] = S.act[d.start] ? 0 : 1; dirtyP = true; paintSeq(); } return; }
  if (d.nodes.length < 2) return;                                     // not a line: what was there before stays, timing too
  let list = d.nodes; const tm = d.times; if (list.length > 2 && list[list.length - 1] === list[0]) list = list.slice(0, -1);   // ended where it began: a loop
  if (!d.cont && tm.length > 1) { // how fast the hand moved from node to node, against the tempo, picks the rate
    const per = (tm[tm.length - 1] - tm[0]) / 1000 / (tm.length - 1), want = (60 / S.bpm / 4) / Math.max(0.02, per); let best = 1, bd = 9; for (const r of [0.25, 0.5, 1, 2, 4]) { const x = Math.abs(Math.log2(want / r)); if (x < bd) { bd = x; best = r; } } S.rate = best; }
  setPath(list); }
grid.addEventListener('pointerup', () => endDraw(false)); grid.addEventListener('pointercancel', () => endDraw(true));
grid.addEventListener('dblclick', e => { if (seqMode !== 1) return; const n = nodeAt(e); if (n < 0) return; P.seq.act[n] = P.seq.act[n] ? 0 : 1; dirtyP = true; paintSeq(); });
$('bRestart').addEventListener('click', () => { if (node) node.port.postMessage({ type: 'rs' }); });
$('bClearP').addEventListener('click', () => { const S = P.seq; S.rate = 1; for (let n = 0; n < 16; n++) S.act[n] = 1; setPath(SEQ0().draw); });
// patch cables down the left of the modules: what feeds what, lit when it is doing so
function paintCables() { const sv = $('cab'), R = $('seqR'); if (!sv || !R.offsetHeight) return; const yOf = (id, f) => { const el = $(id); return el.offsetTop - R.offsetTop + el.offsetHeight * f; };
  const S = P.seq, a = P.lfo1.on, b = P.lfo2.on, m = P.mm, any = r => m[r].some(v => Math.abs(v) > 0.005);
  const cab = (y1, y2, bow, col, on, lab) => { const d = 'M22 ' + y1 + 'C' + (22 - bow) + ' ' + y1 + ' ' + (22 - bow) + ' ' + y2 + ' 22 ' + y2;
    return '<path d="' + d + '" fill="none" stroke="#111b18" stroke-width="5" stroke-linecap="round" opacity=".55"/><path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2.6" stroke-linecap="round" opacity="' + (on ? 1 : 0.22) + '"' + (on ? ' filter="url(#glow)"' : '') + '/>' +
      [y1, y2].map(y => '<circle cx="22" cy="' + y + '" r="4.5" fill="#121e1a" stroke="' + col + '" stroke-width="1.6" opacity="' + (on ? 1 : 0.4) + '"/>').join(''); };
  sv.setAttribute('viewBox', '0 0 26 ' + R.offsetHeight); sv.style.height = R.offsetHeight + 'px';
  sv.innerHTML = cab(yOf('l2', 0.3), yOf('l1', 0.7), 13, '#2b453d', b && a, '') + cab(yOf('l1', 0.3), yOf('boxClock', 0.5), 13, '#b0605b', a && S.clock >= 1 && S.clock <= 3, '') +
    cab(yOf('l1', 0.5), yOf('boxMM', 0.6), 21, '#b0605b', a && any(0), '') + cab(yOf('l2', 0.6), yOf('boxMM', 0.82), 9, '#2b453d', b && any(1), ''); }
$('sMode').innerHTML = '<button class="chip lab">path</button><button class="chip lab">notes</button>'; $('sMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; seqMode = [...$('sMode').children].indexOf(b); paintSeq(); });
$('sRate').innerHTML = [0.25, 0.5, 1, 2, 4].map(v => '<button class="chip lab" data-v="' + v + '">×' + (v < 1 ? '1/' + 1 / v : v) + '</button>').join(''); $('sRate').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; P.seq.rate = +b.dataset.v; dirtyP = true; paintSeq(); });
$('sClock').innerHTML = ['tempo', 'lfo 1', 'tempo × lfo', 'tempo ÷ lfo', 'midi'].map(n => '<button class="chip lab">' + n + '</button>').join(''); $('sClock').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; P.seq.clock = [...$('sClock').children].indexOf(b); dirtyP = true; paintSeq(); });
function setRun(on) { P.seq.run = on ? 1 : 0; dirtyP = true; if (node) { node.port.postMessage({ type: 'tr', n: 0 }); if (!on) node.port.postMessage({ type: 'panic' }); } held.clear(); paintKeys(); paintSeq(); }
$('bRun').addEventListener('click', () => setRun(!P.seq.run));
$('bScale').addEventListener('click', () => { P.seq.scale = (P.seq.scale + 1) % SCALEN.length; dirtyP = true; paintSeq(); });
$('bRand').addEventListener('click', () => { const top = SCALEL[P.seq.scale] + 3; for (let n = 0; n < 16; n++) P.seq.notes[n] = Math.floor(Math.random() * top); dirtyP = true; paintSeq(); });
mkSlider($('sS'), { id: 'seq.tempo', label: 'tempo', min: 40, max: 240, def: 110, get: () => P.seq.bpm, set: v => { P.seq.bpm = Math.round(v); dirtyP = true; }, fmt: v => Math.round(v) });
mkSlider($('sS'), { id: 'seq.gate', label: 'gate', min: 0.05, max: 1, def: 0.5, get: () => P.seq.gate, set: v => { P.seq.gate = v; dirtyP = true; }, fmt: pct });
mkSlider($('sS'), { id: 'seq.steps', label: 'steps', min: 1, max: 32, def: 16, get: () => P.seq.len, set: v => { P.seq.len = Math.round(v); P.seq.path = fitPath(P.seq.draw, P.seq.len); dirtyP = true; paintSeq(); }, fmt: v => Math.round(v) });
mkSlider($('sS'), { id: 'seq.root', label: 'root', min: 24, max: 72, def: 48, get: () => P.seq.root, set: v => { P.seq.root = Math.round(v); dirtyP = true; paintSeq(); }, fmt: v => NOTE[Math.round(v) % 12] + (Math.floor(Math.round(v) / 12) - 1) });
HU['seq.run'] = [() => P.seq.run ? 1 : 0, v => { P.seq.run = v > 0.5 ? 1 : 0; dirtyP = true; paintSeq(); }];
HU['seq.clock'] = [() => P.seq.clock | 0, v => { P.seq.clock = clamp(Math.round(v), 0, 4); dirtyP = true; paintSeq(); }];
HU['seq.rate'] = [() => { const i = SRATES.indexOf(P.seq.rate); return i < 0 ? 2 : i; }, v => { P.seq.rate = SRATES[clamp(Math.round(v), 0, 4)]; dirtyP = true; paintSeq(); }];
HU['seq.scale'] = [() => P.seq.scale | 0, v => { P.seq.scale = clamp(Math.round(v), 0, SCALEN.length - 1); dirtyP = true; paintSeq(); }];
PAINT.push(paintSeq);

// ---------- the two LFOs ----------
const hz = v => v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : Math.round(v);
const shape1 = s => s < 0.075 ? 'sine' : s < 0.225 ? 'triangle' : s < 0.375 ? 'ramp' : s < 0.5 ? 'square' : s < 0.6 ? 'stepped random' : s < 0.8 ? 'slewed random ' + Math.round((s - 0.55) / 0.25 * 100) : s < 0.9 ? 'dust, loose' : 'dust, dense';
const shape2 = s => s < 0.1 ? 'sine' : s < 0.3 ? 'triangle' : s < 0.5 ? 'ramp' : s < 0.7 ? 'square' : s < 0.9 ? 'stepped random' : 'slewed random';
mkSlider($('l1S'), { id: 'lfo1.rate', label: 'rate', min: 0.03, max: 40, log: 1, def: 1, get: () => P.lfo1.rate, set: v => { P.lfo1.rate = v; dirtyP = true; }, fmt: hz });
mkSlider($('l1S'), { id: 'lfo1.shape', label: 'shape', min: 0, max: 1, def: 0, get: () => P.lfo1.shape, set: v => { P.lfo1.shape = v; dirtyP = true; paintLfo(); }, fmt: pct });
mkSlider($('l2S'), { id: 'lfo2.rate', label: 'rate', min: 0.01, max: 20, log: 1, def: 0.2, get: () => P.lfo2.rate, set: v => { P.lfo2.rate = v; dirtyP = true; }, fmt: hz });
mkSlider($('l2S'), { id: 'lfo2.shape', label: 'shape', min: 0, max: 1, def: 0, get: () => P.lfo2.shape, set: v => { P.lfo2.shape = v; dirtyP = true; paintLfo(); }, fmt: pct });
mkSlider($('l2S'), { id: 'lfo2.depth', label: 'depth', min: 0, max: 1, def: 0.5, get: () => P.lfo2.depth, set: v => { P.lfo2.depth = v; dirtyP = true; }, fmt: pct });
$('l2D').innerHTML = ['lfo 1 rate', 'lfo 1 shape', 'rate and shape'].map(n => '<button class="chip lab">' + n + '</button>').join('');
$('l2D').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; P.lfo2.mode = [...$('l2D').children].indexOf(b); dirtyP = true; paintLfo(); });
$('bL1').addEventListener('click', () => { P.lfo1.on = P.lfo1.on ? 0 : 1; dirtyP = true; paintLfo(); paintSeq(); }); $('bL2').addEventListener('click', () => { P.lfo2.on = P.lfo2.on ? 0 : 1; dirtyP = true; paintLfo(); paintCables(); });
function paintLfo() { $('bL1').setAttribute('aria-pressed', !!P.lfo1.on); $('bL2').setAttribute('aria-pressed', !!P.lfo2.on); $('rL1').textContent = shape1(P.lfo1.shape); $('rL2').textContent = shape2(P.lfo2.shape);
  document.querySelectorAll('#l2D button').forEach((b, i) => b.setAttribute('aria-pressed', i === P.lfo2.mode)); $('l1').style.opacity = P.lfo1.on ? 1 : 0.7; $('l2').style.opacity = P.lfo2.on ? 1 : 0.7; }
for (const k of ['lfo1', 'lfo2']) HU[k + '.on'] = [() => P[k].on ? 1 : 0, v => { P[k].on = v > 0.5 ? 1 : 0; dirtyP = true; paintLfo(); paintSeq(); }];
HU['lfo2.mode'] = [() => P.lfo2.mode | 0, v => { P.lfo2.mode = clamp(Math.round(v), 0, 2); dirtyP = true; paintLfo(); }];
PAINT.push(paintLfo);
// the matrix: each LFO to each of eight places; drag a cell up or down, double-click to clear it
$('mm').innerHTML = '<span></span>' + MDEST.map(d => '<span class="lab mh">' + d + '</span>').join('') + ['lfo 1', 'lfo 2'].map((n, r) => '<span class="lab" style="font-size:10.5px">' + n + '</span>' + MDEST.map((d, c) => '<button class="mc grab" data-r="' + r + '" data-c="' + c + '" aria-label="' + n + ' to ' + d + '. Drag up and down."></button>').join('')).join('');
function paintMM() { document.querySelectorAll('.mc').forEach(b => { const v = P.mm[+b.dataset.r][+b.dataset.c]; b.textContent = Math.abs(v) < 0.005 ? '·' : (v > 0 ? '+' : '−') + Math.round(Math.abs(v) * 100); const al = (0.3 + 0.7 * Math.abs(v)).toFixed(2), col = v > 0 ? '176,96,91' : '110,140,160'; b.style.setProperty('background', Math.abs(v) < 0.005 ? '' : 'linear-gradient(rgba(' + col + ',' + al + '),rgba(' + col + ',' + al + ')),#1d1d1e', 'important'); b.style.setProperty('color', Math.abs(v) < 0.005 ? '' : '#ffffff', 'important'); }); }
(function () { let d = null; const el = $('mm');
  el.addEventListener('pointerdown', e => { const b = e.target.closest('.mc'); if (!b || e.button) return; b.setPointerCapture(e.pointerId); d = { r: +b.dataset.r, c: +b.dataset.c, y: e.clientY, v: P.mm[+b.dataset.r][+b.dataset.c] }; });
  el.addEventListener('pointermove', e => { if (!d) return; let v = clamp(d.v + (d.y - e.clientY) / 90, -1, 1); if (Math.abs(v) < 0.04) v = 0; P.mm[d.r][d.c] = v; dirtyP = true; paintMM(); paintCables(); });
  const end = () => { d = null; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', e => { const b = e.target.closest('.mc'); if (!b) return; P.mm[+b.dataset.r][+b.dataset.c] = 0; dirtyP = true; paintMM(); }); })();
for (let r = 0; r < 2; r++) MDEST.forEach((n, c) => { HU['mm' + (r + 1) + '.' + n] = [() => P.mm[r][c], v => { P.mm[r][c] = v; dirtyP = true; paintMM(); paintCables(); }]; });
PAINT.push(paintMM);
const scopes = [{ c: $('sc1'), h: new Float32Array(120), k: 'l1', lo: 0 }, { c: $('sc2'), h: new Float32Array(120), k: 'l2', lo: 0 }];
function paintScopes() { for (const s of scopes) { const g = s.c.getContext('2d'), h = s.h; h.copyWithin(0, 1); h[119] = viz[s.k] || 0; g.clearRect(0, 0, 240, 68); g.strokeStyle = '#bc7773'; g.lineWidth = 2; g.beginPath(); for (let i = 0; i < 120; i++) { const y = 34 - h[i] * 26; if (i) g.lineTo(i * 2, y); else g.moveTo(0, y); } g.stroke(); } }

// ---------- pages ----------
function setPage(i) { page = i; document.querySelectorAll('#pages button').forEach((b, n) => b.setAttribute('aria-pressed', n === i)); $('main').classList.toggle('on', i === 0); $('pgSeq').classList.toggle('on', i === 1); $('pgFx').classList.toggle('on', i === 2); for (const p of PAINT) p(); }
$('pages').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setPage(+b.dataset.p); });

HU.table = [() => Math.max(0, ti), v => { const i = clamp(Math.round(v), 0, TABLES.length - 1); if (i !== ti) setTable(i); }];
HU.volume = HU.volume || [() => P.master, v => { P.master = v; dirtyP = true; }];
for (const d of PDEF) { const id = d[0], h = HU[id]; if (!h) { console.warn('mica: no control for parameter', id); continue; } HP[id] = { get: () => clamp(p01(id, h[0]()), 0, 1), set: t => h[1](pFrom01(id, clamp(t, 0, 1))) }; }

// ---------- a patch as text; presets ----------
const b64 = a => { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(Math.round(clamp(a[i], 0, 1) * 255)); return btoa(s); }, unb64 = t => { const s = atob(t), a = new Float32Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) / 255; return a; };
const b64t = a => { const u = new Uint8Array(a.length * 2); for (let i = 0; i < a.length; i++) { const v = Math.round(clamp(a[i], 0, 1) * 65535); u[i * 2] = v & 255; u[i * 2 + 1] = v >> 8; } let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64t = t => { const s = atob(t), a = new Float32Array(s.length >> 1); for (let i = 0; i < a.length; i++) a[i] = (s.charCodeAt(i * 2) | s.charCodeAt(i * 2 + 1) << 8) / 65535; return a; };
const deep = (base, over) => { if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over; const out = Array.isArray(base) ? base.slice() : Object.assign({}, base); for (const k in over) out[k] = base && typeof base[k] === 'object' && base[k] !== null && !Array.isArray(over[k]) ? deep(base[k], over[k]) : over[k]; return out; };
function snapshot() { const mo = {}; for (const k in motion) mo[k] = { len: Math.round(motion[k].len), pts: motion[k].pts.map(q => [Math.round(q[0]), +q[1].toFixed(3), +q[2].toFixed(3)]) };
  return JSON.stringify({ mica: 1, table: b64(T), tableName, ti, G, P: Object.assign({}, P, { seq: Object.assign({}, P.seq, { run: 0 }) }), motion: mo }); }
function restore(json) { let d; try { d = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { return; } if (!d || !d.mica) return; const run = P.seq.run;
  const keepName = presetName; if (d.table) setTable(d.ti === undefined ? -1 : d.ti, unb64(d.table), d.tableName); else setTable(d.ti | 0); presetName = keepName;
  G = deep({ strike: { x: 0, y: 0, r: 0.45 }, scan: { x: 0, y: 0.4, r: 0.3 }, air: { x: 0, y: 0, r: 0.36 } }, d.G); P = deep(P0(), d.P); if (d.P && d.P.alt) P.alt = [0, 1, 2, 3].map(i => Object.assign({ t: 0, a: 0.5, p: 0.5, r: 0 }, d.P.alt[i])); if (d.P && d.P.lfo1 && d.P.lfo1.dest > 0 && !d.P.mm) P.mm[0][[0, 0, 1, 3, 2][d.P.lfo1.dest]] = d.P.lfo1.depth === undefined ? 0.5 : d.P.lfo1.depth; if (d.P && d.P.mm) P.mm = [0, 1].map(r => Array.from({ length: 8 }, (_, c) => +((d.P.mm[r] || [])[c]) || 0)); if (!Array.isArray(P.seq.draw) || !(d.P && d.P.seq && d.P.seq.draw)) P.seq.draw = (P.seq.path || []).slice(); P.seq.path = fitPath(P.seq.draw, P.seq.len); P.seq.run = run;
  for (const k in motion) delete motion[k]; if (d.motion) for (const k in d.motion) if (d.motion[k] && d.motion[k].pts) motion[k] = { len: d.motion[k].len, pts: d.motion[k].pts, t0: performance.now() };
  touch(); paintOrbs(); paintAlts(); paintMotion(); }
const alt = (t, a, p, r) => ({ t, a, p, r: r || 0 }), fxo = o => o;
const FACTORY = [
  { name: 'Open shell', d: { ti: 0, G: { scan: { x: -0.3, y: 0.1, r: 0.35 } }, P: { part: 0.8, uni: 0.4 } } },
  { name: 'Glass bells', d: { ti: 1, G: { strike: { x: 0, y: 0, r: 0.34 }, air: { x: 0.25, y: -0.4, r: 0.5 } }, P: { part: 0, bell: 0.9, hit: 0.8, ring: 4, fx: { room: { fog: 0.45 } } } } },
  { name: 'Bowed plate', d: { ti: 3, G: { strike: { x: 0, y: 0, r: 0.82 }, air: { x: 0.4, y: -0.6, r: 0.55 } }, P: { part: 0.25, bell: 0.8, bow: 0.7, ring: 6, alt: [alt(5, 0.4, 0.5, 0.3)] } } },
  { name: 'Choir drift', d: { ti: 4, G: { strike: { x: 0, y: 0, r: 0.88 }, scan: { x: -0.5, y: -0.6, r: 0.5 }, air: { x: 0, y: -0.5, r: 0.6 } }, P: { breath: 0.35, uni: 0.7, alt: [alt(9, 0.6, 0.4, 0.35)], fx: { room: { fog: 0.6, decay: 0.8 } } } } },
  { name: 'Dragged lead', d: { ti: 2, G: { strike: { x: 0, y: 0, r: 0.5 }, air: { x: 0, y: -0.2, r: 0.4 } }, P: { uni: 0.5, flt: { cut: 2600, res: 0.35, drive: 0.45, depth: 0.4 }, fx: { tape: { on: 1, drag: 0.85, weight: 0.55, dbl: 0.5, lag: 0.35, pre: 0.35 } } } } },
  { name: 'Tide taps', d: { ti: 5, G: { strike: { x: 0, y: 0, r: 0.2 }, scan: { x: 0.2, y: -0.4, r: 0.4 } }, P: { fx: { taps: { on: 1, n: 12, len: 1.1, spread: 0.7, taper: 0.75, slurm: 0.5, fb: 0.4, mix: 0.45 } }, seq: { bpm: 96 } } } },
  { name: 'Rust in the cheap room', d: { ti: 6, G: { strike: { x: 0, y: 0, r: 0.3 }, air: { x: -0.2, y: 0.2, r: 0.7 } }, P: { bell: 0.5, alt: [alt(7, 0.6, 0.4), alt(1, 0.5, 0.7, 0.3)], fx: { room: { age: 0.8, grain: 0.35, decay: 0.5 } } } } },
  { name: 'Slow matrix', d: { ti: 4, G: { strike: { x: 0, y: 0, r: 0.7 }, air: { x: 0, y: -0.3, r: 0.5 } }, P: { uni: 0.6, flt: { cut: 1800, res: 0.45, type: 0 }, lfo1: { on: 1, rate: 0.12, shape: 0.07 }, lfo2: { on: 1, rate: 0.05, shape: 0.9, mode: 0, depth: 0.5 }, mm: [[0.5, 0.45, 0, 0.3, 0, 0, 0, 0], [0, 0, 0.03, 0, 0, 0.3, 0, 0]] } } },
  { name: 'Squashed dust', d: { ti: 1, G: { strike: { x: 0, y: 0, r: 0.1 }, air: { x: 0.1, y: 0, r: 0.3 } }, P: { part: 0.4, bell: 0.8, ring: 1.2, lfo1: { on: 1, rate: 1.5, shape: 0.92 }, mm: [[0.6, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0]], seq: { clock: 1, gate: 0.3 }, fx: { comp: { on: 1, squish: 0.85, rel: 0.25 } } } } }
];
for (const f of FACTORY) f.d.mica = 1;
let menuOpen = false, presetName = '', learnMsg = '', userPresets = [], CC = {}, midi = null;
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const local = { get(k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } }, put(k, o) { try { localStorage.setItem(k, JSON.stringify(o)); } catch (e) {} } };
if (!NATIVE) { userPresets = Object.keys(local.get('mica.presets')).sort(); CC = local.get('mica.cc'); }
function presetSave(name) { name = name.trim().slice(0, 60); if (!name) return; presetName = name; if (NATIVE) node.port.postMessage({ type: 'presetSave', name, json: snapshot() }); else { const o = local.get('mica.presets'); o[name] = snapshot(); local.put('mica.presets', o); userPresets = Object.keys(o).sort(); } paintMenu(); }
function presetLoad(name, fac) { if (!fac && NATIVE) { node.port.postMessage({ type: 'presetLoad', name }); return; } presetName = fac ? FACTORY[name].name : name; if (fac) restore(FACTORY[name].d); else { const o = local.get('mica.presets'); if (o[name]) restore(o[name]); } for (const p of PAINT) p(); paintMenu(); }
// MIDI: notes play, clock can drive the sequence, and any control on screen can be taught to a knob or fader
async function midiOn() { try { midi = await navigator.requestMIDIAccess(); const hook = () => { for (const inp of midi.inputs.values()) inp.onmidimessage = onMidi; }; hook(); midi.onstatechange = hook; learnMsg = midi.inputs.size ? midi.inputs.size + ' MIDI input' + (midi.inputs.size > 1 ? 's' : '') + ' connected' : 'MIDI is on; no device found yet'; } catch (err) { midi = null; learnMsg = 'MIDI is not available in this browser or frame'; } paintMenu(); }
let flat0 = null; const flat = () => { const f = {}; for (const id in HP) f[id] = HP[id].get(); return f; };
function onMidi(e) { const d = e.data, st = d[0] & 0xf0; if (d[0] === 0xf8) { if (node) node.port.postMessage({ type: 'tick' }); return; } if (d[0] === 0xfa) { if (P.seq.clock === 4) setRun(true); return; } if (d[0] === 0xfc) { if (P.seq.clock === 4) setRun(false); return; }
  if (st === 0x90 && d[2] > 0) noteOn(d[1], d[2] / 127); else if (st === 0x80 || st === 0x90) noteOff(d[1]);
  else if (st === 0xb0 && d[1] < 120) { if (learnOn === 2 && learnId) { for (const k in CC) if (CC[k] === d[1]) delete CC[k]; CC[learnId] = d[1]; local.put('mica.cc', CC); learnMsg = 'cc ' + d[1] + ' now moves ' + learnId; learnOn = false; learnId = ''; paintMenu(); }
    for (const id in CC) if (CC[id] === d[1] && HP[id]) HP[id].set(d[2] / 127); } }
let learnId = '';
function learnPick(id) { learnOn = 2; learnId = id; learnMsg = 'now move a MIDI control for ' + id; node.port.postMessage({ type: 'learn', id }); paintMenu(); }
function learnWatch() { if (NATIVE || learnOn !== 1) return; const f = flat(); let pick = '', big = 0.004; for (const id in f) { const x = Math.abs(f[id] - flat0[id]); if (x > big) { big = x; pick = id; } } if (pick) { learnId = pick; learnOn = 2; learnMsg = 'now move a MIDI control for ' + pick; paintMenu(); } }
function paintMenu() { $('bMenu').setAttribute('aria-pressed', menuOpen); $('bMenu').textContent = presetName || 'menu'; const m = $('menu'); m.style.display = menuOpen ? 'flex' : 'none'; if (!menuOpen) return;
  const row = (n, i, fac) => '<div class="pr"><button class="pl" data-n="' + esc(fac ? i : n) + '" data-f="' + (fac ? 1 : 0) + '"' + (n === presetName ? ' aria-current="true"' : '') + '>' + esc(n) + '</button>' + (fac ? '' : '<button class="px" data-n="' + esc(n) + '" aria-label="Delete ' + esc(n) + '">×</button>') + '</div>';
  const ids = Object.keys(CC).sort((a, b) => CC[a] - CC[b]);
  m.innerHTML = '<span class="lab">Presets</span><div style="display:flex;gap:6px"><input id="pName" class="inp" maxlength="60" placeholder="name this patch" value="' + esc(presetName) + '" aria-label="Preset name"><button class="chip lab" id="pSave" style="height:34px">save</button></div>' +
    '<div id="pList">' + (userPresets.length ? userPresets.map(n => row(n, 0, 0)).join('') + '<span class="lab sep">built in</span>' : '') + FACTORY.map((f, i) => row(f.name, i, 1)).join('') + '</div>' +
    (NATIVE ? '<button class="chip lab" id="pFolder" style="height:30px;font-size:10.5px">show the preset folder</button><span class="lab" style="margin-top:8px">Window</span><div id="wSize" style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px">' + [0.75, 1, 1.25, 1.5, 2].map(v => '<button class="chip lab" data-v="' + v + '" aria-pressed="' + (Math.abs(SCALE - v) < 0.02) + '" style="height:30px;padding:0">' + Math.round(v * 100) + '</button>').join('') + '</div>' : '') +
    '<span class="lab" style="margin-top:8px">MIDI controls</span>' + (NATIVE || midi ? '<button class="chip lab" id="mLearn" aria-pressed="' + !!learnOn + '" style="height:34px">' + (learnOn === 1 ? 'move something on screen…' : learnOn === 2 ? 'move a MIDI control…' : 'teach a control') + '</button>' : '<button class="chip lab" id="mOn" style="height:34px">switch MIDI on</button>') +
    '<span class="lab" style="font-size:10.5px;color:var(--or);min-height:14px;white-space:normal;text-transform:none;letter-spacing:.03em">' + esc(learnMsg) + '</span><div id="mList">' + ids.map(id => '<div class="pr"><span class="pl" style="cursor:default;font-size:16px">cc ' + CC[id] + ' → ' + esc(id) + '</span><button class="px" data-id="' + esc(id) + '" aria-label="Forget ' + esc(id) + '">×</button></div>').join('') + '</div>' +
    (ids.length ? '<button class="chip lab" id="mForget" style="height:30px;font-size:10.5px">forget all controls</button>' : '') + '<span class="lab" style="font-size:10px;color:var(--dim);margin-top:6px;text-transform:none;letter-spacing:.03em">' + (NATIVE ? 'mica ' + esc(VERSION) + ' · every control here can be automated by the host' : 'The window follows the size of the page here. The plugin builds have a size menu and host automation.') + '</span>'; }
$('bMenu').addEventListener('click', () => { menuOpen = !menuOpen; paintMenu(); });
$('menu').addEventListener('click', e => { const t = e.target.closest('button'); if (!t) return;
  if (t.id === 'pSave') presetSave($('pName').value); else if (t.classList.contains('pl')) presetLoad(+t.dataset.f ? +t.dataset.n : t.dataset.n, +t.dataset.f);
  else if (t.classList.contains('px') && t.dataset.n !== undefined) { if (NATIVE) node.port.postMessage({ type: 'presetDelete', name: t.dataset.n }); else { const o = local.get('mica.presets'); delete o[t.dataset.n]; local.put('mica.presets', o); userPresets = Object.keys(o).sort(); paintMenu(); } }
  else if (t.classList.contains('px')) { if (NATIVE) node.port.postMessage({ type: 'forget', id: t.dataset.id }); else { delete CC[t.dataset.id]; local.put('mica.cc', CC); paintMenu(); } }
  else if (t.id === 'pFolder') node.port.postMessage({ type: 'presetFolder' });
  else if (t.dataset.v) { SCALE = +t.dataset.v; node.port.postMessage({ type: 'scale', v: SCALE }); paintMenu(); }
  else if (t.id === 'mOn') midiOn();
  else if (t.id === 'mLearn') { learnOn = learnOn ? false : 1; learnMsg = ''; learnId = ''; flat0 = flat(); if (NATIVE && !learnOn) node.port.postMessage({ type: 'learn', id: '' }); paintMenu(); }
  else if (t.id === 'mForget') { if (NATIVE) node.port.postMessage({ type: 'forget', id: '' }); else { CC = {}; local.put('mica.cc', CC); paintMenu(); } } });
$('menu').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'pName') presetSave(e.target.value); });

// ---------- what the plugin tells the page ----------
window.micaHost = d => {
  if (d.type === 'state') { for (const id in d.params) if (HU[id]) HU[id][1](d.params[id]);
    if (d.S) { const S = P.seq; if (Array.isArray(d.S.draw) && d.S.draw.length) S.draw = d.S.draw.slice(0, 64); if (Array.isArray(d.S.notes)) S.notes = d.S.notes.slice(0, 16).map(x => x | 0); if (Array.isArray(d.S.act)) S.act = d.S.act.slice(0, 16).map(x => x ? 1 : 0); S.path = fitPath(S.draw, S.len); }
    if (d.table && d.table.d) { setTable(d.table.ti === undefined ? -1 : d.table.ti, unb64t(d.table.d), d.table.name, true); presetName = ''; }
    for (const k in motion) delete motion[k]; TOOL.forEach(tl => { const m = d.motion && d.motion[tl.name]; if (m && m.pts && m.pts.length > 3) motion[tl.name] = { len: m.len, pts: m.pts, t0: performance.now() }; motSent[tl.name] = motion[tl.name] || null; });
    CC = d.cc || {}; VERSION = d.version || ''; SCALE = d.scale || 1;
    touch(); paintOrbs(); paintAlts(); paintMotion(); for (const p of PAINT) p(); sent = flatU(); sentS = seqText(); dirtyBase = false; synced = true; paintMenu(); }
  else if (d.type === 'params') { for (const id in d.v) if (HU[id]) { HU[id][1](d.v[id]); sent[id] = +HU[id][0](); } touch(); paintOrbs(); for (const p of PAINT) p(); }
  else if (d.type === 'cc') { CC = d.cc || {}; if (d.learned) { learnOn = false; learnMsg = 'cc ' + CC[d.learned] + ' now moves ' + d.learned; } paintMenu(); }
  else if (d.type === 'presets') { userPresets = d.names || []; paintMenu(); }
  else if (d.type === 'preset') { restore(d.json); presetName = d.name; for (const p of PAINT) p(); paintMenu(); } };

// ---------- audio ----------
const onEngine = e => { const d = e.data; if (d.type !== 'viz') return; viz = d; lvl += (d.rms - lvl) * 0.3; $('rOut').textContent = d.rms > 1e-4 ? (20 * Math.log10(d.rms)).toFixed(1).replace('-', '−') : '−∞'; $('rVoices').textContent = d.active; };
let lastNode = -1; function paintLive() { if (viz.node !== lastNode) { lastNode = viz.node; document.querySelectorAll('.nd').forEach((g, n) => { g.classList.toggle('now', n === lastNode); g.querySelector('.ring').setAttribute('opacity', n === lastNode ? 1 : 0); }); } if (page === 1) paintScopes(); if (page === 2) { const b = $('grBar'); if (b) b.style.width = clamp((viz.gr || 0) * 8.7 / 40 * 100, 0, 100) + '%'; } }
async function srcOf(id, file) { const el = document.getElementById(id); return el ? el.textContent : await (await fetch(file)).text(); }
async function wake() { if (NATIVE) { node = window.micaNative.node; node.port.onmessage = onEngine; $('wake').style.display = 'none'; node.port.postMessage({ type: 'ready' }); return; }   // inside the plugin
  if (window.micaEngine) { node = window.micaEngine.node; node.port.onmessage = onEngine; dirtyP = true; dirtyT = true; tSent = 0; push(); $('wake').style.display = 'none'; return; }   // the page's own engine run from outside it (the demo film)
  $('wakeMsg').textContent = 'starting…';
  try { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([await srcOf('srcEngine', 'engine.js')], { type: 'application/javascript' })));
    node = new AudioWorkletNode(ctx, 'mica', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -6; comp.knee.value = 4; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.15;
    node.connect(comp); comp.connect(ctx.destination); node.port.onmessage = onEngine; dirtyP = true; dirtyT = true; tSent = 0; push(); await ctx.resume(); $('wake').style.display = 'none';
  } catch (err) { $('wakeMsg').textContent = 'Audio could not start here: ' + (err && err.message ? err.message : err); } }
$('bWake').addEventListener('click', wake);

let tPrev = performance.now();
function frame() { const now = performance.now(), dt = Math.min(0.1, (now - tPrev) / 1000); tPrev = now; playMotion(now, dt); heal(dt); learnWatch(); push(); if (!node) { viz.pos = P.pos; } if (page === 0) render(); paintLive(); requestAnimationFrame(frame); }
touch(); paintOrbs(); paintTool(); paintAlts(); paintMotion(); paintMenu(); for (const p of PAINT) p(); frame();
if (NATIVE) wake();
