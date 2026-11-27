#!/usr/bin/env python3
"""E2E test: folders, image upload, overlays, filmstrip, combine with image."""
import json
import subprocess
import sys
import time
import urllib.request
import urllib.error

BASE = 'http://localhost:3000'
TMP = '/tmp/cc-e2e'


def api(path, method='GET', body=None, raw=False, timeout=300):
    url = f'{BASE}{path}'
    data = None
    headers = {}
    if body is not None:
        data = json.dumps(body).encode()
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        payload = r.read()
        if raw:
            return r.status, payload
        return r.status, json.loads(payload) if payload else {}


def upload(path, file_path, name):
    url = f'{BASE}{path}'
    sep = '&' if '?' in path else '?'
    url = f'{url}{sep}name={name}'
    with open(file_path, 'rb') as f:
        req = urllib.request.Request(url, data=f.read(), method='POST')
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read())


def wait_job(job_id, timeout=300):
    t0 = time.time()
    while time.time() - t0 < timeout:
        _, d = api('/api/render/status')
        for j in d['jobs']:
            if j['id'] == job_id:
                if j['status'] in ('done', 'error', 'canceled'):
                    return j
                time.sleep(1.5)
                break
    raise TimeoutError(f'job {job_id} timed out')


def ok(cond, msg):
    if not cond:
        print(f'FAIL: {msg}')
        sys.exit(1)
    print(f'  ok: {msg}')


import os
os.makedirs(TMP, exist_ok=True)

# 1. library
_, lib = api('/api/library')
vids = [v for v in lib['videos'] if v['kind'] == 'video']
ok(len(vids) >= 2, f'library has {len(vids)} videos')
bg = vids[0]
ovv = vids[1]

# 2. create project + move a file in
_, proj = api('/api/projects', 'POST', {'name': 'E2E Folder'})
pid = proj['project']['id']
_, moved = api('/api/assets/move', 'POST', {'type': 'video', 'ids': [bg['id']], 'projectId': pid})
ok(moved['moved'] == 1, 'moved video into project folder')
_, lib2 = api('/api/library')
ok(next(v for v in lib2['videos'] if v['id'] == bg['id'])['projectId'] == pid, 'projectId persisted')

# 3. make + upload an image (into the project)
img_path = f'{TMP}/overlay-logo.png'
subprocess.run(['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
                '-i', 'color=c=red@0.9:s=480x270,format=rgba', '-frames:v', '1', img_path], check=True)
up = upload(f'/api/videos/upload?projectId={pid}', img_path, 'overlay-logo.png')
img = up['video']
ok(img['kind'] == 'image', f'image uploaded kind={img["kind"]} {img["width"]}x{img["height"]}')
ok(img['projectId'] == pid, 'image filed into project')
ok(img['duration'] == 30, f'image nominal duration {img["duration"]}')

# 4. filmstrip endpoint (video only)
st, _ = api(f'/api/videos/strip/{bg["id"]}?count=16', raw=True)
ok(st == 200 and len(_) > 500, f'filmstrip sprite built ({len(_)} bytes)')

# 5. single render: video bg + image overlay + video overlay
def settings_for(v, overlays, trim=None):
    dur = trim or (1.5, min(4.0, v['duration']))
    return {
        'trimStart': dur[0], 'trimEnd': dur[1],
        'crop': {'x': 0, 'y': 0, 'w': 100, 'h': 100}, 'cropMode': 'free',
        'texts': [{'id': 't1', 'content': 'OVERLAY TEST', 'x': 50, 'y': 88, 'size': 6,
                   'color': '#FFFFFF', 'bgEnabled': True, 'bgColor': '#000000', 'bgOpacity': 0.6,
                   'bold': True, 'outlineEnabled': False, 'start': 0, 'end': 2, 'fadeIn': 100, 'fadeOut': 100}],
        'overlays': overlays,
        'imageFit': 'fit',
        'music': {'enabled': False, 'audioId': None, 'offset': 0, 'volume': 1, 'pan': 0,
                  'keepOriginal': True, 'originalVolume': 1, 'originalPan': 0.3, 'fadeIn': 0.5, 'fadeOut': 1},
        'quality': 'draft',
    }

ov_img = {'id': 'ovimg1', 'assetId': img['id'], 'kind': 'image', 'x': 30, 'y': 30, 'w': 25,
          'opacity': 0.85, 'start': 0.2, 'end': 2.2, 'volume': 0}
ov_vid = {'id': 'ovvid1', 'assetId': ovv['id'], 'kind': 'video', 'x': 72, 'y': 68, 'w': 38,
          'opacity': 1, 'start': 0.8, 'end': 2.4, 'volume': 0.7}
st, q = api('/api/render', 'POST', {'jobs': [{'videoId': bg['id'], 'settings': settings_for(bg, [ov_img, ov_vid])}]})
job = q['jobs'][0]
done = wait_job(job['id'])
ok(done['status'] == 'done', f'single render with 2 overlays done ({done.get("renderMs")}ms, {done.get("outputDims")})')
if done['status'] != 'done':
    print(done.get('error'))
    sys.exit(1)

# 6. combine: image clip (fit) + video clip
img_settings = settings_for(img, [], trim=(0, 2.0))
img_settings['cropMode'] = '9:16'
img_settings['imageFit'] = 'fit'
vid_settings = settings_for(bg, [], trim=(0.5, 2.0))
st, q = api('/api/render', 'POST', {'combine': {
    'name': 'e2e-img-combine', 'target': '9:16', 'fit': 'fill', 'quality': 'draft',
    'clips': [{'videoId': img['id'], 'settings': img_settings}, {'videoId': bg['id'], 'settings': vid_settings}]}})
job = q['jobs'][0]
done = wait_job(job['id'])
ok(done['status'] == 'done', f'combine with image clip done ({done.get("renderMs")}ms, {done.get("outputDims")}, dur={done.get("outputDuration")})')
if done['status'] != 'done':
    print(done.get('error'))
    sys.exit(1)
ok(abs((done.get('outputDuration') or 0) - 3.5) < 0.4, f'combine duration ~3.5s (got {done.get("outputDuration")})')

# 7. rename + delete project (keep files)
st, _ = api(f'/api/projects/{pid}', 'PATCH', {'name': 'E2E Renamed'})
st, _ = api(f'/api/projects/{pid}?deleteFiles=false', 'DELETE')
_, lib3 = api('/api/library')
ok(all(p['id'] != pid for p in lib3['projects']), 'project deleted')
ok(any(v['id'] == img['id'] for v in lib3['videos']), 'files kept after folder delete')

# 8. clean up: delete the test image
api(f'/api/videos/{img["id"]}', 'DELETE')
_, lib4 = api('/api/library')
ok(all(v['id'] != img['id'] for v in lib4['videos']), 'test image removed')

print('ALL E2E CHECKS PASSED')
