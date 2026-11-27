// Render job manager: queue, concurrency, ffmpeg progress parsing
import { spawn, ChildProcess } from 'child_process';
import { ffmpegBin } from './probe';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { getAudioAsset, getVideoAsset, DIRS, mediaPath, audioPath } from './storage';
import { CombineSpec, CROP_PRESETS, EditSettings, JobInfo, OverlayLayer, QualityPreset, VideoAsset, AudioAsset } from './types';
import {
  buildCommand,
  buildConcatCommand,
  buildSegmentCommand,
  computeCombineTarget,
  escapeConcatPath,
  sanitizeOutputName,
  OverlayInput,
} from './command';
import { clampSettings } from './cropMath';
import { TimelineRenderSpec } from '../nle/types';
import { buildTimelineCommand, resolveTimelineAssets } from './timelineRender';

interface InternalJob extends JobInfo {
  process?: ChildProcess | null;
  assPath?: string;
  outputPath?: string;
  /** combine jobs: intermediate segment/ass/list files to clean up */
  tempFiles?: string[];
}

export type JobKindFull = 'single' | 'combine' | 'timeline';

interface ResolvedClip {
  video: VideoAsset;
  settings: EditSettings;
  music: AudioAsset | null;
  overlays: OverlayInput[];
}

const CONCURRENCY = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 3)));

/** Resolve overlay layers into file paths + probe info; throws on missing assets */
function resolveOverlays(layers: OverlayLayer[]): OverlayInput[] {
  const out: OverlayInput[] = [];
  for (const layer of layers ?? []) {
    if (!layer?.assetId) continue;
    if (layer.end - layer.start < 0.05) continue;
    const asset = getVideoAsset(layer.assetId);
    if (!asset) throw new Error(`Overlay asset not found: ${layer.assetId}`);
    const p = mediaPath(asset);
    if (!fs.existsSync(p)) throw new Error(`Overlay file missing: ${asset.fileName}`);
    out.push({
      layer,
      path: p,
      width: asset.width,
      height: asset.height,
      hasAudio: layer.kind === 'video' ? asset.hasAudio : false,
    });
  }
  return out;
}

export class RenderJobManager {
  private jobs = new Map<string, InternalJob>();
  private order: string[] = [];
  private active = 0;
  private pendingSettings = new Map<string, EditSettings>();
  private pendingCombine = new Map<string, CombineSpec>();
  private pendingTimeline = new Map<string, TimelineRenderSpec>();

  queueJob(videoId: string, settings: EditSettings): { job: JobInfo | null; error?: string } {
    const video = getVideoAsset(videoId);
    if (!video) return { job: null, error: `Video not found: ${videoId}` };
    if (!fs.existsSync(mediaPath(video))) {
      return { job: null, error: `Video file missing: ${video.fileName}` };
    }
    try {
      resolveOverlays(settings.overlays ?? []);
    } catch (e) {
      return { job: null, error: (e as Error).message };
    }

    const id = randomUUID();
    const job: InternalJob = {
      id,
      videoId,
      videoName: video.name,
      kind: 'single',
      clipCount: null,
      status: 'queued',
      progress: 0,
      speed: null,
      eta: null,
      error: null,
      outputName: null,
      outputSize: null,
      outputUrl: null,
      outputDims: null,
      outputDuration: null,
      renderMs: null,
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
    };
    this.jobs.set(id, job);
    this.order.push(id);
    // stash settings keyed by job
    this.pendingSettings.set(id, settings);

    this.tryNext();
    return { job: this.toInfo(job) };
  }

  queueCombineJob(spec: CombineSpec): { job: JobInfo | null; error?: string } {
    const clips = Array.isArray(spec.clips) ? spec.clips : [];
    if (clips.length < 2) return { job: null, error: 'Select at least 2 clips to combine' };
    if (clips.length > 30) return { job: null, error: 'Too many clips to combine (max 30)' };
    for (const c of clips) {
      if (!c?.videoId || !c?.settings) return { job: null, error: 'Each clip needs a video and its settings' };
      const video = getVideoAsset(c.videoId);
      if (!video) return { job: null, error: `Video not found: ${c.videoId}` };
      if (!fs.existsSync(mediaPath(video))) {
        return { job: null, error: `Video file missing: ${video.fileName}` };
      }
      try {
        resolveOverlays(c.settings.overlays ?? []);
      } catch (e) {
        return { job: null, error: `Clip “${video.name}”: ${(e as Error).message}` };
      }
    }

    const id = randomUUID();
    const displayName = spec.name?.trim() ? spec.name.trim() : `Combined ${clips.length} clips`;
    const job: InternalJob = {
      id,
      videoId: '', // combined jobs are not tied to a single library video
      videoName: displayName,
      kind: 'combine',
      clipCount: clips.length,
      status: 'queued',
      progress: 0,
      speed: null,
      eta: null,
      error: null,
      outputName: null,
      outputSize: null,
      outputUrl: null,
      outputDims: null,
      outputDuration: null,
      renderMs: null,
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
    };
    this.jobs.set(id, job);
    this.order.push(id);
    this.pendingCombine.set(id, spec);

    this.tryNext();
    return { job: this.toInfo(job) };
  }

