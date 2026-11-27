// Builds the ffmpeg command for a render job (server-side, native ffmpeg)
import path from 'path';
import { AudioAsset, CombineFit, CROP_PRESETS, EditSettings, MusicSettings, OverlayLayer, QualityPreset, VideoAsset } from './types';
import { DIRS } from './storage';
import { buildAss } from './ass';
import { clampSettings, computeOutputDims, even, snapCropToAspect, clamp } from './cropMath';

const CROP_AR: Record<string, number> = Object.fromEntries(
  Object.entries(CROP_PRESETS).map(([k, v]) => [k, v.w / v.h])
);

export interface BuiltCommand {
  args: string[];
  assContent: string;
  outputDims: { w: number; h: number };
  duration: number;
  outputName: string;
  outputPath: string;
}

const fmt = (n: number) => n.toFixed(3);

const QUALITY: Record<string, { preset: string; crf: string; audioBitrate: string }> = {
  draft: { preset: 'superfast', crf: '26', audioBitrate: '128k' },
  standard: { preset: 'veryfast', crf: '21', audioBitrate: '160k' },
  high: { preset: 'medium', crf: '18', audioBitrate: '192k' },
};

/**
 * Stereo pan / balance law: -1 = hard left, +1 = hard right, 0 = unchanged.
 * Left of center keeps the left channel at full and attenuates the right (and vice versa),
 * so center has no volume change and mono sources still pan audibly.
 */
export function panFilter(pan: number): string | null {
  const p = Number(pan);
  if (!isFinite(p) || Math.abs(p) < 0.01) return null;
  const c = Math.min(1, Math.max(-1, p));
  const lg = c <= 0 ? 1 : 1 - c; // left channel gain
  const rg = c >= 0 ? 1 : 1 + c; // right channel gain
  return `pan=stereo|c0=${lg.toFixed(4)}*c0|c1=${rg.toFixed(4)}*c1`;
}

export function sanitizeOutputName(name: string): string {
  return (
    name
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w\-. ]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 50) || 'clip'
  );
}

/** A resolved overlay layer plus its source file and probe info */
export interface OverlayInput {
  layer: OverlayLayer;
  path: string;
  /** source display dims */
  width: number;
  height: number;
  /** video overlays only: whether the file carries an audio stream */
  hasAudio: boolean;
}

/** Overlay geometry in output pixels (center-anchored box) */
export function overlayGeometry(
  layer: OverlayLayer,
  W: number,
  H: number,
  srcW: number,
  srcH: number
): { ow: number; oh: number; x: number; y: number } {
  const ow = even(clamp((layer.w / 100) * W, 8, W * 1.5));
  const oh = even(clamp((ow * srcH) / Math.max(1, srcW), 8, H * 2));
  const x = Math.round((layer.x / 100) * W - ow / 2);
  const y = Math.round((layer.y / 100) * H - oh / 2);
  return { ow, oh, x, y };
}

/** Input args for one overlay source */
function pushOverlayInput(args: string[], ov: OverlayInput, duration: number) {
  if (ov.layer.kind === 'image') {
    args.push('-loop', '1', '-framerate', '30', '-t', fmt(duration), '-i', ov.path);
  } else {
    args.push('-i', ov.path);
  }
}

interface AudioSource {
  label: string;
  chain: string;
}

interface AudioGraph {
  chains: string[];
  /** true → map '[aout]'; false with hasAudioOut → passthrough '0:a:0?' */
  mapAout: boolean;
  hasAudioOut: boolean;
}

/**
 * Build the audio filter graph: original clip audio + music + overlay video
 * audio, mixed with amix. The first source (original when present) anchors the
 * output duration.
 */
