// Client-safe crop math (no Node imports — shared by browser UI and server command builder)
import { AudioAsset, CropRect, CROP_PRESETS, CropMode, EditSettings, VideoAsset } from './types';

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const even = (n: number) => {
  const r = Math.round(n);
  return r % 2 === 0 ? r : r + 1;
};

/** Largest centered crop rect (in %) with the given aspect ratio */
export function centeredCropForAspect(srcW: number, srcH: number, ar: number): CropRect {
  let cw = srcW;
  let ch = cw / ar;
  if (ch > srcH) {
    ch = srcH;
    cw = ch * ar;
  }
  return {
    x: ((srcW - cw) / 2 / srcW) * 100,
    y: ((srcH - ch) / 2 / srcH) * 100,
    w: (cw / srcW) * 100,
    h: (ch / srcH) * 100,
  };
}

/** Snap a % crop rect to the exact aspect ratio, keeping its center, inside frame bounds */
export function snapCropToAspect(crop: CropRect, srcW: number, srcH: number, targetAR: number): CropRect {
  let cx = (crop.x + crop.w / 2) * srcW;
  let cy = (crop.y + crop.h / 2) * srcH;
  let cw = (crop.w / 100) * srcW;
  let ch = (crop.h / 100) * srcH;

  if (cw / ch > targetAR) cw = ch * targetAR;
  else ch = cw / targetAR;

  if (cw > srcW) {
    cw = srcW;
    ch = cw / targetAR;
  }
  if (ch > srcH) {
    ch = srcH;
    cw = ch * targetAR;
  }

  cx = Math.min(Math.max(cx, cw / 2), srcW - cw / 2);
  cy = Math.min(Math.max(cy, ch / 2), srcH - ch / 2);

  const toPct = (v: number, total: number) => clamp((v / total) * 100, 0, 100);
  return {
    x: toPct(cx - cw / 2, srcW),
    y: toPct(cy - ch / 2, srcH),
    w: toPct(cw, srcW),
    h: toPct(ch, srcH),
  };
}

