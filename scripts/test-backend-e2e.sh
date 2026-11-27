#!/bin/bash
# End-to-end backend test through the Next.js dev server (port 3000)
set -e
BASE=http://127.0.0.1:3000
TD=/tmp/cc-e2e
mkdir -p $TD && cd $TD

echo "=== 1. Generate small test media (fast encode) ==="
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=640x360:rate=24:duration=6" -f lavfi -i "sine=frequency=440:duration=6" -c:v libx264 -preset ultrafast -crf 28 -c:a aac -shortest landscape.mp4
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "smptebars=size=360x640:rate=24:duration=5" -c:v libx264 -preset ultrafast -crf 28 -pix_fmt yuv420p -an portrait.mp4
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=220:beep_factor=4:duration=15" -c:a libmp3lame -b:a 128k track.mp3
echo "media ok"

echo "=== 2. Upload videos ==="
UP1=$(curl -s -X POST "$BASE/api/videos/upload?name=landscape%20clip.mp4" --data-binary @landscape.mp4 -H "Content-Type: application/octet-stream")
echo "$UP1" | head -c 400; echo
VID1=$(echo "$UP1" | python3 -c "import sys,json;print(json.load(sys.stdin)['video']['id'])")
UP2=$(curl -s -X POST "$BASE/api/videos/upload?name=portrait%20clip.mp4" --data-binary @portrait.mp4 -H "Content-Type: application/octet-stream")
VID2=$(echo "$UP2" | python3 -c "import sys,json;print(json.load(sys.stdin)['video']['id'])")
UP3=$(curl -s -X POST "$BASE/api/audios/upload?name=beep%20track.mp3" --data-binary @track.mp3 -H "Content-Type: application/octet-stream")
AID=$(echo "$UP3" | python3 -c "import sys,json;print(json.load(sys.stdin)['audio']['id'])")
echo "VID1=$VID1 VID2=$VID2 AID=$AID"

echo "=== 3. Thumbnail + file range checks ==="
curl -s -o /dev/null -w "thumb: %{http_code} %{size_download}B\n" "$BASE/api/videos/thumb/$VID1"
curl -s -o /dev/null -w "file full: %{http_code} %{size_download}B\n" "$BASE/api/videos/file/$VID1"
curl -s -o /dev/null -H "Range: bytes=0-1023" -w "file range: %{http_code} %{size_download}B\n" "$BASE/api/videos/file/$VID1"

echo "=== 4. Queue renders ==="
# Job A: landscape -> 9:16 crop + trim 1..4 + text + music mix
cat > jobA.json <<EOF
{"jobs":[{"videoId":"$VID1","settings":{
  "trimStart":1,"trimEnd":4,
  "crop":{"x":20,"y":0,"w":40,"h":100},"cropMode":"9:16",
  "texts":[{"id":"t1","content":"POV: best edit\nof the year","x":50,"y":75,"size":7,"color":"#FFFFFF","bgEnabled":true,"bgColor":"#000000","bgOpacity":0.65,"bold":true,"outlineEnabled":false,"start":0.3,"end":2.8,"fadeIn":250,"fadeOut":250}],
  "music":{"enabled":true,"audioId":"$AID","offset":5,"volume":1,"keepOriginal":true,"originalVolume":0.3,"fadeIn":0.5,"fadeOut":1},
  "quality":"draft"}}]}
EOF
# Job B: portrait -> free crop, music only (no original audio), no text
cat > jobB.json <<EOF
{"jobs":[{"videoId":"$VID2","settings":{
  "trimStart":0.5,"trimEnd":4.5,
  "crop":{"x":0,"y":10,"w":100,"h":80},"cropMode":"free",
  "texts":[],
  "music":{"enabled":true,"audioId":"$AID","offset":0,"volume":0.9,"keepOriginal":false,"originalVolume":0,"fadeIn":0,"fadeOut":1.5},
  "quality":"draft"}}]}
EOF
RA=$(curl -s -X POST "$BASE/api/render" -H "Content-Type: application/json" -d @jobA.json)
RB=$(curl -s -X POST "$BASE/api/render" -H "Content-Type: application/json" -d @jobB.json)
JA=$(echo "$RA" | python3 -c "import sys,json;print(json.load(sys.stdin)['jobs'][0]['id'])")
JB=$(echo "$RB" | python3 -c "import sys,json;print(json.load(sys.stdin)['jobs'][0]['id'])")
echo "jobs: $JA $JB"

echo "=== 5. Poll until done ==="
for i in $(seq 1 60); do
  S=$(curl -s "$BASE/api/render/status")
  DONE=$(echo "$S" | python3 -c "
import sys,json
jobs=json.load(sys.stdin)['jobs']
active=[j for j in jobs if j['status'] in ('queued','processing')]
print('ACTIVE' if active else 'DONE')
for j in jobs: print(j['id'][:8], j['status'], round(j['progress'],1), j.get('outputDims'), j.get('error') or '')
")
  echo "--- poll $i ---"; echo "$DONE"
  if ! echo "$DONE" | rg -q ACTIVE; then break; fi
  sleep 2
done

echo "=== 6. Download outputs + verify ==="
curl -s -o outA.mp4 -w "dl A: %{http_code} %{size_download}B\n" "$BASE/api/render/download/$JA"
curl -s -o outB.mp4 -w "dl B: %{http_code} %{size_download}B\n" "$BASE/api/render/download/$JB"
echo "--- A (9:16 + text + music) ---"; ffprobe -v error -show_entries stream=codec_type,width,height -show_entries format=duration -of csv=p=0 outA.mp4
echo "--- B (free crop 4:5-ish + music-only) ---"; ffprobe -v error -show_entries stream=codec_type,width,height -show_entries format=duration -of csv=p=0 outB.mp4
ffmpeg -hide_banner -loglevel error -y -ss 1.5 -i outA.mp4 -frames:v 1 frameA.png
ffmpeg -hide_banner -loglevel error -y -ss 2 -i outB.mp4 -frames:v 1 frameB.png

echo "=== 7. Zip endpoint ==="
curl -s -o bundle.zip -w "zip: %{http_code} %{size_download}B\n" "$BASE/api/render/zip"
unzip -l bundle.zip | tail -5

echo "=== 8. Preset save/load/delete ==="
PS=$(curl -s -X POST "$BASE/api/presets" -H "Content-Type: application/json" -d "{\"name\":\"Reels template\",\"settings\":$(python3 -c "import json;print(json.dumps(json.load(open('jobA.json'))['jobs'][0]['settings']))")}")
PID=$(echo "$PS" | python3 -c "import sys,json;print(json.load(sys.stdin)['preset']['id'])")
curl -s "$BASE/api/presets" | python3 -c "import sys,json;print('presets:',[p['name'] for p in json.load(sys.stdin)['presets']])"
curl -s -X DELETE "$BASE/api/presets/$PID" ; echo
echo "=== E2E COMPLETE ==="
