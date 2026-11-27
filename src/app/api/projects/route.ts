// Project folders: GET list / POST create { name }
import { addProject, loadManifest } from '@/lib/video/storage';

export const runtime = 'nodejs';

export async function GET() {
  const m = loadManifest();
  return Response.json({ projects: m.projects });
}

export async function POST(req: Request) {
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
  const project = addProject(name);
  return Response.json({ project });
}
