'use client';
// ─────────────────────────────────────────────────────────────────────────────
// Timeline — ruler with playhead scrubbing, multi-track lanes, clip drag/trim/
// split, drop-from-media-pool, filmstrip + waveform clip rendering.
// ─────────────────────────────────────────────────────────────────────────────
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  Scissors,
  Trash2,
  Magnet,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Eye,
  EyeOff,
  Volume2,
  VolumeX,
  Film,
  Type,
  Music2,
  X,
  ChevronUp,
  ChevronDown,
  ChevronsLeft,
  Move,
} from 'lucide-react';
import { useNleStore, usePlayerStore, kindOfAsset, timelineDuration } from '@/lib/nle/store';
import { getEngine } from '@/lib/nle/engine';
import { audioFileUrl, stripUrl, thumbUrl } from '@/lib/nle/api';
import { getAudioPeaks, AudioPeaks } from '@/lib/editor/audioPeaks';
import { Clip, Track, TrackType, clipEnd, kindFitsTrack, IMAGE_CLIP_SECONDS } from '@/lib/nle/types';
import { NLE_DRAG_TYPE } from './MediaPool';

const TRACK_H_VISUAL = 56;
const TRACK_H_AUDIO = 46;
const HEADER_W = 132;
const RULER_H = 36; // tall enough to grab the playhead comfortably

const CLIP_COLORS: Record<string, { bg: string; border: string; accent: string }> = {
  video: { bg: 'bg-[#3d3222]', border: 'border-[#8a6d3b]', accent: 'bg-amber-500' },
  image: { bg: 'bg-[#33331f]', border: 'border-[#7a7a3b]', accent: 'bg-yellow-400' },
  text: { bg: 'bg-[#3a2226]', border: 'border-[#8a3b4b]', accent: 'bg-rose-400' },
  audio: { bg: 'bg-[#1f3324]', border: 'border-[#3b8a4b]', accent: 'bg-emerald-400' },
};

function trackHeight(t: Track): number {
  return t.type === 'audio' ? TRACK_H_AUDIO : TRACK_H_VISUAL;
}

// ── waveform ────────────────────────────────────────────────────────────────

function Waveform({ clip, assetDuration }: { clip: Clip; assetDuration: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<AudioPeaks | null>(null);
  const width = Math.max(2, Math.round(clip.duration * usePlayerStore.getState().zoom));
  const zoom = usePlayerStore((s) => s.zoom);

  useEffect(() => {
    let alive = true;
    if (!clip.assetId) return;
    getAudioPeaks(clip.assetId, audioFileUrl(clip.assetId)).then((p) => {
      if (alive) setPeaks(p);
    });
    return () => {
      alive = false;
    };
  }, [clip.assetId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    const w = Math.max(2, Math.round(clip.duration * zoom));
    const h = canvas.height;
    canvas.width = w;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const buckets = peaks.peaks.length / 2;
    const srcDur = peaks.duration || assetDuration || clip.duration;
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.85)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x++) {
      const t0 = clip.in + (x / w) * clip.duration;
      const t1 = clip.in + ((x + 1) / w) * clip.duration;
      const b0 = Math.floor((t0 / srcDur) * buckets);
      const b1 = Math.max(b0 + 1, Math.ceil((t1 / srcDur) * buckets));
      let min = 1;
      let max = -1;
      for (let b = Math.max(0, b0); b < Math.min(buckets, b1); b++) {
        min = Math.min(min, peaks.peaks[b * 2]);
        max = Math.max(max, peaks.peaks[b * 2 + 1]);
      }
      if (min > max) continue;
      const y0 = ((1 - max) / 2) * h;
      const y1 = ((1 - min) / 2) * h;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, y0);
      ctx.lineTo(x + 0.5, Math.max(y1, y0 + 1));
      ctx.stroke();
    }
  }, [peaks, clip.in, clip.duration, zoom, assetDuration, width]);

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" height={TRACK_H_AUDIO - 12} />;
}

// ── single clip ─────────────────────────────────────────────────────────────

interface ClipDragState {
  mode: 'move' | 'trim-in' | 'trim-out';
  clip: Clip;
  startX: number;
  origStart: number;
  origDur: number;
  origIn: number;
}

