// Shared types between client and server for ClipCurator

export type MediaKind = 'video' | 'image';

export interface VideoAsset {
  id: string;
  name: string;
  fileName: string;
  /** 'video' or 'image' — images act as still clips */
  kind?: MediaKind;
  duration: number;
  /** Display width (rotation-normalized) */
  width: number;
  /** Display height (rotation-normalized) */
  height: number;
  rotation: number;
  hasAudio: boolean;
  sizeBytes: number;
  createdAt: number;
  /** Project folder this asset is filed under (null = All media) */
  projectId?: string | null;
}

export interface AudioAsset {
  id: string;
  name: string;
  fileName: string;
  duration: number;
  sizeBytes: number;
  createdAt: number;
  /** Project folder this track is filed under (null = All music) */
  projectId?: string | null;
  /** always true for audio assets — lets mixed video/audio unions be checked uniformly */
  hasAudio?: boolean;
}

export interface ProjectInfo {
  id: string;
  name: string;
  createdAt: number;
}

export type CropMode = 'free' | '9:16' | '1:1' | '4:5' | '16:9';

/** Crop rectangle in percentages (0-100) of the source frame */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextOverlay {
  id: string;
  content: string;
  /** Center position, % of output frame (0-100) */
  x: number;
  y: number;
  /** Font size, % of output height (1-25) */
  size: number;
  /** Text color, #RRGGBB */
  color: string;
  bgEnabled: boolean;
  bgColor: string;
  bgOpacity: number; // 0-1
  bold: boolean;
  outlineEnabled: boolean;
  /** Timing, seconds within the TRIMMED output */
  start: number;
  end: number;
  /** Fade in/out, ms */
  fadeIn: number;
  fadeOut: number;
}

export type QualityPreset = 'draft' | 'standard' | 'high';

/** How an image clip fills the output frame */
export type ImageFit = 'fit' | 'fill';

/** An image/video layered on top of the background clip */
export interface OverlayLayer {
  id: string;
  /** Overlay source: a library asset (video or image) */
  assetId: string;
  kind: MediaKind;
  /** Center position, % of output frame (0-100) */
  x: number;
  y: number;
  /** Width as % of output width (height follows the source aspect) */
  w: number;
  /** 0-1 */
  opacity: number;
  /** Timing, seconds within the TRIMMED output */
  start: number;
  end: number;
  /** Overlay video audio volume 0-1 */
  volume: number;
}

export interface MusicSettings {
  enabled: boolean;
  audioId: string | null;
  /** Start position within the music track (seconds) */
  offset: number;
  /** Music volume 0-2 */
  volume: number;
  /** Music stereo pan, -1 (full left) .. 1 (full right), 0 = center */
  pan: number;
  keepOriginal: boolean;
  /** Original audio volume 0-2 */
  originalVolume: number;
  /** Original audio stereo pan, -1..1, 0 = center. Applies with or without music */
  originalPan: number;
  fadeIn: number;
  fadeOut: number;
}

export interface EditSettings {
  trimStart: number;
  trimEnd: number;
  crop: CropRect;
  cropMode: CropMode;
  texts: TextOverlay[];
  /** Image/video overlays stacked on top of the background clip */
  overlays: OverlayLayer[];
  /** For image clips: 'fit' keeps the whole image visible, 'fill' zooms to cover */
  imageFit: ImageFit;
  music: MusicSettings;
  quality: QualityPreset;
}

export type JobStatus = 'queued' | 'processing' | 'done' | 'error' | 'canceled';

export type JobKind = 'single' | 'combine' | 'timeline';

export interface JobInfo {
  id: string;
  videoId: string;
  videoName: string;
  /** 'combine' jobs stitch multiple clips into one video */
  kind?: JobKind;
  /** Number of stitched clips (combine jobs only) */
  clipCount?: number | null;
  status: JobStatus;
  progress: number; // 0-100
  speed: number | null; // x realtime
  eta: number | null; // seconds remaining
  error: string | null;
  outputName: string | null;
  outputSize: number | null;
  outputUrl: string | null;
  outputDims: string | null; // e.g. "1080x1920"
  outputDuration: number | null;
  renderMs: number | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface PresetInfo {
  id: string;
  name: string;
  settings: EditSettings;
  createdAt: number;
  updatedAt: number;
}

// ---------- Combine (stitch multiple clips into one video) ----------

export type CombineTarget = 'first' | '9:16' | '1:1' | '4:5' | '16:9';
export type CombineFit = 'fill' | 'fit';

export interface CombineClip {
  videoId: string;
  settings: EditSettings;
}

export interface CombineSpec {
  /** Optional output name */
  name: string;
  /** Output aspect: 'first' matches the first clip's crop settings */
  target: CombineTarget;
  /** 'fill' crops to cover the frame, 'fit' letterboxes with black bars */
  fit: CombineFit;
  quality: QualityPreset;
  clips: CombineClip[];
}

export const CROP_PRESETS: Record<Exclude<CropMode, 'free'>, { w: number; h: number; label: string }> = {
  '9:16': { w: 1080, h: 1920, label: 'Reels / Shorts / TikTok' },
  '1:1': { w: 1080, h: 1080, label: 'Feed square' },
  '4:5': { w: 1080, h: 1350, label: 'IG portrait' },
  '16:9': { w: 1920, h: 1080, label: 'YouTube / X' },
};

/** Default visible length of an uploaded image clip (images have no natural duration) */
export const IMAGE_CLIP_SECONDS = 5;
/** Nominal maximum length of an image clip on the timeline */
export const IMAGE_MAX_SECONDS = 30;

export function defaultSettings(duration: number): EditSettings {
  return {
    trimStart: 0,
    trimEnd: Math.max(0.5, duration),
    crop: { x: 0, y: 0, w: 100, h: 100 },
    cropMode: 'free',
    texts: [],
    overlays: [],
    imageFit: 'fit',
    music: {
      enabled: false,
      audioId: null,
      offset: 0,
      volume: 1,
      pan: 0,
      keepOriginal: true,
      originalVolume: 0.25,
      originalPan: 0,
      fadeIn: 0.5,
      fadeOut: 1,
    },
    quality: 'standard',
  };
}

/** Fill in fields missing from older persisted settings */
export function normalizeSettings(s: EditSettings, duration = 10): EditSettings {
  const base = defaultSettings(duration);
  return {
    ...base,
    ...s,
    crop: s.crop ?? base.crop,
    texts: Array.isArray(s.texts) ? s.texts : [],
    overlays: Array.isArray(s.overlays) ? s.overlays : [],
    imageFit: s.imageFit === 'fill' ? 'fill' : 'fit',
    music: { ...base.music, ...(s.music ?? {}) },
  };
}
