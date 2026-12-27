import React, { useRef, useState } from "react";
import { Film, Loader2, Plus, Trash2, Upload, Video } from "lucide-react";
import type { AudioAsset, VideoClipAsset } from "../types";
import { createId } from "../types";
import { fileToDataUrl } from "../lib/svgRasterizer";
import { importVideoFileToAsset } from "../lib/videoImport";

interface LibraryViewProps {
  clips: VideoClipAsset[];
  onAddToTimeline: (clip: VideoClipAsset) => void;
  onDeleteClip: (clipId: string) => void;
  onUploadClip: (clip: VideoClipAsset, extractedAudio?: AudioAsset) => void;
  onOpenGenerator: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  clips,
  onAddToTimeline,
  onDeleteClip,
  onUploadClip,
  onOpenGenerator,
}) => {
  const [hoveredClipId, setHoveredClipId] = useState<string | null>(null);
  const [hoverProgress, setHoverProgress] = useState(0);
  const [filter, setFilter] = useState<"all" | "generated" | "interpolated" | "uploaded">("all");
  const [importingVideo, setImportingVideo] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = clips.filter((c) => {
    if (filter === "all") return true;
    if (filter === "interpolated") return Boolean(c.interpolation);
    if (filter === "uploaded") return c.model === "uploaded";
    return c.model !== "uploaded";
  });

  const handleUploadImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const valid = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (valid.length === 0) return;
    const urls = await Promise.all(valid.map((f) => fileToDataUrl(f)));
    const frames = urls.map((dataUrl, idx) => ({
      id: createId("upf"),
      index: idx,
      title: valid[idx].name.replace(/\.[^/.]+$/, ""),
      prompt: "Uploaded local image frame",
      dataUrl,
      model: "uploaded" as const,
    }));
    const dur = Math.max(3, frames.length * 1.5);
    onUploadClip({
      id: createId("clip_up"),
      title: valid.length === 1 ? frames[0].title : `Imported Sequence (${valid.length})`,
      prompt: "Imported local image frames",
      style: "Local Media",
      aspectRatio: "16:9",
      model: "uploaded",
      createdAt: Date.now(),
      fps: Number((frames.length / dur).toFixed(2)),
      duration: dur,
      originalFrames: frames,
      frames,
      thumbnailUrl: frames[0].dataUrl,
    });
  };

  const handleUploadVideos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setVideoError(null);
    setImportingVideo(true);
    try {
      for (const file of Array.from(files)) {
        const { clip, audioAsset } = await importVideoFileToAsset(file);
        onUploadClip(clip, audioAsset);
      }
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : "Could not import video file.");
    } finally {
      setImportingVideo(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0C0E]">
      <div className="max-w-[1400px] mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F9FAFB]">
              Clip Library
            </h1>
            <p className="mt-1 text-sm text-[#9CA3AF]">
              Hover any clip to scrub its frames. Import local videos or images, or generate new sequences.
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*,.mp4,.webm,.mov,.m4v"
              multiple
              onChange={(e) => {
                handleUploadVideos(e.target.files);
                e.target.value = "";
              }}
              className="hidden"
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                handleUploadImages(e.target.files);
                e.target.value = "";
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              disabled={importingVideo}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-[#F97316]/40 bg-[#EA580C]/15 hover:bg-[#EA580C]/25 disabled:opacity-60 text-xs font-medium text-[#FDBA74] transition-colors whitespace-nowrap"
            >
              {importingVideo ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Video className="w-3.5 h-3.5" />
              )}
              <span>{importingVideo ? "Importing..." : "Import Video"}</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.12] bg-[#131519] hover:bg-[#1C1F26] text-xs font-medium text-[#F3F4F6] transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Images</span>
            </button>
            <button
              type="button"
              onClick={onOpenGenerator}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#EA580C] hover:bg-[#F97316] text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Sequence</span>
            </button>
          </div>
        </div>

        {videoError && (
          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/25 rounded-md px-3 py-2">
            {videoError}
          </div>
        )}

        {/* Interactive Filter Tabs */}
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#131519] border border-white/[0.08]">
          {(
            [
              { id: "all", label: "All Clips" },
              { id: "generated", label: "Generated" },
              { id: "interpolated", label: "Interpolated" },
              { id: "uploaded", label: "Imported" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? "bg-[#252932] text-[#F9FAFB]"
                  : "text-[#9CA3AF] hover:text-[#E5E7EB]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="py-20 text-center space-y-3 border border-white/[0.08] rounded-lg bg-[#131519]/50">
            <Film className="w-8 h-8 text-[#4B5563] mx-auto" />
            <div className="text-sm font-medium text-[#E5E7EB]">No clips match this filter</div>
            <p className="text-xs text-[#6B7280]">
              Generate a new sequence with Gemini Helium or import local images to build a clip.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filtered.map((clip) => {
              const isHovered = hoveredClipId === clip.id;
              const frameIdx = isHovered
                ? Math.min(
                    clip.frames.length - 1,
                    Math.max(0, Math.floor(hoverProgress * clip.frames.length)),
                  )
                : 0;
              const displaySrc = clip.frames[frameIdx]?.dataUrl || clip.thumbnailUrl;

              return (
                <article
                  key={clip.id}
                  onMouseEnter={() => setHoveredClipId(clip.id)}
                  onMouseLeave={() => {
                    setHoveredClipId(null);
                    setHoverProgress(0);
                  }}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHoverProgress(
                      Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width)),
                    );
                  }}
                  className="group rounded-lg overflow-hidden bg-[#131519] border border-white/[0.08] hover:border-white/[0.18] transition-colors flex flex-col"
                >
                  <div className="relative aspect-video bg-[#050607] overflow-hidden">
                    <img
                      src={displaySrc}
                      alt={clip.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    {isHovered && clip.frames.length > 1 && (
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
                        <div
                          className="h-full bg-[#F97316]"
                          style={{ width: `${Math.round(hoverProgress * 100)}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                    <div className="space-y-1.5">
                      <h3 className="text-sm font-semibold text-[#F9FAFB] truncate">
                        {clip.title}
                      </h3>
                      <div className="text-xs text-[#9CA3AF] font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        {clip.mediaKind === "video" ? (
                          <>
                            <span className="text-[#FB923C]">Video</span>
                            <span aria-hidden="true">·</span>
                            <span>{clip.duration}s</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {clip.videoWidth && clip.videoHeight
                                ? `${clip.videoWidth}×${clip.videoHeight}`
                                : clip.aspectRatio}
                            </span>
                          </>
                        ) : (
                          <>
                            <span>{clip.frames.length} frames</span>
                            <span aria-hidden="true">·</span>
                            <span>{clip.duration}s</span>
                            <span aria-hidden="true">·</span>
                            <span>{clip.aspectRatio}</span>
                            {clip.interpolation && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#FB923C]">
                                  {clip.interpolation.config.multiplier}x interpolated
                                </span>
                              </>
                            )}
                          </>
                        )}
                      </div>
                      <p className="text-xs text-[#6B7280] line-clamp-2 leading-relaxed">
                        {clip.prompt}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => onAddToTimeline(clip)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1C1F26] hover:bg-[#EA580C] text-xs font-medium text-[#F3F4F6] hover:text-white transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add to Timeline</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteClip(clip.id)}
                        aria-label={`Delete ${clip.title}`}
                        className="p-1.5 rounded-md text-[#6B7280] hover:text-red-400 hover:bg-red-500/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
