#!/usr/bin/env python3
"""Builds dist/mica.html: one self-contained page (fonts, core, engine and scripts inside)."""
import base64, os, re, subprocess, sys
H = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ui'); rd = lambda f: open(os.path.join(H, f), encoding='utf-8').read()
def font(f):
    src = os.path.join(H, 'fonts', f); out = '/tmp/mica_' + f.replace('.ttf', '.sub.ttf')
    try:
        subprocess.check_call([sys.executable, '-m', 'fontTools.subset', src, '--unicodes=U+0020-007E,U+00A0-00FF,U+2190-2195,U+2039,U+203A,U+2212,U+221E,U+25CF,U+266F,U+00B7,U+2026,U+201C,U+201D', '--output-file=' + out], stderr=subprocess.DEVNULL)
        return 'data:font/ttf;base64,' + base64.b64encode(open(out, 'rb').read()).decode()
    except Exception:
        return 'data:font/ttf;base64,' + base64.b64encode(open(src, 'rb').read()).decode()
h = rd('index.html')
fonts = "@font-face{font-family:'Inter Tight';src:url(%s);font-weight:100 900;font-style:normal}\n@font-face{font-family:Newsreader;src:url(%s);font-weight:200 800;font-style:italic}" % (font('InterTight.ttf'), font('Newsreader-Italic.ttf'))
h = re.sub(r'/\*FONTS\*/.*?/\*/FONTS\*/', lambda m: fonts, h, flags=re.S)
core, eng = rd('core.js'), rd('engine.js')
assert '</script' not in core + eng + rd('app.js') + rd('bridge.js')
scripts = '<script type="text/plain" id="srcEngine">%s</script>\n<script>%s</script>\n<script>%s</script>\n<script>%s</script>' % (eng, core, rd('bridge.js'), rd('app.js'))
h = re.sub(r'<!--SCRIPTS-->.*?<!--/SCRIPTS-->', lambda m: scripts, h, flags=re.S)
D = os.path.join(H, '..', 'dist'); os.makedirs(D, exist_ok=True); open(os.path.join(D, 'mica.html'), 'w', encoding='utf-8').write(h); print('dist/mica.html', len(h) // 1024, 'KB')
