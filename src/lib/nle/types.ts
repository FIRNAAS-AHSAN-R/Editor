// ─────────────────────────────────────────────────────────────────────────────
// CutStudio NLE — core data model
// A proper multi-track timeline editor: tracks hold clips; clips reference
// library assets (video / image / audio) or carry rich text styles.
// ─────────────────────────────────────────────────────────────────────────────

export type TrackType = 'video' | 'text' | 'audio';

export interface Track {
  id: string;
  type: TrackType;
  name: string;
  /** audio muted (timeline-level) */
  muted: boolean;
  /** visual hidden */
  hidden: boolean;
  /** user-added tracks can be removed when empty */
  removable: boolean;
}

export type ClipKind = 'video' | 'image' | 'audio' | 'text';
export type FitMode = 'contain' | 'cover' | 'blur';

/** Transform of a visual clip on the canvas. x/y are the clip CENTER in % of
 *  the output frame; scale is a multiplier on top of the fit-mode base size. */
export interface ClipTransform {
  x: number; // 0-100 (% of width)
  y: number; // 0-100 (% of height)
  scale: number; // 0.05-4
  rotation: number; // degrees, clockwise
  opacity: number; // 0-1
  /** source-space crop (optional — absent on older timelines) */
  crop?: CropRect;
}

/** Source-space crop: how much of the source frame to cut from each side,
 *  as a fraction (0..0.45) of that dimension. Applied BEFORE fit/scale. */
export interface CropRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const DEFAULT_CROP: CropRect = { left: 0, top: 0, right: 0, bottom: 0 };

/** Safe crop accessor — tolerates undefined (older timelines) and clamps. */
export function cropOf(t?: { crop?: Partial<CropRect> | null }): CropRect {
  const c = t?.crop ?? DEFAULT_CROP;
  const clamp = (v: number | undefined) =>
    Math.min(0.45, Math.max(0, typeof v === 'number' && isFinite(v) ? v : 0));
  let left = clamp(c.left);
  let right = clamp(c.right);
  let top = clamp(c.top);
  let bottom = clamp(c.bottom);
  if (left + right > 0.9) {
    const over = (left + right - 0.9) / 2;
    left -= over;
    right -= over;
  }
  if (top + bottom > 0.9) {
    const over = (top + bottom - 0.9) / 2;
    top -= over;
    bottom -= over;
  }
  return { left, top, right, bottom };
}

export function hasCrop(c: CropRect): boolean {
  return c.left + c.top + c.right + c.bottom > 0.0005;
}

/** Effective source dimensions after crop. */
export function croppedSize(c: CropRect, srcW: number, srcH: number): { w: number; h: number } {
  return {
    w: Math.max(2, srcW * (1 - c.left - c.right)),
    h: Math.max(2, srcH * (1 - c.top - c.bottom)),
  };
}

/** Source rectangle (px) to draw after crop. */
export function cropSourceRect(c: CropRect, srcW: number, srcH: number): { sx: number; sy: number; sw: number; sh: number } {
  const size = croppedSize(c, srcW, srcH);
  return {
    sx: Math.round(srcW * c.left),
    sy: Math.round(srcH * c.top),
    sw: Math.round(size.w),
    sh: Math.round(size.h),
  };
}

export interface ClipAudio {
  volume: number; // 0-2
  pan: number; // -1 (left) .. 1 (right)
  muted: boolean;
  fadeIn: number; // seconds
  fadeOut: number; // seconds
}

/** Rich text style — every field maps 1:1 to canvas drawing AND ASS export. */
export interface TextStyle {
  content: string;
  fontFamily: string; // display name, e.g. "Arial"
  /** font size as % of output height (resolution-independent) */
  size: number; // 1-25
  color: string; // #RRGGBB
  bold: boolean;
  italic: boolean;
  underline: boolean;
  uppercase: boolean;
  align: 'left' | 'center' | 'right';
  letterSpacing: number; // px at 1080p reference
  strokeColor: string;
  strokeWidth: number; // px at 1080p reference
  shadowColor: string;
  shadowOffsetX: number; // px at 1080p reference
  shadowOffsetY: number;
  shadowOpacity: number; // 0-1
  boxEnabled: boolean;
  boxColor: string;
  boxOpacity: number; // 0-1
  boxPadding: number; // px at 1080p reference
  fadeIn: number; // seconds
  fadeOut: number; // seconds
}

