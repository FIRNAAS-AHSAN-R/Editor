// Saved edit templates (presets)
import { db } from '@/lib/db';
import { EditSettings, PresetInfo } from '@/lib/video/types';

export const runtime = 'nodejs';

export async function GET() {
  const rows = await db.preset.findMany({ orderBy: { createdAt: 'desc' } });
  const presets: PresetInfo[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    settings: JSON.parse(r.settings) as EditSettings,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
  }));
  return Response.json({ presets });
}

export async function POST(req: Request) {
  let body: { name?: string; settings?: EditSettings };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const name = (body.name ?? '').trim().slice(0, 60);
  if (!name) return Response.json({ error: 'Template name is required' }, { status: 400 });
  if (!body.settings) return Response.json({ error: 'Settings are required' }, { status: 400 });

  const existing = await db.preset.findFirst({ where: { name } });
  const data = { name, settings: JSON.stringify(body.settings) };
  const row = existing
    ? await db.preset.update({ where: { id: existing.id }, data })
    : await db.preset.create({ data });

  return Response.json({
    preset: {
      id: row.id,
      name: row.name,
      settings: JSON.parse(row.settings),
      createdAt: row.createdAt.getTime(),
      updatedAt: row.updatedAt.getTime(),
    } satisfies PresetInfo,
  });
}
