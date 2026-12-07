// ===================== nacre surface =====================
'use strict';
const $ = id => document.getElementById(id), clamp = (x, a, b) => x < a ? a : x > b ? b : x;
let ctx = null, node = null, ti = 0, T = TABLES[0].make(), P = P0(), tool = 0, hold = false, octave = 0, lvl = 0;
let G = { strike: { x: 0, y: 0, r: 0.5 }, scan: { x: 0, y: 0.4, r: 0.3 }, air: { x: 0, y: 0, r: 0.36 } };
let viz = { pos: 0.3, spec: null, rms: 0, active: 0 }, dirtyP = true, dirtyT = true, dirtyDraw = true, tSent = 0;
const held = new Set(), PAINT = [];

function mkSlider(parent, o) {
  const row = document.createElement('div'); row.className = 'srow';
  row.innerHTML = '<span class="lab">' + o.label + '</span><button class="sl grab" aria-label="' + o.label + '. Drag left and right."><span style="left:0;right:0;top:50%;height:1px;background:#2f4148"></span><span class="sf" style="left:0;top:50%;height:1px;background:#7fe0c8"></span><span class="sk" style="top:calc(50% - 6px);width:16px;height:12px;margin-left:-8px;border-radius:4px 5px 4px 6px;border:1.3px solid #9fb3b0;box-sizing:border-box;background:#1e2d32"></span></button><span class="num sv" style="font-size:19px;width:46px;text-align:right"></span>';
  parent.appendChild(row); const el = row.querySelector('.sl');
  const to01 = v => o.log ? Math.log(v / o.min) / Math.log(o.max / o.min) : (v - o.min) / (o.max - o.min), from01 = t => o.log ? o.min * Math.pow(o.max / o.min, t) : o.min + (o.max - o.min) * t;
  const paint = () => { const v = o.get(), t = clamp(to01(v), 0, 1), x = 'calc(8px + ' + t + ' * (100% - 16px))'; row.querySelector('.sk').style.left = x; row.querySelector('.sf').style.width = x; row.querySelector('.sv').textContent = o.fmt ? o.fmt(v) : Math.round(t * 100); if (o.name) row.querySelector('.lab').textContent = o.name(); };
  let dn = false; const drag = e => { const r = el.getBoundingClientRect(), pad = 8 / el.offsetWidth; o.set(from01(clamp(((e.clientX - r.left) / r.width - pad) / (1 - 2 * pad), 0, 1))); paint(); };
  el.addEventListener('pointerdown', e => { if (e.button) return; el.setPointerCapture(e.pointerId); dn = true; drag(e); }); el.addEventListener('pointermove', e => { if (dn) drag(e); });
  el.addEventListener('pointerup', () => { dn = false; }); el.addEventListener('pointercancel', () => { dn = false; });
  if (o.def !== undefined) el.addEventListener('dblclick', () => { o.set(o.def); paint(); });
  PAINT.push(paint); paint(); return paint;
}
function fit() { const s = Math.min(innerWidth / 1280, innerHeight / 830), st = $('stage'); st.style.transform = 'scale(' + s + ')'; st.style.left = Math.max(0, (innerWidth - 1280 * s) / 2) + 'px'; }
addEventListener('resize', fit); fit();

// ---------- the dials become the engine's numbers ----------
function touch() { const s = G.strike, c = G.scan, a = G.air, len = Math.pow(2, -s.y * 3);
  P.atk = clamp(0.005 * Math.pow(2, s.x * 6), 0.001, 4); P.dec = clamp(0.8 * len, 0.02, 10); P.rel = clamp(0.6 * len, 0.02, 10); P.sus = s.y > 0 ? 0.7 * Math.pow(1 - s.y, 1.5) : 0.7; P.hit = s.r;
  P.scanRate = 0.02 * Math.pow(300, (c.x + 1) / 2); P.scanDepth = clamp((1 - c.y) / 2, 0, 1); P.pos = c.r;
  P.stretch = a.x * 0.35; P.cut = clamp(9000 * Math.pow(2, -a.y * 5), 60, 18000); P.fx.plate.on = a.r > 0.01 ? 1 : 0; P.fx.plate.mix = a.r * 0.7;
  dirtyP = true; }
