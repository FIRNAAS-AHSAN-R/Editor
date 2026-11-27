// Streaming media upload: POST /api/videos/upload?name=<filename>&projectId=<id|none>
// Accepts videos AND images (images become still clips).
import fs from 'fs';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { addVideoAsset, imagePath, sanitizeName, videoPath, loadManifest } from '@/lib/video/storage';
import { generateThumbnail, installHint, missingTools, probeImage, probeMedia } from '@/lib/video/probe';
import { IMAGE_MAX_SECONDS, VideoAsset } from '@/lib/video/types';

export const runtime = 'nodejs';

const VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.ts', '.mpg', '.mpeg', '.wmv']);
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif']);

export async function POST(req: Request) {
  try {
    return await handleUpload(req);
  } catch (e) {
    // never let an unexpected crash escape as a non-JSON error page — the
    // client would only show "Invalid server response" otherwise
    return Response.json({ error: `Server error: ${(e as Error)?.message ?? String(e)}` }, { status: 500 });
  }
}

async function handleUpload(req: Request) {
  // fail fast (before streaming the body) when ffmpeg/ffprobe are missing —
  // probing would otherwise silently fail and report a misleading error
  const missing = await missingTools();
  if (missing.length > 0) {
    return Response.json({ error: installHint(missing) }, { status: 500 });
  }

  const url = new URL(req.url);
  const rawName = decodeURIComponent(url.searchParams.get('name') ?? 'video.mp4');
  const projectIdRaw = url.searchParams.get('projectId');
  const projectId = projectIdRaw && projectIdRaw !== 'none' ? projectIdRaw : null;
  if (projectId && !loadManifest().projects.some((p) => p.id === projectId)) {
    return Response.json({ error: 'Project folder not found' }, { status: 400 });
  }
  const { base, ext } = sanitizeName(rawName);
  const isImage = IMAGE_EXTS.has(ext);
  if (!VIDEO_EXTS.has(ext) && !isImage) {
    return Response.json({ error: `Unsupported media format: ${ext || 'unknown'}` }, { status: 400 });
  }
  if (!req.body) {
    return Response.json({ error: 'Empty request body' }, { status: 400 });
  }

  const id = randomUUID();
  const fileName = `${id}${ext}`;
  const dest = isImage ? imagePath(fileName) : videoPath(fileName);

  try {
    await pipeline(Readable.fromWeb(req.body as unknown as import('stream/web').ReadableStream), fs.createWriteStream(dest));
  } catch (e) {
    try { fs.unlinkSync(dest); } catch {}
    return Response.json({ error: `Upload failed: ${(e as Error).message}` }, { status: 500 });
  }

  let asset: VideoAsset;
  if (isImage) {
    const probed = await probeImage(dest);
    if (!probed) {
      try { fs.unlinkSync(dest); } catch {}
      return Response.json({ error: 'File is not a valid image' }, { status: 400 });
    }
    await generateThumbnail(dest, id, 0);
    asset = {
      id,
      name: base,
      fileName,
      kind: 'image',
      duration: IMAGE_MAX_SECONDS,
      width: probed.width,
      height: probed.height,
      rotation: 0,
      hasAudio: false,
      sizeBytes: fs.statSync(dest).size,
      createdAt: Date.now(),
      projectId,
    };
  } else {
    const probed = await probeMedia(dest);
    if (!probed || probed.width < 2 || probed.height < 2 || probed.duration <= 0) {
      try { fs.unlinkSync(dest); } catch {}
      return Response.json({ error: 'File is not a valid/processable video' }, { status: 400 });
    }
    await generateThumbnail(dest, id, probed.duration);
    const rotated = probed.rotation === 90 || probed.rotation === 270;
    asset = {
      id,
      name: base,
      fileName,
      kind: 'video',
      duration: probed.duration,
      width: rotated ? probed.height : probed.width,
      height: rotated ? probed.width : probed.height,
      rotation: probed.rotation,
      hasAudio: probed.hasAudio,
      sizeBytes: fs.statSync(dest).size,
      createdAt: Date.now(),
      projectId,
    };
  }

  addVideoAsset(asset);
  return Response.json({ video: asset });
}
