import { jobManager } from '@/lib/video/jobs';

export const runtime = 'nodejs';

export async function GET() {
  return Response.json({ jobs: jobManager.getStatuses() });
}
