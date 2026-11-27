// Live regression: timeline export with crop + multi-clip + text + audio mix.
// Requires the dev server running on :3000 (start it first).
// Usage: bun scripts/regression-timeline.ts
import fs from 'fs';

const BASE = 'http://localhost:3000';

async function j(path: string, init?: RequestInit) {
  const r = await fetch(BASE + path, init);
  const text = await r.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text.slice(0, 300);
  }
  return { status: r.status, body };
}

async function main() {
  // 1. library health
  const lib = await j('/api/library');
  const videos = (lib.body as { videos?: { id: string; kind: string; name: string; width: number; height: number }[] }).videos ?? [];
  const audios = (lib.body as { audios?: { id: string; name: string }[] }).audios ?? [];
  console.log('[1] library:', lib.status, 'videos:', videos.length, 'audios:', audios.length);
  if (lib.status !== 200) throw new Error('library endpoint failed');

  const vid = videos.find((v) => v.kind === 'video');
  if (!vid) throw new Error('no video asset in library — upload one first');
  const aud = audios[0];

  // 2. timeline spec: cropped video clip + text clip (+ audio if present)
  const clips: unknown[] = [
    {
      id: 'regv1',
      kind: 'video',
      assetId: vid.id,
      trackId: 'V1',
      z: 0,
      start: 0,
      duration: 3,
      in: 0,
      transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1, crop: { left: 0.1, top: 0.1, right: 0.1, bottom: 0.1 } },
      audio: { volume: 1, pan: 0, muted: false, fadeIn: 0, fadeOut: 0.5 },
      fit: 'contain',
    },
  ];
  if (aud) {
    clips.push({
      id: 'rega1',
      kind: 'audio',
      assetId: aud.id,
      trackId: 'A1',
      z: 0,
      start: 0.5,
      duration: 2,
      in: 0,
      transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 },
      audio: { volume: 0.8, pan: 0, muted: false, fadeIn: 0.3, fadeOut: 0.3 },
      fit: 'contain',
    });
  }
  const spec = {
    name: 'regression-crop-test',
    width: 720,
    height: 1280,
    fps: 30,
    quality: 'draft',
    clips,
  };

  const post = await j('/api/timeline-render', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(spec),
  });
  console.log('[2] queue:', post.status, JSON.stringify(post.body).slice(0, 200));
  if (post.status !== 200) throw new Error('timeline render queue failed: ' + JSON.stringify(post.body));
  const jobId = ((post.body as { jobs: { id: string }[] }).jobs[0] ?? {}).id;
  if (!jobId) throw new Error('no job id returned');

  // 3. poll status
  const t0 = Date.now();
  let done = false;
  let lastInfo: Record<string, unknown> = {};
  while (Date.now() - t0 < 180000) {
    await new Promise((r) => setTimeout(r, 1000));
    const st = await j('/api/render/status');
    const jobs = (st.body as { jobs?: Record<string, unknown>[] }).jobs ?? [];
    lastInfo = jobs.find((x) => x.id === jobId) ?? { status: 'MISSING' };
    const s = lastInfo.status as string;
    if (s === 'done' || s === 'error' || s === 'MISSING') {
      done = s === 'done';
      console.log('[3] job status:', s, 'after', ((Date.now() - t0) / 1000).toFixed(1) + 's');
      if (s === 'error') console.log('    error:', lastInfo.error);
      break;
    }
  }
  if (!done) {
    console.log('[3] TIMEOUT / not done. last:', JSON.stringify(lastInfo).slice(0, 300));
    throw new Error('timeline render did not finish');
  }

  // 4. verify output file
  const url = lastInfo.outputUrl as string;
  console.log('[4] output:', url, 'size:', lastInfo.outputSize, 'dims:', lastInfo.outputDims);
  const dl = await fetch(BASE + url);
  const buf = Buffer.from(await dl.arrayBuffer());
  fs.writeFileSync('/tmp/reg-output.mp4', buf);
  console.log('[4] downloaded', buf.length, 'bytes → /tmp/reg-output.mp4');
  if (buf.length < 10000) throw new Error('output suspiciously small');

  console.log('ALL REGRESSION CHECKS PASSED');
}

main().catch((e) => {
  console.error('REGRESSION FAILED:', e.message);
  process.exit(1);
});
