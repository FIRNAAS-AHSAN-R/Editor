// Test: missingTools()/installHint() from the real probe.ts, run with a PATH
// that has node but NO ffmpeg/ffprobe — simulates the user's Windows PC.
import { missingTools, installHint } from '/home/z/my-project/src/lib/video/probe';

const missing = await missingTools();
console.log('missingTools() →', JSON.stringify(missing));
console.log('installHint()  →', installHint(missing));

// and the sanity case: with tools present (this test process normally has them)
if (missing.length > 0) {
  console.log('\n--- sanity: same code WITH normal PATH (spawn by absolute path) ---');
  const { spawnSync } = await import('child_process');
  const r = spawnSync('/usr/bin/ffprobe', ['-version'], { encoding: 'utf-8' });
  console.log('ffprobe via absolute path works:', r.status === 0);
}
