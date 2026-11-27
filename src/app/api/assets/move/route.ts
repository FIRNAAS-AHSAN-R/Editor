// Move assets between project folders: POST { type, ids, projectId }
import { loadManifest, moveAssets, saveManifest } from '@/lib/video/storage';

export const runtime = 'nodejs';

interface MoveBody {
  type?: 'video' | 'audio';
  ids?: string[];
  projectId?: string | null;
}

export async function POST(req: Request) {
  let body: MoveBody;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const type = body.type === 'audio' ? 'audio' : 'video';
  const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string').slice(0, 200) : [];
  if (ids.length === 0) {
    return Response.json({ error: 'No assets selected' }, { status: 400 });
  }
  const projectId = body.projectId ?? null;
  if (projectId !== null && !loadManifest().projects.some((p) => p.id === projectId)) {
    return Response.json({ error: 'Target folder not found' }, { status: 400 });
  }
  const moved = moveAssets(type, ids, projectId);
  saveManifest();
  return Response.json({ moved });
}
