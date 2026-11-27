import { removeVideoAsset } from '@/lib/video/storage';

export const runtime = 'nodejs';

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const removed = removeVideoAsset(id);
  if (!removed) {
    return Response.json({ error: 'Video not found' }, { status: 404 });
  }
  return Response.json({ ok: true });
}