function push() { if (!node) return; if (dirtyP) { node.port.postMessage({ type: 'P', P }); dirtyP = false; } const now = performance.now(); if (dirtyT && now - tSent > 60) { node.port.postMessage({ type: 'T', T }); dirtyT = false; tSent = now; } }

// ---------- tables ----------
$('tables').innerHTML = TABLES.map((m, i) => '<button class="mat" data-i="' + i + '" aria-pressed="' + (i === 0) + '"><i></i><b>' + m.name + '</b><span class="lab">' + m.note + '</span></button>').join('');
function setTable(i, data, name) { ti = i; T = data || TABLES[i].make(); document.querySelectorAll('.mat').forEach((x, n) => x.setAttribute('aria-pressed', n === ti)); $('tabName').textContent = name || TABLES[i].name; dirtyT = true; dirtyDraw = true; tSent = 0; }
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
function drawTable() { go.setTransform(2, 0, 0, 2, 0, 0); go.clearRect(0, 0, VW, VH); go.lineJoin = 'round';
  for (let j = NF - 1; j >= 0; j -= 2) { const d = j / (NF - 1), o = j * NP; go.beginPath(); go.moveTo(px(0, d), py(d, 0));
    for (let k = 0; k < NP; k++) go.lineTo(px(k, d), py(d, T[o + k])); go.lineTo(px(NP - 1, d), py(d, 0)); go.closePath();
    go.fillStyle = '#0a1013'; go.fill(); go.strokeStyle = 'rgba(190,214,208,' + (0.22 + 0.5 * (1 - d)).toFixed(2) + ')'; go.lineWidth = 0.9; go.stroke(); } }
