'use client';
// ─────────────────────────────────────────────────────────────────────────────
// Inspector — context panel on the right.
//  • media clip → transform / fit / audio
//  • text clip  → full style studio (fonts, colors, stroke, shadow, box…)
//  • nothing    → sequence settings + export
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Bold,
  Italic,
  Underline,
  CaseUpper,
  RotateCcw,
  Download,
  Volume2,
  AudioLines,
  Trash2,
  Clapperboard,
  Sparkles,
} from 'lucide-react';
import { useNleStore, timelineDuration } from '@/lib/nle/store';
import { getEngine } from '@/lib/nle/engine';
import { ensureTextFontLoaded } from '@/lib/nle/fontLoader';
import { cancelJob, fetchJobStatuses, formatBytes, formatTC, queueTimelineRender, refreshLibrary } from '@/lib/nle/api';
import { Clip, CropRect, FitMode, SEQUENCE_PRESETS, TEXT_FONT_GROUPS, TEXT_PRESETS, TextStyle, clipEnd, cropOf } from '@/lib/nle/types';
import { ColorPicker } from './ColorPicker';
import { JobInfo } from '@/lib/video/types';

export function Inspector() {
  const selection = useNleStore((s) => s.selection);
  const clips = useNleStore((s) => s.clips);
  const clip = clips.find((c) => c.id === selection) ?? null;

  return (
    <div className="flex h-full flex-col bg-[#131315]">
      {clip ? <ClipInspector key={clip.id} clip={clip} /> : <SequenceInspector />}
    </div>
  );
}

// ── shared bits ─────────────────────────────────────────────────────────────

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="border-b border-zinc-800 px-3 py-3">
      <div className="mb-2.5 flex items-center">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{title}</span>
        <div className="flex-1" />
        {right}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function NumberSlider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  onCommitStart,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (v: number) => void;
  onCommitStart?: () => void;
  format?: (v: number) => string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <Label className="text-xs text-zinc-400">{label}</Label>
        <span className="font-mono text-[11px] text-zinc-300">{format ? format(value) : `${Math.round(value * 100) / 100}${unit ?? ''}`}</span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onPointerDown={() => onCommitStart?.()}
        onValueChange={(v) => onChange(v[0])}
      />
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Label className="text-xs text-zinc-400">{label}</Label>
      <div className="flex items-center gap-1.5">
        <Input
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            onChange(v);
          }}
          onBlur={(e) => {
            // normalize on blur so a half-typed value snaps back to a valid hex
            const m = /^#?([0-9a-fA-F]{6})$/.exec(e.target.value.trim());
            if (m) onChange(`#${m[1].toLowerCase()}`);
            else onChange(value);
          }}
          spellCheck={false}
          className="h-6 w-[86px] border-zinc-700 bg-zinc-900 font-mono text-[11px]"
        />
        <ColorPicker
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : '#ffffff'}
          onChange={(v) => onChange(v)}
        />
      </div>
    </div>
  );
}

// ── media / text clip inspector ─────────────────────────────────────────────

