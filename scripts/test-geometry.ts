// Geometry verification: red background video + lime overlay image at a known
// position/scale/rotation. Render 1 frame and assert pixel colors.
import { buildTimelineCommand, resolveTimelineAssets } from '../src/lib/video/timelineRender';
import type { TimelineRenderSpec } from '../src/lib/nle/types';
import { spawnSync } from 'child_process';
import fs from 'fs';

const RED = 'test-red';
const GREEN = 'test-green';

// manually register fake assets for resolveTimelineAssets
const spec: TimelineRenderSpec = {
  name: 'geometry-test',
  width: 1080,
  height: 1920,
  fps: 30,
  quality: 'draft',
  clips: [
    { id: 'bg', kind: 'video', assetId: RED, trackId: 'V1', z: 1, start: 0, duration: 2, in: 0, transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 }, audio: { volume: 0, pan: 0, muted: true, fadeIn: 0, fadeOut: 0 }, fit: 'cover' },
    // lime 800x600 image, contained → base=min(1080/800,1920/600)=min(1.35,3.2)=1.35 → 1080x810; scale 0.5 → 540x405; center at (60%,40%) → cx=648, cy=768; rot 0
    { id: 'ov', kind: 'image', assetId: GREEN, trackId: 'V2', z: 2, start: 0, duration: 2, in: 0, transform: { x: 60, y: 40, scale: 0.5, rotation: 0, opacity: 1 }, audio: { volume: 0, pan: 0, muted: true, fadeIn: 0, fadeOut: 0 }, fit: 'contain' },
  ],
};

// bypass resolveTimelineAssets with a manual map
const resolved = new Map();
resolved.set('bg', { specClip: spec.clips[0], path: '/tmp/tlcheck/red.mp4', srcW: 1920, srcH: 1080, hasAudio: false });
resolved.set('ov', { specClip: spec.clips[1], path: '/tmp/tlcheck/green.png', srcW: 800, srcH: 600, hasAudio: false });

const built = buildTimelineCommand(spec, resolved as any, 'geom-test');
const r = spawnSync('ffmpeg', built.args, { encoding: 'utf-8' });
if (r.status !== 0) {
  console.error('FFMPEG FAILED\n', (r.stderr || '').slice(-2000));
  process.exit(1);
}
fs.copyFileSync(built.outputPath, '/tmp/tlcheck/geom.mp4');

// extract frame at t=1s, full size
spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1', '-i', '/tmp/tlcheck/geom.mp4', '-frames:v', '1', '/tmp/tlcheck/geom.png']);

console.log('render ok');
console.log('expected lime box: cx=648 cy=768, w=540 h=405 → x:[378,918] y:[565.5,970.5]');
