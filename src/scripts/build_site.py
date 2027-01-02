#!/usr/bin/env python3
"""Build the HVAC field codes website for Cloudflare Pages (Direct Upload).

    python3 scripts/build_site.py            # -> dist/site/ and dist/hvac-site.zip

What it does
  1. copies app/ to dist/site/ (skips README.md, test files, editor junk)
  2. writes sw.js with VERSION (content hash) and the precache list [path, sha256, bytes] for every app file
  3. writes _worker.js (from site/_worker.js) with the manual-download allowlist taken from the hosts in app/manuals.json
  4. writes _routes.json (only /relay runs the worker) and _headers (cache + MIME rules for the static files)
  5. checks the Cloudflare Pages limits (25 MiB per file, 1,000 files for drag-and-drop upload)
  6. zips dist/site/ to dist/hvac-site.zip (files at the top level of the zip)
"""
import hashlib, json, os, re, shutil, sys, zipfile
from urllib.parse import urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, 'app')
SITE_SRC = os.path.join(ROOT, 'site')
OUT = os.environ.get('HVAC_OUT') or os.path.join(ROOT, 'dist', 'site')
ZIP = os.environ.get('HVAC_ZIP') or os.path.join(ROOT, 'dist', 'hvac-site.zip')

MAX_FILE = 50 * 1024 * 1024          # GitHub warns above 50 MiB per file (hosting moved from Cloudflare Pages to GitHub Pages)
MAX_FILES_DRAG = 1000                # dashboard drag-and-drop upload
MAX_FILES_WRANGLER = 20000

SKIP_NAMES = {'README.md', '.DS_Store', 'Thumbs.db', '_worker.js', '_headers', '_routes.json', '_redirects'}
SKIP_DIRS = {'__pycache__', 'node_modules', '.git', 'test', 'tests'}
SKIP_RE = re.compile(r'(^test_|_test\.|\.test\.|\.spec\.|\.map$|~$|\.swp$|\.orig$)', re.I)
NOT_PRECACHED = {'sw.js'}            # the service worker itself is never in its own cache
# downloaded only on phones that use them (graphics-chip text reader, ~30 MB); sw.js caches them on first use
LAZY_PREFIX = ('ocr/gpu/',)

# Shared hosting / CDN domains: only the exact hosts from the manuals list are allowed there, never "any subdomain".
SHARED = {'amazonaws.com', 'oraclecloud.com', 'ocecdn.oraclecloud.com', 'scene7.com', 'globalimageserver.com', 'shareddocs.com',
          'cloudfront.net', 'azureedge.net', 'akamaized.net', 'googleusercontent.com', 'windows.net', 'core.windows.net',
          'blob.core.windows.net', 'github.io', 'pages.dev', 'workers.dev', 'herokuapp.com', 'netlify.app', 'vercel.app'}
TWO_PART_TLDS = {'co.uk', 'org.uk', 'ac.uk', 'com.au', 'co.jp', 'co.nz', 'com.br', 'com.mx', 'co.kr', 'com.cn'}


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def base_domain(host):
    parts = host.split('.')
    if len('.'.join(parts[-2:])) and '.'.join(parts[-2:]) in TWO_PART_TLDS:
        return '.'.join(parts[-3:])
    return '.'.join(parts[-2:])


def replace_block(src, block, name):
    new, n = re.subn(r'// @@BUILD-START@@\n.*?// @@BUILD-END@@\n', lambda m: '// @@BUILD-START@@\n' + block + '// @@BUILD-END@@\n', src, flags=re.S)
    if n != 1:
        sys.exit(f'{name}: build markers not found')
    return new


