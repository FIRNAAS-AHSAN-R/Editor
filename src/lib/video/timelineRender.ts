// ─────────────────────────────────────────────────────────────────────────────
// Timeline → ffmpeg command builder (server-side).
// Composites the full multi-track timeline in ONE ffmpeg invocation:
//   • color base canvas
//   • per visual clip: trim → setpts shift → fit/cover/blur geometry →
//     rotate → opacity → overlay with eof_action=pass
//   • text clips burned via libass (ASS built to mirror the canvas renderer)
//   • per audible clip: aformat → volume → pan → fades → adelay → amix
// Geometry math mirrors the client engine (src/lib/nle/engine.ts) 1:1.
// ─────────────────────────────────────────────────────────────────────────────
import path from 'path';
import fs from 'fs';
import { AudioAsset, VideoAsset } from './types';
import { DIRS } from './storage';
import { sanitizeOutputName, panFilter } from './command';
import { TimelineRenderSpec, FONT_SERVER_MAP, clipEnd, cropOf, hasCrop } from '../nle/types';

const fmt = (n: number) => n.toFixed(3);

const QUALITY: Record<string, { preset: string; crf: string; audioBitrate: string }> = {
  draft: { preset: 'superfast', crf: '26', audioBitrate: '128k' },
  standard: { preset: 'veryfast', crf: '21', audioBitrate: '160k' },
  high: { preset: 'medium', crf: '18', audioBitrate: '192k' },
};

export interface TimelineResolvedClip {
  specClip: TimelineRenderSpec['clips'][number];
  path: string;
  srcW: number;
  srcH: number;
  hasAudio: boolean;
}

/** one clip entry of a TimelineRenderSpec */
type SpecClip = TimelineRenderSpec['clips'][number];

export interface BuiltTimeline {
  args: string[];
  assContent: string;
  outputPath: string;
  outputName: string;
  duration: number;
  dims: { w: number; h: number };
}

// ── ASS generation (mirrors src/lib/nle/textRender.ts) ──────────────────────

function assColor(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || '#ffffff').trim());
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const a = Math.round((1 - Math.min(1, Math.max(0, alpha))) * 255);
  const h = (v: number) => v.toString(16).padStart(2, '0').toUpperCase();
  return `&H${h(a)}${h(b)}${h(g)}${h(r)}`;
}

