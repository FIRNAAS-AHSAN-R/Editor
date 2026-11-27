import fs from 'fs';
import { audioPath, getAudioAsset } from '@/lib/video/storage';
import { serveFileWithRange } from '@/lib/video/serveFile';

export const runtime = 'nodejs';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const asset = getAudioAsset(id);
  if (!asset) return new Response('Not found', { status: 404 });
  const p = audioPath(asset.fileName);
  if (!fs.existsSync(p)) return new Response('File missing', { status: 404 });
  return serveFileWithRange(p, req);
}
