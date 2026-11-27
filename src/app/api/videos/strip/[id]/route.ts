// Filmstrip sprite (timeline thumbnails): GET /api/videos/strip/[id]?count=16
import fs from 'fs';
import { getVideoAsset, mediaPath, stripPath } from '@/lib/video/storage';
import { generateFilmstrip } from '@/lib/video/probe';
import { serveFileWithRange } from '@/lib/video/serveFile';

export const runtime = 'nodejs';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const asset = getVideoAsset(id);
  if (!asset) return new Response('Not found', { status: 404 });
  // images: the client shows the image itself
  if (asset.kind === 'image') return new Response('Images have no filmstrip', { status: 404 });

  const out = stripPath(id);
  if (!fs.existsSync(out)) {
    const src = mediaPath(asset);
    if (!fs.existsSync(src)) return new Response('File missing', { status: 404 });
    const url = new URL(req.url);
    const count = parseInt(url.searchParams.get('count') ?? '16', 10) || 16;
    const ok = await generateFilmstrip(src, id, asset.duration, count);
    if (!ok) return new Response('Failed to build filmstrip', { status: 500 });
  }
  return serveFileWithRange(out, req, { immutable: true });
}
