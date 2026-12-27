import type {
  AudioAsset,
  CameraMotion,
  ProjectSettings,
  TimelineAudioClip,
  TimelineData,
  TimelineTitleClip,
  TimelineVideoClip,
  VideoClipAsset,
} from "../types";
import { getAspectDimensions } from "../types";

export class FrameImageCache {
  private cache = new Map<string, HTMLImageElement>();
  private pending = new Set<string>();
  private onLoadCallback?: () => void;

  constructor(onLoad?: () => void) {
    this.onLoadCallback = onLoad;
  }

  get(src: string): HTMLImageElement | null {
    const existing = this.cache.get(src);
    if (existing && existing.complete && existing.naturalWidth > 0) {
      return existing;
    }
    if (!this.pending.has(src)) {
      this.pending.add(src);
      const img = new Image();
      if (!src.startsWith("data:") && !src.startsWith("blob:")) {
        img.crossOrigin = "anonymous";
      }
      img.onload = () => {
        this.cache.set(src, img);
        this.pending.delete(src);
        this.onLoadCallback?.();
      };
      img.onerror = () => {
        this.pending.delete(src);
      };
      img.src = src;
    }
    return null;
  }

  async preload(urls: string[]): Promise<void> {
    await Promise.all(
      urls.map((url) => {
        const cached = this.cache.get(url);
        if (cached && cached.complete && cached.naturalWidth > 0) {
          return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          const img = new Image();
          if (!url.startsWith("data:") && !url.startsWith("blob:")) {
            img.crossOrigin = "anonymous";
          }
          img.onload = () => {
            this.cache.set(url, img);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
        });
      }),
    );
  }
}

export class VideoElementCache {
  private entries = new Map<string, { el: HTMLVideoElement; url: string }>();
  private onReadyCallback?: () => void;

  constructor(onReady?: () => void) {
    this.onReadyCallback = onReady;
  }

  private ensureEntry(key: string, url: string): HTMLVideoElement {
    const existing = this.entries.get(key);
    if (existing && existing.url === url) {
      return existing.el;
    }
    if (existing) {
      existing.el.pause();
      existing.el.removeAttribute("src");
      existing.el.load();
    }
    const el = document.createElement("video");
    el.src = url;
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    el.crossOrigin = "anonymous";
    el.addEventListener("loadeddata", () => this.onReadyCallback?.());
    el.addEventListener("seeked", () => this.onReadyCallback?.());
    this.entries.set(key, { el, url });
    return el;
  }

  getSynced(
    key: string,
    url: string,
    targetTime: number,
    isPlaying: boolean,
    playbackRate: number,
  ): HTMLVideoElement | null {
    const el = this.ensureEntry(key, url);
    const rate = Math.max(0.25, Math.min(4, playbackRate || 1));
    if (Math.abs(el.playbackRate - rate) > 0.01) {
      el.playbackRate = rate;
    }

    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const clamped = dur > 0 ? Math.max(0, Math.min(dur - 0.01, targetTime)) : Math.max(0, targetTime);

    if (isPlaying) {
      if (Math.abs(el.currentTime - clamped) > 0.28) {
        try {
          el.currentTime = clamped;
        } catch {
          // ignore unbuffered seek
        }
      }
      if (el.paused) {
        el.play().catch(() => {});
      }
    } else {
      if (!el.paused) {
        el.pause();
      }
      if (Math.abs(el.currentTime - clamped) > 0.03 && !el.seeking) {
        try {
          el.currentTime = clamped;
        } catch {
          // ignore unbuffered seek
        }
      }
    }

    return el.readyState >= 2 && el.videoWidth > 0 ? el : null;
  }

  preload(clips: Array<{ key: string; url: string }>): Promise<void> {
    return Promise.all(
      clips.map(({ key, url }) => {
        const el = this.ensureEntry(key, url);
        if (el.readyState >= 2) return Promise.resolve();
        return new Promise<void>((resolve) => {
          const done = () => {
            el.removeEventListener("loadeddata", done);
            el.removeEventListener("error", done);
            resolve();
          };
          el.addEventListener("loadeddata", done);
          el.addEventListener("error", done);
          window.setTimeout(done, 4000);
        });
      }),
    ).then(() => undefined);
  }

