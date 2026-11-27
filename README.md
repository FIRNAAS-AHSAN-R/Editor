# CutStudio

**A multi-track video editor that runs entirely in your browser.** Import footage, arrange it on a
timeline, crop and transform it on canvas, add styled text overlays and music, then export the
finished edit as one video — all powered by a Node.js backend that drives ffmpeg.



## What you can do with it

|Area|Features|
|-|-|
|**Media pool**|Upload video / images / audio, organize into folders, see auto-generated thumbnails, rename and move assets|
|**Timeline**|Multi-track (video, overlay, text, audio), drag clips between tracks, split / trim / duplicate, ripple-close gaps, magnetic snapping with guide lines, edge boundary lines on every clip so you can see exactly where two clips meet|
|**Program monitor**|Real-time canvas compositor with playhead scrubbing, per-clip selection and drag, resize + rotate handles, z-order overlay stacking, zoom and safe-frame fit|
|**Crop tool**|True source-space crop — cut pixels off any edge of a video or image *before* it is fitted to the frame; the crop is honored in preview **and** in the final export|
|**Text studio**|29 bundled Google Fonts (19 families with weights), full color picker (hex + palette + alpha), stroke, shadow, letter spacing, alignment, font size — rendered identically in preview (canvas) and export (libass)|
|**Audio**|Waveform display on audio clips, volume, pan / balance, background music tracks|
|**Presets**|Save reusable edit templates to the built-in SQLite database|
|**Export**|One-pass ffmpeg render of the whole timeline: per-clip trim, fit modes (contain / cover / blur), crop, rotation, opacity, and burned-in text overlays|
|**Editing safety**|Undo / redo history, keyboard shortcuts, optional FFMPEG\_PATH / FFPROBE\_PATH env overrides for machines where ffmpeg is installed but not on PATH|

## How it works

```
┌──────────────────────── Browser (React 19) ────────────────────────┐
│  MediaPool      TimelinePanel        PreviewMonitor      Inspector │
│  (upload,        (drag, split,       (canvas compositor,  (crop,    │
│   folders,        trim, snap)         transform handles)   text,    │
│   thumbnails)                                              audio)   │
│                    state in Zustand stores + undo history          │
└──────────────┬─────────────────────────────────▲───────────────────┘
               │ fetch / JSON                    │ <video>, <img>,
               ▼                                 │  <audio> elements
┌──────────── Next.js 16 route handlers ─────────┴──────────────────┐
│  /api/videos, /api/audios  (upload, ffprobe metadata, thumbs)     │
│  /api/library, /api/presets (Prisma + SQLite)                     │
│  /api/render  (queued ffmpeg timeline render → storage/output)     │
└──────────────────────────────┬─────────────────────────────────────┘
                               ▼
                     ffmpeg / ffprobe (CLI)
```

* **Preview** is a canvas compositor (`src/lib/nle/engine.ts`): every visible clip is drawn each
frame — trimmed, cropped, fitted, rotated, stacked — so what you see is a pixel-accurate
approximation of the export.
* **Export** builds a single ffmpeg filter graph from the timeline (per-clip trim → crop → fit →
rotate → overlay, text burned in via libass) and renders the whole edit in one pass.
* **Text parity**: the canvas renderer (`textRender.ts`) and the ASS generator (`video/ass.ts`)
mirror each other, so styled text looks the same in preview and in the exported file.

## Tech stack

|Layer|Tech|Why|
|-|-|-|
|Framework|Next.js 16 (App Router), React 19, TypeScript|one codebase for UI + API routes|
|Styling|Tailwind CSS 4, shadcn/ui, Radix primitives|fast, consistent editor UI|
|State|Zustand|lightweight stores with undo history for timeline edits|
|Database|Prisma + SQLite|zero-config persistence for assets and presets|
|Media|ffmpeg / ffprobe (CLI)|thumbnails, waveform analysis, final render|
|Fonts|29 Google Fonts (SIL Open Font License) bundled in `public/fonts/`|identical text in canvas preview and libass export|

## Requirements

* **Node.js 20.9 or newer** (LTS recommended)
* **ffmpeg + ffprobe** installed and on PATH

  * Windows: `winget install Gyan.FFmpeg` (then **reopen the terminal / VS Code** so PATH refreshes)
  * macOS: `brew install ffmpeg`
  * Linux: `sudo apt install ffmpeg`
* Verify with `ffmpeg -version` and `ffprobe -version`

## Getting started

```bash
# 1. clone
git clone https://github.com/<your-username>/cutstudio.git
cd cutstudio

# 2. install dependencies (also generates the Prisma client)
npm install

# 3. create your env file
cp .env.example .env          # Windows CMD: copy .env.example .env

# 4. create the SQLite tables (first time only)
npm run db:push

# 5. start the dev server
npm run dev
```

Open **http://localhost:3000** in Chrome or Edge.

> Using Bun instead of npm also works: `bun install \&\& bun run dev`.

## Usage

1. Upload clips in the **Media Pool** (top-left), then drag them onto the timeline.
2. Drop footage on lower video tracks (V1) and overlays on higher tracks; text and music get their
own track types.
3. Select a clip to edit it in the **Inspector**: crop, fit mode, transform, text styling, audio.
4. Scrub with the playhead, `Space` to play/pause, `S` to split, drag clip edges to trim.
5. Hit **Render** to export the timeline — the finished MP4 appears in the media pool when done.