export interface Clip {
  id: string;
  trackId: string;
  kind: ClipKind;
  /** library asset id (media clips only) */
  assetId?: string;
  label: string;
  /** timeline position, seconds */
  start: number;
  /** timeline length, seconds */
  duration: number;
  /** source in-point, seconds (media clips) */
  in: number;
  transform: ClipTransform;
  audio: ClipAudio;
  /** how the source fills the frame (media visual clips) */
  fit: FitMode;
  text?: TextStyle;
}

export interface SequenceSettings {
  name: string;
  width: number;
  height: number;
  fps: number;
}

export interface TimelineSnapshot {
  version: 2;
  sequence: SequenceSettings;
  tracks: Track[];
  clips: Clip[];
}

// ── defaults ────────────────────────────────────────────────────────────────

export const DEFAULT_TRANSFORM: ClipTransform = {
  x: 50,
  y: 50,
  scale: 1,
  rotation: 0,
  opacity: 1,
};

export const DEFAULT_AUDIO: ClipAudio = {
  volume: 1,
  pan: 0,
  muted: false,
  fadeIn: 0,
  fadeOut: 0,
};

export function defaultTextStyle(): TextStyle {
  return {
    content: 'Your text here',
    fontFamily: 'Arial',
    size: 7,
    color: '#ffffff',
    bold: true,
    italic: false,
    underline: false,
    uppercase: false,
    align: 'center',
    letterSpacing: 0,
    strokeColor: '#000000',
    strokeWidth: 0,
    shadowColor: '#000000',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    shadowOpacity: 0.8,
    boxEnabled: false,
    boxColor: '#000000',
    boxOpacity: 0.6,
    boxPadding: 18,
    fadeIn: 0.3,
    fadeOut: 0.3,
  };
}

/** Text style presets shown in the inspector */
export interface TextPreset {
  id: string;
  name: string;
  style: Partial<TextStyle>;
}

