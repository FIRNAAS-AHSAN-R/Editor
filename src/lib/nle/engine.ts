'use client';
// ─────────────────────────────────────────────────────────────────────────────
// NLE playback engine.
//  • master clock (performance.now based) driving hidden <video>/<audio> pools
//  • canvas compositing of all visual tracks every frame (V1 → V2 → text)
//  • Web Audio graph per audible clip: element → gain → panner → master
// The engine reads store state imperatively (getState) inside its rAF loop —
// no React re-renders happen at 60fps.
// ─────────────────────────────────────────────────────────────────────────────
import { useNleStore, usePlayerStore } from './store';
import { Clip, clipEnd, cropOf, hasCrop, cropSourceRect, croppedSize } from './types';
import { mediaFileUrl, audioFileUrl } from './api';
import { drawTextClip, textFadeAlpha, measureTextBlock } from './textRender';

interface AudioNode {
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  panner: StereoPannerNode;
}

export interface VisualRect {
  clipId: string;
  /** axis-aligned bounding rect in canvas pixel coords */
  x: number;
  y: number;
  w: number;
  h: number;
}


/** pause() is void in the spec (only play() returns a Promise) — call safely */
function safePause(el: HTMLMediaElement) {
  try {
    el.pause();
  } catch {}
}

const SEEK_HARD = 0.18; // s of drift before a hard re-seek
const SEEK_SOFT = 0.045; // s of drift before playbackRate correction
const MAX_CANVAS_LONG_EDGE = 1080; // preview render cap for performance

export class NleEngine {
  private canvas: HTMLCanvasElement | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private raf = 0;
  private lastTs = 0;
  private time = 0;
  private playing = false;
  private dirty = true;

  private videoEls = new Map<string, HTMLVideoElement>();
  private audioEls = new Map<string, HTMLAudioElement>();
  private imageEls = new Map<string, HTMLImageElement>();
  /** last successfully shown frame per video clip (blank-free resume/seek) */
  private lastFrames = new Map<string, HTMLCanvasElement>();
  private lastCaptureTs = new Map<string, number>();

  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private nodes = new Map<string, AudioNode>();
  private connectedEls = new WeakSet<HTMLMediaElement>();

  private unsubscribe: (() => void) | null = null;
  private previewScale = 1;

  // ── lifecycle ─────────────────────────────────────────────────────────────

  attach(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx2d = canvas.getContext('2d', { alpha: false });
    this.unsubscribe = useNleStore.subscribe(() => {
      this.dirty = true;
    });
    this.startLoop();
    this.resize();
    this.syncMedia(true);
    this.draw();
  }

  detach() {
    cancelAnimationFrame(this.raf);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.pauseAll();
    this.videoEls.clear();
    this.audioEls.clear();
    this.imageEls.clear();
    this.lastFrames.clear();
    this.lastCaptureTs.clear();
    this.canvas = null;
    this.ctx2d = null;
  }

  invalidate() {
    this.dirty = true;
  }

  resize() {
    if (!this.canvas) return;
    const { sequence } = useNleStore.getState();
    const long = Math.max(sequence.width, sequence.height);
    this.previewScale = Math.min(1, MAX_CANVAS_LONG_EDGE / long);
    this.canvas.width = Math.round(sequence.width * this.previewScale);
    this.canvas.height = Math.round(sequence.height * this.previewScale);
    this.dirty = true;
  }

  // ── transport ─────────────────────────────────────────────────────────────

  get currentTime() {
    return this.time;
  }

  play() {
    const { clips } = useNleStore.getState();
    const total = clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
    if (this.time >= total - 0.05) this.time = 0;
    this.ensureAudioGraph();
    this.audioCtx?.resume().catch(() => {});
    this.playing = true;
    this.lastTs = performance.now();
    usePlayerStore.getState().setPlaying(true);
  }

  pause() {
    this.playing = false;
    usePlayerStore.getState().setPlaying(false);
    this.pauseAll();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t: number) {
    this.time = Math.max(0, t);
    usePlayerStore.getState().setPlayhead(this.time);
    this.dirty = true;
    this.syncMedia(false, true);
    this.draw();
  }

  // ── main loop ─────────────────────────────────────────────────────────────

