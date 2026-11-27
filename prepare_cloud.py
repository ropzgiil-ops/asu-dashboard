# coding: utf-8
"""Build an encrypted static GitHub Pages site from the scraped dashboard data.

The published site never contains plaintext personal data: everything is
AES-GCM encrypted with a key derived from SITE_PASSWORD (a GitHub Secret).
"""
import base64
import json
import os
import pathlib
import re
import shutil
import sys

sys.stdout.reconfigure(encoding='utf-8')
ROOT = pathlib.Path(__file__).resolve().parent
SITE = ROOT / 'site'
SITE_DATA = SITE / 'data'
ITERATIONS = 600_000

SITE_DEFAULTS = {
    'common': {
        'theme': 'dark',
        'font': 'system',
        'fontScale': 100,
        'radius': 16,
        'density': 'normal',
        'accent': '#8b5cf6',
        'accent2': '#ec4899',
        'bg': '#0a0614',
        'surface': 0.62,
        'title': 'АСУ.HOMEWORK',
        'subtitle': 'задания, оценки и посещения портала',
        'group': '2.510-2',
        'showCubeGifs': True,
        'showSparkles': True,
        'pageRefreshSeconds': 60,
        'cardAnim': 'none',
        'numberAnim': True,
        'ringAnim': 'smooth',
        'preset': 'neon',
    },
    'pc': {
        'background': 'orbs',
        'bgIntensity': 100,
        'blur': 20,
        'cursorGlow': True,
        'cursorSize': 180,
        'tilt': 60,
        'hover': 'lift',
        'scrollbar': 'thin',
        'contentWidth': 1480,
        'side': 'right',
        'heroCube': 'show',
        'heroCubeSize': 120,
        'particles': 'low',
        'reveal': 'fade',
        'focusMode': False,
        'heroBg': 'gradient',
        'heroBgUrl': '',
        'cubeAnim': 'spin',
        'cubeSpeed': 1,
        'cubeGlow': 100,
        'cubeMaterial': 'glass',
        'sound': False,
    },
    'mobile': {
        'nav': 'glass',
        'navSize': 'normal',
        'compactCards': True,
        'cardFont': 'm',
        'tapSize': 'normal',
        'stickyFilters': True,
        'simpleBg': 'auto',
        'hideHero': True,
        'reorder': ['summary', 'important', 'attendance'],
        'swipeActions': False,
        'pullRefresh': 'off',
        'tapFeedback': True,
        'highContrast': False,
        'cubeAnim': 'slow-orbit',
        'cubeSpeed': 1,
        'cubeGlow': 100,
        'cubeMaterial': 'glass',
        'particles': 'off',
    },
}


def load_json(path, default):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except Exception:
        return default


def b64(data):
    return base64.b64encode(data).decode('ascii')


password = os.environ.get('SITE_PASSWORD', '')
if not password:
    raise SystemExit('SITE_PASSWORD is required — refusing to publish plaintext data')

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

if SITE.exists():
    shutil.rmtree(SITE)
shutil.copytree(ROOT / 'web', SITE)
SITE_DATA.mkdir(parents=True, exist_ok=True)

# GitHub Pages project sites live under /<repo>/, so assets need a base tag.
BASE = '/asu-dashboard/'
for html in SITE.glob('*.html'):
    text = html.read_text(encoding='utf-8')
    # Absolute /assets paths ignore <base> on GitHub Pages — make them relative first.
    text = re.sub(r'(href|src)="/([^"]+)"', r'\1="\2"', text)
    text = text.replace('href="/"', 'href="asu.html"')
    if '<base ' not in text:
        text = text.replace('<head>', '<head>\n  <base href="' + BASE + '">', 1)
    html.write_text(text, encoding='utf-8')

asu = load_json(ROOT / 'data' / 'asu.json', {})
settings = load_json(ROOT / 'data' / 'settings.json', {})
def _deep_merge_site(defaults, incoming):
    out = {}
    for k, v in defaults.items():
        if isinstance(v, dict):
            out[k] = _deep_merge_site(v, {})
        elif isinstance(v, list):
            out[k] = list(v)
        else:
            out[k] = v
    if not isinstance(incoming, dict):
        return out
    for k, v in incoming.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge_site(out[k], v)
        elif isinstance(v, list):
            out[k] = list(v)
        else:
            out[k] = v
    return out

raw_site = dict(settings.get('site') or {})
legacy_common_keys = (
    'title', 'subtitle', 'group', 'accent', 'accent2',
    'showCubeGifs', 'showSparkles', 'pageRefreshSeconds',
    'theme', 'font', 'fontScale', 'radius', 'density', 'bg', 'surface',
    'cardAnim', 'numberAnim', 'ringAnim', 'preset',
)
incoming_common = dict(raw_site.get('common') or {})
for legacy_key in legacy_common_keys:
    if legacy_key in raw_site and legacy_key not in incoming_common:
        incoming_common[legacy_key] = raw_site[legacy_key]
raw_site['common'] = incoming_common

site_cfg = _deep_merge_site(SITE_DEFAULTS, raw_site)


attendance = asu.get('attendance') or {}
timetable = asu.get('timetable') or {}
admin_stats = {
    'stats': {
        'firstSeen': 0, 'lastSeen': asu.get('lastCheck', 0),
        'totalRequests': 0, 'apiRequests': 0, 'refreshes': asu.get('lastCheck', 0) and 1 or 0,
        'sessions': 0, 'adminLogins': 0, 'paths': {}, 'lastRefreshes': [],
    },
    'data': {
        'connected': bool(asu.get('connected')),
        'lastCheck': asu.get('lastCheck'),
        'lastError': asu.get('lastError', ''),
        'assignments': len(asu.get('assignments') or []),
        'relevant': sum(1 for item in (asu.get('assignments') or []) if item.get('relevant') is not False),
        'grades': len(asu.get('grades') or []),
        'attendance': len(attendance.get('byCourse') or []),
        'scheduleNow': len(timetable.get('current') or []),
        'scheduleNext': len(timetable.get('next') or []),
        'notifications': len(asu.get('notifications') or []),
    },
    'settings': {'asuPollSeconds': settings.get('asuPollSeconds', 18000)},
    'serverTime': asu.get('lastCheck', 0),
}

bundle = {'v': 1, 'asu': asu, 'site': site_cfg, 'adminStats': admin_stats}
plain = json.dumps(bundle, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

salt = os.urandom(16)
nonce = os.urandom(12)
key = PBKDF2HMAC(
    algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERATIONS,
).derive(password.encode('utf-8'))
ciphertext = AESGCM(key).encrypt(nonce, plain, None)

encrypted = {
    'v': 1,
    'iterations': ITERATIONS,
    'salt': b64(salt),
    'nonce': b64(nonce),
    'ct': b64(ciphertext),
}
(SITE_DATA / 'app.enc.json').write_text(
    json.dumps(encrypted, indent=2), encoding='utf-8',
)

# Sanity check: make sure no plaintext data file ships with the site.
for name in ('asu.json', 'site.json', 'auth.json', 'admin_stats.json'):
    if (SITE_DATA / name).exists():
        raise SystemExit('refusing to publish plaintext file: ' + name)

print('encrypted site ready:', SITE, 'bytes:', (SITE_DATA / 'app.enc.json').stat().st_size)