function ClipView({
  clip,
  track,
  assetMissing,
  onDragStart,
}: {
  clip: Clip;
  track: Track;
  assetMissing: boolean;
  onDragStart: (e: React.PointerEvent, clip: Clip, mode: ClipDragState['mode']) => void;
}) {
  const zoom = usePlayerStore((s) => s.zoom);
  const selection = useNleStore((s) => s.selection);
  const videos = useNleStore((s) => s.videos);
  const audios = useNleStore((s) => s.audios);
  const selected = selection === clip.id;
  const colors = CLIP_COLORS[clip.kind] ?? CLIP_COLORS.video;

  const asset = useMemo(() => {
    if (!clip.assetId) return null;
    return clip.kind === 'audio' ? audios.find((a) => a.id === clip.assetId) : videos.find((v) => v.id === clip.assetId);
  }, [clip.assetId, clip.kind, audios, videos]);

  const left = clip.start * zoom;
  const width = Math.max(8, clip.duration * zoom);
  // edge-handle zone width: comfortable 12px, shrinking on very narrow clips
  // so the body always stays grabbable (never more than 1/3 of the clip)
  const trimW = Math.min(12, Math.max(4, Math.floor(width / 3)));

  const bg =
    clip.kind === 'video'
      ? { backgroundImage: `url(${stripUrl(clip.assetId!, 12)})`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' }
      : clip.kind === 'image'
        ? { backgroundImage: `url(${thumbUrl(clip.assetId!)})`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' }
        : undefined;

  return (
    <div
      className={`group absolute top-1 bottom-1 select-none overflow-hidden rounded-md border ${colors.bg} ${
        selected ? `ring-2 ring-amber-400 ${colors.border}` : `${colors.border} border-opacity-60`
      } ${assetMissing ? 'opacity-50 border-red-500' : ''} cursor-grab active:cursor-grabbing touch-none`}
      style={{ left, width, ...bg }}
      onPointerDown={(e) => onDragStart(e, clip, 'move')}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (clip.kind === 'text') {
          document.getElementById('nle-text-content-input')?.focus();
        }
      }}
      title={`${clip.label} · ${clip.duration.toFixed(2)}s`}
    >
      {/* edge boundary lines — the "hanger points". Always drawn on top of the
          filmstrip so two butted clips show a clear seam and never mesh together. */}
      <div className={`pointer-events-none absolute inset-y-0 left-0 z-[6] w-[2px] ${selected ? 'bg-amber-300' : 'bg-white/50'}`} />
      <div className={`pointer-events-none absolute inset-y-0 right-0 z-[6] w-[2px] ${selected ? 'bg-amber-300' : 'bg-white/50'}`} />

      {/* trim handles — wide zones with a visible grip bar (easy to grab) */}
      <div
        className={`group/h absolute inset-y-0 left-0 z-10 flex cursor-ew-resize touch-none items-center justify-center transition-colors ${
          selected ? 'bg-amber-400/30' : 'hover:bg-amber-400/30'
        }`}
        style={{ width: trimW }}
        title="Drag to trim the clip start"
        onPointerDown={(e) => onDragStart(e, clip, 'trim-in')}
      >
        <div className={`h-7 w-[3px] rounded-full transition-colors ${selected ? 'bg-amber-300' : 'bg-white/40 group-hover/h:bg-amber-300'}`} />
      </div>
      <div
        className={`group/h absolute inset-y-0 right-0 z-10 flex cursor-ew-resize touch-none items-center justify-center transition-colors ${
          selected ? 'bg-amber-400/30' : 'hover:bg-amber-400/30'
        }`}
        style={{ width: trimW }}
        title="Drag to trim the clip end"
        onPointerDown={(e) => onDragStart(e, clip, 'trim-out')}
      >
        <div className={`h-7 w-[3px] rounded-full transition-colors ${selected ? 'bg-amber-300' : 'bg-white/40 group-hover/h:bg-amber-300'}`} />
      </div>

      {/* label bar — doubles as the move handle */}
      <div className="absolute inset-x-0 top-0 flex cursor-grab items-center gap-1 bg-black/45 px-1.5 py-0.5 backdrop-blur-[1px]">
        <span className={`h-1.5 w-1.5 rounded-full ${colors.accent}`} />
        <span className="truncate text-[10px] font-medium text-zinc-100">
          {assetMissing ? `⚠ Missing: ${clip.label}` : clip.kind === 'text' ? clip.text?.content.split('\n')[0] || 'Text' : clip.label}
        </span>
        <Move className="ml-auto h-3 w-3 shrink-0 text-zinc-100/50" />
      </div>

      {/* audio waveform */}
      {clip.kind === 'audio' && !assetMissing && asset && (
        <div className="absolute inset-x-0 bottom-0 top-4 px-0.5">
          <Waveform clip={clip} assetDuration={asset.duration} />
        </div>
      )}

      {/* video/audio fades indicator */}
      {(clip.audio.fadeIn > 0.01 || clip.audio.fadeOut > 0.01) && clip.kind !== 'text' && (
        <>
          {clip.audio.fadeIn > 0.01 && (
            <div
              className="pointer-events-none absolute bottom-0 left-0 top-4 bg-gradient-to-r from-black/70 to-transparent"
              style={{ width: clip.audio.fadeIn * zoom }}
            />
          )}
          {clip.audio.fadeOut > 0.01 && (
            <div
              className="pointer-events-none absolute bottom-0 right-0 top-4 bg-gradient-to-l from-black/70 to-transparent"
              style={{ width: clip.audio.fadeOut * zoom }}
            />
          )}
        </>
      )}

      {/* duration on wide clips */}
      {width > 70 && (
        <span className="absolute bottom-0.5 right-1 rounded bg-black/60 px-1 font-mono text-[9px] text-zinc-200">
          {clip.duration.toFixed(1)}s
        </span>
      )}
    </div>
  );
}