export const TEXT_PRESETS: TextPreset[] = [
  {
    id: 'clean-title',
    name: 'Clean Title',
    style: { fontFamily: 'Arial', size: 9, bold: true, color: '#ffffff', strokeWidth: 0, boxEnabled: false, uppercase: false, letterSpacing: 0 },
  },
  {
    id: 'bold-caption',
    name: 'Bold Caption',
    style: { fontFamily: 'Arial', size: 5.5, bold: true, color: '#ffffff', uppercase: true, letterSpacing: 3, strokeWidth: 0, boxEnabled: true, boxColor: '#000000', boxOpacity: 0.7, boxPadding: 20 },
  },
  {
    id: 'outline-pop',
    name: 'Outline Pop',
    style: { fontFamily: 'Impact', size: 8, bold: false, color: '#ffffff', strokeWidth: 8, strokeColor: '#000000', uppercase: true, boxEnabled: false },
  },
  {
    id: 'neon-glow',
    name: 'Neon',
    style: { fontFamily: 'Verdana', size: 7, bold: true, color: '#39ff14', strokeColor: '#0a2f0a', strokeWidth: 4, shadowColor: '#39ff14', shadowOffsetX: 0, shadowOffsetY: 0, shadowOpacity: 1, uppercase: true },
  },
  {
    id: 'subtitle',
    name: 'Subtitle',
    style: { fontFamily: 'Arial', size: 4.2, bold: false, color: '#ffffff', boxEnabled: true, boxColor: '#000000', boxOpacity: 0.55, boxPadding: 14, strokeWidth: 0 },
  },
  {
    id: 'serif-elegant',
    name: 'Elegant Serif',
    style: { fontFamily: 'Georgia', size: 7.5, bold: false, italic: true, color: '#f5e9d0', letterSpacing: 2, strokeWidth: 0, boxEnabled: false },
  },
  {
    id: 'meme',
    name: 'Meme Top',
    style: { fontFamily: 'Impact', size: 8.5, color: '#ffffff', strokeWidth: 6, strokeColor: '#000000', uppercase: true },
  },
  {
    id: 'typewriter',
    name: 'Typewriter',
    style: { fontFamily: 'Courier New', size: 5.5, color: '#e8e0c8', boxEnabled: true, boxColor: '#1a1a1a', boxOpacity: 0.8, boxPadding: 16, letterSpacing: 1 },
  },
  {
    id: 'chinese-clean',
    name: '中文标题',
    style: { fontFamily: 'Noto Sans SC', size: 7, bold: true, color: '#ffffff', strokeWidth: 0, boxEnabled: false },
  },
  {
    id: 'bebas-big',
    name: 'Bebas Big',
    style: { fontFamily: 'Bebas Neue', size: 10, color: '#ffffff', letterSpacing: 3, strokeWidth: 0, boxEnabled: false, uppercase: true },
  },
  {
    id: 'modern-bold',
    name: 'Modern Bold',
    style: { fontFamily: 'Montserrat', size: 6, bold: true, color: '#ffffff', uppercase: true, letterSpacing: 5, strokeWidth: 0, boxEnabled: false },
  },
  {
    id: 'condensed',
    name: 'Condensed',
    style: { fontFamily: 'Oswald', size: 7, bold: true, color: '#ffffff', uppercase: true, letterSpacing: 2, boxEnabled: true, boxColor: '#000000', boxOpacity: 0.65, boxPadding: 18 },
  },
  {
    id: 'elegant-script',
    name: 'Script',
    style: { fontFamily: 'Dancing Script', size: 8.5, bold: true, color: '#ffd9ec', strokeWidth: 0, shadowColor: '#000000', shadowOffsetX: 2, shadowOffsetY: 3, shadowOpacity: 0.6, boxEnabled: false },
  },
  {
    id: 'marker-note',
    name: 'Marker',
    style: { fontFamily: 'Patrick Hand', size: 6.5, color: '#fffbe6', strokeWidth: 0, boxEnabled: true, boxColor: '#1d4ed8', boxOpacity: 0.85, boxPadding: 16 },
  },
  {
    id: 'horror',
    name: 'Horror',
    style: { fontFamily: 'Creepster', size: 8, color: '#ff2b2b', strokeColor: '#1a0000', strokeWidth: 5, shadowColor: '#000000', shadowOffsetX: 0, shadowOffsetY: 4, shadowOpacity: 0.9, uppercase: true },
  },
  {
    id: 'retro-round',
    name: 'Retro',
    style: { fontFamily: 'Righteous', size: 7.5, color: '#ffd166', strokeColor: '#6d28d9', strokeWidth: 4, shadowColor: '#6d28d9', shadowOffsetX: 0, shadowOffsetY: 4, shadowOpacity: 0.7, uppercase: true },
  },
  {
    id: 'soft-serif',
    name: 'Soft Serif',
    style: { fontFamily: 'Lora', size: 6.5, italic: true, color: '#f3ead8', strokeWidth: 0, letterSpacing: 1, boxEnabled: false },
  },
];

/** Fonts offered for text clips. The bundled families (public/fonts, registered
 *  via @font-face in editor-fonts.css) render identically in the browser canvas
 *  preview and in the server-side ffmpeg export (ass filter fontsdir). The
 *  classic system names all have a metric-compatible (or identical) match on
 *  the render server via fontconfig (see FONT_SERVER_MAP). */
export interface FontGroup {
  label: string;
  fonts: string[];
}

