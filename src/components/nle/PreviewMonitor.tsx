'use client';
// ─────────────────────────────────────────────────────────────────────────────
// Program monitor — composited preview canvas, transport controls, and direct
// on-canvas manipulation (drag to move the selected overlay / text clip).
// ─────────────────────────────────────────────────────────────────────────────
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Scissors,
  Trash2,
  Copy,
} from 'lucide-react';
import { useNleStore, usePlayerStore, timelineDuration } from '@/lib/nle/store';
import { getEngine } from '@/lib/nle/engine';
import { formatTC } from '@/lib/nle/api';
import { Clip } from '@/lib/nle/types';

export function PreviewMonitor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const clips = useNleStore((s) => s.clips);
  const sequence = useNleStore((s) => s.sequence);
  const selection = useNleStore((s) => s.selection);
  const select = useNleStore((s) => s.select);
  const updateTransform = useNleStore((s) => s.updateTransform);
  const beginInteraction = useNleStore((s) => s.beginInteraction);
  const splitClip = useNleStore((s) => s.splitClip);
  const removeClip = useNleStore((s) => s.removeClip);
  const duplicateClip = useNleStore((s) => s.duplicateClip);

  const playing = usePlayerStore((s) => s.playing);
  const playhead = usePlayerStore((s) => s.playhead);
  const setPlayhead = usePlayerStore((s) => s.setPlayhead);

  const total = timelineDuration(clips);

  // attach the engine to the canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = getEngine();
    engine.attach(canvas);
    return () => engine.detach();
  }, []);

  // re-sync canvas size when the sequence resolution changes
  useEffect(() => {
    getEngine().resize();
  }, [sequence.width, sequence.height]);

  // ── on-canvas direct manipulation ─────────────────────────────────────────
  const dragState = useRef<
    | null
    | {
        clipId: string;
        startX: number;
        startY: number;
        origX: number;
        origY: number;
        moved: boolean;
      }
  >(null);

  const canvasPoint = useCallback((e: PointerEvent | React.PointerEvent): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    const pt = canvasPoint(e);
    if (!pt) return;
    const engine = getEngine();
    const rects = engine.getVisualRects();
    // topmost first
    for (let i = rects.length - 1; i >= 0; i--) {
      const r = rects[i];
      if (pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) {
        const clip = useNleStore.getState().clips.find((c) => c.id === r.clipId);
        if (clip) {
          select(clip.id);
          beginInteraction();
          dragState.current = {
            clipId: clip.id,
            startX: pt.x,
            startY: pt.y,
            origX: clip.transform.x,
            origY: clip.transform.y,
            moved: false,
          };
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          return;
        }
      }
    }
    // clicked empty canvas → deselect
    select(null);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragState.current;
    if (!d) return;
    const pt = canvasPoint(e);
    if (!pt) return;
    const canvas = canvasRef.current!;
    const dxPct = ((pt.x - d.startX) / canvas.width) * 100;
    const dyPct = ((pt.y - d.startY) / canvas.height) * 100;
    if (!d.moved && Math.abs(dxPct) + Math.abs(dyPct) > 0.5) d.moved = true;
    if (!d.moved) return;
    updateTransform(
      d.clipId,
      { x: Math.min(200, Math.max(-100, d.origX + dxPct)), y: Math.min(200, Math.max(-100, d.origY + dyPct)) },
      false
    );
    getEngine().invalidate();
  };

  const onPointerUp = () => {
    dragState.current = null;
  };

  const selectedClip = clips.find((c) => c.id === selection) ?? null;

  /** click handler that also releases focus, so Space (play/pause) never
   *  re-triggers a focused transport button after the global handler ran */
  const transport = (fn: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    fn();
  };

  const handleSplit = () => {
    if (selectedClip) {
      splitClip(selectedClip.id, playhead);
    } else {
      // split any clip under the playhead (topmost visual first)
      const under = clips
        .filter((c) => playhead > c.start && playhead < c.start + c.duration)
        .sort((a, b) => (b.kind === 'text' ? 1 : 0) - (a.kind === 'text' ? 1 : 0));
      if (under[0]) splitClip(under[0].id, playhead);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#0d0d0f]">
      {/* monitor */}
      <div ref={wrapperRef} className="flex flex-1 items-center justify-center overflow-hidden p-3 min-h-0">
        <div className="relative" style={{ aspectRatio: `${sequence.width} / ${sequence.height}`, maxHeight: '100%', maxWidth: '100%', height: '100%' }}>
          <canvas
            id="nle-preview-canvas"
            ref={canvasRef}
            className="h-full w-full rounded-sm bg-black shadow-2xl ring-1 ring-zinc-800"
            style={{ touchAction: 'none', cursor: selectedClip ? 'move' : 'default' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
          <SelectionOverlay selectedClip={selectedClip} />
        </div>
      </div>
      {/* transport */}
      <div className="flex items-center gap-1 border-t border-zinc-800 bg-[#131315] px-3 py-1.5">
        <Button variant="ghost" size="icon" className="h-8 w-8 text-zinc-300" title="Go to start (Home)" onClick={transport(() => { getEngine().seek(0); })}>
          <SkipBack className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" className="h-8 w-8 text-zinc-300" title="Step back 1 frame (←)" onClick={transport(() => { getEngine().seek(Math.max(0, playhead - 1 / sequence.fps)); })}>
          <StepBack className="h-4 w-4" />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          className="h-9 w-9 rounded-full bg-amber-500 text-black hover:bg-amber-400"
          title="Play / Pause (Space)"
          onClick={transport(() => getEngine().toggle())}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
        </Button>
        <Button variant="ghost" size="icon" className="h-8 w-8 text-zinc-300" title="Step forward 1 frame (→)" onClick={transport(() => { getEngine().seek(playhead + 1 / sequence.fps); })}>
          <StepForward className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" className="h-8 w-8 text-zinc-300" title="Go to end (End)" onClick={transport(() => { getEngine().seek(total); })}>
          <SkipForward className="h-4 w-4" />
        </Button>

        <div className="mx-3 font-mono text-sm tabular-nums">
          <span className="text-amber-400">{formatTC(playhead, sequence.fps)}</span>
          <span className="text-zinc-600"> / </span>
          <span className="text-zinc-400">{formatTC(total, sequence.fps)}</span>
        </div>

        <div className="flex-1" />

        <span className="mr-1 hidden text-[11px] text-zinc-500 sm:block">
          {sequence.width}×{sequence.height} · {sequence.fps}fps
        </span>
        <Button variant="ghost" size="icon" className="h-8 w-8 text-zinc-300" title="Split at playhead (S)" onClick={handleSplit}>
          <Scissors className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-zinc-300"
          title="Duplicate clip (Ctrl+D)"
          disabled={!selectedClip}
          onClick={() => selectedClip && duplicateClip(selectedClip.id)}
        >
          <Copy className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-zinc-300 hover:text-red-400"
          title="Delete clip (Del)"
          disabled={!selectedClip}
          onClick={() => selectedClip && removeClip(selectedClip.id)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

/** amber selection outline + on-canvas transform handles (move by dragging the
 *  clip body on the canvas; resize via corner/edge handles; rotate via the
 *  lollipop above the top edge) */
type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rot';

const HANDLE_POS: Record<Exclude<HandleId, 'rot'>, string> = {
  nw: 'left-0 top-0 -translate-x-1/2 -translate-y-1/2',
  n: 'left-1/2 top-0 -translate-x-1/2 -translate-y-1/2',
  ne: 'right-0 top-0 translate-x-1/2 -translate-y-1/2',
  e: 'right-0 top-1/2 translate-x-1/2 -translate-y-1/2',
  se: 'right-0 bottom-0 translate-x-1/2 translate-y-1/2',
  s: 'left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2',
  sw: 'left-0 bottom-0 -translate-x-1/2 translate-y-1/2',
  w: 'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2',
};

const HANDLE_CURSOR: Record<HandleId, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  rot: 'grab',
};

/** local-space anchor (the point that stays fixed) while dragging a handle —
 *  always the OPPOSITE corner/edge of the one being dragged */
const HANDLE_ANCHOR: Record<Exclude<HandleId, 'rot'>, { x: number; y: number }> = {
  nw: { x: 1, y: 1 },
  n: { x: 0, y: 1 },
  ne: { x: -1, y: 1 },
  e: { x: -1, y: 0 },
  se: { x: -1, y: -1 },
  s: { x: 0, y: -1 },
  sw: { x: 1, y: -1 },
  w: { x: 1, y: 0 },
};

interface OverlayDrag {
  id: HandleId;
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  rad: number;
  q0x: number;
  q0y: number;
  origScale: number;
  origSize: number; // text size (% of height) — 0 for media clips
  origRot: number;
  isText: boolean;
}

function SelectionOverlay({ selectedClip }: { selectedClip: Clip | null }) {
  const playhead = usePlayerStore((s) => s.playhead);
  const beginInteraction = useNleStore((s) => s.beginInteraction);
  const updateTransform = useNleStore((s) => s.updateTransform);
  const updateText = useNleStore((s) => s.updateText);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const [box, setBox] = useState<{ cx: number; cy: number; w: number; h: number; rot: number } | null>(null);
  const drag = useRef<OverlayDrag | null>(null);

  useEffect(() => {
    if (!canvasElRef.current) {
      canvasElRef.current = document.getElementById('nle-preview-canvas') as HTMLCanvasElement | null;
    }
  }, [selectedClip, playhead, box]);

  // track the selected clip's visual box (display px, rotates with the clip)
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (!selectedClip) {
        setBox(null);
        return;
      }
      const canvas = canvasElRef.current ?? (document.getElementById('nle-preview-canvas') as HTMLCanvasElement | null);
      if (!canvas) return;
      const b = getEngine().getVisualBox(selectedClip.id);
      if (!b) {
        setBox(null);
        return;
      }
      const disp = canvas.getBoundingClientRect();
      const sx = disp.width / canvas.width;
      const sy = disp.height / canvas.height;
      setBox({ cx: b.cx * sx, cy: b.cy * sy, w: b.w * sx, h: b.h * sy, rot: b.rot });
    });
    return () => cancelAnimationFrame(id);
  }, [selectedClip, playhead]);

  /** client coords → canvas internal px */
  const toCanvas = (e: React.PointerEvent): { x: number; y: number } | null => {
    const canvas = canvasElRef.current ?? (document.getElementById('nle-preview-canvas') as HTMLCanvasElement | null);
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * canvas.width,
      y: ((e.clientY - r.top) / r.height) * canvas.height,
    };
  };

  const onHandleDown = (e: React.PointerEvent, id: HandleId) => {
    if (!selectedClip) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
    const b = getEngine().getVisualBox(selectedClip.id);
    const p = toCanvas(e);
    if (!b || !p) return;
    const rad = (b.rot * Math.PI) / 180;
    // pointer in the clip's local (unrotated) frame
    const dx = p.x - b.cx;
    const dy = p.y - b.cy;
    drag.current = {
      id,
      cx: b.cx,
      cy: b.cy,
      hw: b.w / 2,
      hh: b.h / 2,
      rad,
      q0x: dx * Math.cos(-rad) - dy * Math.sin(-rad),
      q0y: dx * Math.sin(-rad) + dy * Math.cos(-rad),
      origScale: selectedClip.transform.scale,
      origSize: selectedClip.text?.size ?? 0,
      origRot: selectedClip.transform.rotation,
      isText: selectedClip.kind === 'text',
    };
    beginInteraction();
  };

  const onHandleMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !selectedClip) return;
    const p = toCanvas(e);
    const canvas = canvasElRef.current;
    if (!p || !canvas) return;
    const cos = Math.cos(d.rad);
    const sin = Math.sin(d.rad);

    if (d.id === 'rot') {
      const a0 = Math.atan2(d.q0y, d.q0x);
      const a1 = Math.atan2(p.y - d.cy, p.x - d.cx);
      let deg = d.origRot + ((a1 - a0) * 180) / Math.PI;
      if (deg > 180) deg -= 360;
      if (deg < -180) deg += 360;
      for (const snap of [-180, -135, -90, -45, 0, 45, 90, 135, 180]) {
        if (Math.abs(deg - snap) < 4) deg = snap;
      }
      updateTransform(selectedClip.id, { rotation: deg }, false);
      getEngine().invalidate();
      return;
    }

    // pointer in local frame
    const rdx = p.x - d.cx;
    const rdy = p.y - d.cy;
    const qx = rdx * Math.cos(-d.rad) - rdy * Math.sin(-d.rad);
    const qy = rdx * Math.sin(-d.rad) + rdy * Math.cos(-d.rad);

    // anchor (fixed point) in local px
    const unit = HANDLE_ANCHOR[d.id];
    const ax = unit.x * d.hw;
    const ay = unit.y * d.hh;

    // uniform scale ratio about the anchor
    let ratio: number;
    if (d.id === 'n' || d.id === 's') {
      const d0 = d.q0y - ay;
      ratio = d0 === 0 ? 1 : (qy - ay) / d0;
    } else if (d.id === 'e' || d.id === 'w') {
      const d0 = d.q0x - ax;
      ratio = d0 === 0 ? 1 : (qx - ax) / d0;
    } else {
      const d0 = Math.hypot(d.q0x - ax, d.q0y - ay);
      ratio = d0 < 1 ? 1 : Math.hypot(qx - ax, qy - ay) / d0;
    }

    // clamp so the resulting size stays in range (and never flips through 0)
    const minR = d.isText ? 1 / Math.max(0.5, d.origSize) : 0.05 / d.origScale;
    const maxR = d.isText ? 25 / Math.max(0.5, d.origSize) : 4 / d.origScale;
    ratio = Math.min(maxR, Math.max(minR, ratio));

    // new center: scaling about the anchor moves the center in local space
    const lx = ax * (1 - ratio);
    const ly = ay * (1 - ratio);
    const ncx = d.cx + lx * cos - ly * sin;
    const ncy = d.cy + lx * sin + ly * cos;

    if (d.isText) {
      updateText(selectedClip.id, { size: Math.min(25, Math.max(1, d.origSize * ratio)) }, false);
      updateTransform(selectedClip.id, { x: (ncx / canvas.width) * 100, y: (ncy / canvas.height) * 100 }, false);
    } else {
      updateTransform(
        selectedClip.id,
        {
          x: (ncx / canvas.width) * 100,
          y: (ncy / canvas.height) * 100,
          scale: Math.min(4, Math.max(0.05, d.origScale * ratio)),
        },
        false
      );
    }
    getEngine().invalidate();
  };

  const onHandleUp = () => {
    drag.current = null;
  };

  if (!selectedClip || !box) return null;

  return (
    <div
      className="pointer-events-none absolute z-10"
      style={{
        left: box.cx,
        top: box.cy,
        width: Math.max(box.w, 2),
        height: Math.max(box.h, 2),
        transform: `translate(-50%, -50%) rotate(${box.rot}deg)`,
      }}
    >
      <div className="absolute inset-0 border-2 border-amber-400/90" style={{ boxShadow: '0 0 0 1px rgba(0,0,0,0.5)' }} />

      {/* corner + edge resize handles */}
      {(Object.keys(HANDLE_POS) as Exclude<HandleId, 'rot'>[]).map((id) => (
        <div
          key={id}
          className={`pointer-events-auto absolute h-3 w-3 cursor-pointer touch-none rounded-sm border border-black/60 bg-amber-400 shadow ${HANDLE_POS[id]}`}
          style={{ cursor: HANDLE_CURSOR[id] }}
          title={`Resize (${id.toUpperCase()})`}
          onPointerDown={(e) => onHandleDown(e, id)}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
        />
      ))}

      {/* rotation handle */}
      <div className="absolute left-1/2 -translate-x-1/2" style={{ top: -30 }}>
        <div className="mx-auto h-[22px] w-px bg-amber-400/80" />
        <div
          className="pointer-events-auto mx-auto h-3.5 w-3.5 cursor-pointer touch-none rounded-full border-2 border-amber-400 bg-zinc-900 shadow hover:bg-amber-400"
          title="Rotate"
          onPointerDown={(e) => onHandleDown(e, 'rot')}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
        />
      </div>
    </div>
  );
}