def copy_app():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    files = []
    for d, dirs, names in os.walk(APP):
        dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS and not x.startswith('.'))
        for n in sorted(names):
            if n in SKIP_NAMES or n.startswith('.') or SKIP_RE.search(n):
                continue
            src = os.path.join(d, n)
            rel = os.path.relpath(src, APP).replace(os.sep, '/')
            dst = os.path.join(OUT, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(src, dst)
            files.append(rel)
    return files


def write_sw(files):
    entries = []
    for rel in files:
        if rel in NOT_PRECACHED or rel.startswith(LAZY_PREFIX):
            continue
        p = os.path.join(OUT, rel)
        key = './' if rel == 'index.html' else './' + rel
        entries.append((key, sha(p)[:16], os.path.getsize(p)))
    entries.sort(key=lambda e: (e[0] != './', e[0]))
    version = hashlib.sha256(json.dumps(entries).encode()).hexdigest()[:12]
    block = f"const VERSION = {json.dumps(version)};\nconst PRECACHE = [\n" + ',\n'.join('  ' + json.dumps(list(e)) for e in entries) + '\n];\n'
    p = os.path.join(OUT, 'sw.js')
    with open(p, encoding='utf-8') as f:
        src = f.read()
    with open(p, 'w', encoding='utf-8') as f:
        f.write(replace_block(src, block, 'sw.js'))
    return version, entries


def write_worker(version):
    with open(os.path.join(APP, 'manuals.json'), encoding='utf-8') as f:
        manuals = json.load(f)['manuals']
    hosts, http_hosts = set(), set()
    for m in manuals:
        u = urlsplit(m.get('u') or '')
        if not u.hostname:
            continue
        h = u.hostname.lower()
        if u.scheme == 'https':
            hosts.add(h)
        elif u.scheme == 'http':
            hosts.add(h); http_hosts.add(h)
    suffixes = set()
    for h in hosts:
        b = base_domain(h)
        if b not in SHARED and not any(b == s or b.endswith('.' + s) for s in SHARED) and b.count('.') >= 1:
            suffixes.add(b)
    block = (f"const ALLOW_HOSTS = {json.dumps(sorted(hosts))};\n"
             f"const ALLOW_SUFFIXES = {json.dumps(sorted(suffixes))};\n"
             f"const HTTP_HOSTS = {json.dumps(sorted(http_hosts))};\n"
             f"const VERSION = {json.dumps(version)};\n")
    with open(os.path.join(SITE_SRC, '_worker.js'), encoding='utf-8') as f:
        src = f.read()
    with open(os.path.join(OUT, '_worker.js'), 'w', encoding='utf-8') as f:
        f.write(replace_block(src, block, '_worker.js'))
    return hosts, suffixes, http_hosts


ROUTES = {"version": 1, "include": ["/relay"], "exclude": []}

HEADERS = """# Cloudflare Pages headers for static files (the worker sets the same values on anything it serves).
/*
  X-Content-Type-Options: nosniff
  Cache-Control: private, no-cache

/
  ! Cache-Control
  Cache-Control: no-cache

/index.html
  ! Cache-Control
  Cache-Control: no-cache

/sw.js
  ! Cache-Control
  Cache-Control: no-cache
  Service-Worker-Allowed: /

/manifest.webmanifest
  ! Cache-Control
  Cache-Control: no-cache
  Content-Type: application/manifest+json

/pdfjs/*
  ! Cache-Control
  Cache-Control: private, max-age=604800

/pdfjs/pdf.min.mjs
  Content-Type: text/javascript; charset=utf-8

/pdfjs/pdf.worker.min.mjs
  Content-Type: text/javascript; charset=utf-8

/ocr/*
  ! Cache-Control
  Cache-Control: private, max-age=604800

/fonts/*
  ! Cache-Control
  Cache-Control: private, max-age=604800

/icon-*
  ! Cache-Control
  Cache-Control: private, max-age=604800

/apple-touch-icon.png
  ! Cache-Control
  Cache-Control: private, max-age=604800
"""


def check_limits(root):
    count, total, big = 0, 0, []
    for d, _, names in os.walk(root):
        for n in names:
            p = os.path.join(d, n); s = os.path.getsize(p)
            count += 1; total += s
            if s > MAX_FILE:
                big.append((os.path.relpath(p, root), s))
    return count, total, big


def main():
    for need in (os.path.join(APP, 'index.html'), os.path.join(APP, 'sw.js'), os.path.join(SITE_SRC, '_worker.js')):
        if not os.path.exists(need):
            sys.exit('missing ' + need)
    files = copy_app()
    if 'pwa.js' not in files:
        sys.exit('app/pwa.js missing')
    version, entries = write_sw(files)
    hosts, suffixes, http_hosts = write_worker(version)
    with open(os.path.join(OUT, '_routes.json'), 'w') as f:
        json.dump(ROUTES, f, indent=2)
    with open(os.path.join(OUT, '_headers'), 'w') as f:
        f.write(HEADERS)
    with open(os.path.join(OUT, 'version.txt'), 'w') as f:
        f.write(version + '\n')

    count, total, big = check_limits(OUT)
    if big:
        sys.exit('Files over the 50 MiB per-file limit: ' + ', '.join(f'{p} ({s/1048576:.1f} MiB)' for p, s in big))
    if count > MAX_FILES_WRANGLER:
        sys.exit(f'{count} files: over the {MAX_FILES_WRANGLER} file limit')
    if count > MAX_FILES_DRAG:
        print(f'WARNING: {count} files is over the {MAX_FILES_DRAG}-file limit for drag-and-drop upload; use wrangler.')

    if os.path.exists(ZIP):
        os.remove(ZIP)
    with zipfile.ZipFile(ZIP, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for d, dirs, names in os.walk(OUT):
            dirs.sort()
            for n in sorted(names):
                p = os.path.join(d, n)
                z.write(p, os.path.relpath(p, OUT).replace(os.sep, '/'))

    pre_bytes = sum(e[2] for e in entries)
    print(f'version      {version}')
    print(f'site         {OUT}  ({count} files, {total/1048576:.1f} MB)')
    print(f'precache     {len(entries)} files, {pre_bytes/1048576:.1f} MB')
    print(f'relay hosts  {len(hosts)} exact, {len(suffixes)} domains (+subdomains), http: {", ".join(sorted(http_hosts)) or "none"}')
    print(f'zip          {ZIP}  ({os.path.getsize(ZIP)/1048576:.1f} MB)')


if __name__ == '__main__':
    main()
