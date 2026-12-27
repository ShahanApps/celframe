import React, { useMemo, useRef, useState } from "react";
import {
  Copy,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  AudioAsset,
  AudioTrackId,
  SelectionTarget,
  TimelineAudioClip,
  TimelineData,
  TimelineTitleClip,
  TimelineVideoClip,
  TransitionType,
  VideoClipAsset,
  VideoTrackId,
} from "../types";

interface TimelineProps {
  timeline: TimelineData;
  assets: VideoClipAsset[];
  audioAssets: AudioAsset[];
  currentTime: number;
  totalDuration: number;
  selection: SelectionTarget;
  canUndo: boolean;
  canRedo: boolean;
  onSelect: (target: SelectionTarget) => void;
  onSeek: (time: number) => void;
  onSplitAtPlayhead: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onAddTitleAtPlayhead: () => void;
  onToggleTrackFlag: (
    trackId: "T1" | "V2" | "V1" | "A1" | "A2",
    flag: "muted" | "hidden" | "locked",
  ) => void;
  onUpdateVideoClip: (id: string, patch: Partial<TimelineVideoClip>, recordHistory?: boolean) => void;
  onUpdateTitleClip: (id: string, patch: Partial<TimelineTitleClip>, recordHistory?: boolean) => void;
  onUpdateAudioClip: (id: string, patch: Partial<TimelineAudioClip>, recordHistory?: boolean) => void;
  onDropMediaOnTrack: (
    trackId: "T1" | "V2" | "V1" | "A1" | "A2",
    time: number,
    payload: {
      kind: "video" | "audio" | "title" | "transition";
      assetId?: string;
      preset?: Partial<TimelineTitleClip>;
      transitionType?: TransitionType;
    },
  ) => void;
  onApplyTransitionToClip: (clipId: string, type: TransitionType) => void;
  onDropExternalVideoFile?: (trackId: VideoTrackId, time: number, file: File) => void;
  onCommitHistory: () => void;
  height?: number;
}

type DragState = {
  kind: "video" | "title" | "audio";
  mode: "move" | "trim-left" | "trim-right";
  id: string;
  startX: number;
  startY: number;
  origStartTime: number;
  origDuration: number;
  origTrimStart: number;
  origSourceDuration: number;
  origTrackId: string;
  hasRecorded: boolean;
};

const HEADER_W = 148;
const TRACK_HEIGHTS: Record<string, number> = {
  T1: 38,
  V2: 52,
  V1: 66,
  A1: 54,
  A2: 44,
};

