import { jobManager } from '@/lib/video/jobs';
import { serveFileWithRange } from '@/lib/video/serveFile';

export const runtime = 'nodejs';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const job = jobManager.get(id);
  const path = jobManager.getOutputPath(id);
  if (!job || !path) return new Response('Render output not found', { status: 404 });
  return serveFileWithRange(path, req, { download: job.outputName ?? 'curated.mp4' });
}
