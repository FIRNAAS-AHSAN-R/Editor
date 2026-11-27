#!/bin/bash
# Seed sample media via the upload API
set -e
BASE=http://127.0.0.1:3000
TD=/tmp/cc-seed
mkdir -p $TD && cd $TD

echo "=== generate samples ==="
ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc2=size=1280x720:rate=24:duration=8" \
  -f lavfi -i "sine=frequency=320:duration=8" \
  -c:v libx264 -preset ultrafast -crf 26 -pix_fmt yuv420p -c:a aac -shortest sample-dynamic-widescreen.mp4

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "smptehdbars=size=720x1280:rate=24:duration=6" \
  -c:v libx264 -preset ultrafast -crf 26 -pix_fmt yuv420p -an sample-color-bars-portrait.mp4

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "mandelbrot=size=1024x576:rate=24" -t 10 \
  -f lavfi -i "sine=frequency=200:duration=10" \
  -c:v libx264 -preset ultrafast -crf 26 -pix_fmt yuv420p -c:a aac -shortest sample-fractal-loop.mp4

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "aevalsrc=0.28*sin(2*PI*220*t)*abs(sin(2*PI*0.5*t))|0.22*sin(2*PI*277*t)*abs(sin(2*PI*0.5*t+1))|0.2*sin(2*PI*330*t)*abs(sin(2*PI*0.25*t)):s=44100:d=30" \
  -af "afade=t=in:d=0.5,afade=t=out:st=28:d=2" \
  -c:a libmp3lame -b:a 160k sample-ambient-beat.mp3

echo "=== upload ==="
for f in sample-dynamic-widescreen.mp4 sample-color-bars-portrait.mp4 sample-fractal-loop.mp4; do
  curl -s -X POST "$BASE/api/videos/upload?name=$(python3 -c "import urllib.parse;print(urllib.parse.quote('$f'))")" \
    --data-binary @"$f" -H "Content-Type: application/octet-stream" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['video']['name'], '->', d['video']['id'][:8], d['video']['width'], 'x', d['video']['height'], 'audio:', d['video']['hasAudio'])"
done
curl -s -X POST "$BASE/api/audios/upload?name=sample-ambient-beat.mp3" \
  --data-binary @sample-ambient-beat.mp3 -H "Content-Type: application/octet-stream" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['audio']['name'], '->', d['audio']['id'][:8], round(d['audio']['duration'],1), 's')"

echo "=== library ==="
curl -s "$BASE/api/videos" | python3 -c "import sys,json;d=json.load(sys.stdin);print('videos:', len(d['videos']));print('audios:', len(d['audios']))"
