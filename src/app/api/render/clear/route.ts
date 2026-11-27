// Clear finished/canceled/failed jobs (and their output files): POST /api/render/clear
import { jobManager } from '@/lib/video/jobs';

export const runtime = 'nodejs';

export async function POST() {
  const statuses = jobManager.getStatuses();
  let removed = 0;
  for (const s of statuses) {
    if (s.status !== 'processing' && s.status !== 'queued') {
      if (jobManager.remove(s.id)) removed++;
    }
  }
  return Response.json({ removed });
}
