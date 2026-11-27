// Range-aware file serving for media files
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { MIME_BY_EXT } from './storage';

export function serveFileWithRange(
  filePath: string,
  req: Request,
  opts?: { download?: string; immutable?: boolean }
): Response {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME_BY_EXT[ext] ?? 'application/octet-stream';
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': type,
    'Cache-Control': opts?.immutable ? 'public, max-age=31536000, immutable' : 'no-store',
  });
  if (opts?.download) {
    const safe = opts.download.replace(/[^\w\-. ]+/g, '_').replace(/"/g, '');
    headers.set('Content-Disposition', `attachment; filename="${safe}"`);
  }

  const range = req.headers.get('range');
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
      if (Number.isNaN(start)) start = 0;
      end = Math.min(end, stat.size - 1);
      if (start > end || start >= stat.size) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${stat.size}` },
        });
      }
      headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      headers.set('Content-Length', String(end - start + 1));
      const stream = fs.createReadStream(filePath, { start, end });
      return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
        status: 206,
        headers,
      });
    }
  }

  headers.set('Content-Length', String(stat.size));
  const stream = fs.createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
    status: 200,
    headers,
  });
}
