// Test the FFMPEG_PATH/FFPROBE_PATH override in probe.ts.
import { missingTools, installHint, ffmpegBin, ffprobeBin } from '/home/z/my-project/src/lib/video/probe';

console.log('ffmpegBin():', JSON.stringify(ffmpegBin()));
console.log('ffprobeBin():', JSON.stringify(ffprobeBin()));
const missing = await missingTools();
console.log('missingTools() →', JSON.stringify(missing));
if (missing.length) console.log('installHint() →', installHint(missing));
else console.log('tools present, no hint needed');
