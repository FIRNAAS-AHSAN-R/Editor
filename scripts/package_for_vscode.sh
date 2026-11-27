#!/bin/bash
# Package the CutStudio editor source for running locally in VS Code.
# Stages a clean copy (no node_modules/.next/sandbox junk), makes paths
# portable, adds a README, and zips it into download/.
set -euo pipefail

ROOT=/home/z/my-project
STAGE=$ROOT/.pkg/cutstudio
ZIP=$ROOT/download/cutstudio-source.zip

rm -rf "$ROOT/.pkg"
mkdir -p "$STAGE" "$ROOT/download"

# ── 1. stage the project (exclude sandbox-only + rebuildable artifacts) ──────
# NOTE: leading "/" anchors each pattern to the package root — a bare
# 'upload/' would ALSO strip src/app/api/{videos,audios}/upload/ (the upload
# API routes), which broke the first shipped zip.
rsync -a --delete \
  --exclude 'node_modules/' \
  --exclude '.next/' \
  --exclude '.git/' \
  --exclude '/.zscripts/' \
  --exclude '/.pkg/' \
  --exclude '/tool-results/' \
  --exclude '/upload/' \
  --exclude '/download/' \
  --exclude '/tests/' \
  --exclude '/skills/' \
  --exclude '/examples/' \
  --exclude '/mini-services/' \
  --exclude '/Caddyfile' \
  --exclude '/dev.log' \
  --exclude '/server.log' \
  --exclude '/.env' \
  "$ROOT/" "$STAGE/"

# ── 2. portable .env (relative SQLite path works on Windows/macOS/Linux) ────
cat > "$STAGE/.env" <<'EOF'
DATABASE_URL=file:../db/custom.db

# If ffmpeg/ffprobe are installed but the app can't find them (Windows PATH
# quirk), uncomment these two lines and set the FULL paths to the exes
# (single backslashes), then restart `npm run dev`:
# FFMPEG_PATH="C:\ffmpeg\bin\ffmpeg.exe"
# FFPROBE_PATH="C:\ffmpeg\bin\ffprobe.exe"
EOF

# ── 3. cross-platform package.json scripts (drop the `| tee dev.log` POSIX
#      pipe; add postinstall so `npm install` auto-generates Prisma client) ──
node -e '
const fs = require("fs");
const p = JSON.parse(fs.readFileSync(process.argv[1] + "/package.json", "utf8"));
p.name = "cutstudio";
p.scripts.dev = "next dev -p 3000";
p.scripts.postinstall = "prisma generate";
fs.writeFileSync(process.argv[1] + "/package.json", JSON.stringify(p, null, 2) + "\n");
' "$STAGE"

# ── 4. README with full local setup instructions ─────────────────────────────
cat > "$STAGE/README.md" <<'EOF'
# CutStudio — Professional Video Editor (Next.js)

A multi-track video editor in the browser: media pool, timeline with
filmstrip/waveform clips and visible edge boundary lines, program monitor with
on-canvas move/resize/rotate, real source crop (cut edges off video/images
before fitting), text styling studio (19 bundled fonts, full color picker),
pan/balance, snap/split/trim, and one-pass ffmpeg timeline export.

## Requirements

| Tool | Version | Needed for |
|------|---------|------------|
| Node.js | 20 LTS or newer | running the dev server |
| ffmpeg + ffprobe | any recent version | upload thumbnails, waveform analysis, final rendering |

Install ffmpeg:

- **Windows**: `winget install Gyan.FFmpeg` (then reopen the terminal)
- **macOS**: `brew install ffmpeg`
- **Linux**: `sudo apt install ffmpeg`

Verify with `ffmpeg -version` and `ffprobe -version`.

## Run it (VS Code)

1. Open the `cutstudio` folder in VS Code (**File → Open Folder**).
2. Open a terminal in VS Code (**Terminal → New Terminal**, or `` Ctrl+` ``).
3. Install dependencies (also auto-generates the Prisma client):

   ```bash
   npm install
   ```

   (Bun also works: `bun install && bun run dev`.)

4. Start the dev server:

   ```bash
   npm run dev
   ```

5. Open **http://localhost:3000** in your browser (Chrome/Edge recommended).

No database setup is needed — the SQLite file ships at `db/custom.db`, and your
uploaded media lives in `storage/` (both already populated from the project).

### Recommended VS Code extensions

VS Code will suggest these automatically when you open the folder:

- **ESLint** (dbaeumer.vscode-eslint)
- **Tailwind CSS IntelliSense** (bradlc.vscode-tailwindcss)
- **Prettier** (esbenp.prettier-vscode)

## Project map

```
src/app/                 Next.js routes + API endpoints (upload, render, timeline-render…)
src/components/nle/      Editor UI: MediaPool, TimelinePanel, PreviewMonitor, Inspector, ColorPicker
src/lib/nle/             Client engine: canvas compositor, timeline store, text render, fonts
src/lib/video/           Server side: ffprobe metadata, ffmpeg command builders, render jobs
prisma/schema.prisma     SQLite schema (presets)
db/custom.db             SQLite database (shipped, pre-created)
public/fonts/            19 text fonts — used by BOTH preview and ffmpeg export
storage/                 uploaded videos / images / audio / rendered outputs
```

## Common tasks

| Task | Command |
|------|---------|
| Dev server | `npm run dev` |
| Lint | `npm run lint` |
| Reset database | `npm run db:push` (recreates tables) |
| Production build | `npm run build` (needs Bun or Node to run `npm start`) |

## Troubleshooting

- **Render / thumbnail buttons fail** → ffmpeg is not on PATH. Check `ffmpeg -version`.
- **`PrismaClient did not initialize`** → run `npx prisma generate`, then restart.
- **Port 3000 busy** → `npx next dev -p 3001`.
- **Old assets show "Missing"** → the `storage/` folder must sit next to `db/`
  (media files are referenced by name from the database).

## Keyboard shortcuts (in the editor)

`Space` play/pause · `S` split at playhead · `T` add text · `Del` remove ·
`Ctrl+D` duplicate · `←/→` step 1 frame · `Home/End` jump to start/end ·
`-`/`+` zoom timeline
EOF

# ── 5. zip it ────────────────────────────────────────────────────────────────
cd "$ROOT/.pkg"
rm -f "$ZIP"
zip -qr "$ZIP" cutstudio
cd "$ROOT"

echo "=== PACKAGE BUILT ==="
ls -lh "$ZIP"
echo "=== KEY FILES IN ZIP ==="
unzip -l "$ZIP" | rg 'package.json|\.env$|README|schema.prisma|custom.db|EditorApp|TimelinePanel|PreviewMonitor|Inspector|ColorPicker|editor-fonts|fonts/Anton' || true
echo "=== FILE COUNT ==="
unzip -l "$ZIP" | tail -1