  pauseAllExcept(activeKeys: Set<string>): void {
    for (const [key, entry] of this.entries.entries()) {
      if (!activeKeys.has(key) && !entry.el.paused) {
        entry.el.pause();
      }
    }
  }

  pauseAll(): void {
    for (const entry of this.entries.values()) {
      if (!entry.el.paused) entry.el.pause();
    }
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      entry.el.pause();
      entry.el.removeAttribute("src");
      entry.el.load();
    }
    this.entries.clear();
  }
}

export function getTimelineDuration(timeline: TimelineData): number {
  let maxEnd = 0;
  for (const c of timeline.videoClips) {
    maxEnd = Math.max(maxEnd, c.startTime + c.duration);
  }
  for (const t of timeline.titleClips) {
    maxEnd = Math.max(maxEnd, t.startTime + t.duration);
  }
  for (const a of timeline.audioClips) {
    maxEnd = Math.max(maxEnd, a.startTime + a.duration);
  }
  return Math.max(4, Number(maxEnd.toFixed(2)));
}

function getMotionTransform(
  motion: CameraMotion,
  progress: number,
): { scale: number; tx: number; ty: number } {
  const p = Math.max(0, Math.min(1, progress));
  // Gentle smooth easing
  const e = p * p * (3 - 2 * p);
  switch (motion) {
    case "zoom-in":
      return { scale: 1.0 + e * 0.12, tx: 0, ty: 0 };
    case "zoom-out":
      return { scale: 1.12 - e * 0.12, tx: 0, ty: 0 };
    case "pan-left":
      return { scale: 1.09, tx: 0.04 - e * 0.08, ty: 0 };
    case "pan-right":
      return { scale: 1.09, tx: -0.04 + e * 0.08, ty: 0 };
    case "float":
      return {
        scale: 1.06 + Math.sin(p * Math.PI) * 0.03,
        tx: Math.sin(p * Math.PI * 2) * 0.015,
        ty: Math.cos(p * Math.PI * 2) * 0.012,
      };
    case "none":
    default:
      return { scale: 1, tx: 0, ty: 0 };
  }
}

function getClipFrameUrl(
  clip: TimelineVideoClip,
  asset: VideoClipAsset | undefined,
  timelineTime: number,
): string | null {
  if (!asset || asset.frames.length === 0) return null;
  const elapsed = (timelineTime - clip.startTime) * clip.speed + clip.trimStart;
  const baseDur = Math.max(0.05, asset.duration || clip.sourceDuration || 1);
  const clamped = Math.max(0, Math.min(baseDur - 0.0001, elapsed));
  const norm = clamped / baseDur;
  const idx = Math.min(asset.frames.length - 1, Math.max(0, Math.floor(norm * asset.frames.length)));
  return asset.frames[idx]?.dataUrl || null;
}

type RenderableSource = HTMLImageElement | HTMLVideoElement;

function getSourceDims(src: RenderableSource): { w: number; h: number } {
  if (src instanceof HTMLVideoElement) {
    return { w: src.videoWidth || 1280, h: src.videoHeight || 720 };
  }
  return { w: src.naturalWidth || 1280, h: src.naturalHeight || 720 };
}

