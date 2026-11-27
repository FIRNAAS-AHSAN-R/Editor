// Queue render jobs: POST { jobs: [{ videoId, settings }] } or POST { combine: CombineSpec }
import { jobManager } from '@/lib/video/jobs';
import { CombineSpec, EditSettings, JobInfo } from '@/lib/video/types';

export const runtime = 'nodejs';

interface RenderRequestBody {
  jobs?: { videoId?: string; settings?: EditSettings }[];
  combine?: Partial<CombineSpec>;
}

export async function POST(req: Request) {
  let body: RenderRequestBody;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // ---- combine (stitch multiple clips into one video) ----
  if (body.combine) {
    const spec = body.combine;
    if (!Array.isArray(spec.clips) || spec.clips.length === 0) {
      return Response.json({ error: 'No clips provided to combine' }, { status: 400 });
    }
    const { job, error } = jobManager.queueCombineJob(spec as CombineSpec);
    if (!job) {
      return Response.json({ error: error ?? 'Failed to queue combine job' }, { status: 400 });
    }
    return Response.json({ jobs: [job] });
  }

  // ---- single/batch renders ----
  const jobs = body.jobs ?? [];
  if (!Array.isArray(jobs) || jobs.length === 0) {
    return Response.json({ error: 'No jobs provided' }, { status: 400 });
  }
  if (jobs.length > 50) {
    return Response.json({ error: 'Too many jobs at once (max 50)' }, { status: 400 });
  }

  const results: JobInfo[] = [];
  const errors: string[] = [];
  for (const j of jobs) {
    if (!j.videoId || !j.settings) {
      errors.push('Missing videoId or settings');
      continue;
    }
    const { job, error } = jobManager.queueJob(j.videoId, j.settings);
    if (job) results.push(job);
    else if (error) errors.push(error);
  }

  return Response.json({ jobs: results, errors: errors.length ? errors : undefined });
}