function formatRulerTick(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export const Timeline: React.FC<TimelineProps> = ({
  timeline,
  assets,
  audioAssets,
  currentTime,
  totalDuration,
  selection,
  canUndo,
  canRedo,
  onSelect,
  onSeek,
  onSplitAtPlayhead,
  onDuplicateSelected,
  onDeleteSelected,
  onUndo,
  onRedo,
  onAddTitleAtPlayhead,
  onToggleTrackFlag,
  onUpdateVideoClip,
  onUpdateTitleClip,
  onUpdateAudioClip,
  onDropMediaOnTrack,
  onApplyTransitionToClip,
  onDropExternalVideoFile,
  onCommitHistory,
  height = 312,
}) => {
  const [pxPerSec, setPxPerSec] = useState(64);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [dropHoverTrack, setDropHoverTrack] = useState<string | null>(null);
  const [transitionHoverClipId, setTransitionHoverClipId] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const timelineSpan = Math.max(totalDuration + 6, 20);
  const trackWidthPx = Math.max(960, Math.round(timelineSpan * pxPerSec));

  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const audioAssetMap = useMemo(() => new Map(audioAssets.map((a) => [a.id, a])), [audioAssets]);

  const snapPoints = useMemo(() => {
    const pts = new Set<number>([0, currentTime]);
    timeline.videoClips.forEach((c) => {
      pts.add(c.startTime);
      pts.add(c.startTime + c.duration);
    });
    timeline.titleClips.forEach((c) => {
      pts.add(c.startTime);
      pts.add(c.startTime + c.duration);
    });
    timeline.audioClips.forEach((c) => {
      pts.add(c.startTime);
      pts.add(c.startTime + c.duration);
    });
    return Array.from(pts);
  }, [timeline, currentTime]);

  const applySnap = (rawTime: number, excludeIds: number[] = []): number => {
    const t = Math.max(0, rawTime);
    if (!snapEnabled) return Number(t.toFixed(3));
    const thresholdSec = 8 / pxPerSec;
    for (const pt of snapPoints) {
      if (excludeIds.includes(pt)) continue;
      if (Math.abs(pt - t) <= thresholdSec) {
        return Number(pt.toFixed(3));
      }
    }
    return Number(t.toFixed(3));
  };

  const clientXToTime = (clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return Math.max(0, x / pxPerSec);
  };

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrubbing(true);
    onSeek(Math.min(timelineSpan, clientXToTime(e.clientX)));
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    onSeek(Math.min(timelineSpan, clientXToTime(e.clientX)));
  };

  const handleRulerPointerUp = () => {
    setScrubbing(false);
  };

  const startClipDrag = (
    e: React.PointerEvent,
    kind: "video" | "title" | "audio",
    mode: "move" | "trim-left" | "trim-right",
    clip: {
      id: string;
      startTime: number;
      duration: number;
      trimStart?: number;
      sourceDuration?: number;
      trackId: string;
    },
  ) => {
    const trackMeta = timeline.tracks.find((t) => t.id === clip.trackId);
    if (trackMeta?.locked) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    onCommitHistory();
    dragRef.current = {
      kind,
      mode,
      id: clip.id,
      startX: e.clientX,
      startY: e.clientY,
      origStartTime: clip.startTime,
      origDuration: clip.duration,
      origTrimStart: clip.trimStart || 0,
      origSourceDuration: clip.sourceDuration || clip.duration,
      origTrackId: clip.trackId,
      hasRecorded: true,
    };
  };

  const handleDragMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const deltaSec = (e.clientX - d.startX) / pxPerSec;
    const deltaY = e.clientY - d.startY;
    const minDur = 0.4;

    if (d.kind === "video") {
      if (d.mode === "move") {
        let nextStart = applySnap(d.origStartTime + deltaSec);
        nextStart = Math.max(0, nextStart);
        let nextTrack = d.origTrackId as VideoTrackId;
        if (d.origTrackId === "V1" && deltaY < -36) nextTrack = "V2";
        if (d.origTrackId === "V2" && deltaY > 36) nextTrack = "V1";
        onUpdateVideoClip(d.id, { startTime: nextStart, trackId: nextTrack }, false);
      } else if (d.mode === "trim-left") {
        const clampedDelta = Math.max(
          -d.origTrimStart,
          Math.min(d.origDuration - minDur, deltaSec),
        );
        onUpdateVideoClip(
          d.id,
          {
            startTime: Number(Math.max(0, d.origStartTime + clampedDelta).toFixed(3)),
            duration: Number(Math.max(minDur, d.origDuration - clampedDelta).toFixed(3)),
            trimStart: Number(Math.max(0, d.origTrimStart + clampedDelta).toFixed(3)),
          },
          false,
        );
      } else {
        const nextDur = Math.max(minDur, Number((d.origDuration + deltaSec).toFixed(3)));
        onUpdateVideoClip(d.id, { duration: nextDur }, false);
      }
      return;
    }

    if (d.kind === "title") {
      if (d.mode === "move") {
        const nextStart = applySnap(d.origStartTime + deltaSec);
        onUpdateTitleClip(d.id, { startTime: Math.max(0, nextStart) }, false);
      } else if (d.mode === "trim-left") {
        const clampedDelta = Math.min(d.origDuration - minDur, Math.max(-d.origStartTime, deltaSec));
        onUpdateTitleClip(
          d.id,
          {
            startTime: Number((d.origStartTime + clampedDelta).toFixed(3)),
            duration: Number((d.origDuration - clampedDelta).toFixed(3)),
          },
          false,
        );
      } else {
        onUpdateTitleClip(
          d.id,
          { duration: Math.max(minDur, Number((d.origDuration + deltaSec).toFixed(3))) },
          false,
        );
      }
      return;
    }

    if (d.kind === "audio") {
      if (d.mode === "move") {
        const nextStart = applySnap(d.origStartTime + deltaSec);
        let nextTrack = d.origTrackId as AudioTrackId;
        if (d.origTrackId === "A1" && deltaY > 34) nextTrack = "A2";
        if (d.origTrackId === "A2" && deltaY < -34) nextTrack = "A1";
        onUpdateAudioClip(d.id, { startTime: Math.max(0, nextStart), trackId: nextTrack }, false);
      } else if (d.mode === "trim-left") {
        const maxLeft = d.origDuration - minDur;
        const clampedDelta = Math.max(-d.origTrimStart, Math.min(maxLeft, deltaSec));
        onUpdateAudioClip(
          d.id,
          {
            startTime: Number(Math.max(0, d.origStartTime + clampedDelta).toFixed(3)),
            duration: Number(Math.max(minDur, d.origDuration - clampedDelta).toFixed(3)),
            trimStart: Number(Math.max(0, d.origTrimStart + clampedDelta).toFixed(3)),
          },
          false,
        );
      } else {
        const maxDur = Math.max(minDur, d.origSourceDuration - d.origTrimStart);
        onUpdateAudioClip(
          d.id,
          { duration: Math.max(minDur, Math.min(maxDur, Number((d.origDuration + deltaSec).toFixed(3)))) },
          false,
        );
      }
    }
  };

  const handleDragEnd = () => {
    dragRef.current = null;
  };

  const handleTrackDrop = (
    e: React.DragEvent,
    trackId: "T1" | "V2" | "V1" | "A1" | "A2",
  ) => {
    e.preventDefault();
    setDropHoverTrack(null);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0 && onDropExternalVideoFile) {
      const vid = Array.from(e.dataTransfer.files).find(
        (f) => f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(f.name),
      );
      if (vid) {
        const targetTrack: VideoTrackId = trackId === "V2" ? "V2" : "V1";
        const t = applySnap(clientXToTime(e.clientX));
        onDropExternalVideoFile(targetTrack, t, vid);
        return;
      }
    }

    const raw = e.dataTransfer.getData("application/x-celframe");
    if (!raw) return;
    try {
      const payload = JSON.parse(raw);
      const t = applySnap(clientXToTime(e.clientX));
      onDropMediaOnTrack(trackId, t, payload);
    } catch {
      // ignore invalid drag data
    }
  };

  const handleFitZoom = () => {
    const el = scrollRef.current;
    if (!el) return;
    const avail = Math.max(400, el.clientWidth - 40);
    setPxPerSec(Math.max(24, Math.min(180, Math.round(avail / Math.max(8, totalDuration + 2)))));
  };

  const rulerStepSec = pxPerSec >= 100 ? 1 : pxPerSec >= 45 ? 2 : 5;
  const ticks: number[] = [];
  for (let s = 0; s <= timelineSpan; s += rulerStepSec) {
    ticks.push(s);
  }

  const playheadLeft = currentTime * pxPerSec;

  return (
    <section
      aria-label="Multi-track video timeline"
      style={{ height }}
      className="shrink-0 border-t border-white/[0.08] bg-[#0E1014] flex flex-col select-none"
      onPointerMove={handleDragMove}
      onPointerUp={handleDragEnd}
    >
      {/* Timeline Toolbar */}
      <div className="h-10 shrink-0 border-b border-white/[0.08] px-3 flex items-center justify-between gap-4 bg-[#111318]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded text-[#9CA3AF] hover:text-white hover:bg-white/[0.06] disabled:opacity-30 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            className="p-1.5 rounded text-[#9CA3AF] hover:text-white hover:bg-white/[0.06] disabled:opacity-30 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <span className="h-4 w-px bg-white/[0.1] mx-1.5" />
          <button
            type="button"
            onClick={onSplitAtPlayhead}
            title="Split clip at playhead (S)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-[#D1D5DB] hover:text-white hover:bg-white/[0.06] transition-colors whitespace-nowrap"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>
          <button
            type="button"
            onClick={onDuplicateSelected}
            disabled={!selection || selection.kind === "transition"}
            title="Duplicate selected clip (D)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-[#D1D5DB] hover:text-white hover:bg-white/[0.06] disabled:opacity-30 transition-colors whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Duplicate</span>
          </button>
          <button
            type="button"
            onClick={onDeleteSelected}
            disabled={!selection || selection.kind === "transition"}
            title="Delete selected clip (Delete)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-[#D1D5DB] hover:text-red-300 hover:bg-red-500/10 disabled:opacity-30 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
          <span className="h-4 w-px bg-white/[0.1] mx-1.5" />
          <button
            type="button"
            onClick={onAddTitleAtPlayhead}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium text-[#D1D5DB] hover:text-white hover:bg-white/[0.06] transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Title</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSnapEnabled((s) => !s)}
            title="Toggle magnetic snapping"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
              snapEnabled
                ? "text-[#FB923C] bg-[#EA580C]/15"
                : "text-[#6B7280] hover:text-[#D1D5DB]"
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span>Snap</span>
          </button>
          <span className="h-4 w-px bg-white/[0.1] mx-1" />
          <button
            type="button"
            onClick={() => setPxPerSec((z) => Math.max(20, z - 16))}
            aria-label="Zoom out timeline"
            className="p-1 text-[#9CA3AF] hover:text-white"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min={20}
            max={180}
            value={pxPerSec}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
            aria-label="Timeline zoom"
            className="studio-slider w-20"
          />
          <button
            type="button"
            onClick={() => setPxPerSec((z) => Math.min(180, z + 16))}
            aria-label="Zoom in timeline"
            className="p-1 text-[#9CA3AF] hover:text-white"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitZoom}
            className="px-2 py-0.5 rounded text-[11px] font-medium text-[#9CA3AF] hover:text-white hover:bg-white/[0.06] whitespace-nowrap"
          >
            Fit
          </button>
        </div>
      </div>

      {/* Main Tracks Area */}
      <div className="flex-1 flex min-h-0 overflow-y-auto overflow-x-hidden">
        {/* Track Header Column */}
        <div
          className="shrink-0 border-r border-white/[0.08] bg-[#101216] flex flex-col sticky left-0 z-10 h-fit min-h-full"
          style={{ width: HEADER_W }}
        >
          {/* Ruler corner spacer */}
          <div className="h-7 shrink-0 border-b border-white/[0.08] px-3 flex items-center text-[10px] font-mono text-[#6B7280] bg-[#101216] sticky top-0 z-20">
            TRACKS
          </div>
          {timeline.tracks.map((track) => (
            <div
              key={track.id}
              className="border-b border-white/[0.06] px-2.5 flex items-center justify-between gap-1 shrink-0"
              style={{ height: TRACK_HEIGHTS[track.id] }}
            >
              <div className="min-w-0 flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-[#6B7280] w-5 shrink-0">
                  {track.id}
                </span>
                <span className="text-xs text-[#D1D5DB] truncate">{track.label}</span>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                {track.kind === "audio" ? (
                  <button
                    type="button"
                    onClick={() => onToggleTrackFlag(track.id, "muted")}
                    aria-label={track.muted ? `Unmute ${track.label}` : `Mute ${track.label}`}
                    className={`p-1 rounded ${
                      track.muted ? "text-red-400" : "text-[#6B7280] hover:text-[#D1D5DB]"
                    }`}
                  >
                    {track.muted ? (
                      <VolumeX className="w-3 h-3" />
                    ) : (
                      <Volume2 className="w-3 h-3" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleTrackFlag(track.id, "hidden")}
                    aria-label={track.hidden ? `Show ${track.label}` : `Hide ${track.label}`}
                    className={`p-1 rounded ${
                      track.hidden ? "text-amber-400" : "text-[#6B7280] hover:text-[#D1D5DB]"
                    }`}
                  >
                    {track.hidden ? (
                      <EyeOff className="w-3 h-3" />
                    ) : (
                      <Eye className="w-3 h-3" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onToggleTrackFlag(track.id, "locked")}
                  aria-label={track.locked ? `Unlock ${track.label}` : `Lock ${track.label}`}
                  className={`p-1 rounded ${
                    track.locked ? "text-[#FB923C]" : "text-[#6B7280] hover:text-[#D1D5DB]"
                  }`}
                >
                  {track.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Scrollable Time Grid */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-x-auto overflow-y-hidden relative bg-[#0B0C0E]"
          onClick={() => onSelect(null)}
        >
          <div className="relative" style={{ width: trackWidthPx }}>
            {/* Time Ruler */}
            <div
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              className="h-7 border-b border-white/[0.08] bg-[#12141A] relative cursor-ew-resize sticky top-0 z-20"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  className="absolute top-0 bottom-0 flex flex-col justify-between"
                  style={{ left: sec * pxPerSec }}
                >
                  <span className="pl-1 text-[10px] font-mono tabular-nums text-[#6B7280] leading-none pt-1">
                    {formatRulerTick(sec)}
                  </span>
                  <span className="w-px h-2 bg-white/20" />
                </div>
              ))}
            </div>

            {/* Track Lanes */}
            {timeline.tracks.map((track) => {
              const isDropActive = dropHoverTrack === track.id;
              return (
                <div
                  key={track.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropHoverTrack(track.id);
                  }}
                  onDragLeave={() => {
                    if (dropHoverTrack === track.id) setDropHoverTrack(null);
                  }}
                  onDrop={(e) => handleTrackDrop(e, track.id)}
                  className={`relative border-b border-white/[0.06] transition-colors ${
                    isDropActive ? "bg-[#EA580C]/10" : "bg-transparent"
                  } ${track.muted || track.hidden ? "opacity-45" : ""}`}
                  style={{ height: TRACK_HEIGHTS[track.id] }}
                >
                  {/* Title Clips */}
                  {track.id === "T1" &&
                    timeline.titleClips.map((tc) => {
                      const isSelected = selection?.kind === "title" && selection.id === tc.id;
                      return (
                        <div
                          key={tc.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelect({ kind: "title", id: tc.id });
                          }}
                          onPointerDown={(e) => startClipDrag(e, "title", "move", tc)}
                          className={`absolute top-1 bottom-1 rounded overflow-hidden cursor-grab active:cursor-grabbing flex items-center px-2 border ${
                            isSelected
                              ? "bg-[#3F2E1E] border-[#F97316] text-[#FEF3C7]"
                              : "bg-[#2C241B] border-amber-500/40 text-amber-100 hover:border-amber-400/70"
                          }`}
                          style={{
                            left: tc.startTime * pxPerSec,
                            width: Math.max(24, tc.duration * pxPerSec),
                          }}
                        >
                          <div
                            onPointerDown={(e) => startClipDrag(e, "title", "trim-left", tc)}
                            className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#F97316]/60"
                          />
                          <span className="text-[11px] font-medium truncate pointer-events-none px-1">
                            {tc.text}
                          </span>
                          <div
                            onPointerDown={(e) => startClipDrag(e, "title", "trim-right", tc)}
                            className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#F97316]/60"
                          />
                        </div>
                      );
                    })}

                  {/* Video Clips */}
                  {track.kind === "video" &&
                    timeline.videoClips
                      .filter((vc) => vc.trackId === track.id)
                      .map((vc) => {
                        const isSelected = selection?.kind === "video" && selection.id === vc.id;
                        const isTransSelected =
                          selection?.kind === "transition" && selection.clipId === vc.id;
                        const asset = assetMap.get(vc.assetId);
                        const w = Math.max(32, vc.duration * pxPerSec);
                        const thumbCount = Math.max(1, Math.min(8, Math.ceil(w / 62)));

                        return (
                          <div
                            key={vc.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect({ kind: "video", id: vc.id });
                            }}
                            onPointerDown={(e) => startClipDrag(e, "video", "move", vc)}
                            onDragOver={(e) => {
                              e.preventDefault();
                              setTransitionHoverClipId(vc.id);
                            }}
                            onDragLeave={() => setTransitionHoverClipId(null)}
                            onDrop={(e) => {
                              const raw = e.dataTransfer.getData("application/x-celframe");
                              if (!raw) return;
                              try {
                                const parsed = JSON.parse(raw);
                                if (parsed.kind === "transition" && parsed.transitionType) {
                                  e.stopPropagation();
                                  e.preventDefault();
                                  setTransitionHoverClipId(null);
                                  onApplyTransitionToClip(vc.id, parsed.transitionType);
                                }
                              } catch {
                                // fall through to track drop
                              }
                            }}
                            className={`absolute top-1 bottom-1 rounded overflow-hidden cursor-grab active:cursor-grabbing border ${
                              isSelected
                                ? "border-[#F97316] ring-1 ring-[#F97316]/40"
                                : transitionHoverClipId === vc.id
                                  ? "border-[#FB923C]"
                                  : "border-white/[0.2] hover:border-white/[0.38]"
                            }`}
                            style={{ left: vc.startTime * pxPerSec, width: w }}
                          >
                            {/* Filmstrip thumbnail strip */}
                            <div className="absolute inset-0 flex pointer-events-none">
                              {Array.from({ length: thumbCount }).map((_, idx) => {
                                const frameIndex = asset?.frames.length
                                  ? Math.min(
                                      asset.frames.length - 1,
                                      Math.floor((idx / thumbCount) * asset.frames.length),
                                    )
                                  : 0;
                                const src = asset?.frames[frameIndex]?.dataUrl || asset?.thumbnailUrl;
                                return src ? (
                                  <img
                                    key={idx}
                                    src={src}
                                    alt=""
                                    draggable={false}
                                    className="h-full flex-1 min-w-0 object-cover"
                                  />
                                ) : (
                                  <div key={idx} className="h-full flex-1 bg-[#1E222A]" />
                                );
                              })}
                            </div>

                            {/* Scrim & clip title */}
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 pb-1 pt-3 flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-white truncate">
                                {vc.name}
                              </span>
                              <span className="text-[10px] font-mono tabular-nums text-white/75 shrink-0">
                                {vc.duration.toFixed(1)}s
                              </span>
                            </div>

                            {/* Transition seam badge */}
                            <button
                              type="button"
                              title={`Transition: ${vc.transitionIn.type} (${vc.transitionIn.duration.toFixed(1)}s)`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelect({ kind: "transition", clipId: vc.id });
                              }}
                              onPointerDown={(e) => e.stopPropagation()}
                              className={`absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono transition-colors ${
                                isTransSelected
                                  ? "bg-[#F97316] text-white"
                                  : vc.transitionIn.type !== "none"
                                    ? "bg-black/80 text-[#FDBA74] border border-[#F97316]/50 hover:bg-[#EA580C] hover:text-white"
                                    : "bg-black/60 text-white/60 opacity-0 hover:opacity-100"
                              }`}
                            >
                              {vc.transitionIn.type === "none" ? "+ FX" : vc.transitionIn.type.replace("-", " ")}
                            </button>

                            {/* Trim handles */}
                            <div
                              onPointerDown={(e) => startClipDrag(e, "video", "trim-left", vc)}
                              className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize bg-white/0 hover:bg-[#F97316]/75 transition-colors"
                            />
                            <div
                              onPointerDown={(e) => startClipDrag(e, "video", "trim-right", vc)}
                              className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize bg-white/0 hover:bg-[#F97316]/75 transition-colors"
                            />
                          </div>
                        );
                      })}

                  {/* Audio Clips */}
                  {track.kind === "audio" &&
                    timeline.audioClips
                      .filter((ac) => ac.trackId === track.id)
                      .map((ac) => {
                        const isSelected = selection?.kind === "audio" && selection.id === ac.id;
                        const audio = audioAssetMap.get(ac.assetId);
                        const w = Math.max(30, ac.duration * pxPerSec);
                        const peakCount = audio?.peaks.length || 0;
                        const startRatio = ac.sourceDuration > 0 ? ac.trimStart / ac.sourceDuration : 0;
                        const durRatio = ac.sourceDuration > 0 ? ac.duration / ac.sourceDuration : 1;
                        const sliceStart = Math.floor(startRatio * peakCount);
                        const sliceEnd = Math.max(
                          sliceStart + 4,
                          Math.min(peakCount, Math.ceil((startRatio + durRatio) * peakCount)),
                        );
                        const visiblePeaks = audio ? audio.peaks.slice(sliceStart, sliceEnd) : [];

                        return (
                          <div
                            key={ac.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect({ kind: "audio", id: ac.id });
                            }}
                            onPointerDown={(e) => startClipDrag(e, "audio", "move", ac)}
                            className={`absolute top-1 bottom-1 rounded overflow-hidden cursor-grab active:cursor-grabbing border flex flex-col justify-between ${
                              isSelected
                                ? "bg-[#0E2430] border-[#F97316]"
                                : "bg-[#0F1F29] border-[#38BDF8]/40 hover:border-[#38BDF8]/70"
                            }`}
                            style={{ left: ac.startTime * pxPerSec, width: w }}
                          >
                            {/* Real Waveform */}
                            <div className="absolute inset-0 px-1 flex items-center gap-[1px] pointer-events-none opacity-80">
                              {visiblePeaks.map((peak, i) => (
                                <span
                                  key={i}
                                  className="flex-1 bg-[#38BDF8]/70 rounded-full"
                                  style={{
                                    height: `${Math.max(10, Math.round(peak * 82 * Math.min(1.2, ac.volume)))}%`,
                                  }}
                                />
                              ))}
                            </div>

                            <div className="relative px-2 py-0.5 flex items-center justify-between text-[10px] text-[#E0F2FE] bg-gradient-to-b from-black/50 to-transparent pointer-events-none">
                              <span className="font-medium truncate">{ac.name}</span>
                              <span className="font-mono tabular-nums text-[#BAE6FD]/80 shrink-0 ml-2">
                                {Math.round(ac.volume * 100)}%
                              </span>
                            </div>

                            <div
                              onPointerDown={(e) => startClipDrag(e, "audio", "trim-left", ac)}
                              className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#F97316]/75"
                            />
                            <div
                              onPointerDown={(e) => startClipDrag(e, "audio", "trim-right", ac)}
                              className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#F97316]/75"
                            />
                          </div>
                        );
                      })}
                </div>
              );
            })}

            {/* Playhead Indicator */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-[#F97316] z-20"
              style={{ left: playheadLeft }}
            >
              <div className="w-3 h-3 -ml-[5px] bg-[#F97316] rotate-45 -mt-1.5 rounded-[1px]" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