  /** Queue a full multi-track timeline render (one ffmpeg composite). */
  queueTimelineJob(spec: TimelineRenderSpec): { job: JobInfo | null; error?: string } {
    if (!Array.isArray(spec.clips) || spec.clips.length === 0) {
      return { job: null, error: 'Timeline is empty — add clips first' };
    }
    if (spec.clips.length > 60) return { job: null, error: 'Too many clips (max 60)' };
    const total = spec.clips.reduce((m, c) => Math.max(m, (c.start ?? 0) + (c.duration ?? 0)), 0);
    if (!(total > 0.1)) return { job: null, error: 'Timeline is empty' };
    try {
      resolveTimelineAssets(spec, getVideoAsset, getAudioAsset, (v) => (fs.existsSync(mediaPath(v)) ? mediaPath(v) : null), (a) => (fs.existsSync(audioPath(a.fileName)) ? audioPath(a.fileName) : null));
    } catch (e) {
      return { job: null, error: (e as Error).message };
    }

    const id = randomUUID();
    const job: InternalJob = {
      id,
      videoId: '',
      videoName: spec.name?.trim() ? spec.name.trim() : 'Timeline export',
      kind: 'timeline',
      clipCount: spec.clips.length,
      status: 'queued',
      progress: 0,
      speed: null,
      eta: null,
      error: null,
      outputName: null,
      outputSize: null,
      outputUrl: null,
      outputDims: `${spec.width}x${spec.height}`,
      outputDuration: total,
      renderMs: null,
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
    };
    this.jobs.set(id, job);
    this.order.push(id);
    this.pendingTimeline.set(id, spec);
    this.tryNext();
    return { job: this.toInfo(job) };
  }

  private toInfo(j: InternalJob): JobInfo {
    return {
      id: j.id,
      videoId: j.videoId,
      videoName: j.videoName,
      kind: j.kind ?? 'single',
      clipCount: j.clipCount ?? null,
      status: j.status,
      progress: j.progress,
      speed: j.speed,
      eta: j.eta,
      error: j.error,
      outputName: j.outputName,
      outputSize: j.outputSize,
      outputUrl: j.outputUrl,
      outputDims: j.outputDims,
      outputDuration: j.outputDuration,
      renderMs: j.renderMs,
      createdAt: j.createdAt,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
    };
  }

  private tryNext() {
    while (this.active < CONCURRENCY) {
      const nextId = this.order.find((id) => this.jobs.get(id)?.status === 'queued');
      if (!nextId) return;
      const job = this.jobs.get(nextId)!;
      if (job.kind === 'combine') {
        const spec = this.pendingCombine.get(nextId);
        this.pendingCombine.delete(nextId);
        if (!spec) {
          job.status = 'error';
          job.error = 'Missing combine settings';
          job.finishedAt = Date.now();
          continue;
        }
        this.active++;
        this.runCombineJob(job, spec)
          .catch(() => {})
          .finally(() => {
            this.active--;
            this.tryNext();
          });
      } else if (job.kind === 'timeline') {
        const spec = this.pendingTimeline.get(nextId);
        this.pendingTimeline.delete(nextId);
        if (!spec) {
          job.status = 'error';
          job.error = 'Missing timeline spec';
          job.finishedAt = Date.now();
          continue;
        }
        this.active++;
        this.runTimelineJob(job, spec)
          .catch(() => {})
          .finally(() => {
            this.active--;
            this.tryNext();
          });
      } else {
        const settings = this.pendingSettings.get(nextId);
        this.pendingSettings.delete(nextId);
        if (!settings) {
          job.status = 'error';
          job.error = 'Missing settings';
          job.finishedAt = Date.now();
          continue;
        }
        this.active++;
        this.runJob(job, settings)
          .catch(() => {})
          .finally(() => {
            this.active--;
            this.tryNext();
          });
      }
    }
  }

