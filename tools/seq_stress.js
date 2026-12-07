// Stress test of the sequence: random and hostile settings thrown at the engine while it runs. It must never produce a broken
// sample, never leave a note hanging after stop, and must keep stepping whenever it has a path and at least one live node.
const fs = require('fs'), U = __dirname + '/../ui/'; global.sampleRate = 48000; global.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {}, onmessage: null }; } }; let Proc; global.registerProcessor = (n, c) => { Proc = c; };
new Function(fs.readFileSync(U + 'engine.js', 'utf8'))(); const C = require(U + 'core.js');
let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, ri = n => Math.floor(rnd() * n), pick = a => a[ri(a.length)];
const L = new Float32Array(128), R = new Float32Array(128); let bad = 0, stalls = 0, hung = 0, trials = 0, steps = 0, threw = 0, worstGap = 0;
function trial(t) { const e = new Proc(), P = C.P0(); e.port.onmessage({ data: { type: 'T', T: C.TABLES[ri(8)].make() } }); const S = P.seq; S.run = 1; P.fx.room.on = 0; let last = -2, gap = 0, moved = 0;
  const send = () => e.port.onmessage({ data: { type: 'P', P: JSON.parse(JSON.stringify(P)) } }); send();
  for (let b = 0; b < 3000; b++) { // eight seconds; something changes about every 170 ms
    if (b % 64 === 0) { const k = ri(16);
      if (k === 0) { S.len = 1 + ri(32); S.path = C.fitPath(S.draw, S.len); } else if (k === 1) { S.draw = Array.from({ length: 1 + ri(40) }, () => ri(16)); S.path = C.fitPath(S.draw, S.len); }
      else if (k === 2) S.act[ri(16)] = ri(2); else if (k === 3) S.notes[ri(16)] = ri(15); else if (k === 4) S.rate = pick([0.25, 0.5, 1, 2, 4]); else if (k === 5) S.bpm = 40 + ri(200);
      else if (k === 6) S.clock = ri(5); else if (k === 7) P.lfo1.on = ri(2); else if (k === 8) { P.lfo1.rate = 0.03 * Math.pow(1300, rnd()); P.lfo1.shape = rnd(); } else if (k === 9) { P.lfo2.on = ri(2); P.lfo2.mode = ri(3); P.lfo2.rate = 0.01 * Math.pow(2000, rnd()); }
      else if (k === 10) S.gate = 0.05 + rnd() * 0.95; else if (k === 11) S.scale = ri(7); else if (k === 12) for (let d = 0; d < 8; d++) P.mm[ri(2)][d] = rnd() * 2 - 1;
      else if (k === 13 && t % 3 === 0) { // hostile: things the page should never send
        const h = ri(7); if (h === 0) S.path = []; else if (h === 1) S.path = [99, -4, 3.7, NaN]; else if (h === 2) S.notes[ri(16)] = -50; else if (h === 3) S.scale = 42; else if (h === 4) S.rate = 0; else if (h === 5) S.bpm = NaN; else S.act = []; }
      else if (k === 14) e.port.onmessage({ data: { type: 'rs' } }); else if (k === 15 && S.clock === 4) for (let i = 0; i < 6; i++) e.port.onmessage({ data: { type: 'tick' } });
      send(); }
    try { e.process([], [[L, R]]); } catch (err) { threw++; console.log('threw:', err.message); return; }
    for (let i = 0; i < 128; i++) if (!isFinite(L[i]) || !isFinite(R[i]) || Math.abs(L[i]) > 1.01) bad++;
    // on plain tempo the slowest setting is a step every 1.5 s, so two seconds without one, while everything needed is in place, is a stall
    const healthy = Array.isArray(S.path) && S.path.length > 1 && S.rate > 0 && isFinite(S.bpm) && S.clock !== 4 && (S.clock === 0 || !P.lfo1.on);   // MIDI clock waits a second for ticks before falling back, so it is judged apart
    if ((e.nSteps | 0) !== last) { last = e.nSteps | 0; gap = 0; moved++; } else if (healthy) gap++; else gap = 0;
    if (gap > worstGap) worstGap = gap; if (gap * 128 / 48000 > 2) { stalls++; gap = 0; } }
  steps += moved; S.run = 0; send(); for (let b = 0; b < 40; b++) e.process([], [[L, R]]); if (e.v.some(v => v.on && v.seq && v.gate)) hung++; }
for (let t = 0; t < 300; t++) { trial(t); trials++; }
// the reported case: lower the step count to one and raise it again; the line must come back whole
{ const S = C.SEQ0(); for (const len of [16, 9, 4, 1, 2, 7, 16, 32]) S.path = C.fitPath(S.draw, len); const ok = S.path.length === 16 && S.path.join() === S.draw.join(); if (!ok) stalls++; console.log('steps 16 → 1 → 32 keeps the whole line:', ok); }
console.log(trials + ' trials, ' + steps + ' steps played, broken samples ' + bad + ', stalls ' + stalls + ', notes left hanging ' + hung + ', exceptions ' + threw + ', longest wait between steps ' + (worstGap * 128 / 48).toFixed(0) + ' ms');
process.exit(bad || stalls || hung || threw ? 1 : 0);
