'use client';
// ─────────────────────────────────────────────────────────────────────────────
// Canvas text rendering for text clips.
// Layout semantics mirror the ASS subtitle export 1:1:
//   • anchor point = (x%, y%) of the frame; align picks which edge of the text
//     block sits on the anchor (left/center/right), block vertically centered
//   • stroke width extends OUTWARD like libass (canvas lineWidth = 2×width)
//   • shadow = solid offset shadow (no blur) like ASS \shad
//   • background box = padded rectangle behind the whole block (BorderStyle=3)
// All px values are authored at a 1080p reference height and scale with the
// actual render resolution.
// ─────────────────────────────────────────────────────────────────────────────
import { Clip } from './types';

export const REF_HEIGHT = 1080;

function hexToRgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(255,255,255,${alpha})`;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

export interface TextBlockLayout {
  lines: string[];
  lineHeight: number;
  fontPx: number;
  padPx: number;
  /** block size in canvas px */
  bw: number;
  bh: number;
  /** anchor → block top-left */
  x0: number;
  y0: number;
}

/** Compute the text block layout at a given canvas size. */
export function layoutTextBlock(
  ctx: CanvasRenderingContext2D | null,
  clip: Clip,
  W: number,
  H: number
): TextBlockLayout | null {
  const t = clip.text;
  if (!t || !t.content.trim()) return null;
  const k = H / REF_HEIGHT; // scale from 1080p reference
  const fontPx = (t.size / 100) * H;
  const padPx = t.boxPadding * k;
  const strokePx = t.strokeWidth * k;
  const lsPx = t.letterSpacing * k;

  const rawLines = t.content.split('\n');
  const lines = t.uppercase ? rawLines.map((l) => l.toUpperCase()) : rawLines;

  const font = `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : '400 '}${fontPx}px "${t.fontFamily}", "Liberation Sans", sans-serif`;
  if (ctx) {
    ctx.font = font;
    try {
      (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${lsPx}px`;
    } catch {}
  }

  let maxW = 0;
  if (ctx) {
    for (const line of lines) maxW = Math.max(maxW, ctx.measureText(line || ' ').width);
  } else {
    // rough estimate when no ctx (≈0.55 em average advance)
    maxW = Math.max(...lines.map((l) => l.length)) * fontPx * 0.55;
  }

  const lineHeight = fontPx * 1.18;
  const bw = maxW + (t.boxEnabled ? padPx * 2 : 0) + strokePx;
  const bh = lines.length * lineHeight + (t.boxEnabled ? padPx * 2 : 0);

  const ax = (clip.transform.x / 100) * W;
  const ay = (clip.transform.y / 100) * H;
  let x0: number;
  if (t.align === 'left') x0 = ax - (t.boxEnabled ? padPx : 0);
  else if (t.align === 'right') x0 = ax - bw + (t.boxEnabled ? padPx : 0);
  else x0 = ax - bw / 2;
  const y0 = ay - bh / 2;

  return { lines, lineHeight, fontPx, padPx, bw, bh, x0, y0 };
}

/** text opacity at time t (clip opacity × fade in/out) */
export function textFadeAlpha(clip: Clip, time: number): number {
  const t = clip.text;
  if (!t) return 0;
  let a = clip.transform.opacity;
  const local = time - clip.start;
  if (t.fadeIn > 0 && local < t.fadeIn) a *= Math.max(0, local / t.fadeIn);
  const toEnd = clip.duration - local;
  if (t.fadeOut > 0 && toEnd < t.fadeOut) a *= Math.max(0, toEnd / t.fadeOut);
  return Math.min(1, Math.max(0, a));
}

/** measure the on-canvas bounding box (for hit-testing / selection outline) */
export function measureTextBlock(
  ctx: CanvasRenderingContext2D | null,
  clip: Clip,
  W: number,
  H: number
): { x: number; y: number; w: number; h: number } | null {
  const L = layoutTextBlock(ctx, clip, W, H);
  if (!L) return null;
  return { x: L.x0, y: L.y0, w: L.bw, h: L.bh };
}

export function drawTextClip(ctx: CanvasRenderingContext2D, clip: Clip, W: number, H: number, time: number) {
  const t = clip.text;
  if (!t) return;
  const alpha = textFadeAlpha(clip, time);
  if (alpha <= 0.001) return;
  const L = layoutTextBlock(ctx, clip, W, H);
  if (!L) return;
  const k = H / REF_HEIGHT;

  ctx.save();
  ctx.globalAlpha = alpha;

  // rotate the whole block around the anchor
  const ax = (clip.transform.x / 100) * W;
  const ay = (clip.transform.y / 100) * H;
  if (clip.transform.rotation) {
    ctx.translate(ax, ay);
    ctx.rotate((clip.transform.rotation * Math.PI) / 180);
    ctx.translate(-ax, -ay);
  }

  // background box
  if (t.boxEnabled) {
    ctx.fillStyle = hexToRgba(t.boxColor, t.boxOpacity);
    ctx.fillRect(L.x0, L.y0, L.bw, L.bh);
  }

  ctx.font = `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : '400 '}${L.fontPx}px "${t.fontFamily}", "Liberation Sans", sans-serif`;
  try {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${t.letterSpacing * k}px`;
  } catch {}
  ctx.textBaseline = 'middle';

  const lineX = (i: string): number => {
    const w = ctx.measureText(i).width;
    if (t.align === 'left') return L.x0 + (t.boxEnabled ? L.padPx : 0);
    if (t.align === 'right') return L.x0 + L.bw - (t.boxEnabled ? L.padPx : 0) - w - t.strokeWidth * k;
    return L.x0 + (L.bw - w) / 2;
  };

  for (let i = 0; i < L.lines.length; i++) {
    const line = L.lines[i];
    if (!line) continue;
    const y = L.y0 + (t.boxEnabled ? L.padPx : 0) + L.lineHeight * (i + 0.5);
    const x = lineX(line);

    // shadow (offset, no blur — matches ASS)
    if (t.shadowOpacity > 0 && (t.shadowOffsetX !== 0 || t.shadowOffsetY !== 0)) {
      ctx.shadowColor = hexToRgba(t.shadowColor, t.shadowOpacity);
      ctx.shadowOffsetX = t.shadowOffsetX * k;
      ctx.shadowOffsetY = t.shadowOffsetY * k;
    }

    // stroke (outward like libass → lineWidth = 2× width)
    if (t.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.strokeStyle = t.strokeColor;
      ctx.lineWidth = t.strokeWidth * 2 * k;
      ctx.strokeText(line, x, y);
    }

    ctx.fillStyle = t.color;
    ctx.fillText(line, x, y);

    ctx.shadowColor = 'transparent';
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;

    if (t.underline) {
      const w = ctx.measureText(line).width;
      ctx.fillRect(x, y + L.fontPx * 0.42, w, Math.max(1, L.fontPx * 0.06));
    }
  }

  ctx.restore();
}