export const TEXT_FONT_GROUPS: FontGroup[] = [
  {
    label: 'Display / Impact',
    fonts: ['Anton', 'Archivo Black', 'Bebas Neue', 'Bungee', 'Impact', 'Righteous'],
  },
  {
    label: 'Modern sans',
    fonts: ['Montserrat', 'Poppins', 'Roboto', 'Raleway', 'Oswald'],
  },
  {
    label: 'Classic sans',
    fonts: ['Arial', 'Verdana', 'Tahoma', 'Trebuchet MS'],
  },
  {
    label: 'Serif',
    fonts: ['Playfair Display', 'Lora', 'Merriweather', 'Georgia', 'Times New Roman'],
  },
  {
    label: 'Script / Handwriting',
    fonts: ['Pacifico', 'Dancing Script', 'Lobster', 'Caveat', 'Patrick Hand', 'Comic Sans MS'],
  },
  {
    label: 'Special',
    fonts: ['Creepster', 'Courier New'],
  },
  {
    label: '中文 CJK',
    fonts: ['Noto Sans SC', 'Noto Serif SC'],
  },
];

export const TEXT_FONTS: string[] = TEXT_FONT_GROUPS.flatMap((g) => g.fonts);

/** The server-side fontconfig substitution for each display font name.
 *  Bundled families are installed verbatim (identity) — no mapping needed. */
export const FONT_SERVER_MAP: Record<string, string> = {
  Arial: 'Liberation Sans',
  Verdana: 'DejaVu Sans',
  Tahoma: 'DejaVu Sans',
  'Trebuchet MS': 'DejaVu Sans',
  Georgia: 'DejaVu Serif',
  'Times New Roman': 'Liberation Serif',
  'Courier New': 'Liberation Mono',
  Impact: 'DejaVu Sans',
  'Comic Sans MS': 'DejaVu Sans',
  'Noto Sans SC': 'Noto Sans SC',
  'Noto Serif SC': 'Noto Serif SC',
};

// ── timeline helpers ────────────────────────────────────────────────────────

export const IMAGE_CLIP_SECONDS = 5;
export const IMAGE_MAX_SECONDS = 60;

/** accepts any clip-like object (Clip or TimelineRenderSpec entry) */
export function clipEnd(c: { start: number; duration: number }): number {
  return c.start + c.duration;
}

/** default tracks: two video (V1 main, V2 overlay), one text, two audio */
export function defaultTracks(): Track[] {
  return [
    { id: 'V2', type: 'video', name: 'V2', muted: false, hidden: false, removable: false },
    { id: 'V1', type: 'video', name: 'V1', muted: false, hidden: false, removable: false },
    { id: 'T1', type: 'text', name: 'T1', muted: true, hidden: false, removable: false },
    { id: 'A1', type: 'audio', name: 'A1', muted: false, hidden: true, removable: false },
    { id: 'A2', type: 'audio', name: 'A2', muted: false, hidden: true, removable: false },
  ];
}

export function defaultSequence(): SequenceSettings {
  // curator default: vertical 9:16
  return { name: 'Untitled Sequence', width: 1080, height: 1920, fps: 30 };
}

export const SEQUENCE_PRESETS: { label: string; w: number; h: number; hint: string }[] = [
  { label: '9:16', w: 1080, h: 1920, hint: 'Reels / Shorts / TikTok' },
  { label: '1:1', w: 1080, h: 1080, hint: 'Feed square' },
  { label: '4:5', w: 1080, h: 1350, hint: 'IG portrait' },
  { label: '16:9', w: 1920, h: 1080, hint: 'YouTube / X' },
];

export function kindFitsTrack(kind: ClipKind, track: Track): boolean {
  if (track.type === 'video') return kind === 'video' || kind === 'image';
  if (track.type === 'text') return kind === 'text';
  return kind === 'audio';
}

export function trackTypeForKind(kind: ClipKind): TrackType {
  if (kind === 'audio') return 'audio';
  if (kind === 'text') return 'text';
  return 'video';
}

/** Timeline render spec sent to the server (mirrors the clip model). */
export interface TimelineRenderSpec {
  name: string;
  width: number;
  height: number;
  fps: number;
  quality: 'draft' | 'standard' | 'high';
  clips: {
    id: string;
    kind: ClipKind;
    assetId?: string;
    trackId: string;
    /** draw order index resolved client-side (higher = on top) */
    z: number;
    start: number;
    duration: number;
    in: number;
    transform: ClipTransform;
    audio: ClipAudio;
    fit: FitMode;
    text?: TextStyle;
  }[];
}

export function uid(prefix = 'c'): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
