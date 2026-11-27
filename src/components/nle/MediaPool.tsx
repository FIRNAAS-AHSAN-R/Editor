'use client';
// ─────────────────────────────────────────────────────────────────────────────
// Media Pool — project folders (video/image + music subfolders), media grid,
// uploads with progress, drag-and-drop source for the timeline.
// ─────────────────────────────────────────────────────────────────────────────
import { useCallback, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  FolderPlus,
  Folder,
  FolderOpen,
  Film,
  Image as ImageIcon,
  Music2,
  MoreVertical,
  Plus,
  Trash2,
  Pencil,
  Upload,
  ChevronRight,
  ChevronDown,
  Clapperboard,
} from 'lucide-react';
import { useNleStore, kindOfAsset } from '@/lib/nle/store';
import {
  createProject,
  deleteAudio,
  deleteProjectApi,
  deleteVideo,
  refreshLibrary,
  renameProjectApi,
  thumbUrl,
  uploadMediaUrl,
  uploadWithProgress,
  formatDuration,
} from '@/lib/nle/api';
import { uid } from '@/lib/nle/types';

type View =
  | { type: 'all-video' }
  | { type: 'all-audio' }
  | { type: 'project'; projectId: string; media: 'video' | 'audio' };

export const NLE_DRAG_TYPE = 'application/x-nle-asset';

function PoolNode({
  active,
  icon,
  label,
  onClick,
  children,
  menu,
  depth = 0,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: React.ReactNode;
  onClick: () => void;
  children?: React.ReactNode;
  menu?: React.ReactNode;
  depth?: number;
}) {
  return (
    <div
      className={`group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm cursor-pointer select-none ${
        active ? 'bg-amber-500/15 text-amber-200' : 'text-zinc-300 hover:bg-zinc-800/70'
      }`}
      style={{ paddingLeft: 8 + depth * 14 }}
      onClick={onClick}
    >
      {icon}
      <span className="flex-1 truncate">{label}</span>
      {menu}
    </div>
  );
}

