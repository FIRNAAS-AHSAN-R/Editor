// Standalone test: build a full timeline render command and execute it.
// Run: bun scripts/test-timeline-render.ts
import { buildTimelineCommand, resolveTimelineAssets } from '../src/lib/video/timelineRender';
import type { TimelineRenderSpec } from '../src/lib/nle/types';
import { loadManifest, mediaPath, audioPath, DIRS, ensureDirs } from '../src/lib/video/storage';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

ensureDirs();
const m = loadManifest();
const getVideo = (id: string) => m.videos.find((v) => v.id === id) ?? null;
const getAudio = (id: string) => m.audios.find((a) => a.id === id) ?? null;

const V1 = '7bc0f2b5-ab04-4a90-84a0-9289ae397187'; // 10s 1920x1080 has audio
const V2 = '653ab093-b1ed-441d-b916-a1bd1bca90b9'; // 6s 720x1280 no audio
const IMG = 'e9c5502e-3fb8-47e5-87f4-cf88bd841daf'; // image 768x1344
const AUD = '83842e1e-6929-4768-b7d9-b9a7d0c561dc'; // music 30s

const spec: TimelineRenderSpec = {
  name: 'pipeline-test',
  width: 1080,
  height: 1920,
  fps: 30,
  quality: 'draft',
  clips: [
    // main: video 1 (0-10s, cover) with audio
    { id: 'c1', kind: 'video', assetId: V1, trackId: 'V1', z: 1, start: 0, duration: 10, in: 0, transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 }, audio: { volume: 0.8, pan: -0.3, muted: false, fadeIn: 0.5, fadeOut: 0.8 }, fit: 'cover' },
    // main: video 2 (10-14s, blur fit) no audio
    { id: 'c2', kind: 'video', assetId: V2, trackId: 'V1', z: 1, start: 10, duration: 4, in: 1, transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 }, audio: { volume: 1, pan: 0, muted: false, fadeIn: 0, fadeOut: 0 }, fit: 'blur' },
    // overlay image on V2 (2-8s), positioned top-right, rotated, 40% opacity
    { id: 'c3', kind: 'image', assetId: IMG, trackId: 'V2', z: 2, start: 2, duration: 6, in: 0, transform: { x: 70, y: 30, scale: 0.35, rotation: 12, opacity: 0.4 }, audio: { volume: 1, pan: 0, muted: true, fadeIn: 0, fadeOut: 0 }, fit: 'contain' },
    // text with box + fade
    { id: 'c4', kind: 'text', trackId: 'T1', z: 10, start: 0.5, duration: 5, in: 0, transform: { x: 50, y: 80, scale: 1, rotation: 0, opacity: 1 }, audio: { volume: 1, pan: 0, muted: true, fadeIn: 0, fadeOut: 0 }, fit: 'contain', text: { content: 'PIPELINE TEST\nSecond line here', fontFamily: 'Impact', size: 6, color: '#ffe14d', bold: false, italic: false, underline: false, uppercase: true, align: 'center', letterSpacing: 2, strokeColor: '#000000', strokeWidth: 6, shadowColor: '#000000', shadowOffsetX: 3, shadowOffsetY: 3, shadowOpacity: 0.8, boxEnabled: false, boxColor: '#000000', boxOpacity: 0.6, boxPadding: 18, fadeIn: 0.4, fadeOut: 0.4 } },
    // boxed subtitle style text
    { id: 'c5', kind: 'text', trackId: 'T1', z: 11, start: 6, duration: 4, in: 0, transform: { x: 50, y: 88, scale: 1, rotation: 0, opacity: 1 }, audio: { volume: 1, pan: 0, muted: true, fadeIn: 0, fadeOut: 0 }, fit: 'contain', text: { content: 'Boxed caption', fontFamily: 'Arial', size: 4.5, color: '#ffffff', bold: true, italic: false, underline: false, uppercase: false, align: 'center', letterSpacing: 0, strokeColor: '#000000', strokeWidth: 0, shadowColor: '#000000', shadowOffsetX: 0, shadowOffsetY: 0, shadowOpacity: 0.8, boxEnabled: true, boxColor: '#111111', boxOpacity: 0.7, boxPadding: 20, fadeIn: 0.2, fadeOut: 0.2 } },
    // music with fade + pan
    { id: 'c6', kind: 'audio', assetId: AUD, trackId: 'A1', z: 0, start: 0, duration: 14, in: 2, transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 }, audio: { volume: 0.5, pan: 0.25, muted: false, fadeIn: 1, fadeOut: 2 }, fit: 'contain' },
  ],
};

const resolved = resolveTimelineAssets(
  spec,
  getVideo,
  getAudio,
  (v) => (fs.existsSync(mediaPath(v)) ? mediaPath(v) : null),
  (a) => (fs.existsSync(audioPath(a.fileName)) ? audioPath(a.fileName) : null)
);

const jobId = 'test-timeline-001';
const built = buildTimelineCommand(spec, resolved, jobId);
fs.writeFileSync(path.join(DIRS.tmp, `${jobId}.ass`), built.assContent, 'utf-8');

console.log('--- ffmpeg args ---');
console.log(built.args.join(' '));
console.log('--- duration:', built.duration, 'dims:', built.dims);
console.log('--- running ffmpeg ---');

const t0 = Date.now();
const r = spawnSync('ffmpeg', built.args, { encoding: 'utf-8' });
console.log('exit code:', r.status, 'in', ((Date.now() - t0) / 1000).toFixed(1) + 's');
if (r.status !== 0) {
  console.log('STDERR TAIL:\n', (r.stderr || '').slice(-3000));
  process.exit(1);
}
const stat = fs.statSync(built.outputPath);
console.log('OUTPUT OK:', built.outputPath, (stat.size / 1024).toFixed(0) + 'KB');
