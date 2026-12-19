"""HTTP checks for /iphone, /download/ios, /api/app-qr/iphone and the sitemap (AC1, AC2, AC5, AC7).

Usage: python3 http-check.py <base-url> <out-dir>
Goes through curl (it knows the session proxy) with retries.
"""
import json
import os
import re
import subprocess
import sys
import time

BASE = sys.argv[1].rstrip("/")
OUT = sys.argv[2]
os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))


def final_response(dump):
    """Headers of the site's own response. Through the session proxy curl first
    prints the proxy's `HTTP/1.1 200 Connection Established` block; a cut
    connection leaves only that block, which is a failure to retry."""
    blocks = [b for b in re.split(r"\n\s*\n", dump.strip()) if b.startswith("HTTP/")]
    blocks = [b for b in blocks if not re.match(r"HTTP/\S+ 200 Connection established", b, re.I)]
    return blocks[-1] if blocks else None


def curl(path, cookie=None, body_file=None):
    for attempt in range(5):
        args = ["curl", "-s", "--max-time", "90", "-D", "-", "-o", body_file or "/dev/null"]
        if cookie:
            args += ["-H", f"Cookie: {cookie}"]
        done = subprocess.run(args + [BASE + path], capture_output=True, text=True)
        block = final_response(done.stdout) if done.returncode == 0 else None
        if block:
            lines = block.splitlines()
            status = int(lines[0].split()[1])
            headers = {}
            for line in lines[1:]:
                if ":" in line:
                    key, value = line.split(":", 1)
                    headers[key.strip().lower()] = value.strip()
            return status, headers
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"curl failed: {path}")


results = {"base": BASE, "pages": {}, "redirects": {}, "qr": {}, "problems": []}


def expect(cond, message):
    if not cond:
        results["problems"].append(message)


EXPECT_LOCALE = {"/iphone": ("ru", "/manifest.json"), "/en/iphone": ("en", "/manifest-en.json"), "/uz/iphone": ("uz", "/manifest-uz.json")}
for path, (lang, manifest) in EXPECT_LOCALE.items():
    body_file = os.path.join(OUT, f"page{path.replace('/', '_')}.html")
    status, headers = curl(path, body_file=body_file)
    html = open(body_file, encoding="utf-8").read()
    os.remove(body_file)  # results go to http-results.json; the page itself is not evidence
    head = html.split("</head>")[0]

    def meta(name):
        m = re.search(rf'<meta name="{re.escape(name)}" content="([^"]*)"', head)
        return m.group(1) if m else None

    page = {
        "status": status,
        "cache-control": headers.get("cache-control"),
        "lang": (re.search(r'<html[^>]*lang="([^"]+)"', html) or [None, None])[1],
        "title": (re.search(r"<title>([^<]*)</title>", head) or [None, None])[1],
        "robots": meta("robots"),
        "manifest": (re.search(r'<link rel="manifest" href="([^"]+)"', head) or [None, None])[1],
        "apple-mobile-web-app-capable": meta("apple-mobile-web-app-capable"),
        "mobile-web-app-capable": meta("mobile-web-app-capable"),
        "apple-mobile-web-app-title": meta("apple-mobile-web-app-title"),
        "apple-mobile-web-app-status-bar-style": meta("apple-mobile-web-app-status-bar-style"),
        "apple-touch-icon": bool(re.search(r'<link rel="apple-touch-icon"', head)),
        "startup-images": len(re.findall(r'rel="apple-touch-startup-image"', head)),
        "script-first-in-root": bool(re.search(r'<div id="iphone-install"[^>]*><script>', html)),
        "qr-img": (re.search(r'<img[^>]*src="(/api/app-qr/iphone[^"]*)"', html) or [None, None])[1],
        "steps": len(re.findall(r"data-iphone-step=", html)),
    }
    results["pages"][path] = page
    expect(status == 200, f"{path}: status {status}")
    expect(page["lang"] == lang, f"{path}: lang {page['lang']}")
    expect(page["robots"] == "noindex, follow", f"{path}: robots {page['robots']}")
    expect(page["manifest"] == manifest, f"{path}: manifest {page['manifest']}")
    expect(page["apple-mobile-web-app-capable"] == "yes", f"{path}: apple capable")
    expect(page["apple-mobile-web-app-title"] == "WeSetup", f"{path}: apple title")
    expect(page["apple-mobile-web-app-status-bar-style"] == "black-translucent", f"{path}: status bar")
    expect(page["apple-touch-icon"], f"{path}: apple-touch-icon")
    expect(page["startup-images"] > 0, f"{path}: startup images")
    expect(page["script-first-in-root"], f"{path}: bootstrap script first")
    expect(page["qr-img"] == f"/api/app-qr/iphone?locale={lang}", f"{path}: qr {page['qr-img']}")
    expect(page["steps"] == 4, f"{path}: steps {page['steps']}")
    if lang != "ru":
        main = html.split("<main", 1)[1].split("</main>", 1)[0]
        expect(not re.search(r"[\u0400-\u04FF]", main), f"{path}: Cyrillic in main")

for name, cookie, location in [
    ("no cookie", None, "/iphone"),
    ("en cookie", "wesetup.site-locale=en", "/en/iphone"),
    ("uz cookie", "wesetup.site-locale=uz", "/uz/iphone"),
]:
    status, headers = curl("/download/ios", cookie=cookie)
    results["redirects"][name] = {"status": status, "location": headers.get("location"), "cache-control": headers.get("cache-control")}
    expect(status == 307 and headers.get("location") == location, f"/download/ios {name}: {status} {headers.get('location')}")
    expect("no-store" in (headers.get("cache-control") or ""), f"/download/ios {name}: cache {headers.get('cache-control')}")

svgs = []
for locale in ["ru", "en", "uz"]:
    svg = os.path.join(OUT, f"qr-iphone-{locale}.svg")
    status, headers = curl(f"/api/app-qr/iphone?locale={locale}", body_file=svg)
    results["qr"][locale] = {"status": status, "content-type": headers.get("content-type")}
    expect(status == 200 and (headers.get("content-type") or "").startswith("image/svg+xml"), f"qr {locale}: {status}")
    svgs.append(svg)
decoded = subprocess.run(["node", os.path.join(HERE, "qr-decode.mjs"), *svgs], capture_output=True, text=True).stdout
for line in decoded.strip().splitlines():
    file, payload = line.split("\t")
    locale = re.search(r"qr-iphone-(\w+)\.svg", file).group(1)
    results["qr"][locale]["decoded"] = payload
    expected = BASE + ("/iphone" if locale == "ru" else f"/{locale}/iphone")
    expect(payload == expected, f"qr {locale}: decoded {payload}, expected {expected}")
status, _ = curl("/api/app-qr/IPHONE")
results["qr"]["IPHONE"] = {"status": status}
expect(status == 404, f"/api/app-qr/IPHONE: {status}")

sitemap = os.path.join(OUT, "sitemap.xml")
curl("/sitemap.xml", body_file=sitemap)
results["sitemap-mentions-iphone"] = "iphone" in open(sitemap, encoding="utf-8").read().lower()
expect(not results["sitemap-mentions-iphone"], "sitemap mentions iphone")
os.remove(sitemap)

json.dump(results, open(os.path.join(OUT, "http-results.json"), "w"), indent=2, ensure_ascii=False)
print(json.dumps({"problems": results["problems"], "qr": results["qr"], "redirects": results["redirects"]}, indent=2, ensure_ascii=False))
sys.exit(1 if results["problems"] else 0)
