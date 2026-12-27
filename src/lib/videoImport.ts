import type { AspectRatio, AudioAsset, GeneratedFrame, VideoClipAsset } from "../types";
import { createId } from "../types";

export interface ImportedVideoResult {
  clip: VideoClipAsset;
  audioAsset?: AudioAsset;
}

function closestAspectRatio(width: number, height: number): AspectRatio {
  if (!width || !height) return "16:9";
  const r = width / height;
  const candidates: Array<{ id: AspectRatio; ratio: number }> = [
    { id: "16:9", ratio: 16 / 9 },
    { id: "4:3", ratio: 4 / 3 },
    { id: "1:1", ratio: 1 },
    { id: "9:16", ratio: 9 / 16 },
  ];
  let best = candidates[0];
  let minDiff = Math.abs(r - best.ratio);
  for (const c of candidates) {
    const d = Math.abs(r - c.ratio);
    if (d < minDiff) {
      minDiff = d;
      best = c;
    }
  }
  return best.id;
}

function waitForEvent(target: EventTarget, eventName: string, timeoutMs = 6000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${eventName}`));
    }, timeoutMs);
    const onOk = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error("Could not decode video file. Try MP4 (H.264), WebM, or MOV."));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      target.removeEventListener(eventName, onOk);
      target.removeEventListener("error", onErr);
    };
    target.addEventListener(eventName, onOk, { once: true });
    target.addEventListener("error", onErr, { once: true });
  });
}

async function extractWaveformPeaks(buffer: AudioBuffer, bars = 120): Promise<number[]> {
  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / bars));
  const peaks: number[] = [];
  let maxPeak = 0.001;
  for (let i = 0; i < bars; i++) {
    let sum = 0;
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    for (let j = start; j < end; j++) {
      const v = Math.abs(channel[j]);
      if (v > sum) sum = v;
    }
    peaks.push(sum);
    if (sum > maxPeak) maxPeak = sum;
  }
  return peaks.map((p) => Number(Math.min(1, p / maxPeak).toFixed(3)));
}

async function tryExtractVideoAudio(file: File, title: string, videoUrl: string): Promise<AudioAsset | undefined> {
  // Skip automatic audio decode on very large files to keep imports snappy
  if (file.size > 120 * 1024 * 1024) return undefined;
  let audioCtx: AudioContext | null = null;
  try {
    const arrayBuf = await file.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return undefined;
    audioCtx = new AudioCtx();
    const decoded = await audioCtx.decodeAudioData(arrayBuf.slice(0));
    if (!decoded || decoded.duration <= 0.1 || decoded.numberOfChannels === 0) {
      return undefined;
    }
    const peaks = await extractWaveformPeaks(decoded, 120);
    return {
      id: createId("aud_vid"),
      title: `${title} (Audio)`,
      subtitle: "Original video audio",
      source: "uploaded",
      duration: Number(decoded.duration.toFixed(2)),
      url: videoUrl,
      peaks,
    };
  } catch {
    return undefined;
  } finally {
    audioCtx?.close().catch(() => {});
  }
}

/**
 * Loads a local video file (MP4, WebM, MOV, OGG, M4V), captures evenly-spaced
 * filmstrip thumbnails for the timeline & library, and extracts its audio track
 * when the browser can decode it.
 */
export async function importVideoFileToAsset(file: File): Promise<ImportedVideoResult> {
  const videoUrl = URL.createObjectURL(file);
  const title = file.name.replace(/\.[^/.]+$/, "").trim() || "Imported Video";

  const video = document.createElement("video");
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";

  try {
    if (video.readyState < 1) {
      await waitForEvent(video, "loadedmetadata", 10000);
    }
  } catch (err) {
    URL.revokeObjectURL(videoUrl);
    throw err instanceof Error
      ? err
      : new Error("Could not read video metadata. Try MP4 or WebM.");
  }

  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
  const videoWidth = video.videoWidth || 1280;
  const videoHeight = video.videoHeight || 720;
  const aspectRatio = closestAspectRatio(videoWidth, videoHeight);

  // Extract evenly spaced JPEG thumbnails for filmstrip + hover scrub
  const thumbMaxW = 360;
  const thumbScale = Math.min(1, thumbMaxW / Math.max(1, videoWidth));
  const thumbW = Math.max(120, Math.round(videoWidth * thumbScale));
  const thumbH = Math.max(68, Math.round(videoHeight * thumbScale));
  const canvas = document.createElement("canvas");
  canvas.width = thumbW;
  canvas.height = thumbH;
  const ctx = canvas.getContext("2d");

  const sampleCount = Math.min(8, Math.max(2, Math.round(duration / 2)));
  const frames: GeneratedFrame[] = [];

  for (let i = 0; i < sampleCount; i++) {
    const t =
      sampleCount === 1
        ? 0
        : Math.min(Math.max(0, duration - 0.05), (i / (sampleCount - 1)) * Math.max(0, duration - 0.08));
    try {
      video.currentTime = t;
      await waitForEvent(video, "seeked", 5000);
      if (ctx) {
        ctx.drawImage(video, 0, 0, thumbW, thumbH);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
        frames.push({
          id: createId("vf"),
          index: i,
          title: `${t.toFixed(1)}s`,
          prompt: "Imported video frame",
          dataUrl,
          model: "uploaded",
        });
      }
    } catch {
      // Skip individual frame seek failures
    }
  }

  if (frames.length === 0) {
    // Fallback blank dark thumbnail if seeking failed
    if (ctx) {
      ctx.fillStyle = "#131519";
      ctx.fillRect(0, 0, thumbW, thumbH);
      frames.push({
        id: createId("vf"),
        index: 0,
        title: "Frame 1",
        prompt: "Imported video frame",
        dataUrl: canvas.toDataURL("image/jpeg", 0.7),
        model: "uploaded",
      });
    }
  }

  const audioAsset = await tryExtractVideoAudio(file, title, videoUrl);
  const roundedDur = Number(duration.toFixed(2));

  const clip: VideoClipAsset = {
    id: createId("clip_vid"),
    title,
    prompt: `${videoWidth}×${videoHeight} · ${file.type || "video file"}`,
    style: "Imported Video",
    aspectRatio,
    model: "uploaded",
    createdAt: Date.now(),
    fps: 30,
    duration: roundedDur,
    originalFrames: frames,
    frames,
    thumbnailUrl: frames[0].dataUrl,
    mediaKind: "video",
    videoUrl,
    videoWidth,
    videoHeight,
    linkedAudioAssetId: audioAsset?.id,
  };

  return { clip, audioAsset };
}
