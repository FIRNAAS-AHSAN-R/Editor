import fs from 'fs';
import { getVideoAsset, thumbPath } from '@/lib/video/storage';
import { serveFileWithRange } from '@/lib/video/serveFile';

export const runtime = 'nodejs';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const asset = getVideoAsset(id);
  if (!asset) return new Response('Not found', { status: 404 });
  const p = thumbPath(id);
  if (!fs.existsSync(p)) return new Response('Thumbnail missing', { status: 404 });
  return serveFileWithRange(p, req, { immutable: true });
}
