import React, { useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import type {
  AspectRatio,
  CameraMotion,
  FreeModelId,
  InterpolationConfig,
  InterpolationEasing,
  InterpolationMethod,
  ProjectSettings,
  SelectionTarget,
  TimelineAudioClip,
  TimelineData,
  TimelineTitleClip,
  TimelineVideoClip,
  TransitionType,
  VideoClipAsset,
} from "../types";
import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_INTERPOLATION_CONFIG,
  FREE_MODEL_LIST,
  TRANSITION_OPTIONS,
} from "../types";
import { drawFlowVectorField, interpolateClipFrames } from "../lib/interpolation";
import { rasterizeSvgToPng } from "../lib/svgRasterizer";

interface InspectorProps {
  timeline: TimelineData;
  assets: VideoClipAsset[];
  settings: ProjectSettings;
  selection: SelectionTarget;
  onUpdateSettings: (patch: Partial<ProjectSettings>) => void;
  onUpdateVideoClip: (id: string, patch: Partial<TimelineVideoClip>, recordHistory?: boolean) => void;
  onUpdateTitleClip: (id: string, patch: Partial<TimelineTitleClip>, recordHistory?: boolean) => void;
  onUpdateAudioClip: (id: string, patch: Partial<TimelineAudioClip>, recordHistory?: boolean) => void;
  onUpdateAsset: (asset: VideoClipAsset) => void;
  onSelect: (target: SelectionTarget) => void;
  width?: number;
}

