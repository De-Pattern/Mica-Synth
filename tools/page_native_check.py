#!/usr/bin/env python3
"""The page's half of the plugin conversation, in a browser: a stand-in for JUCE's bridge records what the page sends and plays
the plugin's part (state, parameters moved by the host, presets, MIDI learn). tools/plugin_check.cpp checks the other half.
Needs Playwright and a built dist/mica.html."""
import asyncio, json, os, subprocess, sys, time
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAKE = r"""(() => { const sent = [], L = {}; window.__sent = sent;
  window.__JUCE__ = { initialisationData: { __juce__platform: ['test'] }, backend: { emitEvent(n, m) { sent.push(JSON.parse(JSON.stringify(m))); }, addEventListener(n, f) { L[n] = f; } } };
  window.__host = d => L.micaOut(d); })();"""
fails = 0
def check(ok, what):
    global fails; print(('ok    ' if ok else 'FAIL  ') + what); fails += 0 if ok else 1

async def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8791', '-d', os.path.join(ROOT, 'dist')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1280, 'height': 830}); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') else None)
            await pg.add_init_script(FAKE); await pg.goto('http://localhost:8791/mica.html'); await pg.wait_for_timeout(400)
            sent = lambda: pg.evaluate('window.__sent.splice(0)')
            first = await sent()
            check(await pg.evaluate('NATIVE') and [m['type'] for m in first] == ['ready'], 'inside the plugin the page asks for the state and sends nothing else: ' + str([m['type'] for m in first]))
            check(await pg.evaluate("getComputedStyle(document.getElementById('wake')).display") == 'none', 'no "switch on" screen inside the plugin')
            # the plugin answers with a project: Bell table, a drawn line, notes, a recorded raise, a taught control
            state = {'type': 'state', 'version': '0.1.0', 'scale': 1.25, 'cc': {'taps.mix': 74},
                     'params': {'table': 3, 'strike.r': 0.8, 'part': 0.2, 'filter.cutoff': 1200, 'alt2.type': 11, 'taps.on': 1, 'mm1.cutoff': -0.4, 'seq.rate': 3, 'seq.steps': 6, 'seq.scale': 2, 'lfo2.mode': 1},
                     'S': {'draw': [0, 1, 5, 4, 8, 9, 13, 12], 'notes': [3] * 16, 'act': [1] * 15 + [0]},
                     'motion': {'raise': {'len': 900, 'pts': [[0, 0.3, 0.4], [300, 0.6, 0.5], [600, 0.4, 0.2], [900, 0.3, 0.4]]}}}
            await pg.evaluate('d => window.__host(d)', state); await pg.wait_for_timeout(300)
            got = await pg.evaluate("({ ti, table: tableName, atk: P.atk, part: P.part, cut: P.flt.cut, alt: P.alt[1].t, taps: P.fx.taps.on, mm: P.mm[0][1], rate: P.seq.rate, len: P.seq.len, path: P.seq.path, scale: P.seq.scale, mode: P.lfo2.mode, motion: Object.keys(motion), cc: CC['taps.mix'], scale2: SCALE })")
            check(got['ti'] == 3 and got['table'] == 'Bell', 'the project\'s table: ' + got['table'])
            check(abs(got['part'] - 0.2) < 1e-9 and got['cut'] == 1200 and got['alt'] == 11 and got['taps'] == 1 and got['mm'] == -0.4 and got['mode'] == 1, 'its parameters land on the controls')
            check(got['rate'] == 2 and got['len'] == 6 and got['path'] == [0, 1, 4, 8, 13, 12] and got['scale'] == 2, 'its sequence: rate x2, the drawn line fitted to six steps, dorian')
            check(got['motion'] == ['raise'] and got['cc'] == 74 and got['scale2'] == 1.25, 'its recorded raise, its taught control, its window size')
            await pg.wait_for_timeout(300); echo = await sent()
            check(len(echo) == 0, 'and the page sends none of it back: ' + str([m['type'] + ':' + str(m.get('id', '')) for m in echo][:6]))
            # the host moves two parameters
            await pg.evaluate("window.__host({ type: 'params', v: { 'comp.squish': 0.9, 'scan.x': -0.5 } })"); await pg.wait_for_timeout(200)
            got = await pg.evaluate("({ sq: P.fx.comp.squish, on: P.fx.comp.on, rate: P.scanRate, gx: G.scan.x })")
            check(got['sq'] == 0.9 and got['on'] == 0 and abs(got['gx'] + 0.5) < 1e-9 and abs(got['rate'] - 0.02 * 300 ** 0.25) < 1e-9, 'a parameter the host moves lands, without switching its effect on')
            check(len(await sent()) == 0, 'and is not sent back')
            # the hand: a slider, the filter box, an alterant arrow, the RUN button
            await pg.evaluate("HU['bell'][1](0.55); P.flt.res = 0.6; dirtyP = true; document.querySelector('.alt[data-i=\"0\"] .hd button[data-d=\"1\"]').click(); document.getElementById('pages').querySelector('button[data-p=\"1\"]').click(); document.getElementById('bRun').click()")
            await pg.wait_for_timeout(200); out = await sent(); sets = {m['id']: m['v'] for m in out if m['type'] == 'set'}
            check(sets.get('bell') == 0.55 and sets.get('filter.resonance') == 0.6 and sets.get('alt1.type') == 1 and sets.get('seq.run') == 1, 'what the hand moves goes to the host by name: ' + ', '.join(sorted(sets)))
            check(any(m['type'] == 'tr' for m in out) and not any(m['type'] in ('P', 'T') for m in out if m['type'] == 'P'), 'RUN also sends the transpose reset; no engine patch is posted')
            # a line drawn through the nodes, then a cut by hand on the table
            await pg.evaluate("setPath([3, 2, 6, 7, 11, 10])"); await pg.wait_for_timeout(100); out = await sent(); s = [m for m in out if m['type'] == 'S']
            check(len(s) == 1 and s[0]['S']['draw'] == [3, 2, 6, 7, 11, 10] and len(s[0]['S']['notes']) == 16, 'a drawn line goes to the plugin')
            await pg.evaluate("setPage(0); tool = 2; applyTool(2, 0.5, 0.3, 1, false)"); await pg.wait_for_timeout(150); out = await sent(); t = [m for m in out if m['type'] == 'T']
            ok = len(t) == 1 and await pg.evaluate("d => { const a = unb64t(d); let mx = 0; for (let i = 0; i < T.length; i++) mx = Math.max(mx, Math.abs(a[i] - T[i])); return a.length === 8192 && mx < 1e-4; }", t[0]['d'] if t else '')
            check(ok, 'a cut by hand sends the table, 16 bits a level')
            # a take recorded with the scan tool
            await pg.evaluate("() => { tool = 0; armed = true; window.__ev = (type, x, y) => { const b = cv.getBoundingClientRect(); cv.dispatchEvent(new PointerEvent(type, { clientX: b.left + x * b.width, clientY: b.top + y * b.height, pointerId: 1, button: 0, bubbles: true })); }; window.__ev('pointerdown', 0.4, 0.6); }")
            for i in range(25): await pg.evaluate("i => window.__ev('pointermove', 0.4 + i * 0.01, 0.6 - i * 0.012)", i); await pg.wait_for_timeout(20)
            await pg.evaluate("window.__ev('pointerup', 0.65, 0.3)"); await pg.wait_for_timeout(150); out = await sent(); mo = [m for m in out if m['type'] == 'motion' and m['tool'] == 0]
            check(len(mo) >= 1 and mo[-1]['len'] > 300 and len(mo[-1]['pts']) > 3, 'a recorded scan goes to the plugin to play: ' + (str(len(mo[-1]['pts'])) + ' points over ' + str(mo[-1]['len']) + ' ms' if mo else 'nothing sent'))
            # presets through the plugin
            await pg.evaluate("presetSave('fog bank')"); out = await sent(); ps = [m for m in out if m['type'] == 'presetSave']
            check(len(ps) == 1 and json.loads(ps[0]['json'])['mica'] == 1, 'saving a preset hands it to the plugin to write as a file')
            await pg.evaluate("window.__host({ type: 'presets', names: ['fog bank'] }); presetLoad('fog bank', 0)"); out = await sent()
            check([m['type'] for m in out] == ['presetLoad'], 'loading one asks the plugin for it')
            snap = json.loads(ps[0]['json']); snap['P']['bell'] = 0.12; snap['P']['fx']['room']['fog'] = 0.77
            await pg.evaluate("j => window.__host({ type: 'preset', name: 'fog bank', json: j })", json.dumps(snap)); await pg.wait_for_timeout(200); out = await sent(); sets = {m['id']: m['v'] for m in out if m['type'] == 'set'}
            check(sets.get('bell') == 0.12 and sets.get('room.fog') == 0.77 and await pg.evaluate("document.getElementById('bMenu').textContent") == 'fog bank', 'and what it holds goes to the host when it arrives')
            # MIDI learn through the plugin
            await pg.evaluate("menuOpen = true; paintMenu(); document.getElementById('mLearn').click(); HU['ring'][1](4.2)"); await pg.wait_for_timeout(150); out = await sent()
            check(any(m['type'] == 'learn' and m['id'] == 'ring' for m in out), 'teach a control: the control moved next is the one the plugin waits to hear a MIDI control for')
            await pg.evaluate("window.__host({ type: 'cc', cc: { 'taps.mix': 74, ring: 21 }, learned: 'ring' })")
            check('cc 21 now moves ring' in await pg.evaluate("document.getElementById('menu').textContent"), 'and the menu says which')
            check('show the preset folder' in await pg.evaluate("document.getElementById('menu').textContent") and await pg.evaluate("document.querySelectorAll('#wSize button').length") == 5, 'the menu has the preset folder and five window sizes')
            await pg.evaluate("document.querySelector('#wSize button[data-v=\"1.5\"]').click()"); out = await sent()
            check(any(m['type'] == 'scale' and m['v'] == 1.5 for m in out), 'choosing a size asks the plugin to resize')
            check(not errs, 'no errors in the page' + ('' if not errs else ': ' + '; '.join(errs[:3])))
            await b.close()
    finally: srv.terminate()
    print('all checks passed' if not fails else 'FAILED'); sys.exit(1 if fails else 0)

asyncio.run(main())
