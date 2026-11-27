#!/usr/bin/env python3
"""E2E test: pan renders + combine renders against the running dev server."""
import json
import subprocess
import sys
import time
import urllib.request

BASE = 'http://localhost:3000'
VID_FRACTAL = '7bc0f2b5-ab04-4a90-84a0-9289ae397187'   # 1920x1080 10s audio
VID_BARS_P = '653ab093-b1ed-441d-b916-a1bd1bca90b9'     # 720x1280 6s NO audio
VID_WIDE = 'b532220d-0c7c-4a12-bc36-d3c7a5c87bc0'       # 1280x720 8s audio
AUDIO = '83842e1e-6929-4768-b7d9-b9a7d0c561dc'          # 30s music

def post(path, body):
    req = urllib.request.Request(
        BASE + path, data=json.dumps(body).encode(),
        headers={'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode())
        except Exception:
            return {'_httpError': e.code}

def get(path):
    with urllib.request.urlopen(BASE + path, timeout=30) as r:
        return json.loads(r.read().decode())

def wait_job(job_id, timeout=180):
    t0 = time.time()
    while time.time() - t0 < timeout:
        jobs = get('/api/render/status')['jobs']
        j = next((x for x in jobs if x['id'] == job_id), None)
        if j is None:
            raise RuntimeError(f'job {job_id} disappeared')
        if j['status'] in ('done', 'error', 'canceled'):
            return j
        time.sleep(0.7)
    raise RuntimeError(f'job {job_id} timed out')

def ffprobe(path):
    out = subprocess.run(
        ['ffprobe', '-v', 'error', '-select_streams', 'v:0',
         '-show_entries', 'stream=width,height,r_frame_rate,codec_name:format=duration',
         '-of', 'json', path],
        capture_output=True, text=True, check=True).stdout
    v = json.loads(out)
    dur = float(v['format']['duration'])
    st = v['streams'][0]
    return st['width'], st['height'], st['r_frame_rate'], dur

def audio_channels(path):
    out = subprocess.run(
        ['ffprobe', '-v', 'error', '-select_streams', 'a:0',
         '-show_entries', 'stream=channels,channel_layout,sample_rate,codec_name', '-of', 'json', path],
        capture_output=True, text=True, check=True).stdout
    st = json.loads(out)['streams'][0]
    return st.get('channels'), st.get('channel_layout'), st.get('sample_rate'), st.get('codec_name')

def channel_rms(path):
    """RMS level per channel (0=left, 1=right) via astats"""
    out = subprocess.run(
        ['ffmpeg', '-hide_banner', '-i', path, '-map', '0:a:0', '-af', 'astats=metadata=0:reset=0', '-f', 'null', '-'],
        capture_output=True, text=True).stderr
    rms = []
    for line in out.splitlines():
        if 'RMS level dB' in line:
            rms.append(float(line.split(':')[1].strip()))
    return rms

def download(url, dest):
    urllib.request.urlretrieve(BASE + url, dest)

def default_settings(dur):
    return {
        'trimStart': 0, 'trimEnd': dur,
        'crop': {'x': 0, 'y': 0, 'w': 100, 'h': 100}, 'cropMode': 'free',
        'texts': [], 'quality': 'draft',
        'music': {'enabled': False, 'audioId': None, 'offset': 0, 'volume': 1, 'pan': 0,
                  'keepOriginal': True, 'originalVolume': 0.25, 'originalPan': 0,
                  'fadeIn': 0, 'fadeOut': 0},
    }

results = []
def check(name, ok, detail=''):
    results.append((name, ok, detail))
    print(('PASS' if ok else 'FAIL'), '-', name, ('| ' + detail) if detail else '')

# ---------- Test 1: single render, original audio panned hard left ----------
s = default_settings(8)
s['trimStart'] = 1; s['trimEnd'] = 4
s['music']['originalPan'] = -1.0
r = post('/api/render', {'jobs': [{'videoId': VID_WIDE, 'settings': s}]})
jid = r['jobs'][0]['id']
j = wait_job(jid)
download(j['outputUrl'], '/tmp/pantest/t1_left.mp4')
rms = channel_rms('/tmp/pantest/t1_left.mp4')
ok = j['status'] == 'done' and len(rms) >= 2 and rms[0] > -60 and rms[1] < -80
check('single render originalPan=-1 (audio only left)', ok,
      f"status={j['status']} rms={rms[:2]}")

# ---------- Test 2: single render, music panned right ----------
s = default_settings(8)
s['trimStart'] = 0; s['trimEnd'] = 5
s['music'] = {'enabled': True, 'audioId': AUDIO, 'offset': 0, 'volume': 1.0, 'pan': 1.0,
              'keepOriginal': False, 'originalVolume': 0.25, 'originalPan': 0, 'fadeIn': 0, 'fadeOut': 0}
r = post('/api/render', {'jobs': [{'videoId': VID_WIDE, 'settings': s}]})
j = wait_job(r['jobs'][0]['id'])
download(j['outputUrl'], '/tmp/pantest/t2_right.mp4')
rms = channel_rms('/tmp/pantest/t2_right.mp4')
ok = j['status'] == 'done' and len(rms) >= 2 and rms[1] > -60 and rms[0] < -80
check('single render musicPan=+1 (music only right)', ok,
      f"status={j['status']} rms={rms[:2]}")

# ---------- Test 3: combine 3 clips (mixed aspect, silent clip, music clip, text clip) ----------
sA = default_settings(6)   # portrait, NO audio
sA['trimStart'] = 0; sA['trimEnd'] = 2
sB = default_settings(10)  # 16:9 with audio + music
sB['trimStart'] = 1; sB['trimEnd'] = 3.5
sB['music'] = {'enabled': True, 'audioId': AUDIO, 'offset': 2, 'volume': 0.8, 'pan': -0.6,
               'keepOriginal': True, 'originalVolume': 0.6, 'originalPan': 0.5, 'fadeIn': 0, 'fadeOut': 0}
sC = default_settings(8)   # 16:9 with audio + text overlay
sC['trimStart'] = 2; sC['trimEnd'] = 4
sC['texts'] = [{'id': 'tx1', 'content': 'COMBINE TEST', 'x': 50, 'y': 80, 'size': 7,
                'color': '#FFFFFF', 'bgEnabled': True, 'bgColor': '#000000', 'bgOpacity': 0.6,
                'bold': True, 'outlineEnabled': False, 'start': 0, 'end': 2, 'fadeIn': 200, 'fadeOut': 200}]
r = post('/api/render', {'combine': {
    'name': 'e2e combine test', 'target': '9:16', 'fit': 'fill', 'quality': 'draft',
    'clips': [
        {'videoId': VID_BARS_P, 'settings': sA},
        {'videoId': VID_FRACTAL, 'settings': sB},
        {'videoId': VID_WIDE, 'settings': sC},
    ]}})
jid = r['jobs'][0]['id']
j = wait_job(jid)
dest = '/tmp/pantest/t3_combined.mp4'
if j['status'] == 'done':
    download(j['outputUrl'], dest)
    w, h, fps, dur = ffprobe(dest)
    ch, layout, sr, codec = audio_channels(dest)
    check('combine render done', True, f"{w}x{h} fps={fps} dur={dur:.2f}s")
    check('combine dims 9:16 -> 1080x1920', (w, h) == (1080, 1920), f'{w}x{h}')
    check('combine duration ~6.5s (2+2.5+2)', abs(dur - 6.5) < 0.6, f'{dur:.2f}s')
    check('combine fps=30', fps in ('30/1', '30'), fps)
    check('combine stereo audio', ch == 2 and layout == 'stereo', f'{ch}ch {layout} {sr}Hz {codec}')
    # pan check: segment B music panned left, original panned right -> both segments present
    rms = channel_rms(dest)
    check('combine audio present both channels', len(rms) >= 2 and rms[0] > -60 and rms[1] > -60, f'rms={rms[:2]}')
    check('combine clipCount reported', j.get('clipCount') == 3, str(j.get('clipCount')))
    check('combine outputName', (j.get('outputName') or '').startswith('e2e combine test'), str(j.get('outputName')))
else:
    check('combine render done', False, f"status={j['status']} err={j.get('error')}")

# ---------- Test 4: combine target=first + fit (letterbox) ----------
sA2 = json.loads(json.dumps(sA)); sA2['cropMode'] = 'free'
sA2['crop'] = {'x': 10, 'y': 15, 'w': 60, 'h': 50}   # custom crop -> odd aspect
sB2 = json.loads(json.dumps(sB)); sB2['music']['enabled'] = False
r = post('/api/render', {'combine': {
    'name': '', 'target': 'first', 'fit': 'fit', 'quality': 'draft',
    'clips': [
        {'videoId': VID_BARS_P, 'settings': sA2},
        {'videoId': VID_WIDE, 'settings': sB2},
    ]}})
j = wait_job(r['jobs'][0]['id'])
if j['status'] == 'done':
    download(j['outputUrl'], '/tmp/pantest/t4_fit.mp4')
    w, h, fps, dur = ffprobe('/tmp/pantest/t4_fit.mp4')
    ch, layout, sr, _ = audio_channels('/tmp/pantest/t4_fit.mp4')
    # crop 60% of 720 = 432 wide, 50% of 1280 = 640 tall -> AR 0.675 -> h=1920 w=even(1296)=1296
    check('combine target=first fit dims', (w, h) == (1296, 1920), f'{w}x{h}')
    check('combine fit duration ~4.5s (2+2.5)', abs(dur - 4.5) < 0.6, f'{dur:.2f}s')
    check('combine fit stereo audio (incl. silent 1st clip)', ch == 2, f'{ch}ch')
else:
    check('combine target=first render', False, f"status={j['status']} err={j.get('error')}")

# ---------- Test 5: combine validation errors ----------
r5 = post('/api/render', {'combine': {'name': 'x', 'target': '9:16', 'fit': 'fill', 'quality': 'draft',
                                      'clips': [{'videoId': VID_WIDE, 'settings': sA}]}})
check('combine rejects <2 clips', 'error' in r5 or 'jobs' not in r5, json.dumps(r5)[:120])

print()
fails = [x for x in results if not x[1]]
print(f'{len(results) - len(fails)}/{len(results)} passed')
sys.exit(1 if fails else 0)
