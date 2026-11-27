// Streaming audio upload: POST /api/audios/upload?name=<filename>&projectId=<id|none>
import fs from 'fs';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { addAudioAsset, audioPath, loadManifest, sanitizeName } from '@/lib/video/storage';
import { installHint, missingTools, probeAudio } from '@/lib/video/probe';
import { AudioAsset } from '@/lib/video/types';

export const runtime = 'nodejs';

const ALLOWED = new Set(['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.flac', '.mp4']);

export async function POST(req: Request) {
  try {
    return await handleUpload(req);
  } catch (e) {
    return Response.json({ error: `Server error: ${(e as Error)?.message ?? String(e)}` }, { status: 500 });
  }
}

async function handleUpload(req: Request) {
  // fail fast when ffmpeg/ffprobe are missing (clear message instead of a
  // silent probe failure)
  const missing = await missingTools();
  if (missing.length > 0) {
    return Response.json({ error: installHint(missing) }, { status: 500 });
  }

  const url = new URL(req.url);
  const rawName = decodeURIComponent(url.searchParams.get('name') ?? 'track.mp3');
  const projectIdRaw = url.searchParams.get('projectId');
  const projectId = projectIdRaw && projectIdRaw !== 'none' ? projectIdRaw : null;
  if (projectId && !loadManifest().projects.some((p) => p.id === projectId)) {
    return Response.json({ error: 'Project folder not found' }, { status: 400 });
  }
  const { base, ext } = sanitizeName(rawName);
  if (!ALLOWED.has(ext)) {
    return Response.json({ error: `Unsupported audio format: ${ext || 'unknown'}` }, { status: 400 });
  }
  if (!req.body) {
    return Response.json({ error: 'Empty request body' }, { status: 400 });
  }

  const id = randomUUID();
  const fileName = `${id}${ext}`;
  const dest = audioPath(fileName);

  try {
    await pipeline(Readable.fromWeb(req.body as unknown as import('stream/web').ReadableStream), fs.createWriteStream(dest));
  } catch (e) {
    try { fs.unlinkSync(dest); } catch {}
    return Response.json({ error: `Upload failed: ${(e as Error).message}` }, { status: 500 });
  }

  const duration = await probeAudio(dest);
  if (duration === null || duration <= 0) {
    try { fs.unlinkSync(dest); } catch {}
    return Response.json({ error: 'File is not a valid audio track' }, { status: 400 });
  }

  const asset: AudioAsset = {
    id,
    name: base,
    fileName,
    duration,
    sizeBytes: fs.statSync(dest).size,
    createdAt: Date.now(),
    projectId,
  };
  addAudioAsset(asset);
  return Response.json({ audio: asset });
}