function assTime(sec: number): string {
  const t = Math.max(0, sec);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.min(99, Math.round((t - Math.floor(t)) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function sanitizeAssText(text: string): string {
  return text
    .replace(/[{}]/g, '')
    .replace(/\\/g, '')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\N');
}

/** ASS \an anchor matching canvas align: 4=left, 5=center, 6=right (vert middle) */
function assAlign(align: string): number {
  return align === 'left' ? 4 : align === 'right' ? 6 : 5;
}

export function buildTimelineAss(spec: TimelineRenderSpec, textClips: TimelineRenderSpec['clips']): string {
  const W = spec.width;
  const H = spec.height;
  const k = H / 1080; // reference-height scaling, same as canvas

  const styles: string[] = [];
  const dialogues: string[] = [];

  textClips.forEach((c, i) => {
    const t = c.text!;
    const fontPx = Math.max(8, Math.round((t.size / 100) * H));
    const styleName = `T${i}`;
    const serverFont = FONT_SERVER_MAP[t.fontFamily] ?? t.fontFamily;
    const content = t.uppercase ? t.content.toUpperCase() : t.content;

    let borderStyle = 1;
    let outline = Math.max(0, Math.round(t.strokeWidth * k));
    let outlineColour = assColor(t.strokeColor, 1);
    let backColour = assColor(t.shadowColor, t.shadowOpacity);
    let shadow = 0;
    if (t.boxEnabled) {
      borderStyle = 3;
      outline = Math.max(0, Math.round(t.boxPadding * k));
      outlineColour = assColor(t.boxColor, t.boxOpacity);
    }
    if (t.shadowOpacity > 0 && (t.shadowOffsetX !== 0 || t.shadowOffsetY !== 0)) {
      // libass shadow direction is fixed 45° bottom-right; use the mean offset
      shadow = Math.max(1, Math.round((Math.abs(t.shadowOffsetX) + Math.abs(t.shadowOffsetY)) / 2 * k));
    }

    styles.push(
      `Style: ${styleName},${serverFont},${fontPx},${assColor(t.color, c.transform.opacity)},&H000000FF,${outlineColour},${backColour},` +
        `${t.bold ? -1 : 0},${t.italic ? -1 : 0},${t.underline ? -1 : 0},0,100,100,` +
        `${(t.letterSpacing * k).toFixed(2)},${(c.transform.rotation ? -c.transform.rotation : 0).toFixed(2)},` +
        `${borderStyle},${outline},${shadow},${assAlign(t.align)},0,0,0,1`
    );

    const px = Math.round((c.transform.x / 100) * W);
    const py = Math.round((c.transform.y / 100) * H);
    const fi = Math.round(Math.max(0, t.fadeIn) * 1000);
    const fo = Math.round(Math.max(0, t.fadeOut) * 1000);
    const fade = fi > 0 || fo > 0 ? `\\fad(${fi},${fo})` : '';
    const pos = `\\pos(${px},${py})`;

    dialogues.push(
      `Dialogue: 0,${assTime(c.start)},${assTime(clipEnd(c))},${styleName},,0,0,0,,{${pos}${fade}}${sanitizeAssText(content)}`
    );
  });

  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styles.join('\n')}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${dialogues.join('\n')}
`;
}

// ── main builder ────────────────────────────────────────────────────────────

export function buildTimelineCommand(
  spec: TimelineRenderSpec,
  resolved: Map<string, TimelineResolvedClip>,
  jobId: string
): BuiltTimeline {
  const W = even(spec.width);
  const H = even(spec.height);
  const fps = Math.min(60, Math.max(12, Math.round(spec.fps) || 30));
  const total = Math.max(
    0.1,
    spec.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0)
  );

  const visual = spec.clips
    .filter((c) => (c.kind === 'video' || c.kind === 'image') && resolved.has(c.id))
    .sort((a, b) => a.z - b.z || a.start - b.start);
  const texts = spec.clips.filter((c) => c.kind === 'text' && c.text && c.text.content.trim());
  const audioClips = spec.clips.filter((c) => c.kind === 'audio' && resolved.has(c.id));

  const args: string[] = ['-y', '-hide_banner', '-progress', 'pipe:1', '-nostats'];

  // ---- inputs: visual clips (by z), then audio-only clips ----
  const inputIndex = new Map<string, number>();
  let nextInput = 0;
  for (const c of visual) {
    const r = resolved.get(c.id)!;
    if (c.kind === 'image') {
      args.push('-loop', '1', '-framerate', String(fps), '-t', fmt(c.duration), '-i', r.path);
    } else {
      args.push('-ss', fmt(c.in), '-t', fmt(c.duration), '-i', r.path);
    }
    inputIndex.set(c.id, nextInput++);
  }
  for (const c of audioClips) {
    const r = resolved.get(c.id)!;
    args.push('-ss', fmt(c.in), '-t', fmt(c.duration), '-i', r.path);
    inputIndex.set(c.id, nextInput++);
  }

  // ---- filter graph ----
  const parts: string[] = [];
  parts.push(`color=c=black:s=${W}x${H}:r=${fps}:d=${fmt(total)}[base]`);

  let current = 'base';
  let layer = 0;

  const overlayClip = (c: SpecClip): void => {
    const r = resolved.get(c.id)!;
    const i = inputIndex.get(c.id)!;
    const tr = c.transform;
    const needAlpha = tr.opacity < 0.999 || Math.abs(tr.rotation) > 0.05 || c.fit === 'blur';

    // source-space crop (mirrors engine.mediaRect)
    const cr = cropOf(tr);
    const cropped = hasCrop(cr);
    const effW = cropped ? Math.max(2, Math.round(r.srcW * (1 - cr.left - cr.right))) : r.srcW;
    const effH = cropped ? Math.max(2, Math.round(r.srcH * (1 - cr.top - cr.bottom))) : r.srcH;
    const cropX = Math.round(r.srcW * cr.left);
    const cropY = Math.round(r.srcH * cr.top);

    // sharp layer geometry (mirrors engine.mediaRect — crop-aware)
    const base =
      c.fit === 'contain' || c.fit === 'blur'
        ? Math.min(W / effW, H / effH)
        : Math.max(W / effW, H / effH);
    const dw = effW * base * tr.scale;
    const dh = effH * base * tr.scale;
    const cx = (tr.x / 100) * W;
    const cy = (tr.y / 100) * H;

    const placeSharp = (label: string): void => {
      const rad = (tr.rotation * Math.PI) / 180;
      const cos = Math.abs(Math.cos(rad));
      const sin = Math.abs(Math.sin(rad));
      const rotw = Math.ceil(dw * cos + dh * sin);
      const roth = Math.ceil(dw * sin + dh * cos);
      const x0 = Math.round(cx - rotw / 2);
      const y0 = Math.round(cy - roth / 2);

      const chain: string[] = [`setpts=PTS-STARTPTS+${fmt(c.start)}/TB`];
      if (cropped) chain.push(`crop=${effW}:${effH}:${cropX}:${cropY}`);
      chain.push(`scale=${dw.toFixed(2)}:${dh.toFixed(2)}`);
      if (needAlpha) chain.push('format=yuva420p');
      if (Math.abs(tr.rotation) > 0.05) {
        chain.push(`rotate=${rad.toFixed(5)}:ow=${even(rotw)}:oh=${even(roth)}:fillcolor=0x00000000`);
      }
      if (tr.opacity < 0.999) chain.push(`colorchannelmixer=aa=${Math.min(1, Math.max(0, tr.opacity)).toFixed(3)}`);
      parts.push(`[${i}:v]${chain.join(',')}[${label}]`);

      parts.push(
        `[${current}][${label}]overlay=x=${x0}:y=${y0}:eof_action=pass:shortest=0:enable='between(t,${fmt(c.start)},${fmt(clipEnd(c))})'[l${layer}]`
      );
      current = `l${layer}`;
      layer++;
    };

    if (c.fit === 'blur') {
      // blurred cover backdrop, then the sharp contained copy on top
      const blurR = Math.max(2, Math.round(W * 0.04));
      const bFilters = [
        `setpts=PTS-STARTPTS+${fmt(c.start)}/TB`,
        `scale=${W}:${H}:force_original_aspect_ratio=increase`,
        `crop=${W}:${H}`,
        `boxblur=luma_radius=${blurR}:luma_power=1:chroma_radius=${Math.round(blurR / 2)}:chroma_power=1`,
        'format=yuva420p',
      ];
      if (tr.opacity < 0.999) bFilters.push(`colorchannelmixer=aa=${tr.opacity.toFixed(3)}`);
      parts.push(`[${i}:v]${bFilters.join(',')}[b${layer}]`);
      parts.push(
        `[${current}][b${layer}]overlay=x=0:y=0:eof_action=pass:shortest=0:enable='between(t,${fmt(c.start)},${fmt(clipEnd(c))})'[l${layer}]`
      );
      current = `l${layer}`;
      layer++;
      placeSharp(`v${layer}`);
    } else {
      placeSharp(`v${layer}`);
    }
  };

  for (const c of visual) overlayClip(c);

  // text burn-in — fontsdir adds the bundled families (public/fonts) so libass
  // renders the exact same faces the browser preview used
  let vout = current;
  if (texts.length > 0) {
    vout = 'vtext';
    parts.push(`[${current}]ass=filename='${path.join(DIRS.tmp, `${jobId}.ass`)}':fontsdir=${path.join(process.cwd(), 'public', 'fonts')}[${vout}]`);
  }
  parts.push(`[${vout}]format=yuv420p[vfinal]`);

  // ---- audio graph ----
  const audible: { input: number; c: SpecClip }[] = [];
  for (const c of visual) {
    const r = resolved.get(c.id)!;
    if (c.kind === 'video' && r.hasAudio && !c.audio.muted && c.audio.volume > 0.001) {
      audible.push({ input: inputIndex.get(c.id)!, c });
    }
  }
  for (const c of audioClips) {
    if (!c.audio.muted && c.audio.volume > 0.001) audible.push({ input: inputIndex.get(c.id)!, c });
  }

  let hasAudio = audible.length > 0;
  if (hasAudio) {
    const chains = audible.map(({ input, c }, idx) => {
      const f: string[] = [
        'aformat=sample_rates=48000:channel_layouts=stereo',
        `volume=${Math.min(4, Math.max(0, c.audio.volume)).toFixed(3)}`,
      ];
      const pan = panFilter(c.audio.pan);
      if (pan) f.push(pan);
      if (c.audio.fadeIn > 0.01) f.push(`afade=t=in:st=0:d=${fmt(c.audio.fadeIn)}`);
      if (c.audio.fadeOut > 0.01) {
        f.push(`afade=t=out:st=${fmt(Math.max(0, c.duration - c.audio.fadeOut))}:d=${fmt(c.audio.fadeOut)}`);
      }
      const delayMs = Math.round(c.start * 1000);
      f.push(`adelay=${delayMs}|${delayMs}`);
      parts.push(`[${input}:a]${f.join(',')}[a${idx}]`);
    });
    if (audible.length === 1) {
      parts.push(`[a0]atrim=0:${fmt(total)},asetpts=N/SR/TB[aout]`);
    } else {
      parts.push(
        `${audible.map((_, idx) => `[a${idx}]`).join('')}amix=inputs=${audible.length}:duration=longest:normalize=0,` +
          `atrim=0:${fmt(total)},asetpts=N/SR/TB[aout]`
      );
    }
  }

  // ---- output mapping ----
  const outputName = `${sanitizeOutputName(spec.name || 'timeline')}_${W}x${H}.mp4`;
  const outputPath = path.join(DIRS.output, `${jobId}.mp4`);
  const q = QUALITY[spec.quality] ?? QUALITY.standard;

  args.push('-filter_complex', parts.join(';'));
  args.push('-map', '[vfinal]');
  if (hasAudio) args.push('-map', '[aout]');
  args.push(
    '-c:v', 'libx264',
    '-preset', q.preset,
    '-crf', q.crf,
    '-pix_fmt', 'yuv420p',
    '-r', String(fps),
    '-t', fmt(total)
  );
  if (hasAudio) args.push('-c:a', 'aac', '-b:a', q.audioBitrate, '-ar', '48000');
  else args.push('-an');
  args.push('-movflags', '+faststart', outputPath);

  const assContent = texts.length > 0 ? buildTimelineAss(spec, texts) : '';

  return { args, assContent, outputPath, outputName, duration: total, dims: { w: W, h: H } };
}

function even(n: number): number {
  const r = Math.round(n);
  return r % 2 === 0 ? r : r + 1;
}

/** Resolve every media clip against the manifest; throws on missing assets. */
export function resolveTimelineAssets(
  spec: TimelineRenderSpec,
  getVideo: (id: string) => VideoAsset | null,
  getAudio: (id: string) => AudioAsset | null,
  mediaVideoPath: (v: VideoAsset) => string | null,
  mediaAudioPath: (a: AudioAsset) => string | null
): Map<string, TimelineResolvedClip> {
  const out = new Map<string, TimelineResolvedClip>();
  for (const c of spec.clips) {
    if (c.kind === 'text' || !c.assetId) continue;
    if (c.kind === 'audio') {
      const a = getAudio(c.assetId);
      if (!a) throw new Error(`Audio asset not found: ${c.assetId}`);
      const p = mediaAudioPath(a);
      if (!p || !fs.existsSync(p)) throw new Error(`Audio file missing: ${a.fileName}`);
      out.set(c.id, { specClip: c, path: p, srcW: 0, srcH: 0, hasAudio: true });
    } else {
      const v = getVideo(c.assetId);
      if (!v) throw new Error(`Video asset not found: ${c.assetId}`);
      const p = mediaVideoPath(v);
      if (!p || !fs.existsSync(p)) throw new Error(`Video file missing: ${v.fileName}`);
      out.set(c.id, {
        specClip: c,
        path: p,
        srcW: v.width || 1920,
        srcH: v.height || 1080,
        hasAudio: v.hasAudio,
      });
    }
  }
  return out;
}
