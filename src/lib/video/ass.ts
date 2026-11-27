// Builds an ASS subtitle file for text overlays (rendered by libass)
import { TextOverlay } from './types';

/** #RRGGBB -> &HAABBGGRR (ASS: alpha 00=opaque, BGR order) */
function toAssColor(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = h.slice(0, 2);
  const g = h.slice(2, 4);
  const b = h.slice(4, 6);
  const a = Math.round((1 - alpha) * 255)
    .toString(16)
    .padStart(2, '0');
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

function assTime(sec: number): string {
  const t = Math.max(0, sec);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.round((t - Math.floor(t)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(Math.min(99, cs)).padStart(2, '0')}`;
}

function sanitizeText(text: string): string {
  return text
    .replace(/[{}]/g, '')
    .replace(/\\/g, '')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\N');
}

/**
 * Build ASS content for overlays on a WxH canvas.
 * Timings are relative to the output (already trimmed) timeline.
 */
export function buildAss(texts: TextOverlay[], W: number, H: number, outputDuration: number): string {
  const valid = texts.filter(
    (t) => t.content.trim().length > 0 && t.end > t.start
  );
  if (valid.length === 0) return '';

  const styleLines: string[] = [];
  const dialogueLines: string[] = [];

  valid.forEach((t, i) => {
    const fontPx = Math.max(12, Math.round((t.size / 100) * H));
    const styleName = `S${i}`;
    const bold = t.bold ? -1 : 0;

    let borderStyle = 1;
    let outline = 0;
    let backColour = toAssColor('#000000', 1); // fully transparent default
    if (t.bgEnabled) {
      borderStyle = 3; // opaque box behind text
      outline = Math.max(6, Math.round(fontPx * 0.12)); // box padding
      backColour = toAssColor(t.bgColor, t.bgOpacity);
    } else if (t.outlineEnabled) {
      outline = Math.max(3, Math.round(fontPx * 0.07));
    }

    styleLines.push(
      `Style: ${styleName},Noto Sans SC,${fontPx},${toAssColor(t.color, 1)},&H000000FF,${toAssColor('#000000', 1)},${backColour},${bold},0,0,0,100,100,0,0,${borderStyle},${outline},0,5,20,20,20,1`
    );

    const px = Math.round((t.x / 100) * W);
    const py = Math.round((t.y / 100) * H);
    const start = Math.max(0, Math.min(t.start, outputDuration));
    const end = Math.max(start + 0.05, Math.min(t.end, outputDuration));
    const fadeIn = Math.round(Math.max(0, t.fadeIn));
    const fadeOut = Math.round(Math.max(0, t.fadeOut));
    const fadeTag = fadeIn > 0 || fadeOut > 0 ? `\\fad(${fadeIn},${fadeOut})` : '';

    dialogueLines.push(
      `Dialogue: 0,${assTime(start)},${assTime(end)},${styleName},,0,0,0,,{\\an5\\pos(${px},${py})${fadeTag}}${sanitizeText(t.content)}`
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
${styleLines.join('\n')}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${dialogueLines.join('\n')}
`;
}
