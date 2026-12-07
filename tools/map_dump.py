#!/usr/bin/env python3
"""Writes tools/map_cases.txt: random settings of every host parameter, put through the page's own controls, and the engine
numbers the page made of them. tools/map_check.cpp builds the same numbers with the plugin's C++ map and compares.
Run it after changing a control in ui/app.js or the list in ui/core.js (needs Playwright and a built dist/mica.html).
The cases file is kept in the repository, so the build machines check against the page without a browser."""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS = r"""(n) => { let s = 12345; const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const flatP = (o, pre, out) => { for (const k in o) { const v = o[k], key = pre ? pre + '.' + k : k;
    if (Array.isArray(v) && Array.isArray(v[0])) v.forEach((x, j) => out.push(key + '.' + j + ' ' + x.join(' ')));
    else if (Array.isArray(v) && typeof v[0] === 'object') v.forEach((x, j) => flatP(x, key + '.' + j, out));
    else if (Array.isArray(v)) out.push(key + ' ' + v.join(' ')); else if (typeof v === 'object') flatP(v, key, out); else out.push(key + ' ' + (+v)); } return out; };
  const lines = [];
  for (let c = 0; c < n; c++) {
    for (const d of PDEF) { const t = c === 0 ? null : rnd(); const v = t === null ? d[5] : d[4] === 1 ? d[2] * Math.pow(d[3] / d[2], t) : d[2] + (d[3] - d[2]) * t; HU[d[0]][1](d[4] === 2 ? Math.round(v) : v); }
    const S = P.seq; const len = 1 + Math.floor(rnd() * 40); S.draw = Array.from({ length: len }, () => Math.floor(rnd() * 16)); S.notes = Array.from({ length: 16 }, () => Math.floor(rnd() * 20)); S.act = Array.from({ length: 16 }, () => rnd() < 0.8 ? 1 : 0); S.path = fitPath(S.draw, S.len);
    touch();
    lines.push('case ' + c); lines.push('v ' + PDEF.map(d => +HU[d[0]][0]()).join(' ')); lines.push('draw ' + S.draw.join(' ')); lines.push('notes ' + S.notes.join(' ')); lines.push('act ' + S.act.join(' '));
    const Q = JSON.parse(JSON.stringify(P)); delete Q.seq.draw; for (const l of flatP(Q, '', [])) lines.push('P ' + l); }
  return lines.join('\n') + '\n'; }"""

async def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8790', '-d', os.path.join(ROOT, 'dist')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1280, 'height': 830}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8790/mica.html'); await pg.wait_for_timeout(300)
            text = await pg.evaluate(JS, 200); await b.close()
            if errs: print('page errors:', errs); sys.exit(1)
    finally: srv.terminate()
    out = os.path.join(ROOT, 'tools', 'map_cases.txt'); open(out, 'w').write(text); print('wrote', out, text.count('case '), 'cases')

asyncio.run(main())
