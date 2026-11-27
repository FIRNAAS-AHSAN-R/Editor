#!/bin/bash
# Hotfix package v3: editing features round (crop, blank-resume fix, no-overlap
# timeline + snap guide + close gaps, easier clip grabbing).
set -euo pipefail

ROOT=/home/z/my-project
HOTFIX=$ROOT/.hotfix/cutstudio-editing-hotfix
ZIP=$ROOT/download/cutstudio-editing-hotfix.zip

rm -rf "$ROOT/.hotfix"
mkdir -p "$HOTFIX/src/lib/nle" "$HOTFIX/src/lib/video" "$HOTFIX/src/components/nle"

cp "$ROOT/src/lib/nle/types.ts"            "$HOTFIX/src/lib/nle/types.ts"
cp "$ROOT/src/lib/nle/engine.ts"           "$HOTFIX/src/lib/nle/engine.ts"
cp "$ROOT/src/lib/nle/store.ts"            "$HOTFIX/src/lib/nle/store.ts"
cp "$ROOT/src/lib/video/timelineRender.ts" "$HOTFIX/src/lib/video/timelineRender.ts"
cp "$ROOT/src/components/nle/Inspector.tsx"    "$HOTFIX/src/components/nle/Inspector.tsx"
cp "$ROOT/src/components/nle/TimelinePanel.tsx" "$HOTFIX/src/components/nle/TimelinePanel.tsx"

cat > "$HOTFIX/HOW-TO-APPLY.txt" <<'EOF'
CUTSTUDIO EDITING HOTFIX (crop + playback + timeline)
=====================================================

WHAT'S NEW
----------
1. CROP — select a video/image clip, open the "Crop" section in the right
   panel: Left/Right/Top/Bottom sliders cut edges off the SOURCE before it
   is fitted (real cropping, works in preview AND in the exported video).
2. NO MORE BLANK ON RESUME — pausing, editing, then playing no longer blanks
   the preview: the last frame stays on screen while the video re-seeks.
3. NO MORE MESHING — clips on a track can no longer overlap: dragging a clip
   stops flush against its neighbour (a hard "merge line"). A vertical amber
   guide line shows the edge you snapped to. New toolbar button (<< icon,
   next to the magnet) closes ALL gaps on the selected clip's track in one
   click.
4. EASIER GRABBING — clips show a grab cursor, the label bar is an explicit
   move handle (move icon), trim handles are wider and light up amber when
   the clip is selected. Works for video, image, text and music clips.

HOW TO APPLY (30 seconds)
-------------------------
1. Stop the app: click the terminal running "npm run dev", press Ctrl+C.
2. Extract this zip anywhere (e.g. Downloads).
3. Copy the inner "src" folder into your cutstudio project folder (the one
   containing package.json), choose "Replace files" when Windows asks.
4. npm run dev

No `npm install` needed — no dependencies changed.

(If you never applied the earlier "upload hotfix", apply that one too —
this zip does not include those files. Or just use the full
cutstudio-source.zip which has everything.)
EOF

cd "$ROOT/.hotfix"
rm -f "$ZIP"
zip -qr "$ZIP" cutstudio-editing-hotfix
cd "$ROOT"
rm -rf "$ROOT/.hotfix"

echo "=== EDITING HOTFIX BUILT ==="
ls -lh "$ZIP"
unzip -l "$ZIP"
