// Zip all completed render outputs: GET /api/render/zip
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { jobManager } from '@/lib/video/jobs';
import { DIRS } from '@/lib/video/storage';
import { Readable } from 'stream';

export const runtime = 'nodejs';

export async function GET() {
  const outputs = jobManager.getDoneOutputs();
  if (outputs.length === 0) {
    return Response.json({ error: 'No completed renders to download' }, { status: 400 });
  }

  // stage with hardlinks (same fs) to guarantee unique entry names
  const stageDir = path.join(DIRS.tmp, `zip-${Date.now()}`);
  fs.mkdirSync(stageDir, { recursive: true });
  const used = new Set<string>();
  const staged: string[] = [];
  try {
    for (const out of outputs) {
      let name = out.name;
      let i = 2;
      while (used.has(name.toLowerCase())) {
        name = out.name.replace(/(\.\w+)?$/, (m) => `-${i}${m || ''}`);
        i++;
      }
      used.add(name.toLowerCase());
      const linkPath = path.join(stageDir, name);
      try {
        fs.linkSync(out.path, linkPath);
      } catch {
        fs.copyFileSync(out.path, linkPath);
      }
      staged.push(linkPath);
    }
  } catch (e) {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
    return Response.json({ error: `Failed to stage files: ${(e as Error).message}` }, { status: 500 });
  }

  const zip = spawn('zip', ['-j', '-X', '-', ...staged.map((p) => path.basename(p))], { cwd: stageDir });
  zip.stderr.on('data', () => {});
  zip.on('error', () => {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
  });

  const cleanup = () => {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
  };
  zip.on('close', cleanup);

  const webStream = Readable.toWeb(zip.stdout) as unknown as ReadableStream;
  return new Response(webStream, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="clipcurator-export-${Date.now()}.zip"`,
    },
  });
}