export function computeOutputDims(crop: CropRect, srcW: number, srcH: number, cropMode: string): { w: number; h: number } {
  if (cropMode !== 'free' && cropMode in CROP_PRESETS) {
    const p = CROP_PRESETS[cropMode as keyof typeof CROP_PRESETS];
    return { w: p.w, h: p.h };
  }
  const ar = Math.max(0.05, ((crop.w / 100) * srcW) / Math.max(1, (crop.h / 100) * srcH));
  let w: number, h: number;
  if (ar >= 1) {
    w = 1920;
    h = even(1920 / ar);
    if (h > 1920) {
      h = 1920;
      w = even(1920 * ar);
    }
  } else {
    h = 1920;
    w = even(1920 * ar);
    if (w > 1920) {
      w = 1920;
      h = even(1920 / ar);
    }
  }
  return { w: even(w), h: even(h) };
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Defensively clamp/normalize settings against a video + optional music track */
export function clampSettings(settings: EditSettings, video: VideoAsset, music: AudioAsset | null): EditSettings {
  const dur = Math.max(0.1, video.duration);
  const trimStart = clamp(settings.trimStart ?? 0, 0, Math.max(0, dur - 0.3));
  const trimEnd = clamp(settings.trimEnd ?? dur, trimStart + 0.3, dur);
  const crop: CropRect = {
    x: clamp(settings.crop?.x ?? 0, 0, 100),
    y: clamp(settings.crop?.y ?? 0, 0, 100),
    w: clamp(settings.crop?.w ?? 100, 1, 100),
    h: clamp(settings.crop?.h ?? 100, 1, 100),
  };
  if (crop.x + crop.w > 100) crop.w = 100 - crop.x;
  if (crop.y + crop.h > 100) crop.h = 100 - crop.y;

  const outDur = trimEnd - trimStart;
  const texts = (settings.texts ?? []).map((t) => ({
    ...t,
    x: clamp(t.x ?? 50, 0, 100),
    y: clamp(t.y ?? 50, 0, 100),
    size: clamp(t.size ?? 6, 1, 25),
    bgOpacity: clamp(t.bgOpacity ?? 0.6, 0, 1),
    start: clamp(t.start ?? 0, 0, outDur),
    end: clamp(t.end ?? outDur, 0, outDur),
    fadeIn: clamp(t.fadeIn ?? 0, 0, 3000),
    fadeOut: clamp(t.fadeOut ?? 0, 0, 3000),
    color: HEX_RE.test(t.color ?? '') ? t.color : '#FFFFFF',
    bgColor: HEX_RE.test(t.bgColor ?? '') ? t.bgColor : '#000000',
  }));

  const overlays = (settings.overlays ?? []).map((o) => ({
    ...o,
    x: clamp(o.x ?? 50, 0, 100),
    y: clamp(o.y ?? 50, 0, 100),
    w: clamp(o.w ?? 35, 3, 150),
    opacity: clamp(o.opacity ?? 1, 0.05, 1),
    start: clamp(o.start ?? 0, 0, outDur),
    end: clamp(o.end ?? outDur, 0, outDur),
    volume: clamp(o.volume ?? 1, 0, 1),
  }));

  const musicEnabled = !!(settings.music?.enabled && music);
  const musicDur = music ? music.duration : 0;
  const musicSet = {
    enabled: musicEnabled,
    audioId: musicEnabled ? settings.music.audioId : null,
    offset: musicEnabled ? clamp(settings.music?.offset ?? 0, 0, Math.max(0, musicDur - 0.5)) : 0,
    volume: clamp(settings.music?.volume ?? 1, 0, 2),
    pan: clamp(settings.music?.pan ?? 0, -1, 1),
    keepOriginal: settings.music?.keepOriginal ?? true,
    originalVolume: clamp(settings.music?.originalVolume ?? 0.25, 0, 2),
    originalPan: clamp(settings.music?.originalPan ?? 0, -1, 1),
    fadeIn: clamp(settings.music?.fadeIn ?? 0, 0, 5),
    fadeOut: clamp(settings.music?.fadeOut ?? 0, 0, 5),
  };

  const modes: CropMode[] = ['free', '9:16', '1:1', '4:5', '16:9'];

  return {
    trimStart,
    trimEnd,
    crop,
    cropMode: modes.includes(settings.cropMode) ? settings.cropMode : 'free',
    texts,
    overlays,
    imageFit: settings.imageFit === 'fill' ? 'fill' : 'fit',
    music: musicSet,
    quality: (['draft', 'standard', 'high'] as const).includes(settings.quality as never)
      ? (settings.quality as EditSettings['quality'])
      : 'standard',
  };
}

/** Adapt settings from one video to another (for batch apply) */
export function adaptSettingsToVideo(settings: EditSettings, video: VideoAsset, opts: { copyTrim: boolean }): EditSettings {
  const dur = Math.max(0.1, video.duration);
  const out = structuredClone(settings);
  if (opts.copyTrim) {
    out.trimStart = clamp(out.trimStart, 0, Math.max(0, dur - 0.3));
    out.trimEnd = clamp(out.trimEnd, out.trimStart + 0.3, dur);
  } else {
    out.trimStart = 0;
    out.trimEnd = dur;
  }
  const outDur = out.trimEnd - out.trimStart;
  out.texts = out.texts.map((t) => ({
    ...t,
    start: clamp(t.start, 0, outDur),
    end: clamp(t.end, Math.min(t.start, outDur), outDur),
  }));
  out.overlays = (out.overlays ?? []).map((o) => ({
    ...o,
    start: clamp(o.start, 0, outDur),
    end: clamp(o.end, Math.min(o.start, outDur), outDur),
  }));
  return out;
}
