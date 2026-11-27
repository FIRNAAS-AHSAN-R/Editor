'use client';
// ─────────────────────────────────────────────────────────────────────────────
// NLE state: two zustand stores.
//  • useNleStore  — document state (library, tracks, clips, selection, history)
//  • usePlayerStore — high-frequency playback state (playhead, playing, zoom)
// Splitting them keeps 60fps playhead updates from re-rendering the document.
// ─────────────────────────────────────────────────────────────────────────────
import { create } from 'zustand';
import { AudioAsset, ProjectInfo, VideoAsset } from '@/lib/video/types';
import {
  Clip,
  ClipKind,
  DEFAULT_AUDIO,
  DEFAULT_TRANSFORM,
  FitMode,
  IMAGE_CLIP_SECONDS,
  SequenceSettings,
  TextStyle,
  TimelineSnapshot,
  Track,
  TrackType,
  clipEnd,
  defaultTextStyle,
  defaultTracks,
  defaultSequence,
  kindFitsTrack,
  trackTypeForKind,
  uid,
} from './types';

const TIMELINE_KEY = 'nle-timeline-v2';

// ── player store (fast updates) ─────────────────────────────────────────────

interface PlayerState {
  playhead: number; // seconds
  playing: boolean;
  zoom: number; // px per second
  snapping: boolean;
  setPlayhead: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setZoom: (z: number) => void;
  toggleSnapping: () => void;
}

export const usePlayerStore = create<PlayerState>((set) => ({
  playhead: 0,
  playing: false,
  zoom: 60,
  snapping: true,
  setPlayhead: (t) => set({ playhead: Math.max(0, t) }),
  setPlaying: (p) => set({ playing: p }),
  setZoom: (z) => set({ zoom: Math.min(400, Math.max(6, z)) }),
  toggleSnapping: () => set((s) => ({ snapping: !s.snapping })),
}));

// ── document store ──────────────────────────────────────────────────────────

export interface UploadItem {
  id: string;
  name: string;
  progress: number;
  error?: string;
}

interface HistoryEntry {
  tracks: Track[];
  clips: Clip[];
  sequence: SequenceSettings;
}

interface NleState {
  hydrated: boolean;
  hydrate: () => void;

  // library
  videos: VideoAsset[];
  audios: AudioAsset[];
  projects: ProjectInfo[];
  uploads: UploadItem[];
  setLibrary: (v: VideoAsset[], a: AudioAsset[], p: ProjectInfo[]) => void;
  addUpload: (u: UploadItem) => void;
  patchUpload: (id: string, progress: number) => void;
  finishUpload: (id: string, error?: string) => void;

  // document
  sequence: SequenceSettings;
  tracks: Track[];
  clips: Clip[];
  selection: string | null;
  select: (id: string | null) => void;

  // sequence + tracks
  setSequence: (patch: Partial<SequenceSettings>) => void;
  toggleTrackMute: (id: string) => void;
  toggleTrackHidden: (id: string) => void;
  addTrack: (type: TrackType) => void;
  removeTrack: (id: string) => void;

  // clip ops (all history-aware)
  addAssetClip: (assetId: string, kind: 'video' | 'image' | 'audio', opts?: { trackId?: string; start?: number }) => string | null;
  addTextClip: (preset?: Partial<TextStyle>, at?: number) => string;
  /** live (uncommitted) clip move during a drag — no history entry */
  moveClipLive: (id: string, start: number, trackId?: string) => void;
  /** live (uncommitted) trim during a drag */
  trimClipLive: (id: string, opts: { start?: number; duration?: number; in?: number }) => void;
  moveClip: (id: string, start: number, trackId?: string) => void;
  trimClip: (id: string, edge: 'in' | 'out', opts: { start?: number; duration?: number; in?: number }) => void;
  splitClip: (id: string, time: number) => string | null;
  removeClip: (id: string) => void;
  duplicateClip: (id: string) => void;
  /** butt every clip on a track together (remove gaps / un-overlap) */
  closeGaps: (trackId: string) => void;
  updateClip: (id: string, patch: Partial<Omit<Clip, 'transform' | 'audio' | 'text'>>, commit?: boolean) => void;
  updateTransform: (id: string, patch: Partial<Clip['transform']>, commit?: boolean) => void;
  updateAudio: (id: string, patch: Partial<Clip['audio']>, commit?: boolean) => void;
  updateText: (id: string, patch: Partial<TextStyle>, commit?: boolean) => void;
  updateFit: (id: string, fit: FitMode) => void;
  clearTimeline: () => void;