function render() { if (dirtyDraw) { drawTable(); dirtyDraw = false; } g2.setTransform(1, 0, 0, 1, 0, 0); g2.clearRect(0, 0, cv.width, cv.height); g2.drawImage(off, 0, 0); g2.setTransform(2, 0, 0, 2, 0, 0);
  const d = viz.pos, s = viz.spec; g2.strokeStyle = 'rgba(169,155,216,.8)'; g2.lineWidth = 1; g2.beginPath(); g2.moveTo(px(0, d) - 10, py(d, 0)); g2.lineTo(px(NP - 1, d) + 10, py(d, 0)); g2.stroke();
  // rest position and the reach of the scan
  const lo = clamp(P.pos - P.scanDepth / 2, 0, 1), hi = clamp(P.pos + P.scanDepth / 2, 0, 1), ex = px(NP - 1, 0) + 22; g2.strokeStyle = 'rgba(127,224,200,.55)'; g2.lineWidth = 2; g2.beginPath(); g2.moveTo(ex + lo * SX, py(lo, 0)); g2.lineTo(ex + hi * SX, py(hi, 0)); g2.stroke();
  g2.fillStyle = '#7fe0c8'; g2.beginPath(); g2.arc(ex + d * SX, py(d, 0), 3.5, 0, 7); g2.fill();
  if (s) { g2.beginPath(); g2.moveTo(px(0, d), py(d, 0)); for (let k = 0; k < NP; k++) g2.lineTo(px(k, d), py(d, Math.min(1.6, s[k] * 4))); g2.lineTo(px(NP - 1, d), py(d, 0));
    g2.fillStyle = 'rgba(127,224,200,' + (0.10 + 0.25 * Math.min(1, lvl * 5)).toFixed(2) + ')'; g2.fill(); g2.shadowColor = 'rgba(110,230,200,.9)'; g2.shadowBlur = 8; g2.strokeStyle = '#8fe9d2'; g2.lineWidth = 1.5; g2.stroke(); g2.shadowBlur = 0; }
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
function surf(e) { const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * VW, y = (e.clientY - r.top) / r.height * VH, d = clamp((Y0 - y) / DY, 0, 1);
  if (tool === 0) { G.scan.r = d; touch(); paintOrbs(); return; }
  const u = clamp((x - X0 - d * SX) / WW, 0, 1), kc = Math.pow(u, 1 / XP) * (NP - 1), jc = d * (NF - 1), rk = 1.2 + kc * 0.07, tmp = tool === 3 ? T.slice() : null;
  for (let j = Math.max(0, Math.floor(jc - 5)); j <= Math.min(NF - 1, Math.ceil(jc + 5)); j++) for (let k = Math.max(0, Math.floor(kc - rk * 3)); k <= Math.min(NP - 1, Math.ceil(kc + rk * 3)); k++) {
    const w = Math.exp(-((j - jc) * (j - jc)) / 8 - ((k - kc) * (k - kc)) / (2 * rk * rk)), o = j * NP + k;
    if (tool === 1) T[o] = Math.min(1, T[o] + 0.1 * w); else if (tool === 2) T[o] *= 1 - 0.3 * w;
    else { const a = (tmp[o] + (k > 0 ? tmp[o - 1] : tmp[o]) + (k < NP - 1 ? tmp[o + 1] : tmp[o]) + (j > 0 ? tmp[o - NP] : tmp[o]) + (j < NF - 1 ? tmp[o + NP] : tmp[o])) / 5; T[o] += (a - T[o]) * w; } }
  dirtyT = true; dirtyDraw = true; }
cv.addEventListener('pointerdown', e => { if (e.button) return; cv.setPointerCapture(e.pointerId); down = true; surf(e); }); cv.addEventListener('pointermove', e => { if (down) surf(e); });
cv.addEventListener('pointerup', () => { down = false; }); cv.addEventListener('pointercancel', () => { down = false; });

// ---------- three dials: a ball to roll and a ring to turn ----------
const ORB = [
  { id: 'strike', name: 'Strike', ax: 'attack', ay: 'length', ring: 'hardness' },
  { id: 'scan', name: 'Scan', ax: 'rate', ay: 'reach', ring: 'position' },
  { id: 'air', name: 'Air', ax: 'stretch', ay: 'cutoff', ring: 'plate' }
];
const ORB0 = JSON.parse(JSON.stringify(G));
$('orbs').innerHTML = ORB.map((o, i) => { let tk = ''; for (let k = 0; k <= 20; k++) tk += '<line x1="0" y1="-58" x2="0" y2="' + (k % 5 === 0 ? -50 : -53.5) + '" stroke="#a99bd8" stroke-opacity=".7" stroke-width="' + (k % 5 === 0 ? 1.4 : 0.8) + '" transform="rotate(' + (220 + k * 14) + ')"/>';
  return '<div class="orbG"><button class="orb grab" data-i="' + i + '" aria-label="' + o.name + '. Drag the ball: ' + o.ax + ' sideways, ' + o.ay + ' up and down. Drag the outer ring for ' + o.ring + '. Double-click to centre.">' +
  '<span style="inset:0;background:radial-gradient(circle at 50% 40%,#22343a,#141e22);box-shadow:0 0 0 1px #33464d"></span><svg viewBox="-59 -59 118 118" aria-hidden="true">' + tk + '<path class="arc" fill="none" stroke="#7fe0c8" stroke-width="3" stroke-linecap="round" filter="url(#glow)"/><g class="hd"><path d="M-9 -57 L0 -44 L9 -57 Z" fill="#dde7e3" stroke="#10181b" stroke-width="1"/></g></svg>' +
  '<span class="ball" style="inset:19px;box-shadow:0 8px 16px rgba(0,0,0,.5),0 0 0 1px #05090b"></span><span class="dot" style="width:9px;height:9px;margin:-4.5px;background:#10181b"></span></button>' +
  '<div class="orbT"><span style="font-family:Newsreader,serif;font-style:italic;font-size:25px;line-height:28px">' + o.name + '</span><span class="lab" style="font-size:11px">↔ ' + o.ax + '</span><span class="lab" style="font-size:11px">↕ ' + o.ay + '</span><span class="lab rv" style="color:var(--or);font-size:11px"></span></div></div>'; }).join('');
function paintOrbs() { document.querySelectorAll('.orb').forEach((el, i) => { const o = G[ORB[i].id], a0 = 220 * Math.PI / 180, a1 = (220 + o.r * 280) * Math.PI / 180, R = 55;
  el.querySelector('.arc').setAttribute('d', 'M' + (R * Math.sin(a0)).toFixed(1) + ' ' + (-R * Math.cos(a0)).toFixed(1) + 'A' + R + ' ' + R + ' 0 ' + (o.r * 280 > 180 ? 1 : 0) + ' 1 ' + (R * Math.sin(a1)).toFixed(1) + ' ' + (-R * Math.cos(a1)).toFixed(1));
  el.querySelector('.hd').setAttribute('transform', 'rotate(' + (220 + o.r * 280).toFixed(1) + ')');
  el.querySelector('.ball').style.background = 'radial-gradient(circle at ' + (38 + o.x * 22) + '% ' + (30 + o.y * 22) + '%,#f4f8f4 0%,#b9c8c4 38%,#6f8b90 72%,#4a5f78 100%)';
  const d = el.querySelector('.dot'); d.style.left = (50 + o.x * 24) + '%'; d.style.top = (50 + o.y * 24) + '%';
  el.parentNode.querySelector('.rv').textContent = ORB[i].ring + ' ' + Math.round(o.r * 100); }); }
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
const VS = [['part', 'partials', 0, 1], ['bell', 'bells', 0, 1], ['bow', 'bow', 0, 1], ['breath', 'breath', 0, 1], ['ring', 'ring', 0.1, 10, 1, v => v < 1 ? v.toFixed(1) : Math.round(v)], ['uni', 'unison', 0, 1]];
for (const s of VS) mkSlider($('voiceS'), { label: s[1], min: s[2], max: s[3], log: !!s[4], fmt: s[5], def: P0()[s[0]], get: () => P[s[0]], set: v => { P[s[0]] = v; dirtyP = true; } });
mkSlider($('volW'), { label: 'vol', min: 0, max: 1, get: () => P.master, set: v => { P.master = v; dirtyP = true; } }); $('volW').querySelector('.lab').style.width = 'auto'; $('volW').querySelector('.sv').style.display = 'none';
$('alts').innerHTML = [0, 1, 2, 3].map(i => '<div class="alt" data-i="' + i + '"><div class="hd"><button data-d="-1" aria-label="Previous kind">‹</button><b></b><button data-d="1" aria-label="Next kind">›</button></div><div class="ss"></div></div>').join('');
document.querySelectorAll('.alt').forEach((el, i) => { const a = () => P.alt[i], ss = el.querySelector('.ss');
  mkSlider(ss, { label: 'amount', min: 0, max: 1, def: 0.5, get: () => a().a, set: v => { a().a = v; dirtyP = true; } });
  mkSlider(ss, { label: 'shape', name: () => ALTP[a().t] || 'shape', min: 0, max: 1, def: 0.5, get: () => a().p, set: v => { a().p = v; dirtyP = true; } });
  mkSlider(ss, { label: 'motion', min: 0, max: 1, def: 0, get: () => a().r, set: v => { a().r = v; dirtyP = true; }, fmt: v => v < 0.005 ? 'off' : Math.round(v * 100) });
  el.querySelector('.hd').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; a().t = (a().t + +b.dataset.d + ALTN.length) % ALTN.length; dirtyP = true; paintAlts(); }); });
