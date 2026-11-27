// One project folder: PATCH rename { name } / DELETE ?deleteFiles=true
import { loadManifest, removeProject, renameProject, saveManifest } from '@/lib/video/storage';

export const runtime = 'nodejs';

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let name = '';
  try {
    const body = await req.json();
    name = String(body?.name ?? '');
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (!name.trim()) {
    return Response.json({ error: 'Folder name is required' }, { status: 400 });
  }
  const project = renameProject(id, name);
  if (!project) return Response.json({ error: 'Folder not found' }, { status: 404 });
  return Response.json({ project });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const deleteFiles = url.searchParams.get('deleteFiles') === 'true';

  if (deleteFiles) {
    const m = loadManifest();
    const removedVideos = m.videos.filter((v) => v.projectId === id).map((v) => v.id);
    const removedAudios = m.audios.filter((a) => a.projectId === id).map((a) => a.id);
    const ok = removeProject(id, { deleteFiles: true });
    if (!ok) return Response.json({ error: 'Folder not found' }, { status: 404 });
    return Response.json({ ok: true, deleteFiles, removedVideos, removedAudios });
  }

  const ok = removeProject(id, { deleteFiles: false });
  if (!ok) return Response.json({ error: 'Folder not found' }, { status: 404 });
  saveManifest();
  return Response.json({ ok: true, deleteFiles, removedVideos: [], removedAudios: [] });
}
