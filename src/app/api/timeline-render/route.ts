// Queue a full multi-track timeline render: POST { ...TimelineRenderSpec }
import { jobManager } from '@/lib/video/jobs';
import { TimelineRenderSpec } from '@/lib/nle/types';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  let body: Partial<TimelineRenderSpec>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const spec = body as TimelineRenderSpec;
  if (!spec || typeof spec !== 'object') {
    return Response.json({ error: 'Missing timeline spec' }, { status: 400 });
  }

  const { job, error } = jobManager.queueTimelineJob(spec);
  if (!job) {
    return Response.json({ error: error ?? 'Failed to queue render' }, { status: 400 });
  }
  return Response.json({ jobs: [job] });
}
