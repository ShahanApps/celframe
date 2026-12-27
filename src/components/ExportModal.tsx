import React, { useEffect, useRef, useState } from "react";
import { Download, Image as ImageIcon, Loader2, X } from "lucide-react";
import type {
  AudioAsset,
  ProjectSettings,
  TimelineData,
  VideoClipAsset,
} from "../types";
import { formatTimecode, getAspectDimensions } from "../types";
import { exportTimelineToWebM, getTimelineDuration } from "../lib/videoRenderer";

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  timeline: TimelineData;
  assets: VideoClipAsset[];
  audioAssets: AudioAsset[];
  settings: ProjectSettings;
  monitorCanvasRef: React.RefObject<HTMLCanvasElement | null>;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  timeline,
  assets,
  audioAssets,
  settings,
  monitorCanvasRef,
}) => {
  const [resolutionScale, setResolutionScale] = useState<0.75 | 1>(1);
  const [fps, setFps] = useState(settings.exportFps || 24);
  const [quality, setQuality] = useState<"standard" | "high">("high");
  const [includeAudio, setIncludeAudio] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [exportSizeMb, setExportSizeMb] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const totalDuration = getTimelineDuration(timeline);
  const dims = getAspectDimensions(settings.aspectRatio);

  useEffect(() => {
    setFps(settings.exportFps || 24);
  }, [settings.exportFps]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open && !isExporting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isExporting, onClose]);

  useEffect(() => {
    return () => {
      if (exportUrl) URL.revokeObjectURL(exportUrl);
    };
  }, [exportUrl]);

  if (!open) return null;

  const handleExportVideo = async () => {
    setErrorMsg(null);
    if (exportUrl) {
      URL.revokeObjectURL(exportUrl);
      setExportUrl(null);
      setExportSizeMb(null);
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsExporting(true);
    setProgress(0);
    setCurrentTime(0);

    try {
      const result = await exportTimelineToWebM(
        timeline,
        assets,
        audioAssets,
        settings,
        {
          resolutionScale,
          fps,
          videoBitsPerSecond: quality === "high" ? 5_500_000 : 2_800_000,
          includeAudio,
        },
        (p) => {
          setProgress(Math.round(p.progress * 100));
          setCurrentTime(p.currentTime);
        },
        controller.signal,
      );
      const url = URL.createObjectURL(result.blob);
      setExportUrl(url);
      setExportSizeMb((result.blob.size / (1024 * 1024)).toFixed(2));
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setErrorMsg(
          err instanceof Error ? err.message : "Could not render WebM video in this browser.",
        );
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadSnapshot = () => {
    const canvas = monitorCanvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `${settings.name.toLowerCase().replace(/\s+/g, "_")}_frame.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    setIsExporting(false);
  };

  const outW = Math.round(dims.width * resolutionScale);
  const outH = Math.round(dims.height * resolutionScale);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-xl bg-[#131519] border border-white/[0.12] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div>
            <h2 id="export-modal-title" className="font-display text-base font-semibold text-[#F9FAFB]">
              Export Video
            </h2>
            <p className="text-xs text-[#6B7280] font-mono tabular-nums mt-0.5">
              {outW}×{outH} · {formatTimecode(totalDuration, fps)} · WebM
            </p>
          </div>
          <button
            type="button"
            onClick={isExporting ? handleCancel : onClose}
            aria-label="Close export modal"
            className="p-1.5 rounded-md text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          {exportUrl ? (
            <div className="space-y-4">
              <video
                src={exportUrl}
                controls
                className="w-full rounded-lg border border-white/[0.1] bg-black aspect-video"
              />
              <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
                <span>Render complete</span>
                <span className="font-mono tabular-nums">{exportSizeMb} MB</span>
              </div>
              <div className="flex items-center gap-3">
                <a
                  href={exportUrl}
                  download={`${settings.name.toLowerCase().replace(/\s+/g, "_")}.webm`}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#EA580C] hover:bg-[#F97316] text-xs font-semibold text-white transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download .webm</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    if (exportUrl) URL.revokeObjectURL(exportUrl);
                    setExportUrl(null);
                  }}
                  className="px-4 py-2.5 rounded-md border border-white/[0.12] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                >
                  Re-render
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <span className="text-xs text-[#9CA3AF] block">Resolution</span>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0E1014] rounded-md border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => setResolutionScale(0.75)}
                      className={`py-1.5 text-xs font-mono rounded ${
                        resolutionScale === 0.75
                          ? "bg-[#252932] text-white"
                          : "text-[#6B7280] hover:text-[#D1D5DB]"
                      }`}
                    >
                      Standard
                    </button>
                    <button
                      type="button"
                      onClick={() => setResolutionScale(1)}
                      className={`py-1.5 text-xs font-mono rounded ${
                        resolutionScale === 1
                          ? "bg-[#252932] text-white"
                          : "text-[#6B7280] hover:text-[#D1D5DB]"
                      }`}
                    >
                      Full HD
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs text-[#9CA3AF] block">Frame Rate</span>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0E1014] rounded-md border border-white/[0.08]">
                    {[24, 30].map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => setFps(rate)}
                        className={`py-1.5 text-xs font-mono tabular-nums rounded ${
                          fps === rate
                            ? "bg-[#252932] text-white"
                            : "text-[#6B7280] hover:text-[#D1D5DB]"
                        }`}
                      >
                        {rate} fps
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 items-center">
                <div className="space-y-1.5">
                  <span className="text-xs text-[#9CA3AF] block">Bitrate Quality</span>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0E1014] rounded-md border border-white/[0.08]">
                    {(["standard", "high"] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setQuality(q)}
                        className={`py-1.5 text-xs capitalize rounded ${
                          quality === q
                            ? "bg-[#252932] text-white"
                            : "text-[#6B7280] hover:text-[#D1D5DB]"
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between pt-5 text-xs text-[#D1D5DB] cursor-pointer">
                  <span>Include Audio Tracks</span>
                  <input
                    type="checkbox"
                    checked={includeAudio}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                    className="accent-[#F97316]"
                  />
                </label>
              </div>

              {isExporting && (
                <div className="space-y-2 pt-2">
                  <div className="flex items-center justify-between text-xs text-[#E5E7EB]">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F97316]" />
                      <span>Rendering timeline in real time...</span>
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatTimecode(currentTime, fps)} ({progress}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#F97316] transition-all duration-150"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-md bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-200">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center gap-3 pt-2">
                {isExporting ? (
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="flex-1 px-4 py-2.5 rounded-md bg-[#252932] hover:bg-[#323845] text-xs font-medium text-white"
                  >
                    Cancel Render
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleExportVideo}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#EA580C] hover:bg-[#F97316] text-xs font-semibold text-white transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Render WebM Video</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDownloadSnapshot}
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-md border border-white/[0.12] hover:bg-white/[0.06] text-xs font-medium text-[#E5E7EB] disabled:opacity-40 whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>PNG Frame</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
