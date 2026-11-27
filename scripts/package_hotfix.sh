#!/bin/bash
# Hotfix package v2: upload diagnostics + ffmpeg path escape hatch.
# Supersedes the first hotfix — includes the previous 4 files PLUS jobs.ts
# (renders also honor FFMPEG_PATH now).
set -euo pipefail

ROOT=/home/z/my-project
HOTFIX=$ROOT/.hotfix/cutstudio-upload-hotfix
ZIP=$ROOT/download/cutstudio-upload-hotfix.zip

rm -rf "$ROOT/.hotfix"
mkdir -p "$HOTFIX/src/lib/video" "$HOTFIX/src/lib/editor" "$HOTFIX/src/app/api/videos/upload" "$HOTFIX/src/app/api/audios/upload"

cp "$ROOT/src/lib/video/probe.ts"                        "$HOTFIX/src/lib/video/probe.ts"
cp "$ROOT/src/lib/video/jobs.ts"                         "$HOTFIX/src/lib/video/jobs.ts"
cp "$ROOT/src/lib/editor/api.ts"                         "$HOTFIX/src/lib/editor/api.ts"
cp "$ROOT/src/app/api/videos/upload/route.ts"            "$HOTFIX/src/app/api/videos/upload/route.ts"
cp "$ROOT/src/app/api/audios/upload/route.ts"            "$HOTFIX/src/app/api/audios/upload/route.ts"

cat > "$HOTFIX/HOW-TO-APPLY.txt" <<'EOF'
CUTSTUDIO HOTFIX v2 (upload fix + ffmpeg path support)
======================================================

WHAT THIS FIXES
---------------
1. Uploads failing with "Invalid server response" or "Server error 405"
   (missing upload API routes + better error messages).
2. "ffmpeg is not reachable" even though ffmpeg IS installed: you can now
   point the app directly at ffmpeg.exe / ffprobe.exe in the .env file,
   no PATH wrestling needed.

HOW TO APPLY (30 seconds)
-------------------------
1. Stop the app: click the terminal running "npm run dev", press Ctrl+C.
2. Extract this zip anywhere (e.g. Downloads).
3. Copy the inner "src" folder into your cutstudio project folder (the one
   containing package.json), choose "Replace files" when Windows asks.
4. npm run dev

No `npm install` needed — no dependencies changed.


IF FFMPEG IS INSTALLED BUT THE APP SAYS IT CAN'T FIND IT
--------------------------------------------------------
Windows keeps a list of folders where it looks for programs (the PATH).
The app can only see ffmpeg if it is in one of those folders, AND the app
was started AFTER the folder was added. Two ways to fix it:

WAY 1 — restart VS Code completely (fixes it in most cases):
   1. In VS Code: File -> Exit (just closing the window may not be enough).
   2. Reopen VS Code, open the project, open a NEW terminal.
   3. Type:  ffprobe -version   — it must print version info.
   4. npm run dev, try the upload again.

WAY 2 — bypass PATH entirely with .env (always works):
   1. Find your ffmpeg.exe:
      - Open PowerShell and run:  winget list Gyan.FFmpeg
      - Or search your disk for "ffmpeg.exe" (common spots:
        C:\ffmpeg\bin\, or inside the folder you extracted).
   2. Open the .env file in the cutstudio project folder.
   3. Add these two lines at the end (fix the paths to match YOUR files):
        FFMPEG_PATH="C:\ffmpeg\bin\ffmpeg.exe"
        FFPROBE_PATH="C:\ffmpeg\bin\ffprobe.exe"
      (ffmpeg.exe and ffprobe.exe are usually in the same folder)
   4. Save, then restart the app: Ctrl+C, npm run dev
   5. Try the upload again.

VERIFY OUTSIDE THE APP
----------------------
In PowerShell:   ffprobe -version
If that prints version text but the app still complains, use WAY 2 above.
EOF

cd "$ROOT/.hotfix"
rm -f "$ZIP"
zip -qr "$ZIP" cutstudio-upload-hotfix
cd "$ROOT"
rm -rf "$ROOT/.hotfix"

echo "=== HOTFIX v2 BUILT ==="
ls -lh "$ZIP"
unzip -l "$ZIP"
