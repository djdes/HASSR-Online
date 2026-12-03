import html
import json
import pathlib
import re
import subprocess
import tempfile

root = pathlib.Path(__file__).resolve().parent
raw = root / "raw"
css = pathlib.Path("src/app/select-polish.css").read_text(encoding="utf-8")
start = css.index("/* Legacy floating labels")
end = css.index("@supports (appearance: base-select)", start)
baseline = css[:start] + css[end:]
chrome = pathlib.Path("C:/Program Files/Google/Chrome/Application/chrome.exe")

def fixture(style):
    cases = ""
    for theme in ["light", "dark"]:
        cases += f'<div class="app-shell" data-app-theme="{theme}"><div class="relative" id="floating-{theme}"><label class="absolute" for="pos-{theme}">Position</label><select class="w-full border pt-6" id="pos-{theme}"><option>Director</option></select></div></div>'
    cases += '<div role="dialog"><div class="relative" id="portal"><label class="absolute" for="pos-portal">Position</label><select class="w-full border pt-6" id="pos-portal"><option>Director</option></select></div></div>'
    cases += '<div class="app-shell"><select id="plain" class="w-full border pt-6"><option>Plain select</option></select><div data-field-frame class="relative" id="framed"><label class="absolute" for="pos-framed">Framed</label><select class="w-full border pt-6" id="pos-framed"><option>Framed value</option></select></div><div role="grid"><div class="relative" id="grid"><label class="absolute" for="pos-grid">Grid</label><select class="w-full border pt-6" id="pos-grid"><option>Grid value</option></select></div></div></div>'
    return '''<!doctype html><meta charset="utf-8"><style>
body{font-family:Arial,sans-serif;margin:20px}.relative{position:relative;width:300px;margin:12px 0}label.absolute{position:absolute;left:16px;top:8px;font-size:11px;line-height:1.5}select{box-sizing:border-box;height:48px;width:300px;border:1px solid #999;border-radius:12px;background:white;color:black;padding:0 16px;font-size:14px;line-height:20px}.pt-6{padding-top:24px}[data-app-theme=dark] select{background:#222;color:white}
''' + style + '</style>' + cases + '''<pre id="metrics"></pre><script>
const out={baseSelect:CSS.supports('appearance','base-select'),cases:{}};
for(const id of ['floating-light','floating-dark','portal','framed','grid']){
 const box=document.getElementById(id),label=box.querySelector('label'),select=box.querySelector('select');
 const l=label.getBoundingClientRect(),s=select.getBoundingClientRect(),lc=getComputedStyle(label),sc=getComputedStyle(select);
 label.style.pointerEvents='auto';
 const above=document.elementFromPoint(l.left+3,l.top+l.height/2)===label;
 label.style.pointerEvents='';
 out.cases[id]={paddingTop:parseFloat(sc.paddingTop),paddingBottom:parseFloat(sc.paddingBottom),height:s.height,labelZ:lc.zIndex,labelAbove:above,labelFits:l.bottom<=s.top+parseFloat(sc.paddingTop)};
}
out.plainPadding=parseFloat(getComputedStyle(document.getElementById('plain')).paddingTop);
document.getElementById('metrics').textContent=JSON.stringify(out);
</script>'''

def measure(name, style):
    document = raw / f"floating-select-{name}.html"
    document.write_text(fixture(style), encoding="utf-8")
    with tempfile.TemporaryDirectory(prefix="wesetup-staff-fields-office-", ignore_cleanup_errors=True) as directory:
        profile = pathlib.Path(directory).resolve()
        assert profile.parent == pathlib.Path(tempfile.gettempdir()).resolve()
        proc = subprocess.run([str(chrome), "--headless=new", "--disable-gpu", "--disable-extensions", "--no-first-run", "--no-default-browser-check", f"--user-data-dir={profile}", "--dump-dom", "--virtual-time-budget=1000", document.as_uri()], capture_output=True, text=True, encoding="utf-8", timeout=40, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        assert proc.returncode == 0, proc.stderr[-1000:]
        match = re.search(r'<pre id="metrics">([^<]+)</pre>', proc.stdout)
        assert match, proc.stdout[-1000:]
        return json.loads(html.unescape(match.group(1)))

before = measure("baseline", baseline)
after = measure("fixed", css)
for case in ["floating-light", "floating-dark", "portal"]:
    assert before["cases"][case]["paddingTop"] == 24
    assert after["cases"][case]["paddingTop"] == 18
    assert after["cases"][case]["paddingBottom"] == 2
    assert after["cases"][case]["height"] == 48
    assert after["cases"][case]["labelZ"] == "1"
    assert after["cases"][case]["labelAbove"]
    assert after["cases"][case]["labelFits"]
for case in ["framed", "grid"]:
    assert after["cases"][case]["paddingTop"] == before["cases"][case]["paddingTop"] == 24
assert after["plainPadding"] == before["plainPadding"] == 24
(raw / "floating-select-browser.json").write_text(json.dumps({"verdict":"PASS","before":before,"after":after}, indent=2), encoding="utf-8")
print("PASS: native floating selects in light/dark/dialog contexts; plain, framed and grid controls unchanged")
