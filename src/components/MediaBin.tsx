import React, { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Blend,
  Film,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  Plus,
  Type,
  Upload,
  Video,
} from "lucide-react";
import type {
  AudioAsset,
  TimelineTitleClip,
  TransitionType,
  VideoClipAsset,
} from "../types";
import { TRANSITION_OPTIONS, createId } from "../types";
import { decodeAudioFileToAsset } from "../lib/audioSynth";
import { fileToDataUrl } from "../lib/svgRasterizer";
import { importVideoFileToAsset } from "../lib/videoImport";

type BinTab = "clips" | "audio" | "transitions" | "titles";

interface MediaBinProps {
  clips: VideoClipAsset[];
  audioAssets: AudioAsset[];
  onAddVideoClipToTimeline: (asset: VideoClipAsset) => void;
  onAddAudioClipToTimeline: (asset: AudioAsset) => void;
  onAddTitleClipToTimeline: (preset: Partial<TimelineTitleClip>) => void;
  onApplyTransitionToSelected: (type: TransitionType) => void;
  onUploadVideoClip: (clip: VideoClipAsset, extractedAudio?: AudioAsset, addToTimeline?: boolean) => void;
  onUploadAudioAsset: (audio: AudioAsset) => void;
  width?: number;
}

const TITLE_PRESETS: Array<{
  label: string;
  desc: string;
  preset: Partial<TimelineTitleClip>;
}> = [
  {
    label: "Opening Title",
    desc: "Large centered hero card",
    preset: {
      text: "CHAPTER ONE",
      subtitle: "Frame-by-frame cinema",
      position: "center",
      fontSize: 48,
      color: "#F9FAFB",
      scrim: true,
      duration: 3.5,
      fadeIn: 0.6,
      fadeOut: 0.7,
    },
  },
  {
    label: "Lower Third",
    desc: "Subtle bottom caption",
    preset: {
      text: "Dawn Over the Valley",
      subtitle: "Scene 01 · Exterior",
      position: "bottom",
      fontSize: 32,
      color: "#F9FAFB",
      scrim: true,
      duration: 3.2,
      fadeIn: 0.4,
      fadeOut: 0.5,
    },
  },
  {
    label: "Top Header",
    desc: "Clean top frame label",
    preset: {
      text: "A NEW SEQUENCE",
      subtitle: "",
      position: "top",
      fontSize: 30,
      color: "#FEF3C7",
      scrim: true,
      duration: 3.0,
      fadeIn: 0.4,
      fadeOut: 0.4,
    },
  },
  {
    label: "End Credits",
    desc: "Warm centered sign-off",
    preset: {
      text: "THE END",
      subtitle: "Created with CelFrame",
      position: "center",
      fontSize: 44,
      color: "#F3F4F6",
      scrim: true,
      duration: 3.8,
      fadeIn: 0.7,
      fadeOut: 1.0,
    },
  },
];