function paintAlts() { document.querySelectorAll('.alt').forEach((el, i) => { el.querySelector('b').textContent = ALTN[P.alt[i].t]; el.classList.toggle('off', !P.alt[i].t); }); for (const p of PAINT) p(); }

// ---------- keys ----------
const LOW = 36, HIGH = 72, KW = 1224 / 22, isBlack = n => [1, 3, 6, 8, 10].includes(n % 12);
(function () { let h = '', w = 0; for (let n = LOW; n <= HIGH; n++) { if (isBlack(n)) h += '<button class="bk" data-n="' + n + '" aria-label="note ' + n + '" style="left:' + (w * KW - 17) + 'px;width:34px"></button>';
  else { h += '<button class="wk" data-n="' + n + '" aria-label="note ' + n + '" style="left:' + (w * KW) + 'px;width:' + (KW - 2) + 'px">' + (n % 12 === 0 ? '<span class="lab">C' + (n / 12 - 1) + '</span>' : '') + '</button>'; w++; } } $('keys').innerHTML = h; })();
function paintKeys() { document.querySelectorAll('#keys button').forEach(b => b.classList.toggle('on', held.has(+b.dataset.n))); }
function noteOn(n, v) { if (!node) return; if (hold && held.has(n)) { noteOff(n, true); return; } node.port.postMessage({ type: 'on', n, v }); held.add(n); paintKeys(); }
function noteOff(n, force) { if (!node || (hold && !force)) return; node.port.postMessage({ type: 'off', n }); held.delete(n); paintKeys(); }
$('keys').addEventListener('pointerdown', e => { const b = e.target.closest('button'); if (!b) return; b.setPointerCapture(e.pointerId); const r = b.getBoundingClientRect(); noteOn(+b.dataset.n, clamp(0.45 + 0.55 * (e.clientY - r.top) / r.height, 0.3, 1)); });
const kUp = e => { const b = e.target.closest('button'); if (b) noteOff(+b.dataset.n); }; $('keys').addEventListener('pointerup', kUp); $('keys').addEventListener('pointercancel', kUp);
const KB = 'awsedftgyhujkolp;', kd = new Set();
addEventListener('keydown', e => { if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return; const k = e.key.toLowerCase(); if (k === 'z') { octave = Math.max(-1, octave - 1); return; } if (k === 'x') { octave = Math.min(1, octave + 1); return; }
  const i = KB.indexOf(k); if (i < 0 || k === '') return; const n = 48 + 12 * octave + i; kd.add(k + ':' + n); noteOn(n, 0.85); });
