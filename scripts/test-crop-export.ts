// Verify the crop-aware ffmpeg command builder (server math).
import { buildTimelineCommand } from '/home/z/my-project/src/lib/video/timelineRender';
import type { TimelineRenderSpec } from '/home/z/my-project/src/lib/nle/types';

const T = { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 };
const A = { volume: 1, pan: 0, muted: true, fadeIn: 0, fadeOut: 0 };

// ── case 1: cropped video (720x1280 source, 20% off left, 10% off top) ──────
const spec1: TimelineRenderSpec = {
  name: 'crop-test', width: 720, height: 1280, fps: 30, quality: 'draft',
  clips: [{
    id: 'c1', kind: 'video', assetId: 'a', trackId: 'V1', z: 0, start: 0, duration: 2, in: 0,
    transform: { ...T, crop: { left: 0.2, top: 0.1, right: 0, bottom: 0 } },
    audio: A, fit: 'contain',
  }],
};
const resolved = new Map([['c1', { specClip: spec1.clips[0], path: '/tmp/x.mp4', srcW: 720, srcH: 1280, hasAudio: false }]]);
const built1 = buildTimelineCommand(spec1, resolved as any, 'job1');
const chain1 = built1.args.join(' ');
const crop1 = /crop=(\d+):(\d+):(\d+):(\d+)/.exec(chain1)?.slice(1);
const scale1 = /scale=([\d.]+):([\d.]+)/.exec(chain1)?.slice(1);
console.log('case1 crop filter :', crop1?.join(':'), crop1?.join(':') === '576:1152:144:128' ? '✓' : '✗ EXPECTED 576:1152:144:128');
console.log('case1 scale       :', scale1?.join(':'), scale1?.join(':') === '640.00:1280.00' ? '✓' : '✗ EXPECTED 640.00:1280.00');

// ── case 2: no crop → no crop filter ────────────────────────────────────────
const spec2: TimelineRenderSpec = { ...spec1, clips: [{ ...spec1.clips[0], transform: { ...T } }] };
const resolved2 = new Map([['c1', { specClip: spec2.clips[0], path: '/tmp/x.mp4', srcW: 720, srcH: 1280, hasAudio: false }]]);
const chain2 = buildTimelineCommand(spec2, resolved2 as any, 'job2').args.join(' ');
console.log('case2 no crop     :', /crop=/.test(chain2) ? '✗ UNEXPECTED crop filter' : '✓ no crop filter');
const scale2 = /scale=([\d.]+):([\d.]+)/.exec(chain2)?.slice(1);
console.log('case2 scale       :', scale2?.join(':'), scale2?.join(':') === '720.00:1280.00' ? '✓' : '✗ EXPECTED 720.00:1280.00 (same-aspect contain = exact fit)');

// ── case 3: crop undefined (older timeline) → treated as no crop ────────────
const spec3: TimelineRenderSpec = { ...spec1, clips: [{ ...spec1.clips[0], transform: { ...T, crop: undefined } }] };
const resolved3 = new Map([['c1', { specClip: spec3.clips[0], path: '/tmp/x.mp4', srcW: 720, srcH: 1280, hasAudio: false }]]);
const chain3 = buildTimelineCommand(spec3, resolved3 as any, 'job3').args.join(' ');
console.log('case3 undefined   :', /crop=/.test(chain3) ? '✗ UNEXPECTED crop filter' : '✓ no crop filter');

// ── case 4: cover fit + crop ────────────────────────────────────────────────
const spec4: TimelineRenderSpec = { ...spec1, clips: [{ ...spec1.clips[0], fit: 'cover' }] };
const resolved4 = new Map([['c1', { specClip: spec4.clips[0], path: '/tmp/x.mp4', srcW: 720, srcH: 1280, hasAudio: false }]]);
const chain4 = buildTimelineCommand(spec4, resolved4 as any, 'job4').args.join(' ');
const scale4 = /scale=([\d.]+):([\d.]+)/.exec(chain4)?.slice(1);
console.log('case4 cover+crop  : scale', scale4?.join(':'), scale4?.join(':') === '720.00:1440.00' ? '✓' : '✗ EXPECTED 720.00:1440.00');