// ── main timeline panel ─────────────────────────────────────────────────────

export function TimelinePanel() {
  const tracks = useNleStore((s) => s.tracks);
  const clips = useNleStore((s) => s.clips);
  const videos = useNleStore((s) => s.videos);
  const audios = useNleStore((s) => s.audios);
  const selection = useNleStore((s) => s.selection);
  const select = useNleStore((s) => s.select);
  const sequence = useNleStore((s) => s.sequence);
  const moveClipLive = useNleStore((s) => s.moveClipLive);
  const trimClipLive = useNleStore((s) => s.trimClipLive);
  const splitClip = useNleStore((s) => s.splitClip);
  const removeClip = useNleStore((s) => s.removeClip);
  const beginInteraction = useNleStore((s) => s.beginInteraction);
  const toggleTrackMute = useNleStore((s) => s.toggleTrackMute);
  const toggleTrackHidden = useNleStore((s) => s.toggleTrackHidden);
  const addTrack = useNleStore((s) => s.addTrack);
  const removeTrack = useNleStore((s) => s.removeTrack);
  const addAssetClip = useNleStore((s) => s.addAssetClip);
  const closeGaps = useNleStore((s) => s.closeGaps);

  const playhead = usePlayerStore((s) => s.playhead);
  const zoom = usePlayerStore((s) => s.zoom);
  const setZoom = usePlayerStore((s) => s.setZoom);
  const snapping = usePlayerStore((s) => s.snapping);
  const toggleSnapping = usePlayerStore((s) => s.toggleSnapping);

  const lanesRef = useRef<HTMLDivElement>(null);
  const headersInnerRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<ClipDragState | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{ trackId: string; left: number } | null>(null);
  /** timeline position of the active snap/merge guide line (null = hidden) */
  const [snapGuide, setSnapGuide] = useState<number | null>(null);

  const total = timelineDuration(clips);
  const contentWidth = Math.max((total + 8) * zoom, 1200);

  const trackOffsets = useMemo(() => {
    let y = 0;
    const m = new Map<string, number>();
    for (const t of tracks) {
      m.set(t.id, y);
      y += trackHeight(t) + 4;
    }
    return m;
  }, [tracks]);

  const lanesHeight = tracks.reduce((acc, t) => acc + trackHeight(t) + 4, 0);

  // ── ruler ──────────────────────────────────────────────────────────────
  const tickStep = useMemo(() => {
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    return steps.find((s) => s * zoom >= 72) ?? 600;
  }, [zoom]);

  const ticks = useMemo(() => {
    const out: { t: number; major: boolean }[] = [];
    const end = contentWidth / zoom;
    const minor = tickStep / (tickStep >= 1 ? 4 : 2);
    for (let t = 0; t <= end; t += minor) {
      out.push({ t, major: Math.abs(t / tickStep - Math.round(t / tickStep)) < 1e-6 });
    }
    return out;
  }, [tickStep, contentWidth, zoom]);

  const scrubFromEvent = useCallback((clientX: number) => {
    const el = lanesRef.current ?? rulerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const t = (clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)) / zoom;
    return Math.max(0, t);
  }, [zoom]);

  const onRulerPointerDown = (e: React.PointerEvent) => {
    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
    getEngine().seek(scrubFromEvent(e.clientX));
  };
  const onRulerPointerMove = (e: React.PointerEvent) => {
    if (e.buttons & 1) getEngine().seek(scrubFromEvent(e.clientX));
  };

  /** shared scrub logic for the playhead grabber + playhead line strip:
   *  pointerdown captures, then every move seeks — the playhead follows the cursor. */
  const onPlayheadHandleDown = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
    getEngine().seek(scrubFromEvent(e.clientX));
  };
  const onPlayheadHandleMove = (e: React.PointerEvent) => {
    if (e.buttons & 1) getEngine().seek(scrubFromEvent(e.clientX));
  };

  // ── clip interactions ──────────────────────────────────────────────────
  const snapPoints = useCallback(
    (excludeId: string) => {
      const pts = [0, usePlayerStore.getState().playhead];
      for (const c of clips) {
        if (c.id === excludeId) continue;
        pts.push(c.start, clipEnd(c));
      }
      return pts;
    },
    [clips]
  );

  const snapTime = useCallback(
    (t: number, excludeId: string, extraPoint?: number): number => {
      if (!snapping) return Math.max(0, t);
      const threshold = 8 / zoom;
      let best = t;
      let bestD = threshold;
      const pts = snapPoints(excludeId);
      if (extraPoint !== undefined) pts.push(extraPoint);
      for (const p of pts) {
        const d = Math.abs(p - t);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      return Math.max(0, best);
    },
    [snapping, zoom, snapPoints]
  );

  const onClipDragStart = (e: React.PointerEvent, clip: Clip, mode: ClipDragState['mode']) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    select(clip.id);
    beginInteraction();
    dragState.current = { mode, clip, startX: e.clientX, origStart: clip.start, origDur: clip.duration, origIn: clip.in };
  };

  /** clips on one track cannot overlap: push `start` out of any collision so
   *  it butts flush against the neighbour — the "merge stop line" */
  const clampNoOverlap = useCallback((start: number, dur: number, trackId: string, excludeId: string): number => {
    const others = useNleStore
      .getState()
      .clips.filter((c) => c.trackId === trackId && c.id !== excludeId)
      .sort((a, b) => a.start - b.start);
    let s = Math.max(0, start);
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (const o of others) {
        const oe = clipEnd(o);
        if (s < oe - 1e-6 && s + dur > o.start + 1e-6) {
          const toRight = oe;
          const toLeft = o.start - dur;
          s = Math.max(0, toLeft >= 0 && Math.abs(toLeft - s) < Math.abs(toRight - s) ? toLeft : toRight);
          moved = true;
        }
      }
      if (!moved) break;
    }
    return s;
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragState.current;
      if (!d) return;
      const dt = (e.clientX - d.startX) / zoom;
      const { clip } = d;
      const asset =
        clip.kind === 'audio'
          ? audios.find((a) => a.id === clip.assetId)
          : videos.find((v) => v.id === clip.assetId);
      const maxSrcDur = asset ? asset.duration : Infinity;
      const isMedia = clip.kind === 'video' || clip.kind === 'audio';

      if (d.mode === 'move') {
        const rawStart = Math.max(0, d.origStart + dt);
        let newStart = rawStart;
        const snappedS = snapTime(newStart, clip.id);
        const snappedE = snapTime(newStart + clip.duration, clip.id) - clip.duration;
        const useStart = Math.abs(snappedS - newStart) <= Math.abs(snappedE - newStart);
        newStart = Math.max(0, useStart ? snappedS : snappedE);
        // vertical track change
        let trackId: string | undefined;
        const lanes = lanesRef.current;
        if (lanes) {
          const rect = lanes.getBoundingClientRect();
          const y = e.clientY - rect.top + lanes.scrollTop;
          let target: string | null = null;
          for (const t of tracks) {
            const top = trackOffsets.get(t.id)!;
            if (y >= top && y < top + trackHeight(t) + 4) {
              target = t.id;
              break;
            }
          }
          if (target && tracks.find((t) => t.id === target && kindFitsTrack(clip.kind, t))) trackId = target;
        }
        // no meshing: clamp flush against neighbours on the (target) track
        newStart = clampNoOverlap(newStart, clip.duration, trackId ?? clip.trackId, clip.id);
        // guide line at the boundary we snapped / butted against
        setSnapGuide(Math.abs(newStart - rawStart) > 0.002 ? (useStart ? newStart : newStart + clip.duration) : null);
        moveClipLive(clip.id, newStart, trackId);
      } else if (d.mode === 'trim-in') {
        const minStart = isMedia ? d.origStart - d.origIn : Math.max(0, d.origStart - 600);
        const maxStart = d.origStart + d.origDur - 0.1;
        const raw = Math.max(minStart, Math.min(maxStart, d.origStart + dt));
        let newStart = Math.max(0, snapTime(raw, clip.id, d.origStart + d.origDur));
        setSnapGuide(Math.abs(newStart - raw) > 0.002 ? newStart : null);
        const delta = newStart - d.origStart;
        trimClipLive(clip.id, { start: newStart, duration: d.origDur - delta, in: d.origIn + delta });
      } else {
        const maxDur = isMedia ? Math.max(0.1, maxSrcDur - clip.in) : IMAGE_TEXT_MAX;
        const rawDur = Math.max(0.1, Math.min(maxDur, d.origDur + dt));
        let newDur = rawDur;
        const snappedEnd = snapTime(d.origStart + newDur, clip.id);
        newDur = Math.max(0.1, Math.min(maxDur, snappedEnd - d.origStart));
        setSnapGuide(Math.abs(newDur - rawDur) > 0.002 ? d.origStart + newDur : null);
        trimClipLive(clip.id, { duration: newDur });
      }
      getEngine().invalidate();
    };
    const onUp = () => {
      dragState.current = null;
      setSnapGuide(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [zoom, tracks, trackOffsets, videos, audios, moveClipLive, trimClipLive, snapTime, clampNoOverlap]);

  // ── drop from media pool ───────────────────────────────────────────────
  const onLaneDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes(NLE_DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const lanes = lanesRef.current;
    if (!lanes) return;
    const rect = lanes.getBoundingClientRect();
    const x = e.clientX - rect.left + lanes.scrollLeft;
    const y = e.clientY - rect.top + lanes.scrollTop;
    let trackId: string | null = null;
    for (const t of tracks) {
      const top = trackOffsets.get(t.id)!;
      if (y >= top && y < top + trackHeight(t) + 4) {
        trackId = t.id;
        break;
      }
    }
    if (trackId) setDropIndicator({ trackId, left: snapTime(x / zoom, '__drop__') * zoom });
  };

  const onLaneDrop = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData(NLE_DRAG_TYPE);
    setDropIndicator(null);
    if (!raw) return;
    e.preventDefault();
    try {
      const { assetId, kind } = JSON.parse(raw) as { assetId: string; kind: 'video' | 'image' | 'audio' };
      const lanes = lanesRef.current;
      if (!lanes) return;
      const rect = lanes.getBoundingClientRect();
      const x = e.clientX - rect.left + lanes.scrollLeft;
      const y = e.clientY - rect.top + lanes.scrollTop;
      let trackId: string | null = null;
      for (const t of tracks) {
        const top = trackOffsets.get(t.id)!;
        if (y >= top && y < top + trackHeight(t) + 4) {
          trackId = t.id;
          break;
        }
      }
      const start = Math.max(0, snapTime(x / zoom, '__drop__'));
      // never drop onto an occupied stretch — butt against the neighbour
      const estDur =
        kind === 'image'
          ? IMAGE_CLIP_SECONDS
          : kind === 'audio'
            ? Math.max(0.1, audios.find((a) => a.id === assetId)?.duration ?? 5)
            : Math.max(0.1, videos.find((v) => v.id === assetId)?.duration ?? 5);
      const clampedStart = clampNoOverlap(start, estDur, trackId ?? '__none__', '__drop__');
      const id = addAssetClip(assetId, kind, trackId ? { trackId, start: clampedStart } : { start });
      if (!id) toastDropMismatch();
    } catch {
      // ignore malformed drops
    }
  };

  const toastDropMismatch = () => {
    import('sonner').then(({ toast }) => toast.error('That track cannot hold this clip type'));
  };

  // sync ruler (x) and track headers (y) with the lanes scroll container
  const onLanesScroll = () => {
    const lanes = lanesRef.current;
    if (!lanes) return;
    if (rulerRef.current) rulerRef.current.scrollLeft = lanes.scrollLeft;
    if (headersInnerRef.current) headersInnerRef.current.style.transform = `translateY(${-lanes.scrollTop}px)`;
  };

  const selectedClipObj = clips.find((c) => c.id === selection) ?? null;

  const handleSplit = () => {
    if (selectedClipObj && playhead > selectedClipObj.start && playhead < clipEnd(selectedClipObj)) {
      splitClip(selectedClipObj.id, playhead);
    } else {
      const under = clips.filter((c) => playhead > c.start && playhead < clipEnd(c));
      if (under[0]) splitClip(under[0].id, playhead);
    }
  };

  const fitZoom = () => {
    const el = lanesRef.current;
    if (!el || total <= 0) return;
    setZoom(Math.min(400, (el.clientWidth - 40) / total));
  };

  return (
    <div className="flex h-full flex-col bg-[#131315]">
      {/* toolbar */}
      <div className="flex items-center gap-1 border-b border-zinc-800 px-2 py-1.5">
        <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-300" title="Split at playhead (S)" onClick={handleSplit}>
          <Scissors className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-zinc-300 hover:text-red-400"
          title="Delete selected (Del)"
          disabled={!selection}
          onClick={() => selection && removeClip(selection)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
        <div className="mx-1 h-4 w-px bg-zinc-700" />
        <Button
          variant="ghost"
          size="icon"
          className={`h-7 w-7 ${snapping ? 'text-amber-400' : 'text-zinc-500'}`}
          title="Toggle snapping"
          onClick={toggleSnapping}
        >
          <Magnet className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-zinc-300"
          title="Close gaps — butt every clip on the selected clip's track together"
          disabled={!selectedClipObj}
          onClick={() => selectedClipObj && closeGaps(selectedClipObj.trackId)}
        >
          <ChevronsLeft className="h-4 w-4" />
        </Button>

        <div className="flex-1" />

        <Button variant="ghost" size="icon" className="h-7 w-7 text-amber-400" title="Add a text clip at the playhead (T)" onClick={() => useNleStore.getState().addTextClip()}>
          <Type className="h-4 w-4" />
        </Button>
        <div className="mx-1 h-4 w-px bg-zinc-700" />
        <span className="hidden font-mono text-[11px] text-zinc-500 md:block">
          {clips.length} clip{clips.length === 1 ? '' : 's'} · {total.toFixed(1)}s
        </span>
        <div className="mx-1 h-4 w-px bg-zinc-700" />
        <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-300" title="Zoom out (-)" onClick={() => setZoom(zoom / 1.35)}>
          <ZoomOut className="h-4 w-4" />
        </Button>
        <Slider
          value={[Math.log2(zoom)]}
          min={Math.log2(6)}
          max={Math.log2(400)}
          step={0.01}
          onValueChange={(v) => setZoom(Math.pow(2, v[0]))}
          className="w-24"
        />
        <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-300" title="Zoom in (+)" onClick={() => setZoom(zoom * 1.35)}>
          <ZoomIn className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-300" title="Fit timeline" onClick={fitZoom}>
          <Maximize2 className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* track headers */}
        <div className="shrink-0 border-r border-zinc-800" style={{ width: HEADER_W }}>
          {/* ruler corner */}
          <div className="flex items-center justify-between border-b border-zinc-800 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500" style={{ height: RULER_H }}>
            <span>Tracks</span>
            <span className="text-[9px] normal-case text-zinc-600">TC</span>
          </div>
          <div className="overflow-hidden" style={{ height: `calc(100% - ${RULER_H}px)` }}>
            <div ref={headersInnerRef}>
              {tracks.map((t) => {
                const h = trackHeight(t);
                const clipsOnTrack = clips.filter((c) => c.trackId === t.id).length;
                return (
                  <div
                    key={t.id}
                    className="mb-1 flex items-center gap-1 border-b border-zinc-800 bg-[#191a1c] px-2"
                    style={{ height: h }}
                  >
                    {t.type === 'video' && <Film className="h-3 w-3 shrink-0 text-amber-500/80" />}
                    {t.type === 'text' && <Type className="h-3 w-3 shrink-0 text-rose-400/80" />}
                    {t.type === 'audio' && <Music2 className="h-3 w-3 shrink-0 text-emerald-400/80" />}
                    <span className="flex-1 truncate text-xs font-medium text-zinc-300">{t.name}</span>
                    {t.removable && clipsOnTrack === 0 && (
                      <Button variant="ghost" size="icon" className="h-5 w-5 text-zinc-500 hover:text-red-400" title="Remove track" onClick={() => removeTrack(t.id)}>
                        <X className="h-3 w-3" />
                      </Button>
                    )}
                    {t.type !== 'text' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className={`h-5 w-5 ${t.muted ? 'text-red-400' : 'text-zinc-500'}`}
                        title={t.muted ? 'Unmute track' : 'Mute track'}
                        onClick={() => toggleTrackMute(t.id)}
                      >
                        {t.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                      </Button>
                    )}
                    {t.type !== 'audio' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className={`h-5 w-5 ${t.hidden ? 'text-red-400' : 'text-zinc-500'}`}
                        title={t.hidden ? 'Show track' : 'Hide track'}
                        onClick={() => toggleTrackHidden(t.id)}
                      >
                        {t.hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* ruler + lanes */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* ruler */}
          <div ref={rulerRef} className="relative shrink-0 overflow-hidden border-b border-zinc-800 bg-[#161719] cursor-ew-resize"
            style={{ height: RULER_H }}
            onPointerDown={onRulerPointerDown}
            onPointerMove={onRulerPointerMove}
          >
            <div className="absolute inset-y-0" style={{ width: contentWidth }}>
              {ticks.map(({ t, major }) => (
                <div key={t} className="absolute top-0" style={{ left: t * zoom }}>
                  <div className={major ? 'h-full w-px bg-zinc-600' : 'h-2 w-px bg-zinc-700'} />
                  {major && (
                    <span className="absolute left-1 top-0.5 font-mono text-[9px] text-zinc-400">
                      {formatRuler(t)}
                    </span>
                  )}
                </div>
              ))}
            </div>
            {/* playhead grabber in the ruler — the dedicated drag target */}
            <div
              className="group absolute inset-y-0 z-30 flex cursor-ew-resize touch-none items-start justify-center"
              style={{ left: playhead * zoom - 8, width: 16 }}
              title="Drag to move the playhead"
              onPointerDown={onPlayheadHandleDown}
              onPointerMove={onPlayheadHandleMove}
            >
              <div className="flex h-[18px] w-[14px] items-center justify-center rounded-b-[3px] border border-amber-300/70 bg-amber-400 shadow-[0_1px_4px_rgba(0,0,0,0.6)] transition-transform group-hover:scale-y-105 group-active:scale-y-95">
                <div className="h-[6px] w-[2px] rounded bg-black/60" />
              </div>
            </div>
          </div>

          {/* lanes */}
          <div
            className="relative min-h-0 flex-1 bg-[#0e0e10]"
            onDragOver={onLaneDragOver}
            onDragLeave={() => setDropIndicator(null)}
            onDrop={onLaneDrop}
          >
            <div ref={lanesRef} onScroll={onLanesScroll} className="nle-scroll h-full overflow-x-auto overflow-y-auto">
              <div className="relative" style={{ width: contentWidth, height: lanesHeight }}>
                {/* empty background click → seek + deselect; drag → scrub */}
                <div
                  className="absolute inset-0"
                  onPointerDown={(e) => {
                    if (e.target === e.currentTarget) {
                      select(null);
                      try {
                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      } catch {}
                      getEngine().seek(scrubFromEvent(e.clientX));
                    }
                  }}
                  onPointerMove={(e) => {
                    if (e.buttons & 1 && e.target === e.currentTarget) getEngine().seek(scrubFromEvent(e.clientX));
                  }}
                />
                {/* grid rows */}
                {tracks.map((t) => {
                  const top = trackOffsets.get(t.id)!;
                  const h = trackHeight(t);
                  return (
                    <div
                      key={t.id}
                      className={`absolute left-0 right-0 border-b border-zinc-800/60 ${t.hidden || t.muted ? 'opacity-60' : ''}`}
                      style={{ top, height: h }}
                    />
                  );
                })}
                {/* playhead grab strip — rendered BEFORE the clips (no z-index) so
                    it sits UNDER them: clips stay fully grabbable; the strip only
                    catches the pointer in empty lane areas (ruler also scrubs) */}
                <div
                  className="absolute cursor-ew-resize touch-none"
                  style={{ left: playhead * zoom - 5, top: 0, width: 10, height: lanesHeight }}
                  title="Drag to move the playhead"
                  onPointerDown={onPlayheadHandleDown}
                  onPointerMove={onPlayheadHandleMove}
                />
                {/* clips */}
                {tracks.map((t) => {
                  const top = trackOffsets.get(t.id)!;
                  return (
                    <div key={t.id} className="absolute left-0 right-0" style={{ top, height: trackHeight(t) }}>
                      {clips
                        .filter((c) => c.trackId === t.id)
                        .map((c) => {
                          const missing =
                            !!c.assetId &&
                            !(c.kind === 'audio' ? audios.some((a) => a.id === c.assetId) : videos.some((v) => v.id === c.assetId));
                          return <ClipView key={c.id} clip={c} track={t} assetMissing={missing} onDragStart={onClipDragStart} />;
                        })}
                    </div>
                  );
                })}
                {/* drop indicator */}
                {dropIndicator && (
                  <div
                    className="pointer-events-none absolute z-10 w-0.5 bg-amber-400"
                    style={{ left: dropIndicator.left, top: trackOffsets.get(dropIndicator.trackId) ?? 0, height: TRACK_H_VISUAL }}
                  >
                    <div className="absolute -left-1 -top-1 h-2 w-2 rotate-45 bg-amber-400" />
                  </div>
                )}
                {/* snap / merge guide line */}
                {snapGuide !== null && (
                  <div
                    className="pointer-events-none absolute z-30 w-px bg-amber-300"
                    style={{ left: snapGuide * zoom, top: 0, height: lanesHeight }}
                  >
                    <div className="absolute -left-[3px] top-0 h-[7px] w-[7px] rotate-45 bg-amber-300" />
                  </div>
                )}
                {/* playhead visual line — pointer-transparent, so it never
                    steals clicks from the clips underneath */}
                <div className="pointer-events-none absolute z-[15]" style={{ left: playhead * zoom, top: 0, height: lanesHeight }}>
                  <div className="absolute left-0 top-0 h-full w-px bg-amber-400" />
                  <div className="absolute -left-[4px] top-0 h-2 w-2 rotate-45 bg-amber-400" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* add-track bar */}
      <div className="flex items-center gap-2 border-t border-zinc-800 px-2 py-1">
        <span className="text-[10px] uppercase tracking-wider text-zinc-500">Add track</span>
        <Button variant="outline" size="sm" className="h-6 border-zinc-700 px-2 text-[11px] text-zinc-300" onClick={() => addTrack('video')}>
          <Film className="mr-1 h-3 w-3" /> Video
        </Button>
        <Button variant="outline" size="sm" className="h-6 border-zinc-700 px-2 text-[11px] text-zinc-300" onClick={() => addTrack('text')}>
          <Type className="mr-1 h-3 w-3" /> Text
        </Button>
        <Button variant="outline" size="sm" className="h-6 border-zinc-700 px-2 text-[11px] text-zinc-300" onClick={() => addTrack('audio')}>
          <Music2 className="mr-1 h-3 w-3" /> Audio
        </Button>
        <div className="flex-1" />
        <span className="hidden text-[10px] text-zinc-600 lg:block">
          Space play · S split · T text · Del remove · drag clips to move · drag the grip bars at clip edges to trim · clips snap edge-to-edge · ⏪ closes gaps on a track
        </span>
      </div>
    </div>
  );
}

const IMAGE_TEXT_MAX = 600;

function formatRuler(t: number): string {
  const m = Math.floor(t / 60);
  const s = t % 60;
  if (m === 0) return s.toFixed(t % 1 === 0 ? 0 : 1) + 's';
  return `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}
