import React, { useEffect, useRef, useState } from "react";
import {
  Grid3x3,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { ProjectSettings, TimelineData, VideoClipAsset } from "../types";
import { formatTimecode, getAspectDimensions } from "../types";
import { FrameImageCache, VideoElementCache, renderTimelineFrame } from "../lib/videoRenderer";

interface ProgramMonitorProps {
  timeline: TimelineData;
  assets: VideoClipAsset[];
  settings: ProjectSettings;
  currentTime: number;
  totalDuration: number;
  isPlaying: boolean;
  isLooping: boolean;
  isMuted: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
}

export const ProgramMonitor: React.FC<ProgramMonitorProps> = ({
  timeline,
  assets,
  settings,
  currentTime,
  totalDuration,
  isPlaying,
  isLooping,
  isMuted,
  onTogglePlay,
  onSeek,
  onToggleLoop,
  onToggleMute,
  canvasRef: externalCanvasRef,
}) => {
  const internalRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = externalCanvasRef || internalRef;
  const [showGuides, setShowGuides] = useState(false);
  const [cacheVersion, setCacheVersion] = useState(0);
  const cacheRef = useRef<FrameImageCache | null>(null);
  const videoCacheRef = useRef<VideoElementCache | null>(null);

  if (!cacheRef.current) {
    cacheRef.current = new FrameImageCache(() => {
      setCacheVersion((v) => v + 1);
    });
  }
  if (!videoCacheRef.current) {
    videoCacheRef.current = new VideoElementCache(() => {
      setCacheVersion((v) => v + 1);
    });
  }

  useEffect(() => {
    return () => {
      videoCacheRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    if (!isPlaying) {
      videoCacheRef.current?.pauseAll();
    }
  }, [isPlaying]);

  const dims = getAspectDimensions(settings.aspectRatio);

  // Preload active clip thumbnails promptly
  useEffect(() => {
    const urls = new Set<string>();
    for (const a of assets) {
      a.frames.forEach((f) => urls.add(f.dataUrl));
    }
    cacheRef.current?.preload(Array.from(urls));
  }, [assets]);

  // Repaint monitor whenever time, timeline, settings, or newly loaded image updates
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cacheRef.current) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    renderTimelineFrame(
      ctx,
      canvas.width,
      canvas.height,
      currentTime,
      timeline,
      assets,
      settings,
      cacheRef.current,
      videoCacheRef.current || undefined,
      isPlaying,
    );
  }, [currentTime, timeline, assets, settings, cacheVersion, dims.width, dims.height, canvasRef, isPlaying]);

  const frameStep = 1 / Math.max(1, settings.exportFps);

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#08090B]">
      {/* Canvas Stage */}
      <div className="flex-1 min-h-0 p-4 flex items-center justify-center overflow-hidden">
        <div
          className="relative max-w-full max-h-full rounded-md overflow-hidden border border-white/[0.1] bg-[#050607] shadow-2xl"
          style={{
            aspectRatio: `${dims.width} / ${dims.height}`,
            height: settings.aspectRatio === "9:16" ? "100%" : undefined,
            width: settings.aspectRatio === "9:16" ? undefined : "100%",
            maxWidth: settings.aspectRatio === "16:9" ? "960px" : undefined,
          }}
        >
          <canvas
            ref={canvasRef}
            width={dims.width}
            height={dims.height}
            onClick={onTogglePlay}
            className="w-full h-full block cursor-pointer"
          />

          {showGuides && (
            <div className="pointer-events-none absolute inset-0">
              <div className="w-full h-full border border-white/20 m-auto scale-[0.9] border-dashed" />
              <div className="absolute inset-y-0 left-1/3 border-l border-white/15" />
              <div className="absolute inset-y-0 left-2/3 border-l border-white/15" />
              <div className="absolute inset-x-0 top-1/3 border-t border-white/15" />
              <div className="absolute inset-x-0 top-2/3 border-t border-white/15" />
            </div>
          )}
        </div>
      </div>

      {/* Transport Bar */}
      <div className="h-12 shrink-0 border-t border-white/[0.08] bg-[#0E1014] px-4 flex items-center justify-between gap-4">
        {/* Timecode */}
        <div className="flex items-center gap-2 font-mono tabular-nums text-xs">
          <span className="text-[#F9FAFB] font-medium">
            {formatTimecode(currentTime, settings.exportFps)}
          </span>
          <span className="text-[#4B5563]">/</span>
          <span className="text-[#6B7280]">
            {formatTimecode(totalDuration, settings.exportFps)}
          </span>
        </div>

        {/* Center Playback Controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSeek(0)}
            aria-label="Jump to start"
            className="p-1.5 rounded text-[#9CA3AF] hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onSeek(Math.max(0, currentTime - frameStep))}
            aria-label="Step back one frame"
            className="p-1.5 rounded text-[#9CA3AF] hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <StepBack className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Pause playback" : "Play timeline"}
            className="mx-1 w-9 h-8 rounded-md bg-[#EA580C] hover:bg-[#F97316] text-white flex items-center justify-center transition-colors"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={() => onSeek(Math.min(totalDuration, currentTime + frameStep))}
            aria-label="Step forward one frame"
            className="p-1.5 rounded text-[#9CA3AF] hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <StepForward className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onSeek(totalDuration)}
            aria-label="Jump to end"
            className="p-1.5 rounded text-[#9CA3AF] hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        {/* Right Utility Controls */}
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-[11px] font-mono tabular-nums text-[#6B7280] mr-1">
            {settings.aspectRatio} · {settings.exportFps}fps
          </span>
          <button
            type="button"
            onClick={onToggleLoop}
            aria-label="Toggle loop playback"
            title="Loop playback"
            className={`p-1.5 rounded transition-colors ${
              isLooping
                ? "text-[#FB923C] bg-[#EA580C]/15"
                : "text-[#6B7280] hover:text-[#D1D5DB] hover:bg-white/[0.06]"
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowGuides((g) => !g)}
            aria-label="Toggle safe frame guides"
            title="Rule of thirds / safe area"
            className={`p-1.5 rounded transition-colors ${
              showGuides
                ? "text-[#FB923C] bg-[#EA580C]/15"
                : "text-[#6B7280] hover:text-[#D1D5DB] hover:bg-white/[0.06]"
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? "Unmute audio" : "Mute audio"}
            title={isMuted ? "Unmute" : "Mute"}
            className={`p-1.5 rounded transition-colors ${
              isMuted
                ? "text-red-400 bg-red-500/10"
                : "text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]"
            }`}
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
};
