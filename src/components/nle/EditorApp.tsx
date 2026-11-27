'use client';
// ─────────────────────────────────────────────────────────────────────────────
// CutStudio — the editor root. DaVinci/Premiere-style layout:
//   ┌──────────────────────────────────────────────────────┐
//   │ Top bar: brand · sequence · add text · undo/redo      │
//   ├───────────┬──────────────────────────┬───────────────┤
//   │ Media pool│   Program monitor        │   Inspector   │
//   ├───────────┴──────────────────────────┴───────────────┤
//   │ Multi-track timeline (filmstrip + waveform)          │
//   └──────────────────────────────────────────────────────┘
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { MediaPool } from './MediaPool';
import { PreviewMonitor } from './PreviewMonitor';
import { TimelinePanel } from './TimelinePanel';
import { Inspector } from './Inspector';
import { useNleStore, usePlayerStore } from '@/lib/nle/store';
import { getEngine } from '@/lib/nle/engine';
import { ensureTextFontsFor } from '@/lib/nle/fontLoader';
import { refreshLibrary } from '@/lib/nle/api';
import { Undo2, Redo2, Type, Trash2, Film } from 'lucide-react';

export function EditorApp() {
  const hydrate = useNleStore((s) => s.hydrate);
  const sequence = useNleStore((s) => s.sequence);
  const clips = useNleStore((s) => s.clips);
  const addTextClip = useNleStore((s) => s.addTextClip);
  const clearTimeline = useNleStore((s) => s.clearTimeline);

  // restore persisted timeline + load the media library
  useEffect(() => {
    hydrate();
    refreshLibrary();
  }, [hydrate]);

  // make sure every font family used by text clips is loaded before the canvas
  // draws it (web fonts load async; canvas silently falls back meanwhile)
  useEffect(() => {
    const families = clips.filter((c) => c.kind === 'text' && c.text).map((c) => c.text!.fontFamily);
    if (!families.length) return;
    let alive = true;
    ensureTextFontsFor([...new Set(families)]).then(() => {
      if (alive) getEngine().invalidate();
    });
    return () => {
      alive = false;
    };
  }, [clips]);

  // global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;

      const s = useNleStore.getState();
      const p = usePlayerStore.getState();
      const engine = getEngine();

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          // if a focused button would also react to Space, drop its focus first
          if (el && el.tagName === 'BUTTON') el.blur();
          engine.toggle();
          break;
        case 'KeyS':
          if (!e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            const sel = s.clips.find((c) => c.id === s.selection);
            if (sel && p.playhead > sel.start && p.playhead < sel.start + sel.duration) {
              s.splitClip(sel.id, p.playhead);
            } else {
              const under = s.clips.filter((c) => p.playhead > c.start && p.playhead < c.start + c.duration);
              if (under[0]) s.splitClip(under[0].id, p.playhead);
            }
          }
          break;
        case 'Delete':
        case 'Backspace':
          if (s.selection) {
            e.preventDefault();
            s.removeClip(s.selection);
          }
          break;
        case 'KeyZ':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            if (e.shiftKey) s.redo();
            else s.undo();
          }
          break;
        case 'KeyY':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            s.redo();
          }
          break;
        case 'KeyD':
          if ((e.ctrlKey || e.metaKey) && s.selection) {
            e.preventDefault();
            s.duplicateClip(s.selection);
          }
          break;
        case 'ArrowLeft':
          e.preventDefault();
          engine.seek(Math.max(0, p.playhead - (e.shiftKey ? 1 : 1 / sequence.fps)));
          break;
        case 'ArrowRight':
          e.preventDefault();
          engine.seek(p.playhead + (e.shiftKey ? 1 : 1 / sequence.fps));
          break;
        case 'Home':
          e.preventDefault();
          engine.seek(0);
          break;
        case 'End': {
          e.preventDefault();
          const total = s.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
          engine.seek(total);
          break;
        }
        case 'Equal':
        case 'NumpadAdd':
          if (e.ctrlKey || e.metaKey) e.preventDefault();
          p.setZoom(p.zoom * 1.35);
          break;
        case 'Minus':
          if (e.ctrlKey || e.metaKey) e.preventDefault();
          p.setZoom(p.zoom / 1.35);
          break;
        case 'KeyT':
          if (!e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            addTextClip();
          }
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sequence.fps, addTextClip]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0a0a0b] text-zinc-200">
      {/* top bar */}
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-zinc-800 bg-[#161719] px-3">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded bg-amber-500">
            <Film className="h-3.5 w-3.5 text-black" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-zinc-100">CutStudio</span>
        </div>

        <div className="mx-2 h-4 w-px bg-zinc-700" />
        <span className="max-w-[280px] truncate text-[13px] text-zinc-400">{sequence.name}</span>

        <div className="flex-1" />

        <Button
          variant="outline"
          size="sm"
          className="h-7 border-zinc-700 bg-transparent text-zinc-300 hover:border-rose-500/60 hover:text-rose-300"
          title="Add a text clip at the playhead (T)"
          onClick={() => addTextClip()}
        >
          <Type className="mr-1 h-3.5 w-3.5" /> Add text
        </Button>
        <div className="mx-1 h-4 w-px bg-zinc-700" />
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-zinc-400"
          title="Undo (Ctrl+Z)"
          onClick={() => useNleStore.getState().undo()}
        >
          <Undo2 className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-zinc-400"
          title="Redo (Ctrl+Shift+Z)"
          onClick={() => useNleStore.getState().redo()}
        >
          <Redo2 className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-zinc-400 hover:text-red-400"
          title="Clear timeline"
          disabled={clips.length === 0}
          onClick={() => {
            if (confirm('Remove ALL clips from the timeline? (media library stays untouched)')) clearTimeline();
          }}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </header>

      {/* main */}
      <ResizablePanelGroup direction="vertical" className="min-h-0 flex-1">
        <ResizablePanel defaultSize={62} minSize={30}>
          <ResizablePanelGroup direction="horizontal">
            <ResizablePanel defaultSize={19} minSize={12} maxSize={34}>
              <MediaPool />
            </ResizablePanel>
            <ResizableHandle className="bg-zinc-800" />
            <ResizablePanel defaultSize={59} minSize={25}>
              <PreviewMonitor />
            </ResizablePanel>
            <ResizableHandle className="bg-zinc-800" />
            <ResizablePanel defaultSize={22} minSize={16} maxSize={40}>
              <Inspector />
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
        <ResizableHandle className="bg-zinc-800" withHandle />
        <ResizablePanel defaultSize={38} minSize={18}>
          <TimelinePanel />
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
