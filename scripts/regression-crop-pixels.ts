// Hard assertion: crop in timeline export really crops the source.
// Makes a left-red / right-blue video, exports it with crop.left = 0.45,
// then checks the output frame is predominantly BLUE (right half kept).
// Usage: bun scripts/regression-crop-pixels.ts
import { execSync } from 'child_process';
import fs from 'fs';

const BASE = 'http://localhost:3000';

async function main() {
  // 1. synthetic source: left half red, right half blue
  execSync(
    `ffmpeg -y -hide_banner -loglevel error -f lavfi -i "color=c=red:size=640x640:duration=2:rate=30" ` +
      `-f lavfi -i "color=c=blue:size=640x640:duration=2:rate=30" ` +
      `-filter_complex "[0:v][1:v]hstack=inputs=2,scale=1280:640,setsar=1" -c:v libx264 -pix_fmt yuv420p /tmp/half.mp4`
  );

  // 2. upload (raw body + name in query — mirrors the client's uploader)
  const buf = fs.readFileSync('/tmp/half.mp4');
  const up = await fetch(`${BASE}/api/videos/upload?name=half.mp4`, {
    method: 'POST',
    headers: { 'content-type': 'video/mp4' },
    body: new Uint8Array(buf),
  });
  const upj = (await up.json()) as { video?: { id: string }; error?: string };
  if (!upj.video) throw new Error('upload failed: ' + JSON.stringify(upj));
  const vidId = upj.video.id;
  console.log('[1] uploaded synthetic video:', vidId);

  // 3. timeline export with crop.left 0.45 (keeps the blue side)
  const spec = {
    name: 'crop-pixel-test',
    width: 320,
    height: 320,
    fps: 30,
    quality: 'draft',
    clips: [
      {
        id: 'cv1',
        kind: 'video',
        assetId: vidId,
        trackId: 'V1',
        z: 0,
        start: 0,
        duration: 1,
        in: 0,
        transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1, crop: { left: 0.45, top: 0, right: 0, bottom: 0 } },
        audio: { volume: 0, pan: 0, muted: true, fadeIn: 0, fadeOut: 0 },
        fit: 'contain',
      },
    ],
  };
  const post = await fetch(`${BASE}/api/timeline-render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(spec),
  });
  const postj = (await post.json()) as { jobs?: { id: string }[]; error?: string };
  if (!postj.jobs?.[0]) throw new Error('queue failed: ' + JSON.stringify(postj));
  const jobId = postj.jobs[0].id;
  console.log('[2] queued:', jobId);

  // 4. wait for done
  const t0 = Date.now();
  let info: Record<string, unknown> | null = null;
  while (Date.now() - t0 < 120000) {
    await new Promise((r) => setTimeout(r, 800));
    const st = (await (await fetch(`${BASE}/api/render/status`)).json()) as { jobs?: Record<string, unknown>[] };
    info = st.jobs?.find((x) => x.id === jobId) ?? null;
    if (info && (info.status === 'done' || info.status === 'error')) break;
  }
  if (!info || info.status !== 'done') throw new Error('render failed: ' + JSON.stringify(info));
  console.log('[3] render done →', info.outputUrl);

  // 5. download + extract mid frame
  const dl = await fetch(BASE + (info.outputUrl as string));
  fs.writeFileSync('/tmp/crop-out.mp4', Buffer.from(await dl.arrayBuffer()));
  execSync(`ffmpeg -y -hide_banner -loglevel error -ss 0.5 -i /tmp/crop-out.mp4 -frames:v 1 /tmp/crop-frame.png`);

  // 6. analyze center pixel band color
  const rgb = execSync(`python3 -c "
import struct, zlib
# tiny PNG parse: use ffmpeg rawvideo instead — simpler:
"`).toString();
  void rgb;
  const raw = execSync(
    `ffmpeg -hide_banner -loglevel error -ss 0.5 -i /tmp/crop-out.mp4 -frames:v 1 -f rawvideo -pix_fmt rgb24 -`
  );
  // 320x320 → 307200 bytes
  const w = 320;
  const fbuf = Buffer.from(raw);
  if (fbuf.length < w * 320 * 3) throw new Error("unexpected frame size " + fbuf.length);
  let r = 0;
  let b = 0;
  const n = 2000;
  for (let i = 0; i < n; i++) {
    const x = Math.floor((i * 37) % w);
    const y = Math.floor((i * 91) % 320);
    const o = (y * w + x) * 3;
    r += fbuf[o];
    b += fbuf[o + 2];
  }
  r /= n;
  b /= n;
  console.log(`[4] sampled mean R=${r.toFixed(1)} B=${b.toFixed(1)}`);
  if (!(b > 150 && r < 80)) {
    // crop 0.45 keeps 55% right side (blue) scaled contain into square:
    // the frame should be mostly blue with black bars top/bottom.
    throw new Error(`CROP NOT APPLIED — expected blue-dominant frame, got R=${r} B=${b}`);
  }

  // 7. cleanup: delete the test asset via API (keep library clean)
  const del = await fetch(`${BASE}/api/videos/${vidId}`, { method: 'DELETE' });
  console.log('[5] cleanup delete:', del.status);

  console.log('CROP PIXEL ASSERTION PASSED — export crop works');
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
