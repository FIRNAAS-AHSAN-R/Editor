'use client';
// Client-side API helpers for ClipCurator
import {
  AudioAsset,
  CombineSpec,
  EditSettings,
  JobInfo,
  PresetInfo,
  ProjectInfo,
  VideoAsset,
} from '@/lib/video/types';

export function uploadWithProgress<T>(url: string, file: File, onProgress?: (frac: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      const text = xhr.responseText || '';
      try {
        const res = JSON.parse(text);
        if (xhr.status >= 200 && xhr.status < 300) resolve(res as T);
        else reject(new Error(res.error || `Upload failed (${xhr.status})`));
      } catch {
        // non-JSON body — surface what the server actually said instead of a
        // vague "Invalid server response"
        const snippet = text.slice(0, 220).trim();
        reject(
          new Error(
            xhr.status === 0
              ? 'Server unreachable'
              : `Server error ${xhr.status}${snippet ? `: ${snippet}` : ' (empty response)'}`
          )
        );
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(file);
  });
}

export async function fetchLibrary(): Promise<{ videos: VideoAsset[]; audios: AudioAsset[]; projects: ProjectInfo[] }> {
  const r = await fetch('/api/library', { cache: 'no-store' });
  if (!r.ok) throw new Error('Failed to load library');
  return r.json();
}

export async function createProject(name: string): Promise<ProjectInfo> {
  const r = await fetch('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Failed to create folder');
  return data.project;
}

export async function renameProjectApi(id: string, name: string): Promise<ProjectInfo> {
  const r = await fetch(`/api/projects/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Failed to rename folder');
  return data.project;
}

export async function deleteProjectApi(
  id: string,
  deleteFiles: boolean
): Promise<{ removedVideos: string[]; removedAudios: string[] }> {
  const r = await fetch(`/api/projects/${id}?deleteFiles=${deleteFiles}`, { method: 'DELETE' });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Failed to delete folder');
  return { removedVideos: data.removedVideos ?? [], removedAudios: data.removedAudios ?? [] };
}

export async function moveAssetsApi(
  type: 'video' | 'audio',
  ids: string[],
  projectId: string | null
): Promise<number> {
  const r = await fetch('/api/assets/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, ids, projectId }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Failed to move files');
  return data.moved ?? 0;
}

export async function deleteVideo(id: string) {
  const r = await fetch(`/api/videos/${id}`, { method: 'DELETE' });
  if (!r.ok) throw new Error('Failed to delete video');
}

export async function deleteAudio(id: string) {
  const r = await fetch(`/api/audios/${id}`, { method: 'DELETE' });
  if (!r.ok) throw new Error('Failed to delete audio');
}

export async function queueRender(jobs: { videoId: string; settings: EditSettings }[]): Promise<JobInfo[]> {
  const r = await fetch('/api/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jobs }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Failed to queue renders');
  return data.jobs ?? [];
}

export async function queueCombine(combine: CombineSpec): Promise<JobInfo> {
  const r = await fetch('/api/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ combine }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Failed to queue combine');
  const job = data.jobs?.[0];
  if (!job) throw new Error(data.error || 'Failed to queue combine');
  return job;
}

export async function fetchJobStatuses(): Promise<JobInfo[]> {
  const r = await fetch('/api/render/status', { cache: 'no-store' });
  if (!r.ok) throw new Error('Failed to fetch render status');
  const data = await r.json();
  return data.jobs ?? [];
}

export async function cancelJob(id: string) {
  await fetch('/api/render/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
}

export async function clearFinishedJobs(): Promise<number> {
  const r = await fetch('/api/render/clear', { method: 'POST' });
  const data = await r.json();
  return data.removed ?? 0;
}

export async function fetchPresets(): Promise<PresetInfo[]> {
  const r = await fetch('/api/presets', { cache: 'no-store' });
  if (!r.ok) return [];
  const data = await r.json();
  return data.presets ?? [];
}

export async function savePreset(name: string, settings: EditSettings): Promise<PresetInfo> {
  const r = await fetch('/api/presets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, settings }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Failed to save template');
  return data.preset;
}

export async function deletePreset(id: string) {
  await fetch(`/api/presets/${id}`, { method: 'DELETE' });
}

export function mediaFileUrl(id: string) {
  return `/api/videos/file/${id}`;
}

export function stripUrl(id: string, count = 16) {
  return `/api/videos/strip/${id}?count=${count}`;
}

export function formatDuration(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const d = Math.floor((sec % 1) * 10);
  if (m > 0) return `${m}:${String(s).padStart(2, '0')}.${d}`;
  return `${s}.${d}s`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}