  // history
  beginInteraction: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;

  // persistence
  persist: () => void;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function loadSnapshot(): HistoryEntry | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(TIMELINE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TimelineSnapshot;
    if (!parsed || parsed.version !== 2 || !Array.isArray(parsed.tracks) || !Array.isArray(parsed.clips)) return null;
    return {
      tracks: parsed.tracks.length ? parsed.tracks : defaultTracks(),
      clips: parsed.clips.filter((c) => c && c.id && c.trackId && c.start >= 0 && c.duration > 0),
      sequence: parsed.sequence ?? defaultSequence(),
    };
  } catch {
    return null;
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;

export const useNleStore = create<NleState>((set, get) => {
  const base = { tracks: defaultTracks(), clips: [] as Clip[], sequence: defaultSequence() };

  /** push current state onto the undo stack, then apply mutation */
  const withHistory = (fn: () => void) => {
    const s = get();
    historyStack.push({
      tracks: clone(s.tracks),
      clips: clone(s.clips),
      sequence: clone(s.sequence),
    });
    if (historyStack.length > 60) historyStack.shift();
    redoStack.length = 0;
    fn();
    schedulePersist();
  };

  const schedulePersist = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => get().persist(), 400);
  };

  return {
    hydrated: false,
    hydrate: () => {
      const snap = loadSnapshot();
      if (snap) {
        set({ ...snap, hydrated: true });
      } else {
        set({ hydrated: true });
      }
    },

    // ── library ──
    videos: [],
    audios: [],
    projects: [],
    uploads: [],
    setLibrary: (videos, audios, projects) => set({ videos, audios, projects }),
    addUpload: (u) => set((s) => ({ uploads: [...s.uploads, u] })),
    patchUpload: (id, progress) =>
      set((s) => ({ uploads: s.uploads.map((u) => (u.id === id ? { ...u, progress } : u)) })),
    finishUpload: (id, error) =>
      set((s) => ({
        uploads: error ? s.uploads.map((u) => (u.id === id ? { ...u, error } : u)) : s.uploads.filter((u) => u.id !== id),
      })),

    // ── document ──
    ...base,
    selection: null,
    select: (id) => set({ selection: id }),

    setSequence: (patch) =>
      withHistory(() =>
        set((s) => ({ sequence: { ...s.sequence, ...patch } }))
      ),

    toggleTrackMute: (id) =>
      set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, muted: !t.muted } : t)) })),

    toggleTrackHidden: (id) =>
      set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, hidden: !t.hidden } : t)) })),

    addTrack: (type) => {
      withHistory(() => {
        set((s) => {
          const existing = s.tracks.filter((t) => t.type === type);
          const n = existing.length + 1;
          const prefix = type === 'video' ? 'V' : type === 'audio' ? 'A' : 'T';
          const track: Track = { id: uid('t'), type, name: `${prefix}${n}`, muted: type === 'text', hidden: type === 'audio', removable: true };
          // insert next to siblings (video tracks go above V1 group, audio at the end)
          const tracks = [...s.tracks];
          if (type === 'video') {
            const firstVideo = tracks.findIndex((t) => t.type === 'video');
            tracks.splice(firstVideo < 0 ? 0 : firstVideo, 0, track);
          } else if (type === 'text') {
            const firstText = tracks.findIndex((t) => t.type === 'text');
            tracks.splice(firstText < 0 ? tracks.length : firstText, 0, track);
          } else {
            tracks.push(track);
          }
          return { tracks };
        });
      });
    },

    removeTrack: (id) => {
      withHistory(() => {
        set((s) => ({
          tracks: s.tracks.filter((t) => t.id !== id),
          clips: s.clips.filter((c) => c.trackId !== id),
          selection: s.selection && s.clips.some((c) => c.id === s.selection && c.trackId === id) ? null : s.selection,
        }));
      });
    },

    // ── clip ops ──
    addAssetClip: (assetId, kind, opts) => {
      const s = get();
      const asset = kind === 'audio' ? s.audios.find((a) => a.id === assetId) : s.videos.find((v) => v.id === assetId);
      if (!asset) return null;

      let trackId = opts?.trackId;
      const tracks = s.tracks;
      const wantType = trackTypeForKind(kind);
      if (!trackId) {
        // default placement: video/image → bottom-most video track (the main
        // track), audio → first audio track, text → the text track
        const candidates = kind === 'video' || kind === 'image' ? [...tracks].reverse() : tracks;
        const t = candidates.find((tr) => tr.type === wantType);
        trackId = t?.id;
      }
      if (!trackId) return null;
      const track = tracks.find((t) => t.id === trackId);
      if (!track || !kindFitsTrack(kind, track)) return null;

      // default placement: append to the end of the target track
      let start = opts?.start;
      if (start === undefined) {
        const onTrack = s.clips.filter((c) => c.trackId === trackId);
        start = onTrack.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
      }

      const isImage = kind === 'image';
      const clip: Clip = {
        id: uid(),
        trackId,
        kind,
        assetId,
        label: asset.name,
        start: Math.max(0, start),
        duration: isImage ? IMAGE_CLIP_SECONDS : Math.max(0.1, asset.duration),
        in: 0,
        transform: { ...DEFAULT_TRANSFORM },
        audio: { ...DEFAULT_AUDIO },
        fit: 'contain',
      };
      withHistory(() => set((st) => ({ clips: [...st.clips, clip], selection: clip.id })));
      return clip.id;
    },

    addTextClip: (preset, at) => {
      const s = get();
      let track = s.tracks.find((t) => t.type === 'text');
      let trackId = track?.id;
      if (!trackId) {
        const t: Track = { id: uid('t'), type: 'text', name: 'T1', muted: true, hidden: false, removable: false };
        withHistory(() => set((st) => ({ tracks: [...st.tracks, t] })));
        trackId = t.id;
      }
      const text = { ...defaultTextStyle(), ...preset };
      const clip: Clip = {
        id: uid(),
        trackId,
        kind: 'text',
        label: (text.content || 'Text').slice(0, 24),
        start: Math.max(0, at ?? usePlayerStore.getState().playhead),
        duration: 4,
        in: 0,
        transform: { ...DEFAULT_TRANSFORM },
        audio: { ...DEFAULT_AUDIO, muted: true },
        fit: 'contain',
        text,
      };
      withHistory(() => set((st) => ({ clips: [...st.clips, clip], selection: clip.id })));
      return clip.id;
    },

    moveClipLive: (id, start, trackId) =>
      set((s) => ({
        clips: s.clips.map((c) => {
          if (c.id !== id) return c;
          const next: Clip = { ...c, start: Math.max(0, start) };
          if (trackId) {
            const t = s.tracks.find((tr) => tr.id === trackId);
            if (t && kindFitsTrack(c.kind, t)) next.trackId = trackId;
          }
          return next;
        }),
      })),

    trimClipLive: (id, opts) =>
      set((s) => ({
        clips: s.clips.map((c) =>
          c.id === id ? { ...c, ...opts, duration: Math.max(0.1, opts.duration ?? c.duration) } : c
        ),
      })),

    moveClip: (id, start, trackId) =>
      withHistory(() => get().moveClipLive(id, start, trackId)),

    trimClip: (id, edge, opts) =>
      withHistory(() => get().trimClipLive(id, opts)),

    splitClip: (id, time) => {
      const s = get();
      const clip = s.clips.find((c) => c.id === id);
      if (!clip) return null;
      if (time <= clip.start + 0.05 || time >= clipEnd(clip) - 0.05) return null;
      const localT = time - clip.start;
      const left: Clip = { ...clone(clip), duration: localT };
      const right: Clip = {
        ...clone(clip),
        id: uid(),
        start: time,
        duration: clip.duration - localT,
        in: clip.in + localT,
      };
      withHistory(() =>
        set((st) => ({
          clips: [...st.clips.filter((c) => c.id !== id), left, right],
          selection: right.id,
        }))
      );
      return right.id;
    },

    removeClip: (id) =>
      withHistory(() =>
        set((s) => ({
          clips: s.clips.filter((c) => c.id !== id),
          selection: s.selection === id ? null : s.selection,
        }))
      ),

    duplicateClip: (id) => {
      const s = get();
      const clip = s.clips.find((c) => c.id === id);
      if (!clip) return;
      const copy: Clip = { ...clone(clip), id: uid(), start: clipEnd(clip) };
      withHistory(() => set((st) => ({ clips: [...st.clips, copy], selection: copy.id })));
    },

    closeGaps: (trackId) =>
      withHistory(() =>
        set((s) => {
          const onTrack = s.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
          if (onTrack.length < 2) return {};
          const moves = new Map<string, number>();
          // anchor the first clip where it is, then butt everything after it
          let cursor = onTrack[0].start;
          for (const c of onTrack) {
            const target = Math.max(0, cursor);
            if (Math.abs(target - c.start) > 0.001) moves.set(c.id, target);
            cursor = target + c.duration;
          }
          if (moves.size === 0) return {};
          return { clips: s.clips.map((c) => (moves.has(c.id) ? { ...c, start: moves.get(c.id)! } : c)) };
        })
      ),

    updateClip: (id, patch, commit = true) => {
      const apply = () => set((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
      if (commit) withHistory(apply);
      else apply();
      schedulePersist();
    },

    updateTransform: (id, patch, commit = true) => {
      const apply = () =>
        set((s) => ({
          clips: s.clips.map((c) => (c.id === id ? { ...c, transform: { ...c.transform, ...patch } } : c)),
        }));
      if (commit) withHistory(apply);
      else apply();
      schedulePersist();
    },

    updateAudio: (id, patch, commit = true) => {
      const apply = () =>
        set((s) => ({
          clips: s.clips.map((c) => (c.id === id ? { ...c, audio: { ...c.audio, ...patch } } : c)),
        }));
      if (commit) withHistory(apply);
      else apply();
      schedulePersist();
    },

    updateText: (id, patch, commit = true) => {
      const apply = () =>
        set((s) => ({
          clips: s.clips.map((c) =>
            c.id === id && c.text
              ? { ...c, text: { ...c.text, ...patch }, label: ((patch.content ?? c.text.content) || 'Text').slice(0, 24) }
              : c
          ),
        }));
      if (commit) withHistory(apply);
      else apply();
      schedulePersist();
    },

    updateFit: (id, fit) => withHistory(() => set((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, fit } : c)) }))),

    clearTimeline: () => withHistory(() => set({ clips: [], selection: null })),

    // ── history ──
    /** push a history snapshot BEFORE an interactive drag begins, so the whole
     *  gesture collapses into one undo step */
    beginInteraction: () => {
      const s = get();
      historyStack.push({
        tracks: clone(s.tracks),
        clips: clone(s.clips),
        sequence: clone(s.sequence),
      });
      if (historyStack.length > 60) historyStack.shift();
      redoStack.length = 0;
    },

    undo: () => {
      const prev = historyStack.pop();
      if (!prev) return;
      const s = get();
      redoStack.push({ tracks: clone(s.tracks), clips: clone(s.clips), sequence: clone(s.sequence) });
      set({ ...clone(prev) });
      schedulePersist();
    },
    redo: () => {
      const next = redoStack.pop();
      if (!next) return;
      const s = get();
      historyStack.push({ tracks: clone(s.tracks), clips: clone(s.clips), sequence: clone(s.sequence) });
      set({ ...clone(next) });
      schedulePersist();
    },
    canUndo: () => historyStack.length > 0,
    canRedo: () => redoStack.length > 0,

    persist: () => {
      if (typeof window === 'undefined') return;
      const s = get();
      try {
        const snap: TimelineSnapshot = { version: 2, sequence: s.sequence, tracks: s.tracks, clips: s.clips };
        localStorage.setItem(TIMELINE_KEY, JSON.stringify(snap));
      } catch {}
    },
  };
});

const historyStack: HistoryEntry[] = [];
const redoStack: HistoryEntry[] = [];

// ── derived helpers ─────────────────────────────────────────────────────────

export function timelineDuration(clips: Clip[]): number {
  return clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
}

export function selectedClip(s: { clips: Clip[]; selection: string | null }): Clip | null {
  return s.clips.find((c) => c.id === s.selection) ?? null;
}

export function clipsAt(clips: Clip[], time: number): Clip[] {
  return clips.filter((c) => time >= c.start && time < clipEnd(c));
}

export function kindOfAsset(v: VideoAsset): 'video' | 'image' {
  return v.kind === 'image' ? 'image' : 'video';
}
