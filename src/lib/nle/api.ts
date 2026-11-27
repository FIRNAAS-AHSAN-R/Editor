'use client';
// Client API helpers for the NLE (extends the legacy video api with what the
// new editor needs).
import { JobInfo } from '@/lib/video/types';
import { TimelineRenderSpec } from './types';
import { useNleStore } from './store';

export { uploadWithProgress, fetchLibrary, createProject, renameProjectApi, deleteProjectApi, moveAssetsApi, deleteVideo, deleteAudio, fetchJobStatuses, cancelJob, clearFinishedJobs, formatDuration, formatBytes } from '@/lib/editor/api';

/** Fetch the latest library from the server and push it into the store. */
export async function refreshLibrary(): Promise<void> {
  try {
    const { fetchLibrary } = await import('@/lib/editor/api');
    const lib = await fetchLibrary();
    useNleStore.getState().setLibrary(lib.videos, lib.audios, lib.projects);
  } catch {
    // library refresh is best-effort; UI keeps previous state
  }
}

export function mediaFileUrl(id: string) {
  return `/api/videos/file/${id}`;
}

export function audioFileUrl(id: string) {
  return `/api/audios/file/${id}`;
}

export function thumbUrl(id: string) {
  return `/api/videos/thumb/${id}`;
}

export function stripUrl(id: string, count = 12) {
  return `/api/videos/strip/${id}?count=${count}`;
}

export function uploadMediaUrl(projectId: string | null, kind: 'video' | 'audio', fileName?: string) {
  const base = kind === 'video' ? '/api/videos/upload' : '/api/audios/upload';
  const params = new URLSearchParams({ projectId: projectId ?? 'none' });
  if (fileName) params.set('name', fileName);
  return `${base}?${params.toString()}`;
}

export async function queueTimelineRender(spec: TimelineRenderSpec): Promise<JobInfo> {
  const r = await fetch('/api/timeline-render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(spec),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Failed to queue render');
  const job = data.jobs?.[0];
  if (!job) throw new Error(data.error || 'Failed to queue render');
  return job;
}

export function formatTC(sec: number, fps = 30): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const f = Math.floor((sec % 1) * fps);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
}