function ClipInspector({ clip }: { clip: Clip }) {
  const videos = useNleStore((s) => s.videos);
  const audios = useNleStore((s) => s.audios);
  const tracks = useNleStore((s) => s.tracks);
  const beginInteraction = useNleStore((s) => s.beginInteraction);
  const updateTransform = useNleStore((s) => s.updateTransform);
  const updateAudio = useNleStore((s) => s.updateAudio);
  const updateText = useNleStore((s) => s.updateText);
  const updateFit = useNleStore((s) => s.updateFit);
  const removeClip = useNleStore((s) => s.removeClip);
  const invalidate = () => getEngine().invalidate();

  const asset =
    clip.kind === 'audio'
      ? audios.find((a) => a.id === clip.assetId)
      : clip.kind === 'text'
        ? null
        : videos.find((v) => v.id === clip.assetId);
  const track = tracks.find((t) => t.id === clip.trackId);
  const hasAudioControls = clip.kind === 'audio' || (clip.kind === 'video' && asset?.hasAudio);
  const isVisualMedia = clip.kind === 'video' || clip.kind === 'image';

  return (
    <div className="min-h-0 flex-1 overflow-y-auto nle-scroll">
      {/* header */}
      <div className="flex items-center gap-2 border-b border-zinc-800 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-zinc-100">{clip.kind === 'text' ? 'Text clip' : clip.label}</div>
          <div className="text-[11px] text-zinc-500">
            {track?.name} · start {clip.start.toFixed(2)}s · {clip.duration.toFixed(2)}s
          </div>
        </div>
        <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-400 hover:text-red-400" title="Delete clip" onClick={() => removeClip(clip.id)}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      {clip.kind === 'text' && clip.text && (
        <TextStudio
          clip={clip}
          text={clip.text}
          beginInteraction={beginInteraction}
          updateText={updateText}
          updateTransform={updateTransform}
          invalidate={invalidate}
        />
      )}

      {isVisualMedia && (
        <>
          <Section title="Frame fit">
            <div className="grid grid-cols-3 gap-1.5">
              {(['contain', 'cover', 'blur'] as FitMode[]).map((f) => (
                <Button
                  key={f}
                  size="sm"
                  variant={clip.fit === f ? 'secondary' : 'outline'}
                  className={`h-8 text-[11px] capitalize ${clip.fit === f ? 'bg-amber-500 text-black hover:bg-amber-400' : 'border-zinc-700 text-zinc-300'}`}
                  onClick={() => {
                    updateFit(clip.id, f);
                    invalidate();
                  }}
                >
                  {f === 'contain' ? 'Fit' : f === 'cover' ? 'Fill' : 'Blur fill'}
                </Button>
              ))}
            </div>
            <p className="text-[10px] leading-relaxed text-zinc-500">
              Fit shows the whole clip (no zoom). Fill crops to cover the frame. Blur fill letterboxes with a blurred
              backdrop.
            </p>
          </Section>

          <Section
            title="Crop"
            right={
              <Button
                variant="ghost"
                size="icon"
                className="h-5 w-5 text-zinc-500"
                title="Reset crop"
                onClick={() => {
                  beginInteraction();
                  updateTransform(clip.id, { crop: { left: 0, top: 0, right: 0, bottom: 0 } });
                  invalidate();
                }}
              >
                <RotateCcw className="h-3 w-3" />
              </Button>
            }
          >
            {(() => {
              const cr = cropOf(clip.transform);
              const setCrop = (patch: Partial<CropRect>) => {
                updateTransform(clip.id, { crop: { ...cr, ...patch } }, false);
                invalidate();
              };
              return (
                <>
                  <NumberSlider label="Left" value={cr.left * 100} min={0} max={45} step={0.5} format={(v) => `${Math.round(v)}%`} onCommitStart={beginInteraction} onChange={(v) => setCrop({ left: v / 100 })} />
                  <NumberSlider label="Right" value={cr.right * 100} min={0} max={45} step={0.5} format={(v) => `${Math.round(v)}%`} onCommitStart={beginInteraction} onChange={(v) => setCrop({ right: v / 100 })} />
                  <NumberSlider label="Top" value={cr.top * 100} min={0} max={45} step={0.5} format={(v) => `${Math.round(v)}%`} onCommitStart={beginInteraction} onChange={(v) => setCrop({ top: v / 100 })} />
                  <NumberSlider label="Bottom" value={cr.bottom * 100} min={0} max={45} step={0.5} format={(v) => `${Math.round(v)}%`} onCommitStart={beginInteraction} onChange={(v) => setCrop({ bottom: v / 100 })} />
                </>
              );
            })()}
            <p className="text-[10px] leading-relaxed text-zinc-500">
              Cuts edges off the source before it is fitted to the frame — real cropping, not just zoom. The border in
              the preview matches the cropped area.
            </p>
          </Section>

          <Section
            title="Transform"
            right={
              <Button
                variant="ghost"
                size="icon"
                className="h-5 w-5 text-zinc-500"
                title="Reset transform"
                onClick={() => {
                  updateTransform(clip.id, { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1, crop: { left: 0, top: 0, right: 0, bottom: 0 } });
                  invalidate();
                }}
              >
                <RotateCcw className="h-3 w-3" />
              </Button>
            }
          >
            <NumberSlider label="Position X" value={clip.transform.x} min={-20} max={120} step={0.5} unit="%" onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { x: v }, false); invalidate(); }} />
            <NumberSlider label="Position Y" value={clip.transform.y} min={-20} max={120} step={0.5} unit="%" onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { y: v }, false); invalidate(); }} />
            <NumberSlider label="Scale" value={clip.transform.scale} min={0.05} max={4} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { scale: v }, false); invalidate(); }} />
            <NumberSlider label="Rotation" value={clip.transform.rotation} min={-180} max={180} step={1} unit="°" onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { rotation: v }, false); invalidate(); }} />
            <NumberSlider label="Opacity" value={clip.transform.opacity} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { opacity: v }, false); invalidate(); }} />
            <p className="text-[10px] text-zinc-500">Tip: drag the clip directly in the preview to reposition it.</p>
          </Section>
        </>
      )}

      {clip.kind === 'text' && (
        <Section title="Transform">
          <NumberSlider label="Position X" value={clip.transform.x} min={0} max={100} step={0.5} unit="%" onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { x: v }, false); invalidate(); }} />
          <NumberSlider label="Position Y" value={clip.transform.y} min={0} max={100} step={0.5} unit="%" onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { y: v }, false); invalidate(); }} />
          <NumberSlider label="Rotation" value={clip.transform.rotation} min={-180} max={180} step={1} unit="°" onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { rotation: v }, false); invalidate(); }} />
          <NumberSlider label="Opacity" value={clip.transform.opacity} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onCommitStart={beginInteraction} onChange={(v) => { updateTransform(clip.id, { opacity: v }, false); invalidate(); }} />
          <p className="text-[10px] text-zinc-500">Tip: drag the text in the preview to place it.</p>
        </Section>
      )}

      {hasAudioControls && (
        <Section title="Audio">
          <NumberSlider label="Volume" value={clip.audio.volume} min={0} max={2} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onCommitStart={beginInteraction} onChange={(v) => updateAudio(clip.id, { volume: v }, false)} />
          <NumberSlider
            label="Stereo pan"
            value={clip.audio.pan}
            min={-1}
            max={1}
            step={0.02}
            onCommitStart={beginInteraction}
            onChange={(v) => updateAudio(clip.id, { pan: v }, false)}
            format={(v) => (Math.abs(v) < 0.02 ? 'Center' : v < 0 ? `L ${Math.round(-v * 100)}%` : `R ${Math.round(v * 100)}%`)}
          />
          <NumberSlider label="Fade in" value={clip.audio.fadeIn} min={0} max={Math.min(10, clip.duration / 2)} step={0.1} unit="s" onCommitStart={beginInteraction} onChange={(v) => updateAudio(clip.id, { fadeIn: v }, false)} />
          <NumberSlider label="Fade out" value={clip.audio.fadeOut} min={0} max={Math.min(10, clip.duration / 2)} step={0.1} unit="s" onCommitStart={beginInteraction} onChange={(v) => updateAudio(clip.id, { fadeOut: v }, false)} />
          <div className="flex items-center justify-between pt-1">
            <Label className="flex items-center gap-1.5 text-xs text-zinc-400">
              <Volume2 className="h-3.5 w-3.5" /> Mute clip
            </Label>
            <Switch checked={clip.audio.muted} onCheckedChange={(v) => updateAudio(clip.id, { muted: v })} />
          </div>
        </Section>
      )}

      {clip.kind === 'video' && !asset?.hasAudio && (
        <Section title="Audio">
          <p className="text-[11px] text-zinc-500">This source has no audio track.</p>
        </Section>
      )}
    </div>
  );
}

