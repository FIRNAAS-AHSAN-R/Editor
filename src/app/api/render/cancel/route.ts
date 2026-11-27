import { jobManager } from '@/lib/video/jobs';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  let id: string | undefined;
  try {
    const body = await req.json();
    id = body.id;
  } catch {}
  if (!id) return Response.json({ error: 'Missing job id' }, { status: 400 });
  const ok = jobManager.cancel(id);
  return Response.json({ ok });
}