  /**
   * Run one ffmpeg process. Resolves on exit code 0 (or if the job was canceled),
   * rejects with the ffmpeg stderr tail otherwise.
   * progress: duration = this process's output length; baseFrac/weightFrac map it
   * onto the job's overall 0-100 progress; etaExtraSec = render time still to come
   * after this process (combine jobs).
   */
  private runProcess(
    job: InternalJob,
    args: string[],
    progress: { duration: number; baseFrac: number; weightFrac: number; etaExtraSec?: number }
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const proc = spawn(ffmpegBin(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
      job.process = proc;

      let stdoutBuf = '';
      let stderrTail = '';
      const { duration, baseFrac, weightFrac, etaExtraSec = 0 } = progress;

      proc.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString();
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() ?? '';
        let outTime: number | null = null;
        let speed: number | null = null;
        let blockEnd = false;
        for (const line of lines) {
          const [k, v] = line.split('=');
          if (k === 'out_time_us') outTime = parseFloat(v) / 1e6;
          else if (k === 'speed') speed = parseFloat(v);
          else if (k === 'progress' && v === 'end') blockEnd = true;
        }
        if (outTime !== null || speed !== null) {
          if (outTime !== null && duration > 0) {
            const frac = Math.max(0, Math.min(1, outTime / duration));
            job.progress = Math.min(99.5, baseFrac * 100 + frac * weightFrac * 100);
            if (speed && speed > 0) {
              job.eta = Math.max(0, (duration - outTime) / speed + etaExtraSec);
            }
          }
          if (speed) job.speed = speed;
        }
        if (blockEnd) {
          job.progress = Math.min(99.9, (baseFrac + weightFrac) * 100);
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-1200);
      });

      proc.on('error', (err) => {
        job.process = null;
        reject(new Error(`Failed to start ffmpeg: ${err.message}`));
      });

      proc.on('close', (code) => {
        job.process = null;
        if (job.status === 'canceled') {
          resolve();
          return;
        }
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(stderrTail.slice(-600) || `ffmpeg exited with code ${code}`));
        }
      });
    });
  }

  private cleanupAss(job: InternalJob) {
    if (job.assPath) {
      try {
        fs.unlinkSync(job.assPath);
      } catch {}
      job.assPath = undefined;
    }
  }

  private cleanupFiles(job: InternalJob) {
    if (job.outputPath) {
      try {
        fs.unlinkSync(job.outputPath);
      } catch {}
    }
    if (job.tempFiles) {
      for (const f of job.tempFiles) {
        try {
          fs.unlinkSync(f);
        } catch {}
      }
      job.tempFiles = [];
    }
    this.cleanupAss(job);
  }

  private async runJob(job: InternalJob, settings: EditSettings): Promise<void> {
    const video = getVideoAsset(job.videoId);
    if (!video) {
      job.status = 'error';
      job.error = 'Video no longer exists';
      job.finishedAt = Date.now();
      return;
    }
    const music = settings.music?.enabled && settings.music.audioId ? getAudioAsset(settings.music.audioId) : null;

    let overlays: OverlayInput[] = [];
    let built;
    try {
      overlays = resolveOverlays(settings.overlays ?? []);
      built = buildCommand(video, settings, music, overlays, job.id);
    } catch (e) {
      job.status = 'error';
      job.error = `Build failed: ${(e as Error).message}`;
      job.finishedAt = Date.now();
      return;
    }

    // write ass file
    if (built.assContent) {
      fs.writeFileSync(path.join(DIRS.tmp, `${job.id}.ass`), built.assContent, 'utf-8');
      job.assPath = path.join(DIRS.tmp, `${job.id}.ass`);
    }
    job.outputPath = built.outputPath;
    job.outputName = built.outputName;
    job.outputDims = `${built.outputDims.w}x${built.outputDims.h}`;
    job.outputDuration = built.duration;
    job.status = 'processing';
    job.startedAt = Date.now();

    try {
      await this.runProcess(job, built.args, { duration: built.duration, baseFrac: 0, weightFrac: 1 });
    } catch (e) {
      if ((job.status as string) !== 'canceled') {
        job.status = 'error';
        job.error = (e as Error).message;
        this.cleanupFiles(job);
      }
      job.finishedAt = Date.now();
      this.cleanupAss(job);
      return;
    }

    if ((job.status as string) === 'canceled') {
      this.cleanupFiles(job);
      job.finishedAt = Date.now();
      return;
    }

    const stat = fs.existsSync(built.outputPath) ? fs.statSync(built.outputPath) : null;
    if (stat && stat.size >= 1000) {
      job.status = 'done';
      job.progress = 100;
      job.speed = null;
      job.eta = null;
      job.outputSize = stat.size;
      job.outputUrl = `/api/render/download/${job.id}`;
      job.renderMs = Date.now() - (job.startedAt ?? Date.now());
    } else {
      job.status = 'error';
      job.error = 'Output file empty — source may be corrupted';
      this.cleanupFiles(job);
    }
    job.finishedAt = Date.now();
    this.cleanupAss(job);
  }

  /** Combine: render each clip as a uniform segment, then losslessly stitch them. */
  private async runCombineJob(job: InternalJob, spec: CombineSpec): Promise<void> {
    job.status = 'processing';
    job.startedAt = Date.now();

    const tempFiles: string[] = [];
    job.tempFiles = tempFiles;
    const quality: QualityPreset = (['draft', 'standard', 'high'] as const).includes(spec.quality)
      ? spec.quality
      : 'standard';
    const fit = spec.fit === 'fit' ? 'fit' : 'fill';

    try {
      // resolve + clamp every clip up front (also re-validates against the manifest)
      const resolved: ResolvedClip[] = [];
      for (const c of spec.clips) {
        const video = getVideoAsset(c.videoId);
        if (!video) throw new Error(`Video no longer exists: ${c.videoId}`);
        const music =
          c.settings?.music?.enabled && c.settings.music.audioId ? getAudioAsset(c.settings.music.audioId) : null;
        const settings = clampSettings(c.settings, video, music);
        const overlays = resolveOverlays(settings.overlays ?? []);
        resolved.push({ video, settings, music, overlays });
      }
      if (resolved.length < 2) throw new Error('Need at least 2 clips to combine');

      // shared output resolution
      let target: { w: number; h: number };
      if (spec.target !== 'first' && spec.target in CROP_PRESETS) {
        const p = CROP_PRESETS[spec.target as keyof typeof CROP_PRESETS];
        target = { w: p.w, h: p.h };
      } else {
        target = computeCombineTarget(resolved[0].video, resolved[0].settings);
      }

      const durations = resolved.map((r) => Math.max(0.3, r.settings.trimEnd - r.settings.trimStart));
      const totalDur = durations.reduce((a, b) => a + b, 0);

      const segments: string[] = [];
      let doneDur = 0;
      for (let i = 0; i < resolved.length; i++) {
        if ((job.status as string) === 'canceled') return;
        const { video, settings, music, overlays } = resolved[i];
        const fileBase = `${job.id}_seg${i}`;
        const built = buildSegmentCommand(video, settings, music, overlays, fileBase, { target, fit, quality });
        if (built.assContent) {
          const assPath = path.join(DIRS.tmp, `${fileBase}.ass`);
          fs.writeFileSync(assPath, built.assContent, 'utf-8');
          tempFiles.push(assPath);
        }
        segments.push(built.outputPath);
        tempFiles.push(built.outputPath);

        const remainingAfter = totalDur - doneDur - durations[i];
        await this.runProcess(job, built.args, {
          duration: built.duration,
          baseFrac: doneDur / totalDur,
          weightFrac: durations[i] / totalDur,
          etaExtraSec: remainingAfter,
        });
        doneDur += durations[i];
      }

      if ((job.status as string) === 'canceled') return;

      // stitch segments losslessly
      const listPath = path.join(DIRS.tmp, `${job.id}_concat.txt`);
      fs.writeFileSync(listPath, segments.map((p) => `file '${escapeConcatPath(p)}'`).join('\n') + '\n', 'utf-8');
      tempFiles.push(listPath);

      const outputPath = path.join(DIRS.output, `${job.id}.mp4`);
      job.outputPath = outputPath;
      job.outputName = `${sanitizeOutputName(spec.name || 'combined')}_combined.mp4`;
      job.outputDims = `${target.w}x${target.h}`;
      job.outputDuration = totalDur;
      job.progress = Math.max(job.progress, 99.6);

      await this.runProcess(job, buildConcatCommand(listPath, outputPath), {
        duration: 0,
        baseFrac: 1,
        weightFrac: 0,
      });

      if ((job.status as string) === 'canceled') return;

      const stat = fs.existsSync(outputPath) ? fs.statSync(outputPath) : null;
      if (!stat || stat.size < 1000) throw new Error('Stitching failed — produced empty output');

      job.status = 'done';
      job.progress = 100;
      job.speed = null;
      job.eta = null;
      job.outputSize = stat.size;
      job.outputUrl = `/api/render/download/${job.id}`;
      job.renderMs = Date.now() - (job.startedAt ?? Date.now());
    } catch (e) {
      if ((job.status as string) !== 'canceled') {
        job.status = 'error';
        job.error = ((e as Error).message || 'Combine failed').slice(0, 600);
        this.cleanupFiles(job);
      }
    } finally {
      // segments / ass / list files are always disposable
      for (const f of tempFiles) {
        try {
          fs.unlinkSync(f);
        } catch {}
      }
      job.tempFiles = [];
      job.finishedAt = Date.now();
    }
  }

  /** Render the entire multi-track timeline in one ffmpeg composite pass. */
  private async runTimelineJob(job: InternalJob, spec: TimelineRenderSpec): Promise<void> {
    job.status = 'processing';
    job.startedAt = Date.now();

    try {
      const resolved = resolveTimelineAssets(
        spec,
        getVideoAsset,
        getAudioAsset,
        (v) => (fs.existsSync(mediaPath(v)) ? mediaPath(v) : null),
        (a) => (fs.existsSync(audioPath(a.fileName)) ? audioPath(a.fileName) : null)
      );
      const built = buildTimelineCommand(spec, resolved, job.id);

      if (built.assContent) {
        const assPath = path.join(DIRS.tmp, `${job.id}.ass`);
        fs.writeFileSync(assPath, built.assContent, 'utf-8');
        job.assPath = assPath;
      }
      job.outputPath = built.outputPath;
      job.outputName = built.outputName;
      job.outputDims = `${built.dims.w}x${built.dims.h}`;
      job.outputDuration = built.duration;

      await this.runProcess(job, built.args, { duration: built.duration, baseFrac: 0, weightFrac: 1 });

      if ((job.status as string) === 'canceled') {
        this.cleanupFiles(job);
        job.finishedAt = Date.now();
        return;
      }

      const stat = fs.existsSync(built.outputPath) ? fs.statSync(built.outputPath) : null;
      if (!stat || stat.size < 1000) throw new Error('Render produced empty output — check source files');

      job.status = 'done';
      job.progress = 100;
      job.speed = null;
      job.eta = null;
      job.outputSize = stat.size;
      job.outputUrl = `/api/render/download/${job.id}`;
      job.renderMs = Date.now() - (job.startedAt ?? Date.now());
    } catch (e) {
      if ((job.status as string) !== 'canceled') {
        job.status = 'error';
        job.error = ((e as Error).message || 'Timeline render failed').slice(0, 600);
        this.cleanupFiles(job);
      }
    } finally {
      job.finishedAt = Date.now();
      this.cleanupAss(job);
    }
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (job.status === 'queued') {
      job.status = 'canceled';
      job.finishedAt = Date.now();
      this.pendingSettings.delete(id);
      this.pendingCombine.delete(id);
      this.pendingTimeline.delete(id);
      return true;
    }
    if (job.status === 'processing' && job.process) {
      job.status = 'canceled';
      job.finishedAt = Date.now();
      job.process.kill('SIGKILL');
      return true;
    }
    return false;
  }

  remove(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (job.status === 'processing' || job.status === 'queued') return false;
    if (job.outputPath) {
      try {
        fs.unlinkSync(job.outputPath);
      } catch {}
    }
    this.jobs.delete(id);
    this.order = this.order.filter((x) => x !== id);
    return true;
  }

  get(id: string): JobInfo | null {
    const j = this.jobs.get(id);
    return j ? this.toInfo(j) : null;
  }

  getOutputPath(id: string): string | null {
    const j = this.jobs.get(id);
    if (!j || j.status !== 'done' || !j.outputPath) return null;
    return fs.existsSync(j.outputPath) ? j.outputPath : null;
  }

  getStatuses(): JobInfo[] {
    return this.order
      .map((id) => this.jobs.get(id))
      .filter((j): j is InternalJob => !!j)
      .map((j) => this.toInfo(j))
      .reverse(); // newest first
  }

  getDoneOutputs(): { path: string; name: string }[] {
    return this.order
      .map((id) => this.jobs.get(id))
      .filter((j): j is InternalJob => !!j && j.status === 'done' && !!j.outputPath && fs.existsSync(j.outputPath))
      .map((j) => ({ path: j.outputPath!, name: j.outputName ?? 'clip.mp4' }));
  }
}

const g = globalThis as unknown as { __clipcuratorJobsV3?: RenderJobManager };
let jm = g.__clipcuratorJobsV3;
// replace stale singletons from before hot reloads (missing newer methods)
if (!jm || typeof jm.queueTimelineJob !== 'function') {
  jm = new RenderJobManager();
  g.__clipcuratorJobsV3 = jm;
}
export const jobManager = jm;