  private startLoop() {
    const tick = (ts: number) => {
      this.raf = requestAnimationFrame(tick);
      const dt = Math.min(0.25, (ts - this.lastTs) / 1000);
      this.lastTs = ts;

      if (this.playing) {
        this.time += dt;
        const { clips } = useNleStore.getState();
        const total = clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
        if (this.time >= total) {
          this.time = total;
          this.pause();
        }
        usePlayerStore.getState().setPlayhead(this.time);
        this.dirty = true;
      }

      if (this.playing || this.dirty) {
        this.syncMedia(this.playing);
        this.updateAudio();
        this.draw();
        this.dirty = false;
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  private pauseAll() {
    for (const v of this.videoEls.values()) safePause(v);
    for (const a of this.audioEls.values()) safePause(a);
  }

  // ── media pools ───────────────────────────────────────────────────────────

  /** reconcile hidden media elements with the current timeline */
  private syncMedia(playing: boolean, hardSeek = false) {
    const { clips } = useNleStore.getState();
    const liveIds = new Set<string>();

    for (const clip of clips) {
      if (clip.kind === 'video') {
        liveIds.add(clip.id);
        this.syncVideoEl(clip, playing, hardSeek);
      } else if (clip.kind === 'audio') {
        liveIds.add(clip.id);
        this.syncAudioEl(clip, playing, hardSeek);
      } else if (clip.kind === 'image' && clip.assetId) {
        liveIds.add(clip.id);
        if (!this.imageEls.has(clip.id)) {
          const img = new Image();
          img.src = mediaFileUrl(clip.assetId);
          img.onload = () => this.invalidate();
          this.imageEls.set(clip.id, img);
        }
      }
    }

    // dispose elements of removed clips
    for (const [id, el] of this.videoEls) {
      if (!liveIds.has(id)) {
        safePause(el);
        this.videoEls.delete(id);
        this.nodes.delete(id);
        this.lastFrames.delete(id);
        this.lastCaptureTs.delete(id);
      }
    }
    for (const [id, el] of this.audioEls) {
      if (!liveIds.has(id)) {
        safePause(el);
        this.audioEls.delete(id);
        this.nodes.delete(id);
      }
    }
    for (const id of this.imageEls.keys()) {
      if (!liveIds.has(id)) this.imageEls.delete(id);
    }
  }

  private elSrc(clip: Clip): string | null {
    if (!clip.assetId) return null;
    return clip.kind === 'audio' ? audioFileUrl(clip.assetId) : mediaFileUrl(clip.assetId);
  }

  private syncVideoEl(clip: Clip, playing: boolean, hardSeek: boolean) {
    let el = this.videoEls.get(clip.id);
    const src = this.elSrc(clip);
    if (!src) return;
    if (!el) {
      el = document.createElement('video');
      el.src = src;
      el.preload = 'auto';
      el.playsInline = true;
      el.crossOrigin = 'anonymous';
      el.muted = false; // audio flows through the WebAudio graph
      el.addEventListener('loadeddata', () => this.invalidate(), { once: true });
      el.addEventListener('seeked', () => this.invalidate());
      el.load();
      this.videoEls.set(clip.id, el);
    }
    this.syncMediaClock(el, clip, playing, hardSeek);
  }

  private syncAudioEl(clip: Clip, playing: boolean, hardSeek: boolean) {
    let el = this.audioEls.get(clip.id);
    const src = this.elSrc(clip);
    if (!src) return;
    if (!el) {
      el = document.createElement('audio');
      el.src = src;
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.load();
      this.audioEls.set(clip.id, el);
    }
    this.syncMediaClock(el, clip, playing, hardSeek);
  }

  /** slave a media element to the master clock while its clip is on screen */
  private syncMediaClock(el: HTMLMediaElement, clip: Clip, playing: boolean, hardSeek: boolean) {
    const active = this.time >= clip.start && this.time < clipEnd(clip);
    if (!active) {
      if (!el.paused) safePause(el);
      return;
    }
    const target = clip.in + (this.time - clip.start);
    const dur = isFinite(el.duration) ? el.duration : Infinity;
    const clamped = Math.max(0, Math.min(target, dur - 0.01));

    if (playing && el.paused) {
      // resume: only hard re-seek when meaningfully off — seeking drops
      // readyState and blanks the preview for a moment. A tiny drift is
      // corrected by playbackRate within a few frames instead.
      const drift = el.currentTime - clamped;
      if (hardSeek || Math.abs(drift) > 0.12) {
        try {
          el.currentTime = clamped;
        } catch {}
      }
      const pr = el.play(); if (pr) pr.catch(() => {});
      return;
    }
    if (!playing) {
      if (!el.paused) safePause(el);
      const drift = el.currentTime - clamped;
      if (hardSeek || Math.abs(drift) > 0.06) {
        try {
          el.currentTime = clamped;
        } catch {}
      }
      return;
    }
    // playing & element playing → drift correction
    const drift = el.currentTime - clamped;
    if (Math.abs(drift) > SEEK_HARD || hardSeek) {
      try {
        el.currentTime = clamped;
      } catch {}
      el.playbackRate = 1;
    } else if (Math.abs(drift) > SEEK_SOFT) {
      el.playbackRate = Math.min(1.1, Math.max(0.9, 1 - drift * 0.8));
    } else {
      el.playbackRate = 1;
    }
  }

  // ── audio graph ───────────────────────────────────────────────────────────

  private ensureAudioGraph() {
    if (this.audioCtx) return;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.audioCtx = new AC();
      this.masterGain = this.audioCtx.createGain();
      this.masterGain.connect(this.audioCtx.destination);
    } catch {
      this.audioCtx = null;
    }
  }

  private connectElement(id: string, el: HTMLMediaElement) {
    if (!this.audioCtx || !this.masterGain || this.connectedEls.has(el)) return;
    try {
      const source = this.audioCtx.createMediaElementSource(el);
      const gain = this.audioCtx.createGain();
      const panner = this.audioCtx.createStereoPanner();
      source.connect(gain).connect(panner).connect(this.masterGain);
      this.nodes.set(id, { source, gain, panner });
      this.connectedEls.add(el);
    } catch {
      // element already connected or unsupported — ignore
    }
  }

  private updateAudio() {
    const { clips, tracks } = useNleStore.getState();
    const trackMuted = new Map(tracks.map((t) => [t.id, t.muted]));

    const apply = (clip: Clip, el: HTMLMediaElement) => {
      this.connectElement(clip.id, el);
      const node = this.nodes.get(clip.id);
      const active = this.time >= clip.start && this.time < clipEnd(clip);
      const muted = clip.audio.muted || trackMuted.get(clip.trackId) === true;
      const vol = active && !muted ? clip.audio.volume * fadeMultiplier(clip, this.time) : 0;
      if (node) {
        node.gain.gain.value = vol;
        node.panner.pan.value = Math.min(1, Math.max(-1, clip.audio.pan));
      } else {
        // fallback when WebAudio is unavailable
        el.volume = Math.min(1, Math.max(0, vol));
      }
    };

    for (const clip of clips) {
      if (clip.kind === 'audio') {
        const el = this.audioEls.get(clip.id);
        if (el) apply(clip, el);
      } else if (clip.kind === 'video') {
        const el = this.videoEls.get(clip.id);
        const asset = useNleStore.getState().videos.find((v) => v.id === clip.assetId);
        if (el && asset?.hasAudio) apply(clip, el);
      }
    }
  }

  // ── compositing ───────────────────────────────────────────────────────────

  /** visual clips in draw order: video tracks bottom→top, then text on top */
  private visualClipsOrdered(): { clip: Clip; z: number }[] {
    const { clips, tracks } = useNleStore.getState();
    const trackIdx = new Map(tracks.map((t, i) => [t.id, i]));
    const visible = clips.filter((c) => {
      const t = tracks.find((tr) => tr.id === c.trackId);
      return t && !t.hidden && (c.kind === 'video' || c.kind === 'image' || c.kind === 'text');
    });
    const typeOrder = (c: Clip) => (c.kind === 'text' ? 1 : 0);
    const sorted = visible
      .map((c) => ({ clip: c, z: typeOrder(c) * 1000 + (1000 - (trackIdx.get(c.trackId) ?? 0)) }))
      .sort((a, b) => a.z - b.z || a.clip.start - b.clip.start || (a.clip.id < b.clip.id ? -1 : 1));
    return sorted;
  }

  /** compute the drawn rect (canvas px, pre-rotation center + size) for a media clip */
  mediaRect(clip: Clip, el: { videoWidth?: number; naturalWidth?: number; width?: number; videoHeight?: number; naturalHeight?: number; height?: number }): { cx: number; cy: number; dw: number; dh: number } | null {
    const { sequence } = useNleStore.getState();
    const W = sequence.width * this.previewScale;
    const H = sequence.height * this.previewScale;
    const srcW = (el.videoWidth || el.naturalWidth || el.width || 0) as number;
    const srcH = (el.videoHeight || el.naturalHeight || el.height || 0) as number;
    if (!srcW || !srcH) return null;
    // crop shrinks the effective source before fitting
    const cr = cropOf(clip.transform);
    const eff = croppedSize(cr, srcW, srcH);
    const base = clip.fit === 'contain' || clip.fit === 'blur' ? Math.min(W / eff.w, H / eff.h) : Math.max(W / eff.w, H / eff.h);
    const dw = eff.w * base * clip.transform.scale;
    const dh = eff.h * base * clip.transform.scale;
    return {
      cx: (clip.transform.x / 100) * W,
      cy: (clip.transform.y / 100) * H,
      dw,
      dh,
    };
  }

  /** bounding boxes of visible visual clips at the current time (for hit-testing) */
  getVisualRects(): VisualRect[] {
    const out: VisualRect[] = [];
    if (!this.canvas) return out;
    for (const { clip } of this.visualClipsOrdered()) {
      if (this.time < clip.start || this.time >= clipEnd(clip)) continue;
      if (clip.kind === 'text') {
        const r = measureTextBlock(this.ctx2d, clip, this.canvas.width, this.canvas.height);
        if (r) out.push({ clipId: clip.id, x: r.x, y: r.y, w: r.w, h: r.h });
        continue;
      }
      const el =
        clip.kind === 'video' ? this.videoEls.get(clip.id) : this.imageEls.get(clip.id);
      if (!el) continue;
      const rect = this.mediaRect(clip, el as HTMLVideoElement);
      if (!rect) continue;
      // account for rotation with an AABB
      const rad = (clip.transform.rotation * Math.PI) / 180;
      const cos = Math.abs(Math.cos(rad));
      const sin = Math.abs(Math.sin(rad));
      const w = rect.dw * cos + rect.dh * sin;
      const h = rect.dw * sin + rect.dh * cos;
      out.push({ clipId: clip.id, x: rect.cx - w / 2, y: rect.cy - h / 2, w, h });
    }
    return out;
  }

  /** Raw visual box of one clip: unrotated size + center + rotation, in canvas
   *  px. Unlike getVisualRects (an AABB), this is what the on-canvas transform
   *  handles need (the box rotates with the clip). */
  getVisualBox(clipId: string): { clipId: string; cx: number; cy: number; w: number; h: number; rot: number } | null {
    if (!this.canvas) return null;
    const clip = useNleStore.getState().clips.find((c) => c.id === clipId);
    if (!clip) return null;
    if (this.time < clip.start || this.time >= clipEnd(clip)) return null;
    const rot = clip.transform.rotation;

    if (clip.kind === 'text') {
      const r = measureTextBlock(this.ctx2d, clip, this.canvas.width, this.canvas.height);
      if (!r) return null;
      let cx = r.x + r.w / 2;
      let cy = r.y + r.h / 2;
      if (rot) {
        // the text block rotates around its anchor point, not its center
        const ax = (clip.transform.x / 100) * this.canvas.width;
        const ay = (clip.transform.y / 100) * this.canvas.height;
        const rad = (rot * Math.PI) / 180;
        const dx = cx - ax;
        const dy = cy - ay;
        cx = ax + dx * Math.cos(rad) - dy * Math.sin(rad);
        cy = ay + dx * Math.sin(rad) + dy * Math.cos(rad);
      }
      return { clipId, cx, cy, w: r.w, h: r.h, rot };
    }

    const el = clip.kind === 'video' ? this.videoEls.get(clip.id) : this.imageEls.get(clip.id);
    if (!el) return null;
    const rect = this.mediaRect(clip, el as HTMLVideoElement);
    if (!rect) return null;
    return { clipId, cx: rect.cx, cy: rect.cy, w: rect.dw, h: rect.dh, rot };
  }

  private draw() {
    const ctx = this.ctx2d;
    const canvas = this.canvas;
    if (!ctx || !canvas) return;
    const { sequence } = useNleStore.getState();
    const W = canvas.width;
    const H = canvas.height;

    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    const ordered = this.visualClipsOrdered();
    for (const { clip } of ordered) {
      if (this.time < clip.start || this.time >= clipEnd(clip)) continue;

      if (clip.kind === 'text') {
        drawTextClip(ctx, clip, W, H, this.time);
        continue;
      }

      const el = clip.kind === 'video' ? this.videoEls.get(clip.id) : this.imageEls.get(clip.id);
      if (!el) continue;
      const vid = el as HTMLVideoElement;
      const img = el as unknown as HTMLImageElement;
      const isVid = clip.kind === 'video';
      const srcW = vid.videoWidth || img.naturalWidth || 0;
      const srcH = vid.videoHeight || img.naturalHeight || 0;
      const ready = isVid ? vid.readyState >= 2 : img.complete && img.naturalWidth > 0;
      const rect = this.mediaRect(clip, el as HTMLVideoElement);
      if (!rect) continue;
      if (!ready && !isVid) continue; // images: nothing to fall back to yet

      ctx.save();
      ctx.globalAlpha = clamp01(clip.transform.opacity);

      if (clip.fit === 'blur' && isVid) {
        // blurred cover backdrop (drawn uncropped — decorative)
        const cover = Math.max(W / vid.videoWidth, H / vid.videoHeight) * 1.08; // slight over-scale to hide edge blur artifacts
        const bw = vid.videoWidth * cover;
        const bh = vid.videoHeight * cover;
        ctx.filter = `blur(${Math.max(6, W * 0.025)}px)`;
        ctx.drawImage(vid, W / 2 - bw / 2, H / 2 - bh / 2, bw, bh);
        ctx.filter = 'none';
      }

      ctx.translate(rect.cx, rect.cy);
      if (clip.transform.rotation) ctx.rotate((clip.transform.rotation * Math.PI) / 180);

      const cr = cropOf(clip.transform);
      const cropped = hasCrop(cr);
      const src = cropped ? cropSourceRect(cr, srcW, srcH) : null;

      if (ready) {
        if (src) {
          ctx.drawImage(vid, src.sx, src.sy, src.sw, src.sh, -rect.dw / 2, -rect.dh / 2, rect.dw, rect.dh);
        } else {
          ctx.drawImage(vid, -rect.dw / 2, -rect.dh / 2, rect.dw, rect.dh);
        }
        if (isVid) this.captureFrame(clip.id, vid, src, rect.dw, rect.dh);
      } else {
        // video not ready (seeking/buffering) — keep showing its last frame
        // instead of blanking the canvas
        const snap = this.lastFrames.get(clip.id);
        if (snap) ctx.drawImage(snap, -rect.dw / 2, -rect.dh / 2, rect.dw, rect.dh);
      }
      ctx.restore();
    }
  }

  /** stash the current frame of a video clip so it can be shown while the
   *  element is re-seeking / buffering (throttled while playing). */
  private captureFrame(
    clipId: string,
    media: HTMLVideoElement,
    src: { sx: number; sy: number; sw: number; sh: number } | null,
    dw: number,
    dh: number
  ) {
    try {
      const now = performance.now();
      if (this.playing && now - (this.lastCaptureTs.get(clipId) ?? 0) < 250) return;
      this.lastCaptureTs.set(clipId, now);
      const w = Math.max(2, Math.round(dw));
      const h = Math.max(2, Math.round(dh));
      let snap = this.lastFrames.get(clipId);
      if (!snap) {
        snap = document.createElement('canvas');
        this.lastFrames.set(clipId, snap);
      }
      if (snap.width !== w || snap.height !== h) {
        snap.width = w;
        snap.height = h;
      }
      const sctx = snap.getContext('2d');
      if (!sctx) return;
      sctx.fillStyle = '#000';
      sctx.fillRect(0, 0, w, h);
      if (src) sctx.drawImage(media, src.sx, src.sy, src.sw, src.sh, 0, 0, w, h);
      else sctx.drawImage(media, 0, 0, w, h);
    } catch {
      // best-effort only
    }
  }
}

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}

export function fadeMultiplier(clip: Clip, time: number): number {
  const local = time - clip.start;
  let m = 1;
  if (clip.audio.fadeIn > 0 && local < clip.audio.fadeIn) m *= Math.max(0, local / clip.audio.fadeIn);
  const toEnd = clip.duration - local;
  if (clip.audio.fadeOut > 0 && toEnd < clip.audio.fadeOut) m *= Math.max(0, toEnd / clip.audio.fadeOut);
  return m;
}

/** singleton — one engine per app */
let engineInstance: NleEngine | null = null;
export function getEngine(): NleEngine {
  if (!engineInstance) engineInstance = new NleEngine();
  return engineInstance;
}