function getClipSource(
  clip: TimelineVideoClip,
  asset: VideoClipAsset | undefined,
  timelineTime: number,
  imageCache: FrameImageCache,
  videoCache: VideoElementCache | undefined,
  isPlaying: boolean,
  activeVideoKeys: Set<string>,
): RenderableSource | null {
  if (!asset) return null;

  if (asset.mediaKind === "video" && asset.videoUrl && videoCache) {
    const sourceTime = Math.max(0, (timelineTime - clip.startTime) * clip.speed + clip.trimStart);
    activeVideoKeys.add(clip.id);
    const vid = videoCache.getSynced(clip.id, asset.videoUrl, sourceTime, isPlaying, clip.speed);
    if (vid) return vid;
    // Fallback to nearest captured thumbnail while video buffers
    const fallbackUrl = getClipFrameUrl(clip, asset, timelineTime);
    return fallbackUrl ? imageCache.get(fallbackUrl) : null;
  }

  const url = getClipFrameUrl(clip, asset, timelineTime);
  return url ? imageCache.get(url) : null;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: RenderableSource,
  width: number,
  height: number,
  clip: TimelineVideoClip,
  progress: number,
  extraOffsetX = 0,
  extraScale = 1,
  extraAlpha = 1,
) {
  const { scale: motionScale, tx, ty } = getMotionTransform(clip.motion, progress);
  const { w: srcW, h: srcH } = getSourceDims(img);
  const imgAspect = srcW / Math.max(1, srcH);
  const canvasAspect = width / Math.max(1, height);

  let drawW = width;
  let drawH = height;
  if (imgAspect > canvasAspect) {
    drawH = height;
    drawW = height * imgAspect;
  } else {
    drawW = width;
    drawH = width / imgAspect;
  }

  const totalScale = motionScale * clip.scale * extraScale;
  const cx = width / 2 + (clip.offsetX + tx) * width + extraOffsetX;
  const cy = height / 2 + (clip.offsetY + ty) * height;

  ctx.save();
  ctx.globalCompositeOperation = clip.blendMode || "source-over";
  ctx.globalAlpha = Math.max(0, Math.min(1, clip.opacity * extraAlpha));

  const g = clip.grade;
  const filterParts: string[] = [];
  if (Math.abs(g.brightness - 1) > 0.01) filterParts.push(`brightness(${g.brightness})`);
  if (Math.abs(g.contrast - 1) > 0.01) filterParts.push(`contrast(${g.contrast})`);
  if (Math.abs(g.saturation - 1) > 0.01) filterParts.push(`saturate(${g.saturation})`);
  if (g.sepia > 0.01) filterParts.push(`sepia(${g.sepia})`);
  ctx.filter = filterParts.length > 0 ? filterParts.join(" ") : "none";

  ctx.translate(cx, cy);
  ctx.scale(totalScale, totalScale);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  if (g.vignette > 0.01 && clip.trackId === "V1") {
    ctx.save();
    const grad = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.3,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72,
    );
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, g.vignette * 0.9)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}

