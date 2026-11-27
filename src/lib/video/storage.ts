// Storage paths + manifest persistence (survives dev-server restarts)
import fs from 'fs';
import path from 'path';
import { AudioAsset, ProjectInfo, VideoAsset } from './types';

export const STORAGE_ROOT = path.join(process.cwd(), 'storage');

export const DIRS = {
  videos: path.join(STORAGE_ROOT, 'videos'),
  images: path.join(STORAGE_ROOT, 'images'),
  thumbs: path.join(STORAGE_ROOT, 'thumbs'),
  audios: path.join(STORAGE_ROOT, 'audios'),
  output: path.join(STORAGE_ROOT, 'output'),
  tmp: path.join(STORAGE_ROOT, 'tmp'),
};

export function ensureDirs() {
  for (const dir of Object.values(DIRS)) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

interface Manifest {
  videos: VideoAsset[];
  audios: AudioAsset[];
  projects: ProjectInfo[];
}

const manifestPath = () => path.join(STORAGE_ROOT, 'manifest.json');

let cached: Manifest | null = null;
let cachedMtime = 0;

function normalizeManifest(parsed: Partial<Manifest>): Manifest {
  return {
    videos: (parsed.videos ?? []).map((v) => ({ ...v, kind: v.kind ?? 'video', projectId: v.projectId ?? null })),
    audios: (parsed.audios ?? []).map((a) => ({ ...a, projectId: a.projectId ?? null })),
    projects: parsed.projects ?? [],
  };
}

export function loadManifest(): Manifest {
  ensureDirs();
  // Reload from disk whenever the file changed — different route bundles can
  // hold their own module instance, so the file is the source of truth.
  try {
    const mtime = fs.statSync(manifestPath()).mtimeMs;
    if (!cached || mtime !== cachedMtime) {
      const raw = fs.readFileSync(manifestPath(), 'utf-8');
      cached = normalizeManifest(JSON.parse(raw));
      cachedMtime = mtime;
    }
  } catch {
    if (!cached) cached = { videos: [], audios: [], projects: [] };
  }
  // Drop entries whose files vanished
  cached.videos = cached.videos.filter((v) => fs.existsSync(mediaPath(v)));
  cached.audios = cached.audios.filter((a) => fs.existsSync(path.join(DIRS.audios, a.fileName)));
  return cached;
}

export function saveManifest() {
  if (!cached) return;
  ensureDirs();
  fs.writeFileSync(manifestPath(), JSON.stringify(cached, null, 2));
  try {
    cachedMtime = fs.statSync(manifestPath()).mtimeMs;
  } catch {}
}

/** Absolute path of a media asset's file (video or image kind) */
export function mediaPath(asset: VideoAsset): string {
  return asset.kind === 'image' ? path.join(DIRS.images, asset.fileName) : path.join(DIRS.videos, asset.fileName);
}

// ---------- projects (folders) ----------

export function addProject(name: string): ProjectInfo {
  const m = loadManifest();
  const project: ProjectInfo = {
    id: randomId(),
    name: name.trim().slice(0, 50) || 'New folder',
    createdAt: Date.now(),
  };
  m.projects.push(project);
  saveManifest();
  return project;
}

export function renameProject(id: string, name: string): ProjectInfo | null {
  const m = loadManifest();
  const p = m.projects.find((x) => x.id === id);
  if (!p) return null;
  p.name = name.trim().slice(0, 50) || p.name;
  saveManifest();
  return p;
}

export function removeProject(id: string, opts: { deleteFiles: boolean }): boolean {
  const m = loadManifest();
  const idx = m.projects.findIndex((x) => x.id === id);
  if (idx === -1) return false;
  m.projects.splice(idx, 1);
  if (opts.deleteFiles) {
    const vids = m.videos.filter((v) => v.projectId === id);
    const auds = m.audios.filter((a) => a.projectId === id);
    m.videos = m.videos.filter((v) => v.projectId !== id);
    m.audios = m.audios.filter((a) => a.projectId !== id);
    saveManifest();
    for (const v of vids) removeVideoAsset(v.id);
    for (const a of auds) removeAudioAsset(a.id);
    return true;
  }
  // keep the files — move them back to All media / All music
  for (const v of m.videos) if (v.projectId === id) v.projectId = null;
  for (const a of m.audios) if (a.projectId === id) a.projectId = null;
  saveManifest();
  return true;
}

/** File assets into a project folder (or back to root with projectId=null) */
export function moveAssets(type: 'video' | 'audio', ids: string[], projectId: string | null): number {
  const m = loadManifest();
  const valid = projectId === null || m.projects.some((p) => p.id === projectId);
  if (!valid) return 0;
  let moved = 0;
  for (const id of ids) {
    const asset = type === 'video' ? m.videos.find((v) => v.id === id) : m.audios.find((a) => a.id === id);
    if (!asset) continue;
    asset.projectId = projectId;
    moved++;
  }
  if (moved > 0) saveManifest();
  return moved;
}

function randomId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function addVideoAsset(asset: VideoAsset) {
  const m = loadManifest();
  m.videos.unshift(asset);
  saveManifest();
}

export function removeVideoAsset(id: string): VideoAsset | null {
  const m = loadManifest();
  const idx = m.videos.findIndex((v) => v.id === id);
  if (idx === -1) return null;
  const [removed] = m.videos.splice(idx, 1);
  saveManifest();
  try {
    fs.unlinkSync(mediaPath(removed));
  } catch {}
  try {
    fs.unlinkSync(path.join(DIRS.thumbs, `${removed.id}.jpg`));
  } catch {}
  try {
    fs.unlinkSync(path.join(DIRS.thumbs, `${removed.id}_strip.jpg`));
  } catch {}
  return removed;
}

export function getVideoAsset(id: string): VideoAsset | null {
  return loadManifest().videos.find((v) => v.id === id) ?? null;
}

export function addAudioAsset(asset: AudioAsset) {
  const m = loadManifest();
  m.audios.unshift(asset);
  saveManifest();
}

export function removeAudioAsset(id: string): AudioAsset | null {
  const m = loadManifest();
  const idx = m.audios.findIndex((a) => a.id === id);
  if (idx === -1) return null;
  const [removed] = m.audios.splice(idx, 1);
  saveManifest();
  try {
    fs.unlinkSync(path.join(DIRS.audios, removed.fileName));
  } catch {}
  return removed;
}

export function getAudioAsset(id: string): AudioAsset | null {
  return loadManifest().audios.find((a) => a.id === id) ?? null;
}

export function videoPath(fileName: string) {
  return path.join(DIRS.videos, fileName);
}

export function imagePath(fileName: string) {
  return path.join(DIRS.images, fileName);
}

export function stripPath(id: string) {
  return path.join(DIRS.thumbs, `${id}_strip.jpg`);
}

export function audioPath(fileName: string) {
  return path.join(DIRS.audios, fileName);
}

export function thumbPath(id: string) {
  return path.join(DIRS.thumbs, `${id}.jpg`);
}

/** Sanitize an uploaded filename -> safe base name + extension */
export function sanitizeName(raw: string): { base: string; ext: string } {
  const ext = (raw.match(/\.[a-zA-Z0-9]{1,5}$/)?.[0] ?? '').toLowerCase();
  const base = raw
    .slice(0, raw.length - ext.length)
    .replace(/[^\w\-. ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return { base: base || 'clip', ext: ext || '' };
}

export const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.flac': 'audio/flac',
};
