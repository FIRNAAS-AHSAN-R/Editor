#!/bin/bash
# Test the exact FFmpeg pipeline the app will use: trim + crop + scale + ASS text + music mix
set -e
mkdir -p /tmp/fftest && cd /tmp/fftest
echo "=== 1. Generate test media ==="
ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=1280x720:rate=30:duration=10 -f lavfi -i "sine=frequency=440:duration=10" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest in.mp4
ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=720x1280:rate=30:duration=6 -c:v libx264 -pix_fmt yuv420p -an noaudio.mp4
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=220:beep_factor=4:duration=20" -c:a libmp3lame -b:a 128k music.mp3
echo "media ok"

echo "=== 2. ASS file with bg box + fade + emoji ==="
cat > test.ass <<'EOF'
[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: S0,Noto Sans SC,80,&H00FFFFFF,&H000000FF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,3,12,0,5,40,40,40,1
Style: S1,Noto Sans SC,60,&H0000E5FF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,4,0,5,40,40,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.50,0:00:04.50,S0,,0,0,0,,{\fad(200,200)}CURATED\NCLIP 🔥
Dialogue: 0,0:00:01.00,0:00:04.00,S1,,0,0,0,,{\pos(540,180)}follow @curator
EOF
echo "ass ok"

echo "=== 3. Full pipeline: trim 2..7, center square crop, 1080x1080, music offset 3s, fades, mix 25% original ==="
ffmpeg -hide_banner -loglevel warning -y \
  -ss 2 -t 5 -i in.mp4 \
  -stream_loop -1 -t 8 -i music.mp3 \
  -filter_complex "[0:v]crop=720:720:280:0,scale=1080:1080:flags=lanczos,format=yuv420p,ass=/tmp/fftest/test.ass[vout]"';'"[1:a]atrim=start=3:duration=5,asetpts=PTS-STARTPTS,volume=1.0,afade=t=in:st=0:d=0.5,afade=t=out:st=4.5:d=0.5[a1];[0:a]volume=0.25[a0];[a0][a1]amix=inputs=2:duration=first:normalize=0[aout]" \
  -map "[vout]" -map "[aout]" \
  -c:v libx264 -preset veryfast -crf 21 -c:a aac -b:a 192k -ar 48000 \
  -movflags +faststart -progress pipe:1 -nostats out.mp4 2>&1 | grep -E "out_time_ms|speed|progress" | tail -6

echo "=== 4. Verify output ==="
ffprobe -v error -select_streams v:0 -show_entries stream=width,height,duration -of csv=p=0 out.mp4
ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,duration -of csv=p=0 out.mp4
ls -la out.mp4
ffmpeg -hide_banner -loglevel error -y -ss 2.5 -i out.mp4 -frames:v 1 frame.png
echo "=== 5. No-audio video + music only (keepOriginal=false path) ==="
ffmpeg -hide_banner -loglevel warning -y \
  -ss 1 -t 3 -i noaudio.mp4 \
  -stream_loop -1 -t 3.5 -i music.mp3 \
  -filter_complex "[0:v]crop=720:1280:0:0,scale=405:720:flags=lanczos,format=yuv420p[vout];[1:a]atrim=start=0:duration=3,asetpts=PTS-STARTPTS,volume=0.8[aout]" \
  -map "[vout]" -map "[aout]" -c:v libx264 -preset superfast -crf 26 -c:a aac -b:a 128k -movflags +faststart out2.mp4
ffprobe -v error -show_entries stream=codec_type,codec_name -of csv=p=0 out2.mp4
echo "ALL PIPELINE TESTS PASSED"