function drawTitleClip(
  ctx: CanvasRenderingContext2D,
  title: TimelineTitleClip,
  time: number,
  width: number,
  height: number,
) {
  const localT = time - title.startTime;
  if (localT < 0 || localT > title.duration) return;

  let alpha = 1;
  if (title.fadeIn > 0 && localT < title.fadeIn) {
    alpha = Math.min(alpha, localT / title.fadeIn);
  }
  if (title.fadeOut > 0 && localT > title.duration - title.fadeOut) {
    alpha = Math.min(alpha, (title.duration - localT) / title.fadeOut);
  }
  alpha = Math.max(0, Math.min(1, alpha));
  if (alpha <= 0.01) return;

  const scaleFactor = height / 720;
  const mainSize = Math.round(title.fontSize * scaleFactor);
  const subSize = Math.max(12, Math.round(mainSize * 0.42));

  let anchorY = height * 0.5;
  if (title.position === "top") anchorY = height * 0.16;
  if (title.position === "bottom") anchorY = height * 0.8;

  ctx.save();
  ctx.globalAlpha = alpha;

  if (title.scrim) {
    const scrimGrad =
      title.position === "top"
        ? ctx.createLinearGradient(0, 0, 0, height * 0.38)
        : title.position === "bottom"
          ? ctx.createLinearGradient(0, height * 0.58, 0, height)
          : ctx.createRadialGradient(
              width / 2,
              height / 2,
              height * 0.08,
              width / 2,
              height / 2,
              height * 0.65,
            );

    if (title.position === "center") {
      scrimGrad.addColorStop(0, "rgba(0,0,0,0.45)");
      scrimGrad.addColorStop(1, "rgba(0,0,0,0)");
    } else if (title.position === "top") {
      scrimGrad.addColorStop(0, "rgba(0,0,0,0.68)");
      scrimGrad.addColorStop(1, "rgba(0,0,0,0)");
    } else {
      scrimGrad.addColorStop(0, "rgba(0,0,0,0)");
      scrimGrad.addColorStop(1, "rgba(0,0,0,0.72)");
    }
    ctx.fillStyle = scrimGrad;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 16 * scaleFactor;
  ctx.shadowOffsetY = 2 * scaleFactor;

  ctx.fillStyle = title.color || "#F9FAFB";
  ctx.font = `600 ${mainSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(title.text, width / 2, title.subtitle ? anchorY - subSize * 0.6 : anchorY);

  if (title.subtitle) {
    ctx.fillStyle = "rgba(243, 244, 246, 0.82)";
    ctx.font = `400 ${subSize}px "DM Sans", sans-serif`;
    ctx.fillText(title.subtitle, width / 2, anchorY + mainSize * 0.56);
  }

  ctx.restore();
}

// Reusable subtle film grain tile for crisp performance
let cachedGrainCanvas: HTMLCanvasElement | null = null;
function getGrainCanvas(): HTMLCanvasElement {
  if (cachedGrainCanvas) return cachedGrainCanvas;
  const c = document.createElement("canvas");
  c.width = 160;
  c.height = 160;
  const gctx = c.getContext("2d");
  if (gctx) {
    const img = gctx.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.floor(Math.random() * 255);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 20;
    }
    gctx.putImageData(img, 0, 0);
  }
  cachedGrainCanvas = c;
  return c;
}

export function renderTimelineFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  timeline: TimelineData,
  assets: VideoClipAsset[],
  settings: ProjectSettings,
  imageCache: FrameImageCache,
  videoCache?: VideoElementCache,
  isPlaying = false,
): void {
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const trackMap = new Map(timeline.tracks.map((t) => [t.id, t]));
  const activeVideoKeys = new Set<string>();

  ctx.save();
  ctx.fillStyle = settings.backgroundColor || "#050607";
  ctx.fillRect(0, 0, width, height);

  // Render video tracks from bottom (V1) to top (V2)
  const videoOrder: Array<"V1" | "V2"> = ["V1", "V2"];

  for (const trackId of videoOrder) {
    const track = trackMap.get(trackId);
    if (track?.hidden) continue;

    const clips = timeline.videoClips
      .filter((c) => c.trackId === trackId)
      .sort((a, b) => a.startTime - b.startTime);

    const activeIdx = clips.findIndex((c) => time >= c.startTime && time < c.startTime + c.duration);
    if (activeIdx === -1) continue;

    const activeClip = clips[activeIdx];
    const prevClip = activeIdx > 0 ? clips[activeIdx - 1] : null;
    const localT = time - activeClip.startTime;
    const progress = localT / Math.max(0.01, activeClip.duration);

    const activeAsset = assetMap.get(activeClip.assetId);
    const activeImg = getClipSource(
      activeClip,
      activeAsset,
      time,
      imageCache,
      videoCache,
      isPlaying,
      activeVideoKeys,
    );

    const trans = activeClip.transitionIn;
    const transDur = trans.type !== "none" ? Math.min(trans.duration, activeClip.duration * 0.6) : 0;
    const inTransition = trans.type !== "none" && transDur > 0.01 && localT < transDur;
    const tProgress = inTransition ? localT / transDur : 1;

    if (inTransition && activeImg) {
      const prevImg =
        prevClip && assetMap.has(prevClip.assetId)
          ? getClipSource(
              prevClip,
              assetMap.get(prevClip.assetId),
              prevClip.startTime + prevClip.duration - 0.01,
              imageCache,
              videoCache,
              false,
              activeVideoKeys,
            )
          : null;

      if (trans.type === "dip-black") {
        if (tProgress < 0.5 && prevImg && prevClip) {
          drawCoverImage(ctx, prevImg, width, height, prevClip, 1, 0, 1, 1 - tProgress * 2);
        } else {
          drawCoverImage(
            ctx,
            activeImg,
            width,
            height,
            activeClip,
            progress,
            0,
            1,
            tProgress < 0.5 ? 0 : (tProgress - 0.5) * 2,
          );
        }
      } else if (trans.type === "dip-white") {
        const flashAlpha = 1 - Math.abs(tProgress * 2 - 1);
        if (tProgress < 0.5 && prevImg && prevClip) {
          drawCoverImage(ctx, prevImg, width, height, prevClip, 1);
        } else {
          drawCoverImage(ctx, activeImg, width, height, activeClip, progress);
        }
        ctx.save();
        ctx.fillStyle = `rgba(255,255,255,${flashAlpha})`;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      } else if (trans.type === "slide-left") {
        const ease = 1 - Math.pow(1 - tProgress, 3);
        if (prevImg && prevClip) {
          drawCoverImage(ctx, prevImg, width, height, prevClip, 1, -ease * width);
        }
        drawCoverImage(ctx, activeImg, width, height, activeClip, progress, (1 - ease) * width);
      } else if (trans.type === "slide-right") {
        const ease = 1 - Math.pow(1 - tProgress, 3);
        if (prevImg && prevClip) {
          drawCoverImage(ctx, prevImg, width, height, prevClip, 1, ease * width);
        }
        drawCoverImage(ctx, activeImg, width, height, activeClip, progress, -(1 - ease) * width);
      } else if (trans.type === "wipe-iris") {
        if (prevImg && prevClip) {
          drawCoverImage(ctx, prevImg, width, height, prevClip, 1);
        }
        ctx.save();
        const maxRadius = Math.hypot(width, height) * 0.55;
        ctx.beginPath();
        ctx.arc(width / 2, height / 2, maxRadius * tProgress, 0, Math.PI * 2);
        ctx.clip();
        drawCoverImage(ctx, activeImg, width, height, activeClip, progress);
        ctx.restore();
      } else if (trans.type === "zoom-blur") {
        const ease = tProgress * tProgress * (3 - 2 * tProgress);
        if (prevImg && prevClip) {
          drawCoverImage(ctx, prevImg, width, height, prevClip, 1, 0, 1 + ease * 0.25, 1 - ease);
        }
        drawCoverImage(ctx, activeImg, width, height, activeClip, progress, 0, 1.25 - ease * 0.25, ease);
      } else {
        // Crossfade
        const ease = tProgress * tProgress * (3 - 2 * tProgress);
        if (prevImg && prevClip) {
          drawCoverImage(ctx, prevImg, width, height, prevClip, 1, 0, 1, 1);
        }
        drawCoverImage(ctx, activeImg, width, height, activeClip, progress, 0, 1, ease);
      }
    } else if (activeImg) {
      drawCoverImage(ctx, activeImg, width, height, activeClip, progress);
    }
  }

  // Render Title track
  const titleTrack = trackMap.get("T1");
  if (!titleTrack?.hidden) {
    for (const titleClip of timeline.titleClips) {
      drawTitleClip(ctx, titleClip, time, width, height);
    }
  }

  // Subtle cinema film grain
  if (settings.filmGrain) {
    const grain = getGrainCanvas();
    ctx.save();
    ctx.globalCompositeOperation = "overlay";
    const ox = Math.floor((time * 37) % 80);
    const oy = Math.floor((time * 53) % 80);
    const pattern = ctx.createPattern(grain, "repeat");
    if (pattern) {
      ctx.translate(-ox, -oy);
      ctx.fillStyle = pattern;
      ctx.fillRect(ox, oy, width + ox, height + oy);
    }
    ctx.restore();
  }

  // Cinema 2.39:1 letterbox bars
  if (settings.letterbox) {
    const barHeight = Math.round(height * 0.115);
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, width, barHeight);
    ctx.fillRect(0, height - barHeight, width, barHeight);
  }

  videoCache?.pauseAllExcept(activeVideoKeys);
  ctx.restore();
}

export interface ExportOptions {
  resolutionScale: 0.75 | 1;
  fps: number;
  videoBitsPerSecond: number;
  includeAudio: boolean;
}

export interface ExportProgress {
  progress: number; // 0..1
  currentTime: number;
  totalDuration: number;
}

/**
 * Renders the full multi-track timeline (video tracks, transitions, titles,
 * color grading, and synced audio tracks) into a downloadable WebM video Blob.
 */
export async function exportTimelineToWebM(
  timeline: TimelineData,
  assets: VideoClipAsset[],
  audioAssets: AudioAsset[],
  settings: ProjectSettings,
  options: ExportOptions,
  onProgress?: (p: ExportProgress) => void,
  signal?: AbortSignal,
): Promise<{ blob: Blob; mimeType: string; duration: number }> {
  const baseDims = getAspectDimensions(settings.aspectRatio);
  const width = Math.round(baseDims.width * options.resolutionScale);
  const height = Math.round(baseDims.height * options.resolutionScale);
  const totalDuration = getTimelineDuration(timeline);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to initialize export canvas.");
  }

  // Preload every frame & native video used by the timeline so zero frames flash blank
  const cache = new FrameImageCache();
  const videoCache = new VideoElementCache();
  const frameUrls = new Set<string>();
  const videoEntries: Array<{ key: string; url: string }> = [];
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  for (const clip of timeline.videoClips) {
    const asset = assetMap.get(clip.assetId);
    if (!asset) continue;
    asset.frames.forEach((f) => frameUrls.add(f.dataUrl));
    if (asset.mediaKind === "video" && asset.videoUrl) {
      videoEntries.push({ key: clip.id, url: asset.videoUrl });
    }
  }
  await Promise.all([
    cache.preload(Array.from(frameUrls)),
    videoCache.preload(videoEntries),
  ]);

  const videoStream = canvas.captureStream(options.fps);
  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

  let audioCtx: AudioContext | null = null;
  const audioSources: AudioBufferSourceNode[] = [];

  if (options.includeAudio && timeline.audioClips.length > 0) {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx();
      const dest = audioCtx.createMediaStreamDestination();
      const audioAssetMap = new Map(audioAssets.map((a) => [a.id, a]));
      const trackMap = new Map(timeline.tracks.map((t) => [t.id, t]));

      for (const clip of timeline.audioClips) {
        const track = trackMap.get(clip.trackId);
        if (track?.muted) continue;
        const asset = audioAssetMap.get(clip.assetId);
        if (!asset) continue;

        const resp = await fetch(asset.url);
        const buf = await resp.arrayBuffer();
        const decoded = await audioCtx.decodeAudioData(buf);

        const src = audioCtx.createBufferSource();
        src.buffer = decoded;

        const gain = audioCtx.createGain();
        const now = audioCtx.currentTime;
        const startAt = now + clip.startTime;
        const endAt = startAt + clip.duration;
        const vol = Math.max(0.0001, clip.volume);

        if (clip.fadeIn > 0.01) {
          gain.gain.setValueAtTime(0.0001, startAt);
          gain.gain.linearRampToValueAtTime(vol, startAt + Math.min(clip.fadeIn, clip.duration * 0.5));
        } else {
          gain.gain.setValueAtTime(vol, startAt);
        }
        if (clip.fadeOut > 0.01) {
          gain.gain.setValueAtTime(vol, Math.max(startAt, endAt - Math.min(clip.fadeOut, clip.duration * 0.5)));
          gain.gain.linearRampToValueAtTime(0.0001, endAt);
        }

        src.connect(gain);
        gain.connect(dest);
        src.start(startAt, Math.max(0, clip.trimStart), Math.max(0.05, clip.duration));
        audioSources.push(src);
      }

      tracks.push(...dest.stream.getAudioTracks());
    } catch {
      // Proceed silently with video-only export if browser blocks audio muxing
    }
  }

  const combinedStream = new MediaStream(tracks);
  const preferredTypes = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "video/webm";

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: options.videoBitsPerSecond,
  });

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.onerror = () => reject(new Error("MediaRecorder encountered an error while exporting."));
  });

  // Paint initial frame before starting
  renderTimelineFrame(ctx, width, height, 0, timeline, assets, settings, cache, videoCache, false);
  recorder.start(250);

  const startWall = performance.now();
  await new Promise<void>((resolve, reject) => {
    const step = () => {
      if (signal?.aborted) {
        recorder.stop();
        reject(new DOMException("Export cancelled", "AbortError"));
        return;
      }

      const elapsed = (performance.now() - startWall) / 1000;
      const t = Math.min(totalDuration, elapsed);
      renderTimelineFrame(ctx, width, height, t, timeline, assets, settings, cache, videoCache, true);
      onProgress?.({
        progress: Math.min(1, t / totalDuration),
        currentTime: t,
        totalDuration,
      });

      if (elapsed >= totalDuration) {
        setTimeout(() => {
          recorder.stop();
          resolve();
        }, 120);
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  });

  const blob = await stopped;

  // Cleanup audio & video elements
  videoCache.dispose();
  audioSources.forEach((s) => {
    try {
      s.stop();
    } catch {
      // ignore
    }
  });
  await audioCtx?.close().catch(() => {});

  return { blob, mimeType, duration: totalDuration };
}

export function getActiveAudioClipsAtTime(
  audioClips: TimelineAudioClip[],
  time: number,
): TimelineAudioClip[] {
  return audioClips.filter((c) => time >= c.startTime && time < c.startTime + c.duration);
}