export const Inspector: React.FC<InspectorProps> = ({
  timeline,
  assets,
  settings,
  selection,
  onUpdateSettings,
  onUpdateVideoClip,
  onUpdateTitleClip,
  onUpdateAudioClip,
  onUpdateAsset,
  onSelect,
  width = 320,
}) => {
  const [videoTab, setVideoTab] = useState<"edit" | "interpolate" | "frames">("edit");
  const [interpConfig, setInterpConfig] = useState<InterpolationConfig>({
    ...DEFAULT_INTERPOLATION_CONFIG,
  });
  const [isInterpolating, setIsInterpolating] = useState(false);
  const [interpProgress, setInterpProgress] = useState(0);
  const [interpStatus, setInterpStatus] = useState("");
  const [interpError, setInterpError] = useState<string | null>(null);
  const [regenModel, setRegenModel] = useState<FreeModelId>("gemini-helium");
  const [regenFrameIdx, setRegenFrameIdx] = useState<number | null>(null);
  const [showFlow, setShowFlow] = useState(false);

  const flowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const selectedVideo =
    selection?.kind === "video"
      ? timeline.videoClips.find((c) => c.id === selection.id)
      : selection?.kind === "transition"
        ? timeline.videoClips.find((c) => c.id === selection.clipId)
        : undefined;

  const selectedAsset = selectedVideo
    ? assets.find((a) => a.id === selectedVideo.assetId)
    : undefined;

  const selectedTitle =
    selection?.kind === "title"
      ? timeline.titleClips.find((c) => c.id === selection.id)
      : undefined;

  const selectedAudio =
    selection?.kind === "audio"
      ? timeline.audioClips.find((c) => c.id === selection.id)
      : undefined;

  useEffect(() => {
    if (selectedAsset?.interpolation?.config) {
      setInterpConfig(selectedAsset.interpolation.config);
    }
  }, [selectedAsset?.id]);

  useEffect(() => {
    if (!showFlow || !flowCanvasRef.current || !selectedAsset?.interpolation?.sampleFlowVectors?.length) {
      return;
    }
    drawFlowVectorField(
      flowCanvasRef.current,
      selectedAsset.interpolation.sampleFlowVectors,
      selectedAsset.originalFrames[0]?.dataUrl,
    );
  }, [showFlow, selectedAsset]);

  const handleRunInterpolation = async () => {
    if (!selectedAsset || selectedAsset.originalFrames.length < 2 || isInterpolating) return;
    setInterpError(null);
    setIsInterpolating(true);
    setInterpProgress(0);
    setInterpStatus("Analyzing motion between keyframes...");

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await interpolateClipFrames(
        selectedAsset.originalFrames,
        { ...interpConfig, enabled: true },
        (p) => {
          const pct = p.total > 0 ? Math.round((p.completed / p.total) * 100) : 100;
          setInterpProgress(pct);
          setInterpStatus(
            p.phase === "analyzing"
              ? `Computing optical flow (${p.pairIndex + 1}/${p.totalPairs})`
              : `Blending frame ${p.completed}/${p.total}`,
          );
        },
        controller.signal,
      );

      onUpdateAsset({
        ...selectedAsset,
        frames: result.frames,
        fps: Number((result.frames.length / Math.max(0.5, selectedAsset.duration)).toFixed(2)),
        interpolation: {
          config: { ...interpConfig, enabled: true },
          avgFlowMagnitude: result.avgFlowMagnitude,
          sampleFlowVectors: result.sampleFlowVectors,
          sourceFrameCount: selectedAsset.originalFrames.length,
          generatedAt: Date.now(),
        },
      });
      setInterpStatus(`Done: ${result.frames.length} smooth frames.`);
      setShowFlow(result.sampleFlowVectors.length > 0);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        setInterpStatus("Cancelled.");
      } else {
        setInterpError(err instanceof Error ? err.message : "Interpolation failed.");
      }
    } finally {
      setIsInterpolating(false);
    }
  };

  const handleResetInterpolation = () => {
    if (!selectedAsset) return;
    onUpdateAsset({
      ...selectedAsset,
      frames: selectedAsset.originalFrames,
      fps: Number((selectedAsset.originalFrames.length / Math.max(0.5, selectedAsset.duration)).toFixed(2)),
      interpolation: undefined,
    });
    setShowFlow(false);
    setInterpStatus("Restored original keyframes.");
  };

  const handleRegenerateFrame = async (frameIdx: number) => {
    if (!selectedAsset || regenFrameIdx !== null) return;
    const kf = selectedAsset.originalFrames[frameIdx];
    if (!kf) return;
    setRegenFrameIdx(frameIdx);
    setInterpError(null);
    try {
      const resp = await fetch("/api/generate/frame", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: regenModel,
          aspectRatio: selectedAsset.aspectRatio,
          style: selectedAsset.style,
          frameIndex: frameIdx,
          totalFrames: selectedAsset.originalFrames.length,
          title: kf.title,
          visualPrompt: kf.prompt,
          styleBible: selectedAsset.styleBible,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Failed to regenerate frame.");
      const pngDataUrl = await rasterizeSvgToPng(data.svg, data.width, data.height);
      const updatedOriginals = selectedAsset.originalFrames.map((f, i) =>
        i === frameIdx ? { ...f, dataUrl: pngDataUrl, svg: data.svg, model: regenModel } : f,
      );
      onUpdateAsset({
        ...selectedAsset,
        originalFrames: updatedOriginals,
        frames: selectedAsset.interpolation ? selectedAsset.frames : updatedOriginals,
        thumbnailUrl: frameIdx === 0 ? pngDataUrl : selectedAsset.thumbnailUrl,
      });
      if (selectedAsset.interpolation) {
        setInterpStatus("Keyframe updated. Re-run interpolation to refresh blended frames.");
      }
    } catch (err) {
      setInterpError(err instanceof Error ? err.message : "Could not regenerate frame.");
    } finally {
      setRegenFrameIdx(null);
    }
  };

  const handleDeleteFrame = (frameIdx: number) => {
    if (!selectedAsset || selectedAsset.originalFrames.length <= 1) return;
    const nextOriginals = selectedAsset.originalFrames.filter((_, i) => i !== frameIdx);
    onUpdateAsset({
      ...selectedAsset,
      originalFrames: nextOriginals,
      frames: nextOriginals,
      interpolation: undefined,
      thumbnailUrl: nextOriginals[0].dataUrl,
    });
  };

  return (
    <aside
      style={{ width }}
      className="shrink-0 border-l border-white/[0.08] bg-[#101216] flex flex-col min-h-0"
    >
      <div className="h-10 shrink-0 px-4 border-b border-white/[0.08] flex items-center justify-between">
        <span className="text-xs font-semibold text-[#F3F4F6]">
          {selection?.kind === "transition"
            ? "Transition Effect"
            : selection?.kind === "video"
              ? "Clip Inspector"
              : selection?.kind === "title"
                ? "Title Overlay"
                : selection?.kind === "audio"
                  ? "Audio Track"
                  : "Project Settings"}
        </span>
        {selection && (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="text-[11px] text-[#6B7280] hover:text-[#D1D5DB]"
          >
            Done
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5 min-h-0">
        {/* TRANSITION INSPECTOR */}
        {selection?.kind === "transition" && selectedVideo && (
          <div className="space-y-4">
            <div className="text-xs text-[#9CA3AF]">
              Incoming cut into <span className="text-[#F3F4F6] font-medium">{selectedVideo.name}</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {TRANSITION_OPTIONS.map((tr) => {
                const active = selectedVideo.transitionIn.type === tr.type;
                return (
                  <button
                    key={tr.type}
                    type="button"
                    onClick={() =>
                      onUpdateVideoClip(
                        selectedVideo.id,
                        {
                          transitionIn: {
                            ...selectedVideo.transitionIn,
                            type: tr.type as TransitionType,
                          },
                        },
                        true,
                      )
                    }
                    className={`px-2.5 py-2 rounded-md border text-left transition-colors ${
                      active
                        ? "bg-[#1E222A] border-[#F97316] text-[#F9FAFB]"
                        : "bg-[#171A20] border-white/[0.08] text-[#9CA3AF] hover:text-[#E5E7EB]"
                    }`}
                  >
                    <div className="text-xs font-medium">{tr.label}</div>
                  </button>
                );
              })}
            </div>

            {selectedVideo.transitionIn.type !== "none" && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#9CA3AF]">Duration</span>
                  <span className="font-mono tabular-nums text-[#F3F4F6]">
                    {selectedVideo.transitionIn.duration.toFixed(1)}s
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={Math.min(3, Math.max(0.8, selectedVideo.duration * 0.6))}
                  step={0.1}
                  value={selectedVideo.transitionIn.duration}
                  onChange={(e) =>
                    onUpdateVideoClip(
                      selectedVideo.id,
                      {
                        transitionIn: {
                          ...selectedVideo.transitionIn,
                          duration: Number(e.target.value),
                        },
                      },
                      false,
                    )
                  }
                  className="studio-slider w-full"
                />
              </div>
            )}
          </div>
        )}

        {/* VIDEO CLIP INSPECTOR */}
        {selection?.kind === "video" && selectedVideo && selectedAsset && (
          <div className="space-y-4">
            {/* Sub-tabs */}
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-[#171A20] border border-white/[0.08]">
              {(
                [
                  { id: "edit", label: "Adjust" },
                  { id: "interpolate", label: "Interpolate" },
                  { id: "frames", label: "Frames" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setVideoTab(t.id)}
                  className={`py-1.5 text-[11px] font-medium rounded transition-colors ${
                    videoTab === t.id
                      ? "bg-[#262B35] text-[#F9FAFB]"
                      : "text-[#6B7280] hover:text-[#D1D5DB]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {videoTab === "edit" && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[#9CA3AF]">Clip Name</label>
                  <input
                    type="text"
                    value={selectedVideo.name}
                    onChange={(e) => onUpdateVideoClip(selectedVideo.id, { name: e.target.value }, false)}
                    className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
                  />
                </div>

                {/* Timing & Trim */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9CA3AF]">Start (s)</label>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={Number(selectedVideo.startTime.toFixed(2))}
                      onChange={(e) =>
                        onUpdateVideoClip(selectedVideo.id, { startTime: Math.max(0, Number(e.target.value)) }, true)
                      }
                      className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2 py-1.5 text-xs font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9CA3AF]">Duration (s)</label>
                    <input
                      type="number"
                      min={0.4}
                      step={0.1}
                      value={Number(selectedVideo.duration.toFixed(2))}
                      onChange={(e) =>
                        onUpdateVideoClip(selectedVideo.id, { duration: Math.max(0.4, Number(e.target.value)) }, true)
                      }
                      className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2 py-1.5 text-xs font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#9CA3AF]">Speed</span>
                    <span className="font-mono tabular-nums text-[#F3F4F6]">{selectedVideo.speed.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={3}
                    step={0.25}
                    value={selectedVideo.speed}
                    onChange={(e) =>
                      onUpdateVideoClip(selectedVideo.id, { speed: Number(e.target.value) }, false)
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* Motion & Opacity */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9CA3AF]">Camera Motion</label>
                    <select
                      value={selectedVideo.motion}
                      onChange={(e) =>
                        onUpdateVideoClip(
                          selectedVideo.id,
                          { motion: e.target.value as CameraMotion },
                          true,
                        )
                      }
                      className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
                    >
                      <option value="none" className="bg-[#171A20]">Static</option>
                      <option value="zoom-in" className="bg-[#171A20]">Zoom In</option>
                      <option value="zoom-out" className="bg-[#171A20]">Zoom Out</option>
                      <option value="pan-left" className="bg-[#171A20]">Pan Left</option>
                      <option value="pan-right" className="bg-[#171A20]">Pan Right</option>
                      <option value="float" className="bg-[#171A20]">Drift Float</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9CA3AF]">Blend Mode</label>
                    <select
                      value={selectedVideo.blendMode}
                      onChange={(e) =>
                        onUpdateVideoClip(
                          selectedVideo.id,
                          { blendMode: e.target.value as GlobalCompositeOperation },
                          true,
                        )
                      }
                      className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
                    >
                      <option value="source-over" className="bg-[#171A20]">Normal</option>
                      <option value="screen" className="bg-[#171A20]">Screen</option>
                      <option value="multiply" className="bg-[#171A20]">Multiply</option>
                      <option value="overlay" className="bg-[#171A20]">Overlay</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#9CA3AF]">Opacity</span>
                    <span className="font-mono tabular-nums text-[#F3F4F6]">
                      {Math.round(selectedVideo.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={selectedVideo.opacity}
                    onChange={(e) =>
                      onUpdateVideoClip(selectedVideo.id, { opacity: Number(e.target.value) }, false)
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* Transform / Picture-in-Picture */}
                <div className="border-t border-white/[0.08] pt-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#D1D5DB]">Transform</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateVideoClip(selectedVideo.id, { scale: 1, offsetX: 0, offsetY: 0 }, true)
                      }
                      className="inline-flex items-center gap-1 text-[11px] text-[#6B7280] hover:text-[#E5E7EB]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#9CA3AF]">Scale</span>
                      <span className="font-mono tabular-nums text-[#D1D5DB]">
                        {Math.round(selectedVideo.scale * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={2}
                      step={0.05}
                      value={selectedVideo.scale}
                      onChange={(e) =>
                        onUpdateVideoClip(selectedVideo.id, { scale: Number(e.target.value) }, false)
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#9CA3AF]">Pos X</span>
                        <span className="font-mono tabular-nums text-[#D1D5DB]">
                          {Math.round(selectedVideo.offsetX * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-0.5}
                        max={0.5}
                        step={0.02}
                        value={selectedVideo.offsetX}
                        onChange={(e) =>
                          onUpdateVideoClip(selectedVideo.id, { offsetX: Number(e.target.value) }, false)
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#9CA3AF]">Pos Y</span>
                        <span className="font-mono tabular-nums text-[#D1D5DB]">
                          {Math.round(selectedVideo.offsetY * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-0.5}
                        max={0.5}
                        step={0.02}
                        value={selectedVideo.offsetY}
                        onChange={(e) =>
                          onUpdateVideoClip(selectedVideo.id, { offsetY: Number(e.target.value) }, false)
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>
                </div>

                {/* Color Grading */}
                <div className="border-t border-white/[0.08] pt-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#D1D5DB]">Color Grade</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateVideoClip(
                          selectedVideo.id,
                          { grade: { ...DEFAULT_COLOR_GRADE } },
                          true,
                        )
                      }
                      className="inline-flex items-center gap-1 text-[11px] text-[#6B7280] hover:text-[#E5E7EB]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  </div>
                  {(
                    [
                      { key: "brightness", label: "Brightness", min: 0.5, max: 1.6 },
                      { key: "contrast", label: "Contrast", min: 0.5, max: 1.6 },
                      { key: "saturation", label: "Saturation", min: 0, max: 2 },
                      { key: "sepia", label: "Warm Fade", min: 0, max: 1 },
                      { key: "vignette", label: "Vignette", min: 0, max: 1 },
                    ] as const
                  ).map((item) => (
                    <div key={item.key} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#9CA3AF]">{item.label}</span>
                        <span className="font-mono tabular-nums text-[#D1D5DB]">
                          {selectedVideo.grade[item.key].toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={item.min}
                        max={item.max}
                        step={0.02}
                        value={selectedVideo.grade[item.key]}
                        onChange={(e) =>
                          onUpdateVideoClip(
                            selectedVideo.id,
                            {
                              grade: {
                                ...selectedVideo.grade,
                                [item.key]: Number(e.target.value),
                              },
                            },
                            false,
                          )
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {videoTab === "interpolate" && (
              selectedAsset.mediaKind === "video" ? (
                <div className="space-y-3 rounded-md bg-[#171A20] border border-white/[0.08] p-3.5 text-xs text-[#9CA3AF] leading-relaxed">
                  <div className="text-[#F3F4F6] font-medium">Native video clip</div>
                  <p>
                    This imported video ({selectedAsset.videoWidth || "—"}×{selectedAsset.videoHeight || "—"}, {selectedAsset.duration}s) plays directly at its native frame rate. Frame interpolation is available for generated frame-by-frame clips.
                  </p>
                </div>
              ) : (
              <div className="space-y-4">
                <p className="text-xs text-[#9CA3AF] leading-relaxed">
                  Synthesize smooth in-between frames directly from this clip&apos;s {selectedAsset.originalFrames.length} static keyframes using local optical flow.
                </p>

                <div className="space-y-1.5">
                  <label className="text-[11px] text-[#9CA3AF]">Algorithm</label>
                  <select
                    value={interpConfig.method}
                    onChange={(e) =>
                      setInterpConfig((p) => ({
                        ...p,
                        method: e.target.value as InterpolationMethod,
                      }))
                    }
                    className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
                  >
                    <option value="motion_flow" className="bg-[#171A20]">Optical Flow Warp</option>
                    <option value="linear_blend" className="bg-[#171A20]">Smooth Cross-Blend</option>
                    <option value="motion_blur_drift" className="bg-[#171A20]">Motion Blur Drift</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11px] text-[#9CA3AF] block">Frame Multiplier</span>
                  <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#171A20] rounded-md border border-white/[0.08]">
                    {([2, 3, 4] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setInterpConfig((p) => ({ ...p, multiplier: m }))}
                        className={`py-1 text-xs font-mono tabular-nums rounded ${
                          interpConfig.multiplier === m
                            ? "bg-[#2A303C] text-white"
                            : "text-[#6B7280] hover:text-[#D1D5DB]"
                        }`}
                      >
                        {m}x
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] text-[#9CA3AF]">Easing Curve</label>
                  <select
                    value={interpConfig.easing}
                    onChange={(e) =>
                      setInterpConfig((p) => ({
                        ...p,
                        easing: e.target.value as InterpolationEasing,
                      }))
                    }
                    className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
                  >
                    <option value="smoothstep" className="bg-[#171A20]">Smoothstep</option>
                    <option value="easeInOut" className="bg-[#171A20]">Ease In / Out</option>
                    <option value="linear" className="bg-[#171A20]">Linear</option>
                  </select>
                </div>

                {interpConfig.method === "motion_flow" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#9CA3AF]">Warp Strength</span>
                      <span className="font-mono tabular-nums text-[#F3F4F6]">
                        {interpConfig.flowStrength.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={1.5}
                      step={0.1}
                      value={interpConfig.flowStrength}
                      onChange={(e) =>
                        setInterpConfig((p) => ({ ...p, flowStrength: Number(e.target.value) }))
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                )}

                <div className="text-[11px] font-mono tabular-nums text-[#6B7280]">
                  Current: {selectedAsset.frames.length}f ({selectedAsset.originalFrames.length} key) · Target:{" "}
                  {selectedAsset.originalFrames.length > 1
                    ? (selectedAsset.originalFrames.length - 1) * interpConfig.multiplier + 1
                    : 1}
                  f
                </div>

                {isInterpolating && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[#D1D5DB]">
                      <span className="truncate pr-2">{interpStatus}</span>
                      <span className="font-mono tabular-nums">{interpProgress}%</span>
                    </div>
                    <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#F97316] transition-all duration-150"
                        style={{ width: `${interpProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {interpError && (
                  <div className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/30 rounded px-2.5 py-2">
                    {interpError}
                  </div>
                )}

                {!isInterpolating && interpStatus && (
                  <div className="text-[11px] text-[#9CA3AF]">{interpStatus}</div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRunInterpolation}
                    disabled={isInterpolating || selectedAsset.originalFrames.length < 2}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#EA580C] hover:bg-[#F97316] disabled:opacity-40 text-xs font-semibold text-white transition-colors"
                  >
                    {isInterpolating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{isInterpolating ? "Interpolating..." : "Interpolate Clip"}</span>
                  </button>
                  {selectedAsset.interpolation && (
                    <button
                      type="button"
                      onClick={handleResetInterpolation}
                      disabled={isInterpolating}
                      title="Restore original keyframes"
                      className="px-2.5 py-2 rounded-md border border-white/[0.12] text-xs text-[#D1D5DB] hover:bg-white/[0.06]"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {/* Flow Vector Visualizer */}
                {selectedAsset.interpolation?.sampleFlowVectors?.length ? (
                  <div className="pt-2 border-t border-white/[0.08] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#D1D5DB]">
                        Optical Flow ({selectedAsset.interpolation.avgFlowMagnitude}px avg)
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowFlow((v) => !v)}
                        className="text-[11px] text-[#FB923C] hover:text-[#FDBA74]"
                      >
                        {showFlow ? "Hide" : "Visualize"}
                      </button>
                    </div>
                    {showFlow && (
                      <canvas
                        ref={flowCanvasRef}
                        width={280}
                        height={158}
                        className="w-full rounded border border-white/[0.1] bg-[#050607]"
                      />
                    )}
                  </div>
                ) : null}
              </div>
              )
            )}

            {videoTab === "frames" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#9CA3AF]">
                    {selectedAsset.mediaKind === "video"
                      ? `${selectedAsset.originalFrames.length} Filmstrip Thumbnails`
                      : `${selectedAsset.originalFrames.length} Keyframes`}
                  </span>
                  {selectedAsset.mediaKind !== "video" && (
                    <select
                      value={regenModel}
                      onChange={(e) => setRegenModel(e.target.value as FreeModelId)}
                      className="rounded bg-[#171A20] border border-white/[0.1] px-2 py-1 text-[11px] text-[#D1D5DB]"
                    >
                      {FREE_MODEL_LIST.map((m) => (
                        <option key={m.id} value={m.id} className="bg-[#171A20]">
                          {m.shortName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {interpError && (
                  <div className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/30 rounded px-2.5 py-2">
                    {interpError}
                  </div>
                )}
                <div className="space-y-2">
                  {selectedAsset.originalFrames.map((f, idx) => (
                    <div
                      key={f.id}
                      className="flex gap-2.5 items-center rounded-md bg-[#171A20] border border-white/[0.08] p-2"
                    >
                      <img
                        src={f.dataUrl}
                        alt={f.title}
                        referrerPolicy="no-referrer"
                        className="w-16 h-10 object-cover rounded shrink-0 bg-[#050607]"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-[11px] font-medium text-[#F3F4F6] truncate">
                          {selectedAsset.mediaKind === "video" ? f.title : `K${idx + 1}. ${f.title}`}
                        </div>
                        {selectedAsset.mediaKind !== "video" && (
                          <div className="flex items-center gap-2 mt-1">
                            <button
                              type="button"
                              onClick={() => handleRegenerateFrame(idx)}
                              disabled={regenFrameIdx !== null}
                              className="inline-flex items-center gap-1 text-[10px] text-[#FB923C] hover:text-[#FDBA74] disabled:opacity-40"
                            >
                              {regenFrameIdx === idx ? (
                                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              ) : (
                                <RefreshCw className="w-2.5 h-2.5" />
                              )}
                              <span>Regenerate</span>
                            </button>
                            {selectedAsset.originalFrames.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteFrame(idx)}
                                aria-label={`Remove frame ${idx + 1}`}
                                className="text-[10px] text-[#6B7280] hover:text-red-400"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TITLE INSPECTOR */}
        {selection?.kind === "title" && selectedTitle && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-[11px] text-[#9CA3AF]">Headline</label>
              <input
                type="text"
                value={selectedTitle.text}
                onChange={(e) => onUpdateTitleClip(selectedTitle.id, { text: e.target.value }, false)}
                className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-[#9CA3AF]">Subtitle</label>
              <input
                type="text"
                value={selectedTitle.subtitle}
                onChange={(e) => onUpdateTitleClip(selectedTitle.id, { subtitle: e.target.value }, false)}
                className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] text-[#9CA3AF]">Position</label>
                <select
                  value={selectedTitle.position}
                  onChange={(e) =>
                    onUpdateTitleClip(
                      selectedTitle.id,
                      { position: e.target.value as "top" | "center" | "bottom" },
                      true,
                    )
                  }
                  className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2 py-1.5 text-xs text-[#F3F4F6]"
                >
                  <option value="top" className="bg-[#171A20]">Top</option>
                  <option value="center" className="bg-[#171A20]">Center</option>
                  <option value="bottom" className="bg-[#171A20]">Bottom</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[#9CA3AF]">Color</label>
                <input
                  type="color"
                  value={selectedTitle.color}
                  onChange={(e) => onUpdateTitleClip(selectedTitle.id, { color: e.target.value }, false)}
                  className="w-full h-[30px] rounded bg-[#171A20] border border-white/[0.1] p-0.5 cursor-pointer"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9CA3AF]">Font Size</span>
                <span className="font-mono tabular-nums text-[#F3F4F6]">{selectedTitle.fontSize}px</span>
              </div>
              <input
                type="range"
                min={20}
                max={72}
                value={selectedTitle.fontSize}
                onChange={(e) => onUpdateTitleClip(selectedTitle.id, { fontSize: Number(e.target.value) }, false)}
                className="studio-slider w-full"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <span className="text-[11px] text-[#9CA3AF]">Fade In ({selectedTitle.fadeIn.toFixed(1)}s)</span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={selectedTitle.fadeIn}
                  onChange={(e) => onUpdateTitleClip(selectedTitle.id, { fadeIn: Number(e.target.value) }, false)}
                  className="studio-slider w-full"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-[#9CA3AF]">Fade Out ({selectedTitle.fadeOut.toFixed(1)}s)</span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={selectedTitle.fadeOut}
                  onChange={(e) => onUpdateTitleClip(selectedTitle.id, { fadeOut: Number(e.target.value) }, false)}
                  className="studio-slider w-full"
                />
              </div>
            </div>
            <label className="flex items-center justify-between text-xs text-[#D1D5DB] pt-1">
              <span>Contrast Backdrop Scrim</span>
              <input
                type="checkbox"
                checked={selectedTitle.scrim}
                onChange={(e) => onUpdateTitleClip(selectedTitle.id, { scrim: e.target.checked }, true)}
                className="accent-[#F97316]"
              />
            </label>
          </div>
        )}

        {/* AUDIO INSPECTOR */}
        {selection?.kind === "audio" && selectedAudio && (
          <div className="space-y-4">
            <div className="text-xs font-medium text-[#F3F4F6] truncate">{selectedAudio.name}</div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9CA3AF]">Volume</span>
                <span className="font-mono tabular-nums text-[#F3F4F6]">
                  {Math.round(selectedAudio.volume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={selectedAudio.volume}
                onChange={(e) => onUpdateAudioClip(selectedAudio.id, { volume: Number(e.target.value) }, false)}
                className="studio-slider w-full"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <span className="text-[11px] text-[#9CA3AF]">Fade In ({selectedAudio.fadeIn.toFixed(1)}s)</span>
                <input
                  type="range"
                  min={0}
                  max={5}
                  step={0.1}
                  value={selectedAudio.fadeIn}
                  onChange={(e) => onUpdateAudioClip(selectedAudio.id, { fadeIn: Number(e.target.value) }, false)}
                  className="studio-slider w-full"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-[#9CA3AF]">Fade Out ({selectedAudio.fadeOut.toFixed(1)}s)</span>
                <input
                  type="range"
                  min={0}
                  max={5}
                  step={0.1}
                  value={selectedAudio.fadeOut}
                  onChange={(e) => onUpdateAudioClip(selectedAudio.id, { fadeOut: Number(e.target.value) }, false)}
                  className="studio-slider w-full"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] text-[#9CA3AF]">Start (s)</label>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={Number(selectedAudio.startTime.toFixed(2))}
                  onChange={(e) =>
                    onUpdateAudioClip(selectedAudio.id, { startTime: Math.max(0, Number(e.target.value)) }, true)
                  }
                  className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2 py-1.5 text-xs font-mono tabular-nums text-[#F3F4F6]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[#9CA3AF]">Duration (s)</label>
                <input
                  type="number"
                  min={0.5}
                  max={selectedAudio.sourceDuration}
                  step={0.1}
                  value={Number(selectedAudio.duration.toFixed(2))}
                  onChange={(e) =>
                    onUpdateAudioClip(
                      selectedAudio.id,
                      {
                        duration: Math.max(
                          0.5,
                          Math.min(selectedAudio.sourceDuration - selectedAudio.trimStart, Number(e.target.value)),
                        ),
                      },
                      true,
                    )
                  }
                  className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2 py-1.5 text-xs font-mono tabular-nums text-[#F3F4F6]"
                />
              </div>
            </div>
          </div>
        )}

        {/* DEFAULT PROJECT SETTINGS */}
        {!selection && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-[11px] text-[#9CA3AF]">Project Title</label>
              <input
                type="text"
                value={settings.name}
                onChange={(e) => onUpdateSettings({ name: e.target.value })}
                className="w-full rounded-md bg-[#171A20] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] text-[#9CA3AF]">Aspect Ratio</label>
              <div className="grid grid-cols-4 gap-1 p-0.5 rounded-md bg-[#171A20] border border-white/[0.08]">
                {(["16:9", "9:16", "1:1", "4:3"] as AspectRatio[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => onUpdateSettings({ aspectRatio: ratio })}
                    className={`py-1.5 rounded text-[11px] font-mono transition-colors ${
                      settings.aspectRatio === ratio
                        ? "bg-[#2A303C] text-white"
                        : "text-[#6B7280] hover:text-[#D1D5DB]"
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9CA3AF]">Timeline Frame Rate</span>
                <span className="font-mono tabular-nums text-[#F3F4F6]">{settings.exportFps} fps</span>
              </div>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-[#171A20] border border-white/[0.08]">
                {[12, 24, 30].map((fps) => (
                  <button
                    key={fps}
                    type="button"
                    onClick={() => onUpdateSettings({ exportFps: fps })}
                    className={`py-1.5 rounded text-[11px] font-mono tabular-nums transition-colors ${
                      settings.exportFps === fps
                        ? "bg-[#2A303C] text-white"
                        : "text-[#6B7280] hover:text-[#D1D5DB]"
                    }`}
                  >
                    {fps} fps
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-white/[0.08] pt-4 space-y-3">
              <label className="flex items-center justify-between text-xs text-[#D1D5DB] cursor-pointer">
                <span>Subtle Film Grain</span>
                <input
                  type="checkbox"
                  checked={settings.filmGrain}
                  onChange={(e) => onUpdateSettings({ filmGrain: e.target.checked })}
                  className="accent-[#F97316]"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-[#D1D5DB] cursor-pointer">
                <span>Cinema Letterbox Bars</span>
                <input
                  type="checkbox"
                  checked={settings.letterbox}
                  onChange={(e) => onUpdateSettings({ letterbox: e.target.checked })}
                  className="accent-[#F97316]"
                />
              </label>
            </div>

            <div className="border-t border-white/[0.08] pt-4 text-[11px] text-[#6B7280] space-y-1.5 leading-relaxed">
              <div className="text-[#9CA3AF] font-medium">Keyboard shortcuts</div>
              <div className="flex justify-between">
                <span>Play / Pause</span>
                <span className="font-mono text-[#9CA3AF]">Space</span>
              </div>
              <div className="flex justify-between">
                <span>Split clip at playhead</span>
                <span className="font-mono text-[#9CA3AF]">S</span>
              </div>
              <div className="flex justify-between">
                <span>Duplicate clip</span>
                <span className="font-mono text-[#9CA3AF]">D</span>
              </div>
              <div className="flex justify-between">
                <span>Delete selected</span>
                <span className="font-mono text-[#9CA3AF]">Backspace</span>
              </div>
              <div className="flex justify-between">
                <span>Undo / Redo</span>
                <span className="font-mono text-[#9CA3AF]">Ctrl+Z / Shift+Z</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