// ── text studio ─────────────────────────────────────────────────────────────

function TextStudio({
  clip,
  text,
  beginInteraction,
  updateText,
  updateTransform,
  invalidate,
}: {
  clip: Clip;
  text: TextStyle;
  beginInteraction: () => void;
  updateText: (id: string, patch: Partial<TextStyle>, commit?: boolean) => void;
  updateTransform: (id: string, patch: Partial<Clip['transform']>, commit?: boolean) => void;
  invalidate: () => void;
}) {
  const T = (patch: Partial<TextStyle>) => {
    updateText(clip.id, patch, false);
    invalidate();
  };

  return (
    <>
      <Section title="Presets">
        <div className="nle-scroll grid max-h-56 grid-cols-3 gap-1.5 overflow-y-auto pr-1">
          {TEXT_PRESETS.map((p) => (
            <button
              key={p.id}
              className="flex h-9 items-center justify-center rounded border border-zinc-700 bg-zinc-900 text-[11px] text-zinc-300 transition-colors hover:border-amber-500/60 hover:text-amber-300"
              style={{ fontFamily: p.style.fontFamily }}
              onClick={() => {
                beginInteraction();
                updateText(clip.id, p.style, true);
                ensureTextFontLoaded(p.style.fontFamily ?? 'Arial').then(() => invalidate());
                invalidate();
              }}
              title={`${p.name}${p.style.fontFamily ? ` · ${p.style.fontFamily}` : ''}`}
            >
              {p.name}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Content">
        <Textarea
          id="nle-text-content-input"
          value={text.content}
          className="min-h-[64px] border-zinc-700 bg-zinc-900 text-sm"
          placeholder="Type your text… (Enter for a new line)"
          onFocus={beginInteraction}
          onChange={(e) => T({ content: e.target.value })}
        />
      </Section>

      <Section title="Font">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-xs text-zinc-400">Family</Label>
          <Select
            value={text.fontFamily}
            onValueChange={(v) => {
              beginInteraction();
              T({ fontFamily: v });
              ensureTextFontLoaded(v).then(() => invalidate());
            }}
          >
            <SelectTrigger className="h-7 w-44 border-zinc-700 bg-zinc-900 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {TEXT_FONT_GROUPS.map((g) => (
                <SelectGroup key={g.label}>
                  <SelectLabel className="text-[10px] uppercase tracking-wider text-zinc-500">{g.label}</SelectLabel>
                  {g.fonts.map((f) => (
                    <SelectItem key={f} value={f} style={{ fontFamily: f }}>
                      {f}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>
        <NumberSlider label="Size" value={text.size} min={1.5} max={20} step={0.1} format={(v) => `${v.toFixed(1)}% of height`} onCommitStart={beginInteraction} onChange={(v) => T({ size: v })} />
        <ColorField label="Color" value={text.color} onChange={(v) => T({ color: v })} />
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className={`h-7 w-7 border-zinc-700 ${text.bold ? 'bg-amber-500/20 text-amber-300' : 'text-zinc-400'}`} title="Bold" onClick={() => T({ bold: !text.bold })}>
            <Bold className="h-3.5 w-3.5" />
          </Button>
          <Button variant="outline" size="icon" className={`h-7 w-7 border-zinc-700 ${text.italic ? 'bg-amber-500/20 text-amber-300' : 'text-zinc-400'}`} title="Italic" onClick={() => T({ italic: !text.italic })}>
            <Italic className="h-3.5 w-3.5" />
          </Button>
          <Button variant="outline" size="icon" className={`h-7 w-7 border-zinc-700 ${text.underline ? 'bg-amber-500/20 text-amber-300' : 'text-zinc-400'}`} title="Underline" onClick={() => T({ underline: !text.underline })}>
            <Underline className="h-3.5 w-3.5" />
          </Button>
          <Button variant="outline" size="icon" className={`h-7 w-7 border-zinc-700 ${text.uppercase ? 'bg-amber-500/20 text-amber-300' : 'text-zinc-400'}`} title="Uppercase" onClick={() => T({ uppercase: !text.uppercase })}>
            <CaseUpper className="h-3.5 w-3.5" />
          </Button>
          <div className="flex-1" />
          {(['left', 'center', 'right'] as const).map((a) => (
            <Button key={a} variant="outline" size="icon" className={`h-7 w-7 border-zinc-700 ${text.align === a ? 'bg-amber-500/20 text-amber-300' : 'text-zinc-400'}`} title={`Align ${a}`} onClick={() => T({ align: a })}>
              {a === 'left' ? <AlignLeft className="h-3.5 w-3.5" /> : a === 'center' ? <AlignCenter className="h-3.5 w-3.5" /> : <AlignRight className="h-3.5 w-3.5" />}
            </Button>
          ))}
        </div>
        <NumberSlider label="Letter spacing" value={text.letterSpacing} min={-5} max={30} step={0.5} unit="px" onCommitStart={beginInteraction} onChange={(v) => T({ letterSpacing: v })} />
      </Section>

      <Section title="Stroke">
        <ColorField label="Stroke color" value={text.strokeColor} onChange={(v) => T({ strokeColor: v })} />
        <NumberSlider label="Stroke width" value={text.strokeWidth} min={0} max={20} step={0.5} unit="px" onCommitStart={beginInteraction} onChange={(v) => T({ strokeWidth: v })} />
      </Section>

      <Section title="Shadow">
        <ColorField label="Shadow color" value={text.shadowColor} onChange={(v) => T({ shadowColor: v })} />
        <NumberSlider label="Offset X" value={text.shadowOffsetX} min={-30} max={30} step={1} unit="px" onCommitStart={beginInteraction} onChange={(v) => T({ shadowOffsetX: v })} />
        <NumberSlider label="Offset Y" value={text.shadowOffsetY} min={-30} max={30} step={1} unit="px" onCommitStart={beginInteraction} onChange={(v) => T({ shadowOffsetY: v })} />
        <NumberSlider label="Shadow opacity" value={text.shadowOpacity} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onCommitStart={beginInteraction} onChange={(v) => T({ shadowOpacity: v })} />
      </Section>

      <Section title="Background box">
        <div className="flex items-center justify-between">
          <Label className="text-xs text-zinc-400">Enabled</Label>
          <Switch checked={text.boxEnabled} onCheckedChange={(v) => { beginInteraction(); T({ boxEnabled: v }); }} />
        </div>
        {text.boxEnabled && (
          <>
            <ColorField label="Box color" value={text.boxColor} onChange={(v) => T({ boxColor: v })} />
            <NumberSlider label="Box opacity" value={text.boxOpacity} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onCommitStart={beginInteraction} onChange={(v) => T({ boxOpacity: v })} />
            <NumberSlider label="Box padding" value={text.boxPadding} min={0} max={60} step={1} unit="px" onCommitStart={beginInteraction} onChange={(v) => T({ boxPadding: v })} />
          </>
        )}
      </Section>

      <Section title="Timing">
        <NumberSlider label="Fade in" value={text.fadeIn} min={0} max={Math.min(5, clip.duration / 2)} step={0.1} unit="s" onCommitStart={beginInteraction} onChange={(v) => T({ fadeIn: v })} />
        <NumberSlider label="Fade out" value={text.fadeOut} min={0} max={Math.min(5, clip.duration / 2)} step={0.1} unit="s" onCommitStart={beginInteraction} onChange={(v) => T({ fadeOut: v })} />
      </Section>
    </>
  );
}

// ── sequence settings + export (no selection) ───────────────────────────────

function SequenceInspector() {
  const sequence = useNleStore((s) => s.sequence);
  const setSequence = useNleStore((s) => s.setSequence);
  const clips = useNleStore((s) => s.clips);
  const tracks = useNleStore((s) => s.tracks);
  const [quality, setQuality] = useState<'draft' | 'standard' | 'high'>('standard');
  const [jobs, setJobs] = useState<JobInfo[]>([]);
  const [exporting, setExporting] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const notifiedRef = useRef<Set<string>>(new Set());

  const total = timelineDuration(clips);

  // job polling
  useEffect(() => {
    const active = jobs.some((j) => j.status === 'queued' || j.status === 'processing');
    if (active && !pollRef.current) {
      pollRef.current = setInterval(async () => {
        const latest = await fetchJobStatuses();
        setJobs(latest);
        for (const j of latest) {
          if ((j.status === 'done' || j.status === 'error') && !notifiedRef.current.has(j.id)) {
            notifiedRef.current.add(j.id);
            if (j.status === 'done') {
              toast.success(`Render complete: ${j.videoName}`, {
                description: `${j.outputDims ?? ''} · ${formatBytes(j.outputSize ?? 0)}`,
                action: j.outputUrl ? { label: 'Download', onClick: () => window.open(j.outputUrl!, '_blank') } : undefined,
                duration: 15000,
              });
            } else {
              toast.error(`Render failed: ${j.videoName}`, { description: j.error ?? undefined, duration: 15000 });
            }
          }
        }
        if (!latest.some((j) => j.status === 'queued' || j.status === 'processing') && pollRef.current) {
          clearInterval(pollRef.current);
          pollRef.current = null;
        }
      }, 1200);
    }
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [jobs]);

  const handleExport = async () => {
    if (clips.length === 0) {
      toast.error('Timeline is empty — add clips first');
      return;
    }
    setExporting(true);
    try {
      const trackIdx = new Map(tracks.map((t, i) => [t.id, i]));
      const specClips = clips.map((c) => {
        const t = tracks.find((tr) => tr.id === c.trackId);
        const z = (c.kind === 'text' ? 1 : 0) * 1000 + (1000 - (trackIdx.get(c.trackId) ?? 0));
        return {
          id: c.id,
          kind: c.kind,
          assetId: c.assetId,
          trackId: c.trackId,
          z,
          start: c.start,
          duration: c.duration,
          in: c.in,
          // bake track state into the spec
          transform: c.transform,
          audio: { ...c.audio, muted: c.audio.muted || t?.muted === true },
          fit: c.fit,
          text: c.text,
        };
      });
      await queueTimelineRender({
        name: sequence.name,
        width: sequence.width,
        height: sequence.height,
        fps: sequence.fps,
        quality,
        clips: specClips,
      });
      const latest = await fetchJobStatuses();
      setJobs(latest);
      toast.success('Export queued — rendering on the server');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto nle-scroll">
      <div className="flex items-center gap-2 border-b border-zinc-800 px-3 py-2.5">
        <Clapperboard className="h-4 w-4 text-amber-500" />
        <span className="text-sm font-medium text-zinc-100">Sequence</span>
      </div>

      <Section title="Settings">
        <div className="space-y-1.5">
          <Label className="text-xs text-zinc-400">Name</Label>
          <Input
            value={sequence.name}
            onChange={(e) => setSequence({ name: e.target.value })}
            className="h-7 border-zinc-700 bg-zinc-900 text-sm"
          />
        </div>
        <div>
          <Label className="mb-1.5 text-xs text-zinc-400">Aspect ratio</Label>
          <div className="grid grid-cols-4 gap-1.5">
            {SEQUENCE_PRESETS.map((p) => {
              const active = sequence.width === p.w && sequence.height === p.h;
              return (
                <Button
                  key={p.label}
                  size="sm"
                  variant="outline"
                  className={`h-8 flex-col gap-0 border-zinc-700 py-1 ${active ? 'border-amber-500 bg-amber-500/15 text-amber-300' : 'text-zinc-300'}`}
                  title={p.hint}
                  onClick={() => setSequence({ width: p.w, height: p.h })}
                >
                  <span className="text-[11px] font-medium">{p.label}</span>
                </Button>
              );
            })}
          </div>
        </div>
        <div className="flex items-center justify-between">
          <Label className="text-xs text-zinc-400">Frame rate</Label>
          <Select value={String(sequence.fps)} onValueChange={(v) => setSequence({ fps: Number(v) })}>
            <SelectTrigger className="h-7 w-20 border-zinc-700 bg-zinc-900 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[24, 25, 30, 50, 60].map((f) => (
                <SelectItem key={f} value={String(f)}>
                  {f} fps
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="text-[10px] text-zinc-500">
          Output: {sequence.width}×{sequence.height} · {clips.length} clips · {total.toFixed(1)}s
        </p>
      </Section>

      <Section title="Export">
        <div className="flex items-center justify-between">
          <Label className="text-xs text-zinc-400">Quality</Label>
          <Select value={quality} onValueChange={(v) => setQuality(v as 'draft' | 'standard' | 'high')}>
            <SelectTrigger className="h-7 w-36 border-zinc-700 bg-zinc-900 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="draft">Draft (fastest)</SelectItem>
              <SelectItem value="standard">Standard</SelectItem>
              <SelectItem value="high">High quality</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button
          className="w-full bg-amber-500 font-semibold text-black hover:bg-amber-400"
          disabled={exporting || clips.length === 0}
          onClick={handleExport}
        >
          <Download className="mr-1.5 h-4 w-4" />
          {exporting ? 'Queuing…' : `Export ${total > 0 ? `· ${formatTC(total, sequence.fps)}` : ''}`}
        </Button>
        {clips.length === 0 && <p className="text-[10px] text-zinc-500">Add clips to the timeline to enable export.</p>}
      </Section>

      {jobs.length > 0 && (
        <Section title="Render jobs">
          <div className="space-y-2.5">
            {jobs.slice(0, 8).map((j) => (
              <div key={j.id} className="rounded-md border border-zinc-800 bg-zinc-900/60 p-2">
                <div className="mb-1 flex items-center gap-2">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${j.status === 'done' ? 'bg-emerald-400' : j.status === 'error' ? 'bg-red-400' : j.status === 'processing' ? 'animate-pulse bg-amber-400' : 'bg-zinc-500'}`} />
                  <span className="min-w-0 flex-1 truncate text-[11px] text-zinc-300">{j.videoName}</span>
                  {j.status === 'processing' && <span className="font-mono text-[10px] text-zinc-500">{Math.round(j.progress)}%</span>}
                  {(j.status === 'queued' || j.status === 'processing') && (
                    <Button variant="ghost" size="icon" className="h-5 w-5 text-zinc-500 hover:text-red-400" title="Cancel" onClick={() => cancelJob(j.id)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  )}
                  {j.status === 'done' && j.outputUrl && (
                    <Button variant="outline" size="sm" className="h-5 border-emerald-700 px-2 text-[10px] text-emerald-400 hover:bg-emerald-900/40" onClick={() => window.open(j.outputUrl!, '_blank')}>
                      <Download className="mr-1 h-3 w-3" /> Save
                    </Button>
                  )}
                </div>
                {j.status === 'processing' && <Progress value={j.progress} className="h-1" />}
                {j.status === 'queued' && <p className="text-[10px] text-zinc-500">Queued…</p>}
                {j.status === 'error' && <p className="line-clamp-2 text-[10px] text-red-400">{j.error}</p>}
                {j.status === 'done' && (
                  <p className="text-[10px] text-zinc-500">
                    {j.outputDims} · {formatBytes(j.outputSize ?? 0)} · {((j.renderMs ?? 0) / 1000).toFixed(1)}s
                  </p>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="How to use">
        <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-relaxed text-zinc-400">
          <li>Upload media into project folders (left panel).</li>
          <li>Drag videos, images and music from the pool onto timeline tracks.</li>
          <li>Drag clip edges to trim, <b>S</b> to split, drag clips to move or change track.</li>
          <li>Drop media on <b>V2</b> to overlay it — then drag it freely in the preview.</li>
          <li>Add text from the toolbar and style it here, next to music controls.</li>
          <li>Click <b>Export</b> — the server composites everything with ffmpeg.</li>
        </ol>
      </Section>
    </div>
  );
}