addEventListener('keyup', e => { const k = e.key.toLowerCase(); for (const d of [...kd]) if (d.indexOf(k + ':') === 0) { kd.delete(d); noteOff(+d.split(':')[1]); } });
$('bHold').addEventListener('click', () => { hold = !hold; $('bHold').setAttribute('aria-pressed', hold); if (!hold) for (const n of [...held]) noteOff(n, true); });
$('bQuiet').addEventListener('click', () => { if (node) node.port.postMessage({ type: 'panic' }); held.clear(); paintKeys(); });

// ---------- audio ----------
const onEngine = e => { const d = e.data; if (d.type !== 'viz') return; viz = d; lvl += (d.rms - lvl) * 0.3; $('rOut').textContent = d.rms > 1e-4 ? (20 * Math.log10(d.rms)).toFixed(1).replace('-', '−') : '−∞'; $('rVoices').textContent = d.active; };
async function srcOf(id, file) { const el = document.getElementById(id); return el ? el.textContent : await (await fetch(file)).text(); }
async function wake() { $('wakeMsg').textContent = 'starting…';
  try { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([await srcOf('srcEngine', 'engine.js')], { type: 'application/javascript' })));
    node = new AudioWorkletNode(ctx, 'nacre', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -6; comp.knee.value = 4; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.15;
    node.connect(comp); comp.connect(ctx.destination); node.port.onmessage = onEngine; dirtyP = true; dirtyT = true; tSent = 0; push(); await ctx.resume(); $('wake').style.display = 'none';
  } catch (err) { $('wakeMsg').textContent = 'Audio could not start here: ' + (err && err.message ? err.message : err); } }
$('bWake').addEventListener('click', wake);

function frame() { push(); if (!node) { viz.pos = P.pos; } render(); requestAnimationFrame(frame); }
touch(); paintOrbs(); paintTool(); paintAlts(); frame();
