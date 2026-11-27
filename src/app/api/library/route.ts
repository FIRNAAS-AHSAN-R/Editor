// Full library: GET /api/library → videos (+images), audios, projects
import { loadManifest } from '@/lib/video/storage';

export const runtime = 'nodejs';

export async function GET() {
  const m = loadManifest();
  return Response.json({ videos: m.videos, audios: m.audios, projects: m.projects });
}