### Keyboard shortcuts

|Key|Action|
|-|-|
|`Space`|play / pause|
|`S`|split clip at playhead|
|`T`|add text clip|
|`Del`|remove selected clip|
|`Ctrl+D`|duplicate selected clip|
|`←` / `→`|step 1 frame|
|`Home` / `End`|jump to start / end|
|`-` / `+`|zoom timeline out / in|

## Project structure

```
video-editor/
│
├── prisma/
│   └── schema.prisma
│
├── db/
│   └── .gitkeep
│
├── public/
│   └── fonts/
│       ├── font-01.ttf
│       ├── font-02.ttf
│       └── ... (29 bundled fonts)
│
├── storage/                      # Runtime-generated files (gitignored)
│   ├── uploads/
│   │   ├── videos/
│   │   └── audios/
│   ├── thumbnails/
│   ├── renders/
│   └── temp/
│
├── src/
│   │
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx
│   │   ├── globals.css
│   │   │
│   │   ├── editor/
│   │   │   └── page.tsx
│   │   │
│   │   └── api/
│   │       │
│   │       ├── videos/
│   │       │   ├── upload/
│   │       │   │   └── route.ts
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── metadata/
│   │       │       │   └── route.ts
│   │       │       ├── thumbnail/
│   │       │       │   └── route.ts
│   │       │       └── file/
│   │       │           └── route.ts
│   │       │
│   │       ├── audios/
│   │       │   ├── upload/
│   │       │   │   └── route.ts
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── metadata/
│   │       │       │   └── route.ts
│   │       │       └── file/
│   │       │           └── route.ts
│   │       │
│   │       ├── render/
│   │       │   ├── route.ts
│   │       │   └── [jobId]/
│   │       │       └── route.ts
│   │       │
│   │       ├── library/
│   │       │   ├── route.ts
│   │       │   └── [assetId]/
│   │       │       └── route.ts
│   │       │
│   │       └── presets/
│   │           ├── route.ts
│   │           └── [presetId]/
│   │               └── route.ts
│   │
│   ├── components/
│   │   ├── nle/
│   │   │   ├── EditorApp.tsx
│   │   │   ├── MediaPool.tsx
│   │   │   ├── TimelinePanel.tsx
│   │   │   ├── PreviewMonitor.tsx
│   │   │   ├── Inspector.tsx
│   │   │   ├── ColorPicker.tsx
│   │   │   └── index.ts
│   │   │
│   │   └── ui/                   # Reusable UI components
│   │
│   ├── lib/
│   │   │
│   │   ├── nle/                  # Client-side editing engine
│   │   │   ├── engine/
│   │   │   │   ├── engine.ts
│   │   │   │   ├── compositor.ts
│   │   │   │   └── preview.ts
│   │   │   │
│   │   │   ├── stores/
│   │   │   │   ├── editor-store.ts
│   │   │   │   ├── timeline-store.ts
│   │   │   │   └── media-store.ts
│   │   │   │
│   │   │   ├── renderers/
│   │   │   │   └── text-renderer.ts
│   │   │   │
│   │   │   ├── fonts/
│   │   │   │   └── font-loader.ts
│   │   │   │
│   │   │   └── types/
│   │   │       └── index.ts
│   │   │
│   │   ├── video/                # Server-side video processing
│   │   │   ├── ffmpeg/
│   │   │   │   ├── commands.ts
│   │   │   │   ├── probe.ts
│   │   │   │   └── renderer.ts
│   │   │   │
│   │   │   ├── subtitles/
│   │   │   │   └── ass-generator.ts
│   │   │   │
│   │   │   ├── jobs/
│   │   │   │   └── render-jobs.ts
│   │   │   │
│   │   │   ├── storage/
│   │   │   │   └── file-storage.ts
│   │   │   │
│   │   │   └── utils/
│   │   │       └── crop-math.ts
│   │   │
│   │   ├── prisma.ts
│   │   └── utils.ts
│   │
│   └── types/
│       ├── media.ts
│       ├── timeline.ts
│       ├── render.ts
│       └── preset.ts
│
├── .env
├── .env.example
├── .gitignore
├── next.config.ts
├── package.json
├── tsconfig.json
├── postcss.config.mjs
└── README.md
```

## Troubleshooting

|Problem|Fix|
|-|-|
|Upload or render fails with "ffmpeg not reachable"|ffmpeg is not on PATH — check `ffmpeg -version` in the same terminal you use to run `npm run dev`; on Windows fully restart VS Code after installing. As a last resort set `FFMPEG\_PATH` / `FFPROBE\_PATH` in `.env` to the full exe paths (single backslashes).|
|`PrismaClient did not initialize`|run `npx prisma generate` (or reinstall), then restart|
|Old assets show "Missing"|the `storage/` folder must sit next to `db/` at the project root|
|Port 3000 busy|`npx next dev -p 3001`|
|Fresh clone, presets error|run `npm run db:push` once to create tables|

## Roadmap ideas

* Video transitions (cross-dissolve between adjacent clips)
* Keyframe animation for transform / opacity
* Speed / reverse per clip
* Audio ducking for background music
* Multi-select on the timeline

## Credits

* Text fonts are Google Fonts, bundled under the [SIL Open Font License](https://openfontlicense.org/).
* Media processing by [ffmpeg](https://ffmpeg.org/).

## License

[MIT](LICENSE)

