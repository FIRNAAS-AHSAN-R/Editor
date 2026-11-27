// ffprobe metadata extraction + thumbnail generation
import { spawn } from 'child_process';
import fs from 'fs';
import { stripPath, thumbPath } from './storage';

export interface ProbeResult {
  duration: number;
  width: number; // raw
  height: number; // raw
  rotation: number; // degrees
  hasAudio: boolean;
}

/** Resolve the ffmpeg / ffprobe binaries. By default they're looked up on
 *  PATH; set FFMPEG_PATH / FFPROBE_PATH in the project .env to point at the
 *  exact executable — the reliable escape hatch when Windows PATH fights you
 *  (e.g. FFMPEG_PATH="C:\\ffmpeg\\bin\\ffmpeg.exe"). */
export function ffmpegBin(): string {
  return process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
}
export function ffprobeBin(): string {
  return process.env.FFPROBE_PATH?.trim() || 'ffprobe';
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  /** set when the process could not be spawned at all (e.g. ENOENT = not installed) */
  spawnError?: string;
}

function run(cmd: string, args: string[], timeoutMs = 30000): Promise<RunResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => (stdout += d.toString()));
    p.stderr.on('data', (d) => (stderr += d.toString()));
    p.on('error', (err) => {
      finish({ code: -1, stdout, stderr, spawnError: (err as NodeJS.ErrnoException).code ?? err.message });
    });
    p.on('close', (code) => {
      finish({ code: code ?? -1, stdout, stderr });
    });
  });
}

/** Which external tools (ffmpeg / ffprobe) are missing from PATH?
 *  Result is cached only when everything is available. */
let toolsAllPresent = false;
export async function missingTools(): Promise<string[]> {
  if (toolsAllPresent) return [];
  const missing: string[] = [];
  const [probeRes, ffmpegRes] = await Promise.all([
    run(ffprobeBin(), ['-version'], 8000),
    run(ffmpegBin(), ['-version'], 8000),
  ]);
  if (probeRes.spawnError === 'ENOENT') missing.push(`ffprobe (tried "${ffprobeBin()}")`);
  if (ffmpegRes.spawnError === 'ENOENT') missing.push(`ffmpeg (tried "${ffmpegBin()}")`);
  if (missing.length === 0) toolsAllPresent = true;
  return missing;
}

/** User-facing hint for installing the ffmpeg toolchain. */
export function installHint(missing: string[]): string {
  const what = missing.join(' and ');
  return `${what} ${missing.length > 1 ? 'are' : 'is'} not reachable. Either install ffmpeg and RESTART VS Code completely (Windows: "winget install Gyan.FFmpeg"; macOS: "brew install ffmpeg"), or if it IS installed, open the project's .env file and point to it directly, e.g. FFMPEG_PATH="C:\\ffmpeg\\bin\\ffmpeg.exe" and FFPROBE_PATH="C:\\ffmpeg\\bin\\ffprobe.exe", then restart the app.`;
}

export async function probeMedia(filePath: string): Promise<ProbeResult | null> {
  const { code, stdout } = await run(ffprobeBin(), [
    '-v', 'error',
    '-show_streams', '-show_format',
    '-of', 'json',
    filePath,
  ]);
  if (code !== 0) return null;
  try {
    const data = JSON.parse(stdout);
    const vStream = (data.streams ?? []).find(
      (s: { codec_type?: string; disposition?: { attached_pic?: number } }) =>
        s.codec_type === 'video' && !s.disposition?.attached_pic
    );
    if (!vStream) return null;
    let duration = parseFloat(vStream.duration ?? 'NaN');
    if (!isFinite(duration)) duration = parseFloat(data.format?.duration ?? 'NaN');
    if (!isFinite(duration) || duration <= 0) duration = 0;

    // Rotation metadata (ffmpeg >= 4: side_data rotation, negative clockwise)
    let rotation = 0;
    const sideData = vStream.side_data_list ?? [];
    for (const sd of sideData) {
      if (typeof sd.rotation === 'number') {
        rotation = (360 + sd.rotation) % 360;
        if (rotation === 360) rotation = 0;
        // normalize to 0/90/180/270
        rotation = Math.round(rotation / 90) * 90;
        rotation %= 360;
      }
    }

    const hasAudio = (data.streams ?? []).some(
      (s: { codec_type?: string }) => s.codec_type === 'audio'
    );
    return {
      duration,
      width: vStream.width ?? 0,
      height: vStream.height ?? 0,
      rotation,
      hasAudio,
    };
  } catch {
    return null;
  }
}

export async function generateThumbnail(filePath: string, id: string, duration: number): Promise<boolean> {
  const at = Math.min(0.5, Math.max(0, duration / 2));
  const { code } = await run(ffmpegBin(), [
    '-hide_banner', '-loglevel', 'error',
    '-ss', at.toFixed(3),
    '-i', filePath,
    '-frames:v', '1',
    '-vf', 'scale=360:-2',
    '-q:v', '4',
    '-y',
    thumbPath(id),
  ], 20000);
  return code === 0 && fs.existsSync(thumbPath(id));
}

export async function probeAudio(filePath: string): Promise<number | null> {
  const { code, stdout } = await run(ffprobeBin(), [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'json',
    filePath,
  ]);
  if (code !== 0) return null;
  try {
    const d = parseFloat(JSON.parse(stdout).format?.duration ?? 'NaN');
    return isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

/** Probe a still image's dimensions */
export async function probeImage(filePath: string): Promise<{ width: number; height: number } | null> {
  const { code, stdout } = await run(ffprobeBin(), [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height',
    '-of', 'json',
    filePath,
  ]);
  if (code !== 0) return null;
  try {
    const s = JSON.parse(stdout).streams?.[0];
    const width = parseInt(s?.width ?? '0', 10);
    const height = parseInt(s?.height ?? '0', 10);
    if (!isFinite(width) || !isFinite(height) || width < 2 || height < 2) return null;
    return { width, height };
  } catch {
    return null;
  }
}

/**
 * Filmstrip sprite: `count` evenly-spaced frames tiled into one wide JPEG.
 * Cached at thumbs/<id>_strip.jpg.
 */
export async function generateFilmstrip(
  filePath: string,
  id: string,
  duration: number,
  count = 16
): Promise<boolean> {
  const n = Math.max(4, Math.min(24, Math.round(count)));
  const dur = Math.max(0.5, duration);
  const out = stripPath(id);
  const { code } = await run(
    ffmpegBin(),
    [
      '-hide_banner', '-loglevel', 'error',
      '-i', filePath,
      '-an',
      '-vf', `fps=${(n / dur).toFixed(6)},scale=96:-2,tile=${n}x1`,
      '-frames:v', '1',
      '-q:v', '6',
      '-y',
      out,
    ],
    45000
  );
  return code === 0 && fs.existsSync(out);
}