export function MediaPool() {
  const videos = useNleStore((s) => s.videos);
  const audios = useNleStore((s) => s.audios);
  const projects = useNleStore((s) => s.projects);
  const uploads = useNleStore((s) => s.uploads);
  const addAssetClip = useNleStore((s) => s.addAssetClip);

  const [view, setView] = useState<View>({ type: 'all-video' });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentProjectId = view.type === 'project' ? view.projectId : null;

  const shownVideos = useMemo(() => {
    if (view.type === 'all-audio') return [];
    if (view.type === 'all-video') return videos;
    return videos.filter((v) => v.projectId === currentProjectId);
  }, [videos, view, currentProjectId]);

  const shownAudios = useMemo(() => {
    if (view.type === 'all-video') return [];
    if (view.type === 'all-audio') return audios;
    return audios.filter((a) => a.projectId === currentProjectId);
  }, [audios, view, currentProjectId]);

  const isAudioView = view.type === 'all-audio' || (view.type === 'project' && view.media === 'audio');

  // ── folder ops ──
  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    try {
      const p = await createProject(name);
      await refreshLibrary();
      setExpanded((e) => new Set(e).add(p.id));
      setNewFolderOpen(false);
      setNewFolderName('');
      toast.success(`Folder "${p.name}" created`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleDeleteFolder = async (id: string, name: string) => {
    if (!confirm(`Delete folder "${name}"?\n\nFiles inside stay in "All Media" unless you also delete them.`)) return;
    try {
      await deleteProjectApi(id, false);
      if (view.type === 'project' && view.projectId === id) setView({ type: 'all-video' });
      await refreshLibrary();
      toast.success(`Folder "${name}" deleted`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleRename = async (id: string) => {
    const name = renameValue.trim();
    setRenaming(null);
    if (!name) return;
    try {
      await renameProjectApi(id, name);
      await refreshLibrary();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  // ── uploads ──
  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let failures = 0;
    for (const file of Array.from(files)) {
      const isAudio = file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name);
      const kind: 'video' | 'audio' = isAudio ? 'audio' : 'video';
      const uploadId = uid('u');
      useNleStore.getState().addUpload({ id: uploadId, name: file.name, progress: 0 });
      try {
        await uploadWithProgress(uploadMediaUrl(currentProjectId, kind, file.name), file, (frac) => {
          useNleStore.getState().patchUpload(uploadId, frac);
        });
        useNleStore.getState().finishUpload(uploadId);
        await refreshLibrary();
      } catch (e) {
        failures++;
        useNleStore.getState().finishUpload(uploadId, (e as Error).message);
        toast.error(`Upload failed: ${file.name}`, { description: (e as Error).message });
      }
    }
    if (failures === 0) toast.success('Upload complete');
  };

  const handleDeleteAsset = useCallback(async (kind: 'video' | 'audio', id: string, name: string) => {
    if (!confirm(`Delete "${name}" from the library? Clips already on the timeline will go missing.`)) return;
    try {
      if (kind === 'audio') await deleteAudio(id);
      else await deleteVideo(id);
      await refreshLibrary();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, []);

  const addToTimeline = (assetId: string, kind: 'video' | 'image' | 'audio') => {
    const id = addAssetClip(assetId, kind);
    if (!id) toast.error('No compatible track — add a track first');
  };

  const toggleExpand = (id: string) =>
    setExpanded((e) => {
      const n = new Set(e);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const folderMenu = (id: string, name: string) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        <Button variant="ghost" size="icon" className="h-5 w-5 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100">
          <MoreVertical className="h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem
          onClick={() => {
            setRenaming(id);
            setRenameValue(name);
          }}
        >
          <Pencil className="h-3.5 w-3.5 mr-2" /> Rename
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-red-400" onClick={() => handleDeleteFolder(id, name)}>
          <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="flex h-full flex-col bg-[#131315]">
      {/* header */}
      <div className="flex items-center gap-1 border-b border-zinc-800 px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Media</span>
        <div className="flex-1" />
        <Button variant="ghost" size="icon" className="h-7 w-7" title="New project folder" onClick={() => setNewFolderOpen((v) => !v)}>
          <FolderPlus className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" className="h-7 w-7" title={`Upload ${isAudioView ? 'music' : 'video / images'}`} onClick={() => fileInputRef.current?.click()}>
          <Upload className="h-4 w-4" />
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,image/*,audio/*"
          multiple
          hidden
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {/* new folder inline form */}
      {newFolderOpen && (
        <div className="border-b border-zinc-800 p-2">
          <Input
            autoFocus
            placeholder="Project folder name"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreateFolder();
              if (e.key === 'Escape') setNewFolderOpen(false);
            }}
            className="h-7 bg-zinc-900 border-zinc-700 text-sm"
          />
        </div>
      )}

      {/* folder tree */}
      <div className="border-b border-zinc-800 px-1.5 py-1.5">
        <PoolNode
          active={view.type === 'all-video'}
          icon={<Clapperboard className="h-3.5 w-3.5 shrink-0" />}
          label="All Media"
          onClick={() => setView({ type: 'all-video' })}
        />
        <PoolNode
          active={view.type === 'all-audio'}
          icon={<Music2 className="h-3.5 w-3.5 shrink-0" />}
          label="All Music"
          onClick={() => setView({ type: 'all-audio' })}
        />
        {projects.map((p) => {
          const isOpen = expanded.has(p.id);
          return (
            <div key={p.id}>
              {renaming === p.id ? (
                <Input
                  autoFocus
                  className="my-1 h-7 bg-zinc-900 border-zinc-700 text-sm"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => handleRename(p.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRename(p.id);
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <PoolNode
                  active={view.type === 'project' && view.projectId === p.id}
                  icon={
                    <span className="flex items-center shrink-0" onClick={(e) => { e.stopPropagation(); toggleExpand(p.id); }}>
                      {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    </span>
                  }
                  label={
                    <span className="flex items-center gap-1.5">
                      {isOpen ? <FolderOpen className="h-3.5 w-3.5" /> : <Folder className="h-3.5 w-3.5" />}
                      {p.name}
                    </span>
                  }
                  onClick={() => {
                    toggleExpand(p.id);
                    setView({ type: 'project', projectId: p.id, media: 'video' });
                  }}
                  menu={folderMenu(p.id, p.name)}
                />
              )}
              {isOpen && (
                <>
                  <PoolNode
                    depth={1}
                    active={view.type === 'project' && view.projectId === p.id && view.media === 'video'}
                    icon={<Film className="h-3.5 w-3.5 shrink-0" />}
                    label="Video & Images"
                    onClick={() => setView({ type: 'project', projectId: p.id, media: 'video' })}
                  />
                  <PoolNode
                    depth={1}
                    active={view.type === 'project' && view.projectId === p.id && view.media === 'audio'}
                    icon={<Music2 className="h-3.5 w-3.5 shrink-0" />}
                    label="Music"
                    onClick={() => setView({ type: 'project', projectId: p.id, media: 'audio' })}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* media grid */}
      <div className="flex-1 overflow-y-auto p-2">
        {shownVideos.length === 0 && shownAudios.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-zinc-500 text-xs px-4 text-center">
            <Upload className="h-6 w-6 opacity-50" />
            {isAudioView ? 'No music in this folder yet.' : 'No media yet. Upload videos, images or music.'}
            <Button size="sm" variant="outline" className="mt-1 border-zinc-700 text-zinc-300" onClick={() => fileInputRef.current?.click()}>
              Choose files
            </Button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          {shownVideos.map((v) => (
            <div
              key={v.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(NLE_DRAG_TYPE, JSON.stringify({ assetId: v.id, kind: kindOfAsset(v) }));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              className="group relative overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 cursor-grab active:cursor-grabbing hover:border-amber-500/50 transition-colors"
            >
              <div className="relative aspect-video bg-black">
                <img src={thumbUrl(v.id)} alt={v.name} className="h-full w-full object-cover" draggable={false} />
                <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px] font-mono text-zinc-200">
                  {formatDuration(v.duration)}
                </span>
                <span className="absolute bottom-1 left-1 rounded bg-black/70 p-0.5 text-zinc-200">
                  {v.kind === 'image' ? <ImageIcon className="h-3 w-3" /> : <Film className="h-3 w-3" />}
                </span>
              </div>
              <div className="truncate px-1.5 py-1 text-[11px] text-zinc-400" title={v.name}>
                {v.name}
              </div>
              <div className="absolute right-1 top-1 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <Button
                  variant="secondary"
                  size="icon"
                  className="h-5 w-5 bg-zinc-800/90 hover:bg-amber-600"
                  title="Add to timeline"
                  onClick={() => addToTimeline(v.id, kindOfAsset(v))}
                >
                  <Plus className="h-3 w-3" />
                </Button>
                <Button
                  variant="secondary"
                  size="icon"
                  className="h-5 w-5 bg-zinc-800/90 hover:bg-red-600"
                  title="Delete from library"
                  onClick={() => handleDeleteAsset('video', v.id, v.name)}
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            </div>
          ))}

          {shownAudios.map((a) => (
            <div
              key={a.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(NLE_DRAG_TYPE, JSON.stringify({ assetId: a.id, kind: 'audio' }));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              className="group relative flex items-center gap-2 overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 p-2 cursor-grab active:cursor-grabbing hover:border-emerald-500/50 transition-colors"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-emerald-900/40 text-emerald-400">
                <Music2 className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] text-zinc-300" title={a.name}>
                  {a.name}
                </div>
                <div className="text-[10px] text-zinc-500 font-mono">{formatDuration(a.duration)}</div>
              </div>
              <div className="flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <Button variant="secondary" size="icon" className="h-5 w-5 bg-zinc-800/90 hover:bg-emerald-600" title="Add to timeline" onClick={() => addToTimeline(a.id, 'audio')}>
                  <Plus className="h-3 w-3" />
                </Button>
                <Button variant="secondary" size="icon" className="h-5 w-5 bg-zinc-800/90 hover:bg-red-600" title="Delete from library" onClick={() => handleDeleteAsset('audio', a.id, a.name)}>
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* uploads */}
      {uploads.length > 0 && (
        <div className="border-t border-zinc-800 p-2 space-y-2">
          {uploads.map((u) => (
            <div key={u.id}>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="truncate text-zinc-400">{u.name}</span>
                <span className={u.error ? 'text-red-400' : 'text-zinc-500'}>
                  {u.error ? 'failed' : `${Math.round(u.progress * 100)}%`}
                </span>
              </div>
              <Progress value={u.progress * 100} className="h-1" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