export const MediaBin: React.FC<MediaBinProps> = ({
  clips,
  audioAssets,
  onAddVideoClipToTimeline,
  onAddAudioClipToTimeline,
  onAddTitleClipToTimeline,
  onApplyTransitionToSelected,
  onUploadVideoClip,
  onUploadAudioAsset,
  width = 288,
}) => {
  const [tab, setTab] = useState<BinTab>("clips");
  const [previewAudioId, setPreviewAudioId] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [importingVideo, setImportingVideo] = useState(false);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      previewAudioRef.current?.pause();
    };
  }, []);

  const togglePreviewAudio = (asset: AudioAsset) => {
    if (previewAudioId === asset.id) {
      previewAudioRef.current?.pause();
      setPreviewAudioId(null);
      return;
    }
    if (!previewAudioRef.current) {
      previewAudioRef.current = new Audio();
      previewAudioRef.current.onended = () => setPreviewAudioId(null);
    }
    previewAudioRef.current.src = asset.url;
    previewAudioRef.current.currentTime = 0;
    previewAudioRef.current.volume = 0.65;
    previewAudioRef.current.play().catch(() => {});
    setPreviewAudioId(asset.id);
  };

  const handleImageUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const valid = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (valid.length === 0) return;
    const dataUrls = await Promise.all(valid.map((f) => fileToDataUrl(f)));
    const frames = dataUrls.map((dataUrl, idx) => ({
      id: createId("imf"),
      index: idx,
      title: valid[idx].name.replace(/\.[^/.]+$/, ""),
      prompt: "Imported image frame",
      dataUrl,
      model: "uploaded" as const,
    }));
    const dur = Math.max(3, frames.length * 1.5);
    const clip: VideoClipAsset = {
      id: createId("clip_im"),
      title: valid.length === 1 ? frames[0].title : `Imported (${valid.length} frames)`,
      prompt: "Local image import",
      style: "Local Media",
      aspectRatio: "16:9",
      model: "uploaded",
      createdAt: Date.now(),
      fps: Number((frames.length / dur).toFixed(2)),
      duration: dur,
      originalFrames: frames,
      frames,
      thumbnailUrl: frames[0].dataUrl,
    };
    onUploadVideoClip(clip);
  };

  const handleVideoFiles = async (files: FileList | File[] | null, addToTimeline = false) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files).filter(
      (f) => f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(f.name),
    );
    if (list.length === 0) {
      setVideoError("Select a video file (MP4, WebM, MOV, or OGG).");
      return;
    }
    setVideoError(null);
    setImportingVideo(true);
    try {
      for (const file of list) {
        const { clip, audioAsset } = await importVideoFileToAsset(file);
        onUploadVideoClip(clip, audioAsset, addToTimeline);
      }
      setTab("clips");
    } catch (err) {
      setVideoError(
        err instanceof Error ? err.message : "Could not import that video file.",
      );
    } finally {
      setImportingVideo(false);
    }
  };

  const handleAudioUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAudioError(null);
    const file = files[0];
    try {
      const asset = await decodeAudioFileToAsset(file);
      onUploadAudioAsset(asset);
    } catch {
      setAudioError("Could not decode that audio file. Try MP3, WAV, or OGG.");
    }
  };

  const tabs: Array<{ id: BinTab; label: string; icon: React.ReactNode }> = [
    { id: "clips", label: "Clips", icon: <Film className="w-3.5 h-3.5" /> },
    { id: "audio", label: "Audio", icon: <AudioLines className="w-3.5 h-3.5" /> },
    { id: "transitions", label: "FX", icon: <Blend className="w-3.5 h-3.5" /> },
    { id: "titles", label: "Titles", icon: <Type className="w-3.5 h-3.5" /> },
  ];

  return (
    <aside
      style={{ width }}
      className="shrink-0 border-r border-white/[0.08] bg-[#101216] flex flex-col min-h-0"
    >
      {/* Segmented Bin Tabs */}
      <div className="p-2 border-b border-white/[0.08] grid grid-cols-4 gap-1">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`py-1.5 px-1 rounded-md flex flex-col items-center gap-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? "bg-[#1E222A] text-[#F9FAFB]"
                  : "text-[#6B7280] hover:text-[#D1D5DB]"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Bin Contents */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
        {tab === "clips" && (
          <div
            className={`space-y-3 rounded-lg transition-colors ${
              isFileDragOver ? "ring-2 ring-[#F97316]/70 bg-[#EA580C]/5 p-1 -m-1" : ""
            }`}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("Files")) {
                e.preventDefault();
                setIsFileDragOver(true);
              }
            }}
            onDragLeave={() => setIsFileDragOver(false)}
            onDrop={(e) => {
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                e.preventDefault();
                setIsFileDragOver(false);
                const vids = Array.from(e.dataTransfer.files).filter(
                  (f) => f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(f.name),
                );
                if (vids.length > 0) {
                  handleVideoFiles(vids);
                } else {
                  handleImageUpload(e.dataTransfer.files);
                }
              }
            }}
          >
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*,.mp4,.webm,.mov,.m4v"
              multiple
              className="hidden"
              onChange={(e) => {
                handleVideoFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                handleImageUpload(e.target.files);
                e.target.value = "";
              }}
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                disabled={importingVideo}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md bg-[#EA580C] hover:bg-[#F97316] disabled:opacity-60 text-[11px] font-semibold text-white transition-colors whitespace-nowrap"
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
                onClick={() => imageInputRef.current?.click()}
                disabled={importingVideo}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md border border-white/[0.12] bg-[#171A20] hover:bg-[#1E222A] disabled:opacity-60 text-[11px] font-medium text-[#E5E7EB] transition-colors whitespace-nowrap"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Images</span>
              </button>
            </div>

            {videoError && (
              <div className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/25 rounded px-2.5 py-1.5">
                {videoError}
              </div>
            )}

            <div className="text-[11px] text-[#6B7280]">
              Drag clips or drop MP4 / WebM files onto the timeline.
            </div>

            <div className="space-y-2.5">
              {clips.map((clip) => (
                <div
                  key={clip.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      "application/x-celframe",
                      JSON.stringify({ kind: "video", assetId: clip.id }),
                    );
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  className="group rounded-md overflow-hidden bg-[#171A20] border border-white/[0.08] hover:border-[#F97316]/60 cursor-grab active:cursor-grabbing transition-colors"
                >
                  <div className="relative aspect-video bg-[#050607]">
                    <img
                      src={clip.thumbnailUrl}
                      alt={clip.title}
                      referrerPolicy="no-referrer"
                      draggable={false}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => onAddVideoClipToTimeline(clip)}
                      aria-label={`Add ${clip.title} to timeline`}
                      className="absolute right-2 bottom-2 p-1.5 rounded bg-black/75 hover:bg-[#EA580C] text-white opacity-90 group-hover:opacity-100 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="px-2.5 py-2 space-y-0.5">
                    <div className="text-xs font-medium text-[#F3F4F6] truncate">{clip.title}</div>
                    <div className="text-[11px] text-[#6B7280] font-mono tabular-nums flex items-center gap-1.5">
                      {clip.mediaKind === "video" ? (
                        <>
                          <span className="text-[#FB923C]">Video</span>
                          <span>·</span>
                          <span>{clip.duration}s</span>
                          {clip.videoWidth && clip.videoHeight && (
                            <>
                              <span>·</span>
                              <span>{clip.videoHeight}p</span>
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          <span>{clip.frames.length}f</span>
                          <span>·</span>
                          <span>{clip.duration}s</span>
                          {clip.interpolation && (
                            <>
                              <span>·</span>
                              <span className="text-[#FB923C]">{clip.interpolation.config.multiplier}x</span>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "audio" && (
          <>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#9CA3AF]">Background Tracks</span>
              <input
                ref={audioInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  handleAudioUpload(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FB923C] hover:text-[#FDBA74]"
              >
                <Upload className="w-3 h-3" />
                <span>Upload</span>
              </button>
            </div>
            {audioError && (
              <div className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/25 rounded px-2.5 py-1.5">
                {audioError}
              </div>
            )}
            <div className="space-y-2">
              {audioAssets.map((audio) => {
                const isPreviewing = previewAudioId === audio.id;
                return (
                  <div
                    key={audio.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(
                        "application/x-celframe",
                        JSON.stringify({ kind: "audio", assetId: audio.id }),
                      );
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    className="rounded-md bg-[#171A20] border border-white/[0.08] hover:border-[#F97316]/60 p-2.5 space-y-2 cursor-grab active:cursor-grabbing transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => togglePreviewAudio(audio)}
                        aria-label={`${isPreviewing ? "Pause" : "Preview"} ${audio.title}`}
                        className={`p-1.5 rounded-md shrink-0 transition-colors ${
                          isPreviewing
                            ? "bg-[#EA580C] text-white"
                            : "bg-[#232730] text-[#D1D5DB] hover:bg-[#2F3542]"
                        }`}
                      >
                        {isPreviewing ? (
                          <Pause className="w-3 h-3" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                      </button>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium text-[#F3F4F6] truncate">
                          {audio.title}
                        </div>
                        <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                          {audio.duration.toFixed(1)}s
                          {audio.bpm ? ` · ${audio.bpm} bpm` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onAddAudioClipToTimeline(audio)}
                        aria-label={`Add ${audio.title} to audio track`}
                        className="p-1.5 rounded bg-white/[0.05] hover:bg-[#EA580C] text-[#D1D5DB] hover:text-white transition-colors shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {/* Mini waveform */}
                    <div className="h-5 flex items-center gap-[2px] overflow-hidden">
                      {audio.peaks.slice(0, 44).map((peak, i) => (
                        <span
                          key={i}
                          className="flex-1 bg-[#38BDF8]/65 rounded-full"
                          style={{ height: `${Math.max(12, Math.round(peak * 100))}%` }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === "transitions" && (
          <>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Drag a transition onto any clip seam on the timeline, or click to apply to the selected clip.
            </p>
            <div className="grid grid-cols-1 gap-2">
              {TRANSITION_OPTIONS.map((tr) => (
                <button
                  key={tr.type}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      "application/x-celframe",
                      JSON.stringify({ kind: "transition", transitionType: tr.type }),
                    );
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => onApplyTransitionToSelected(tr.type)}
                  className="text-left rounded-md bg-[#171A20] hover:bg-[#1E222A] border border-white/[0.08] hover:border-[#F97316]/60 px-3 py-2.5 transition-colors cursor-grab active:cursor-grabbing"
                >
                  <div className="text-xs font-medium text-[#F3F4F6]">{tr.label}</div>
                  <div className="text-[11px] text-[#6B7280] mt-0.5">{tr.description}</div>
                </button>
              ))}
            </div>
          </>
        )}

        {tab === "titles" && (
          <>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Add text overlays and edit copy, font size, position, and fade timing in the Inspector.
            </p>
            <div className="space-y-2">
              {TITLE_PRESETS.map((tp) => (
                <button
                  key={tp.label}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      "application/x-celframe",
                      JSON.stringify({ kind: "title", preset: tp.preset }),
                    );
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => onAddTitleClipToTimeline(tp.preset)}
                  className="w-full text-left rounded-md bg-[#171A20] hover:bg-[#1E222A] border border-white/[0.08] hover:border-[#F97316]/60 px-3 py-2.5 flex items-center justify-between gap-2 transition-colors cursor-grab active:cursor-grabbing"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#F3F4F6]">{tp.label}</div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5">{tp.desc}</div>
                  </div>
                  <Plus className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
