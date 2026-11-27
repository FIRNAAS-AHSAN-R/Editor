'use client';
// Music waveform peaks: decode the audio file in the browser and bucket it
// into min/max pairs for drawing under the timeline.

export interface AudioPeaks {
  duration: number;
  /** interleaved [min, max] per bucket, values -1..1 */
  peaks: Float32Array;
}

const cache = new Map<string, Promise<AudioPeaks | null>>();
const BUCKETS = 480;

let sharedCtx: AudioContext | null = null;
function audioCtx(): AudioContext | null {
  if (sharedCtx) return sharedCtx;
  try {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    sharedCtx = new AC();
    return sharedCtx;
  } catch {
    return null;
  }
}

export function getAudioPeaks(audioId: string, fileUrl: string): Promise<AudioPeaks | null> {
  const hit = cache.get(audioId);
  if (hit) return hit;
  const p = (async () => {
    try {
      const res = await fetch(fileUrl);
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      const ctx = audioCtx();
      if (!ctx) return null;
      const decoded = await ctx.decodeAudioData(buf);
      const ch = decoded.getChannelData(0);
      const ch2 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
      const len = ch.length;
      const per = Math.max(1, Math.floor(len / BUCKETS));
      const peaks = new Float32Array(BUCKETS * 2);
      for (let b = 0; b < BUCKETS; b++) {
        const start = b * per;
        const end = Math.min(len, start + per);
        let min = 0;
        let max = 0;
        for (let i = start; i < end; i += 2) {
          const v = ch2 ? (ch[i] + ch2[i]) / 2 : ch[i];
          if (v < min) min = v;
          if (v > max) max = v;
        }
        peaks[b * 2] = min;
        peaks[b * 2 + 1] = max;
      }
      return { duration: decoded.duration, peaks };
    } catch {
      return null;
    }
  })();
  cache.set(audioId, p);
  return p;
}
