'use client';
// ─────────────────────────────────────────────────────────────────────────────
// Full-spectrum color picker (replaces the native <input type="color">, which
// exposes a limited palette on some platforms). Saturation/value square +
// hue slider + hex field + curated swatches.
// ─────────────────────────────────────────────────────────────────────────────
import { useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Pipette } from 'lucide-react';

export const COLOR_SWATCHES = [
  '#ffffff', '#000000', '#f4f4f5', '#a1a1aa', '#52525b',
  '#ef4444', '#dc2626', '#b91c1c', '#f97316', '#f59e0b',
  '#fbbf24', '#fde047', '#a3e635', '#84cc16', '#22c55e',
  '#16a34a', '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9',
  '#3b82f6', '#2563eb', '#6366f1', '#7c3aed', '#9333ea',
  '#c026d3', '#d946ef', '#ec4899', '#f43f5e', '#78350f',
];

// ── hex ↔ hsv ───────────────────────────────────────────────────────────────

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { h: 0, s: 0, v: 1 };
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    const c = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`;
}

function normalizeHex(v: string): string | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(v.trim());
  return m ? `#${m[1].toLowerCase()}` : null;
}

// ── component ───────────────────────────────────────────────────────────────

export function ColorPicker({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const [open, setOpen] = useState(false);
  const [hsv, setHsv] = useState(() => hexToHsv(value));
  const [hexDraft, setHexDraft] = useState(value);
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);

  // re-sync the local editing state from the prop each time the picker opens
  const handleOpenChange = (o: boolean) => {
    if (o) {
      setHsv(hexToHsv(value));
      setHexDraft(value);
    }
    setOpen(o);
  };

  const commit = (h: number, s: number, v: number) => {
    const hex = hsvToHex(h, s, v);
    setHsv({ h, s, v });
    setHexDraft(hex);
    onChange(hex);
  };

  const fromSV = (e: React.PointerEvent) => {
    const el = svRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const s = clamp01((e.clientX - r.left) / r.width);
    const v = clamp01(1 - (e.clientY - r.top) / r.height);
    commit(hsv.h, s, v);
  };

  const fromHue = (e: React.PointerEvent) => {
    const el = hueRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const h = clamp01((e.clientX - r.left) / r.width) * 360;
    commit(h, hsv.s, hsv.v);
  };

  const capture = (e: React.PointerEvent) => {
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Pick color"
          className="h-6 w-8 shrink-0 cursor-pointer overflow-hidden rounded border border-zinc-600 outline-none ring-amber-400/70 transition-shadow hover:border-zinc-400 focus-visible:ring-2"
          style={{ background: value }}
        />
      </PopoverTrigger>
      <PopoverContent className="w-64 border-zinc-700 bg-zinc-900 p-3 shadow-xl" side="left" align="start">
        {/* saturation / value square */}
        <div
          ref={svRef}
          className="relative h-36 w-full cursor-crosshair touch-none rounded-md border border-zinc-700"
          style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
          onPointerDown={(e) => {
            capture(e);
            fromSV(e);
          }}
          onPointerMove={(e) => {
            if (e.buttons & 1) fromSV(e);
          }}
        >
          <div className="pointer-events-none absolute inset-0 rounded-md" style={{ background: 'linear-gradient(to right, #fff, rgba(255,255,255,0))' }} />
          <div className="pointer-events-none absolute inset-0 rounded-md" style={{ background: 'linear-gradient(to top, #000, rgba(0,0,0,0))' }} />
          <div
            className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_2px_rgba(0,0,0,0.8)]"
            style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, backgroundColor: hsvToHex(hsv.h, hsv.s, hsv.v) }}
          />
        </div>

        {/* hue slider */}
        <div
          ref={hueRef}
          className="relative mt-3 h-3 w-full cursor-pointer touch-none rounded-full border border-zinc-700"
          style={{ background: 'linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)' }}
          onPointerDown={(e) => {
            capture(e);
            fromHue(e);
          }}
          onPointerMove={(e) => {
            if (e.buttons & 1) fromHue(e);
          }}
        >
          <div
            className="pointer-events-none absolute top-1/2 h-4 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[3px] border-2 border-white shadow-[0_0_2px_rgba(0,0,0,0.8)]"
            style={{ left: `${(hsv.h / 360) * 100}%`, backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
          />
        </div>

        {/* hex + preview */}
        <div className="mt-3 flex items-center gap-2">
          <div className="h-7 w-7 shrink-0 rounded border border-zinc-600" style={{ background: hsvToHex(hsv.h, hsv.s, hsv.v) }} />
          <div className="relative flex-1">
            <Pipette className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              value={hexDraft}
              onChange={(e) => {
                setHexDraft(e.target.value);
                const norm = normalizeHex(e.target.value);
                if (norm) {
                  setHsv(hexToHsv(norm));
                  onChange(norm);
                }
              }}
              onBlur={() => setHexDraft(normalizeHex(hexDraft) ?? value)}
              spellCheck={false}
              className="h-7 w-full rounded border border-zinc-700 bg-zinc-950 pl-7 pr-2 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {/* swatches */}
        <div className="mt-3 grid grid-cols-10 gap-1">
          {COLOR_SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              title={c}
              className={`h-4 w-4 cursor-pointer rounded-[3px] border outline-none transition-transform hover:scale-110 ${
                value.toLowerCase() === c ? 'border-amber-400 ring-1 ring-amber-400' : 'border-zinc-700'
              }`}
              style={{ background: c }}
              onClick={() => {
                setHsv(hexToHsv(c));
                setHexDraft(c);
                onChange(c);
              }}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