function buildAudioGraph(opts: {
  bgIsVideo: boolean;
  bgHasAudio: boolean;
  musicSettings: MusicSettings;
  music: { inputIdx: number; asset: AudioAsset } | null;
  overlays: { inputIdx: number; layer: OverlayLayer; hasAudio: boolean }[];
  duration: number;
}): AudioGraph {
  const { bgIsVideo, bgHasAudio, musicSettings, music, overlays, duration } = opts;
  const musicActive = !!(musicSettings.enabled && music);
  const sources: AudioSource[] = [];

  // --- overlay video audio (collected first so we know if a mix is needed) ---
  for (let i = 0; i < overlays.length; i++) {
    const ov = overlays[i];
    if (ov.layer.kind !== 'video' || !ov.hasAudio) continue;
    const len = Math.max(0, ov.layer.end - ov.layer.start);
    if (len < 0.05 || (ov.layer.volume ?? 1) < 0.01) continue;
    const ms = Math.round(Math.max(0, ov.layer.start) * 1000);
    const chain =
      `[${ov.inputIdx}:a]aformat=channel_layouts=stereo,atrim=duration=${fmt(len)},asetpts=PTS-STARTPTS,` +
      `volume=${clamp(ov.layer.volume ?? 1, 0, 1)},adelay=${ms}|${ms}`;
    sources.push({ label: `[ao${i}]`, chain });
  }
  const hasOverlayAudio = sources.length > 0;

  // --- original clip audio ---
  const useOriginal = bgIsVideo && bgHasAudio && (!musicActive || musicSettings.keepOriginal);
  const origVolume = musicActive ? musicSettings.originalVolume : 1;
  const oPan = panFilter(musicSettings.originalPan ?? 0);
  if (useOriginal && (musicActive || hasOverlayAudio)) {
    // in a mix: route through the graph with volume/pan
    let chain = `[0:a]aformat=channel_layouts=stereo`;
    if (origVolume !== 1) chain += `,volume=${origVolume}`;
    if (oPan) chain += `,${oPan}`;
    sources.unshift({ label: '[a0]', chain });
  }

  // --- music ---
  if (musicActive && music) {
    const m = musicSettings;
    const fadeOutStart = clamp(duration - m.fadeOut, 0, duration);
    let chain = `[${music.inputIdx}:a]atrim=start=${fmt(m.offset)}:duration=${fmt(duration)},asetpts=PTS-STARTPTS,aformat=channel_layouts=stereo,volume=${m.volume}`;
    if (m.fadeIn > 0) chain += `,afade=t=in:st=0:d=${fmt(m.fadeIn)}`;
    if (m.fadeOut > 0) chain += `,afade=t=out:st=${fmt(fadeOutStart)}:d=${fmt(m.fadeOut)}`;
    const mPan = panFilter(m.pan);
    if (mPan) chain += `,${mPan}`;
    sources.splice(useOriginal ? 1 : 0, 0, { label: '[am]', chain });
  }

  // --- combine ---
  if (sources.length === 0) {
    if (useOriginal) {
      // original audio alone: passthrough (pan only if requested)
      if (oPan) {
        return { chains: [`[0:a]aformat=channel_layouts=stereo,${oPan}[aout]`], mapAout: true, hasAudioOut: true };
      }
      return { chains: [], mapAout: false, hasAudioOut: true };
    }
    return { chains: [], mapAout: false, hasAudioOut: false };
  }
  if (useOriginal && sources.length === 1 && sources[0].label === '[a0]') {
    // single untouched original in the graph (can't happen — kept for safety)
    return { chains: sources.map((s) => `${s.chain}${s.label}`), mapAout: true, hasAudioOut: true };
  }
  const chains = sources.map((s) => `${s.chain}${s.label}`);
  if (sources.length === 1) {
    return { chains, mapAout: true, hasAudioOut: true };
  }
  const labels = sources.map((s) => s.label).join('');
  chains.push(`${labels}amix=inputs=${sources.length}:duration=first:normalize=0[aout]`);
  return { chains, mapAout: true, hasAudioOut: true };
}

