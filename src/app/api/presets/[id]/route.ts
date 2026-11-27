import { db } from '@/lib/db';

export const runtime = 'nodejs';

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    await db.preset.delete({ where: { id } });
  } catch {
    return Response.json({ error: 'Template not found' }, { status: 404 });
  }
  return Response.json({ ok: true });
}