/** Overlay video chains: scale each overlay, then stack them onto `baseIn` */
function overlayVideoChains(
  overlays: OverlayInput[],
  dims: { w: number; h: number },
  baseIn: string
): { chains: string[]; lastLabel: string } {
  if (overlays.length === 0) return { chains: [], lastLabel: baseIn };
  const chains: string[] = [];
  let cur = baseIn;
  overlays.forEach((ov, i) => {
    const inIdx = 1 + i;
    const g = overlayGeometry(ov.layer, dims.w, dims.h, ov.width, ov.height);
    let chain = `[${inIdx}:v]scale=${g.ow}:${g.oh}:flags=lanczos`;
    if ((ov.layer.opacity ?? 1) < 0.99) {
      chain += `,format=yuva420p,colorchannelmixer=aa=${clamp(ov.layer.opacity, 0.05, 1).toFixed(3)}`;
    }
    const next = `[vov${i}]`;
    chains.push(`${chain}[ovsin${i}]`);
    chains.push(
      `${cur}[ovsin${i}]overlay=x=${g.x}:y=${g.y}:eof_action=pass:shortest=0:enable='between(t,${fmt(
        Math.max(0, ov.layer.start)
      )},${fmt(Math.max(0, ov.layer.end))})'${next}`
    );
    cur = next;
  });
  return { chains, lastLabel: cur };
}

export function buildCommand(
  video: VideoAsset,
  rawSettings: EditSettings,
  music: AudioAsset | null,
  overlays: OverlayInput[],
  jobId: string
): BuiltCommand {
  const settings = clampSettings(rawSettings, video, music);
  const isImage = video.kind === 'image';

  // video.width/height are already rotation-normalized display dims,
  // matching what ffmpeg filters see (autorotate is on by default).
  const srcW = video.width;
  const srcH = video.height;

  let crop = settings.crop;
  if (settings.cropMode !== 'free') {
    crop = snapCropToAspect(crop, srcW, srcH, CROP_AR[settings.cropMode]);
  }

  const dims = computeOutputDims(crop, srcW, srcH, settings.cropMode);
  const duration = settings.trimEnd - settings.trimStart;

  const srcPath = path.join(isImage ? DIRS.images : DIRS.videos, video.fileName);
  const outputName = `${sanitizeOutputName(video.name)}_curated.mp4`;
  const outputPath = path.join(DIRS.output, `${jobId}.mp4`);

  const args: string[] = ['-hide_banner', '-loglevel', 'warning'];

  // input 0: main clip (video: fast seek + limit; image: looped still)
  if (isImage) {
    args.push('-loop', '1', '-framerate', '30', '-t', fmt(duration), '-i', srcPath);
  } else {
    args.push('-ss', fmt(settings.trimStart), '-t', fmt(duration), '-i', srcPath);
  }

  // inputs 1..N: overlays
  for (const ov of overlays) pushOverlayInput(args, ov, duration);

  // music input comes after the overlays
  const musicIdx = 1 + overlays.length;
  if (settings.music.enabled && music) {
    args.push(
      '-stream_loop', '-1',
      '-t', fmt(settings.music.offset + duration + 2),
      '-i', path.join(DIRS.audios, music.fileName)
    );
  }

  // ---- main video chain: crop -> scale (images keep whole frame when 'fit') ----
  const imageLetterbox = isImage && settings.cropMode !== 'free' && settings.imageFit === 'fit';
  const vfParts: string[] = [];
  if (!imageLetterbox) {
    const cw = Math.max(2, even((crop.w / 100) * srcW));
    const ch = Math.max(2, even((crop.h / 100) * srcH));
    const cx = Math.max(0, Math.min(even((crop.x / 100) * srcW), srcW - cw));
    const cy = Math.max(0, Math.min(even((crop.y / 100) * srcH), srcH - ch));
    vfParts.push(`crop=${cw}:${ch}:${cx}:${cy}`, `scale=${dims.w}:${dims.h}:flags=lanczos`);
  } else {
    vfParts.push(
      `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=decrease:flags=lanczos`,
      `pad=${dims.w}:${dims.h}:(ow-iw)/2:(oh-ih)/2:color=black`
    );
  }
  if (isImage) vfParts.push('fps=30');

  const chains: string[] = [`[0:v]${vfParts.join(',')}[base0]`];

  // ---- overlays ----
  const ovRes = overlayVideoChains(overlays, dims, '[base0]');
  chains.push(...ovRes.chains);

  // ---- text + pixel format on top of everything ----
  const assPath = path.join(DIRS.tmp, `${jobId}.ass`);
  const assContent = buildAss(settings.texts, dims.w, dims.h, duration);
  const tail = `${assContent ? `ass=${assPath},` : ''}format=yuv420p`;
  chains.push(`${ovRes.lastLabel}${tail}[vout]`);

  // ---- audio ----
  const audio = buildAudioGraph({
    bgIsVideo: !isImage,
    bgHasAudio: video.hasAudio,
    musicSettings: settings.music,
    music: settings.music.enabled && music ? { inputIdx: musicIdx, asset: music } : null,
    overlays: overlays.map((ov, i) => ({ inputIdx: 1 + i, layer: ov.layer, hasAudio: ov.hasAudio })),
    duration,
  });
  chains.push(...audio.chains);

  args.push('-filter_complex', chains.join(';'), '-map', '[vout]');
  if (audio.hasAudioOut) {
    if (audio.mapAout) args.push('-map', '[aout]');
    else args.push('-map', '0:a:0?');
  } else {
    args.push('-an');
  }

  const q = QUALITY[settings.quality];
  args.push(
    '-c:v', 'libx264',
    '-preset', q.preset,
    '-crf', q.crf,
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
  );
  if (audio.hasAudioOut) {
    args.push('-c:a', 'aac', '-b:a', q.audioBitrate, '-ar', '48000');
  }
  args.push('-progress', 'pipe:1', '-nostats', '-y', outputPath);

  return { args, assContent, outputDims: dims, duration, outputName, outputPath };
}

// ---------- Combine (stitch multiple clips into one video) ----------

/** Output dims the "match first clip" combine target resolves to */
export function computeCombineTarget(video: VideoAsset, settings: EditSettings): { w: number; h: number } {
  let crop = settings.crop ?? { x: 0, y: 0, w: 100, h: 100 };
  if (settings.cropMode && settings.cropMode !== 'free' && settings.cropMode in CROP_AR) {
    crop = snapCropToAspect(crop, video.width, video.height, CROP_AR[settings.cropMode]);
  }
  return computeOutputDims(crop, video.width, video.height, settings.cropMode);
}

export interface SegmentOptions {
  target: { w: number; h: number };
  fit: CombineFit;
  quality: QualityPreset;
}

/**
 * Builds one uniform segment for a combined video: same resolution, fps (30),
 * SAR, codec profile, timescale and stereo 48kHz audio for every clip so the
 * segments can be losslessly concatenated afterwards. Clips without any audio
 * get a silent stereo track so the concat never breaks.
 */
export function buildSegmentCommand(
  video: VideoAsset,
  rawSettings: EditSettings,
  music: AudioAsset | null,
  overlays: OverlayInput[],
  fileBase: string,
  opts: SegmentOptions
): BuiltCommand {
  const settings = clampSettings(rawSettings, video, music);
  const isImage = video.kind === 'image';

  const srcW = video.width;
  const srcH = video.height;
  let crop = settings.crop;
  if (settings.cropMode !== 'free' && settings.cropMode in CROP_AR) {
    crop = snapCropToAspect(crop, srcW, srcH, CROP_AR[settings.cropMode]);
  }
  const duration = settings.trimEnd - settings.trimStart;
  const W = even(opts.target.w);
  const H = even(opts.target.h);

  const srcPath = path.join(isImage ? DIRS.images : DIRS.videos, video.fileName);
  const outputPath = path.join(DIRS.tmp, `${fileBase}.mp4`);

  const args: string[] = ['-hide_banner', '-loglevel', 'warning'];

  // input 0: main clip
  if (isImage) {
    args.push('-loop', '1', '-framerate', '30', '-t', fmt(duration), '-i', srcPath);
  } else {
    args.push('-ss', fmt(settings.trimStart), '-t', fmt(duration), '-i', srcPath);
  }

  // overlay inputs
  for (const ov of overlays) pushOverlayInput(args, ov, duration);

  const hasMusic = settings.music.enabled && !!music;
  const nextIdx = 1 + overlays.length;
  if (hasMusic && music) {
    // music input (looped)
    args.push(
      '-stream_loop', '-1',
      '-t', fmt(settings.music.offset + duration + 2),
      '-i', path.join(DIRS.audios, music.fileName)
    );
  }

  // ---- video chain: crop -> scale to shared target -> uniform fps ----
  // images use their own fit setting (default 'fit' = whole image, no zoom);
  // videos use the sequence-level fit
  const imageLetterbox = isImage && settings.imageFit === 'fit';
  const vfParts: string[] = [];

  const useCrop = !imageLetterbox;
  if (useCrop) {
    const cw = Math.max(2, even((crop.w / 100) * srcW));
    const ch = Math.max(2, even((crop.h / 100) * srcH));
    const cx = Math.max(0, Math.min(even((crop.x / 100) * srcW), srcW - cw));
    const cy = Math.max(0, Math.min(even((crop.y / 100) * srcH), srcH - ch));
    vfParts.push(`crop=${cw}:${ch}:${cx}:${cy}`);
  }
  const scaleFit = imageLetterbox ? 'decrease' : opts.fit === 'fill' ? 'increase' : 'decrease';
  vfParts.push(
    `scale=${W}:${H}:force_original_aspect_ratio=${scaleFit}:flags=lanczos:force_divisible_by=2`
  );
  if (imageLetterbox || opts.fit === 'fit') {
    vfParts.push(`pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`);
  } else {
    vfParts.push(`crop=${W}:${H}`);
  }
  vfParts.push('setsar=1', 'fps=30');

  const chains: string[] = [`[0:v]${vfParts.join(',')}[base0]`];

  // ---- overlays ----
  const ovRes = overlayVideoChains(overlays, { w: W, h: H }, '[base0]');
  chains.push(...ovRes.chains);

  // ---- text on top ----
  const assPath = path.join(DIRS.tmp, `${fileBase}.ass`);
  const assContent = buildAss(settings.texts, W, H, duration);
  const tail = `${assContent ? `ass=${assPath},` : ''}format=yuv420p`;
  chains.push(`${ovRes.lastLabel}${tail}[vout]`);

  // ---- audio: always stereo 48k out ----
  const audio = buildAudioGraph({
    bgIsVideo: !isImage,
    bgHasAudio: video.hasAudio,
    musicSettings: settings.music,
    music: hasMusic && music ? { inputIdx: nextIdx, asset: music } : null,
    overlays: overlays.map((ov, i) => ({ inputIdx: 1 + i, layer: ov.layer, hasAudio: ov.hasAudio })),
    duration,
  });

  let audioMap: string;
  if (audio.hasAudioOut) {
    chains.push(...audio.chains);
    audioMap = audio.mapAout ? '[aout]' : '0:a:0?';
    // normalize passthrough audio through the graph for uniform segments
    if (!audio.mapAout) {
      chains.push(`[0:a]aformat=channel_layouts=stereo[aout]`);
      audioMap = '[aout]';
    }
  } else {
    // silent lavfi input so every segment carries a stereo audio stream
    const silentIdx = nextIdx;
    args.push('-f', 'lavfi', '-t', fmt(duration), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
    audioMap = `${silentIdx}:a`;
  }

  args.push('-filter_complex', chains.join(';'), '-map', '[vout]', '-map', audioMap);

  const q = QUALITY[opts.quality] ?? QUALITY.standard;
  args.push(
    '-c:v', 'libx264',
    '-preset', q.preset,
    '-crf', q.crf,
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
    '-video_track_timescale', '15360',
    '-c:a', 'aac', '-b:a', q.audioBitrate, '-ar', '48000', '-ac', '2',
    '-progress', 'pipe:1', '-nostats', '-y', outputPath
  );

  return { args, assContent, outputDims: { w: W, h: H }, duration, outputName: '', outputPath };
}

/** Escape a path for use inside a concat demuxer list file */
export function escapeConcatPath(p: string): string {
  return p.replace(/'/g, "'\\''");
}

/** Losslessly stitch already-uniform segments into the final video */
export function buildConcatCommand(listPath: string, outputPath: string): string[] {
  return [
    '-hide_banner',
    '-loglevel', 'warning',
    '-f', 'concat',
    '-safe', '0',
    '-i', listPath,
    '-c', 'copy',
    '-movflags', '+faststart',
    '-y', outputPath,
  ];
}
