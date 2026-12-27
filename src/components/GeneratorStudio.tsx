import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Square,
  Wand2,
} from "lucide-react";
import type {
  ArtStyle,
  AspectRatio,
  FlowVector,
  FreeModelId,
  GeneratedFrame,
  InterpolationConfig,
  InterpolationMethod,
  StoryboardFramePlan,
  StyleBible,
  VideoClipAsset,
} from "../types";
import {
  ART_STYLES,
  DEFAULT_INTERPOLATION_CONFIG,
  FREE_MODEL_LIST,
  createId,
  getAspectDimensions,
} from "../types";
import { rasterizeSvgToPng } from "../lib/svgRasterizer";
import { drawFlowVectorField, interpolateClipFrames } from "../lib/interpolation";

interface GeneratorStudioProps {
  onClipCreated: (clip: VideoClipAsset, addToTimeline: boolean) => void;
  onOpenEditor: () => void;
}

const PROMPT_PRESETS = [
  "A minimalist red tram gliding over a misty coastal viaduct at golden sunrise with seagulls rising",
  "An origami crane unfolding and soaring across a deep indigo night sky scattered with floating paper lanterns",
  "A lone lighthouse sweeping a warm amber beam across rolling slate-blue ocean swells during twilight",
  "A calm desert mesa shifting from violet dawn to bright terracotta midday as wind lifts golden dust",
];

const JSON_STORYBOARD_TEMPLATE = {
  clipTitle: "Coastal Tram Dawn",
  style: "Painterly Editorial",
  aspectRatio: "16:9",
  styleBible: {
    palette: ["#102542", "#2D4F6C", "#E07A5F", "#F2CC8F", "#F4F1DE"],
    lighting: "Soft golden hour backlighting rising above ocean mist",
    visualRules: "Clean layered silhouettes, warm atmospheric haze, balanced horizon",
    recurringSubject: "A small vermilion vintage tram crossing a stone arched viaduct",
  },
  frames: [
    {
      index: 0,
      title: "Entering the Viaduct",
      cameraMove: "pan-right",
      actionDelta: "Tram headlights appear entering from the left cliffside",
      subjectPosition: "left third 20%, 62%",
      visualPrompt: "Wide view of stone coastal viaduct over misty slate sea at sunrise, red vintage tram entering from the left arch.",
    },
    {
      index: 1,
      title: "Mid-Bridge Glide",
      cameraMove: "zoom-in",
      actionDelta: "Tram advances toward the center arch while birds lift above the water",
      subjectPosition: "center 48%, 62%",
      visualPrompt: "Same stone viaduct and golden sunrise palette, red tram crossing center span, three white seagulls ascending right of the bridge.",
    },
    {
      index: 2,
      title: "Far Headland Glow",
      cameraMove: "float",
      actionDelta: "Tram glides toward the right bluff as warm sun rays break across the sea",
      subjectPosition: "right third 78%, 62%",
      visualPrompt: "Same viaduct with golden sunbeams shimmering on calm waves, red tram reaching the right coastal cliff silhouette.",
    },
  ],
};

type Phase = "idle" | "planning" | "generating_frames" | "interpolating" | "ready" | "error";

export const GeneratorStudio: React.FC<GeneratorStudioProps> = ({
  onClipCreated,
  onOpenEditor,
}) => {
  const [promptMode, setPromptMode] = useState<"text" | "json">("text");
  const [prompt, setPrompt] = useState(PROMPT_PRESETS[0]);
  const [jsonText, setJsonText] = useState(() =>
    JSON.stringify(JSON_STORYBOARD_TEMPLATE, null, 2),
  );
  const [copiedJson, setCopiedJson] = useState(false);
  const [style, setStyle] = useState<ArtStyle>("Painterly Editorial");
  const [model, setModel] = useState<FreeModelId>("gemini-helium");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("16:9");
  const [frameCount, setFrameCount] = useState(4);
  const [clipDuration, setClipDuration] = useState(6);

  const [interpConfig, setInterpConfig] = useState<InterpolationConfig>({
    ...DEFAULT_INTERPOLATION_CONFIG,
    enabled: true,
    multiplier: 3,
    method: "motion_flow",
  });

  const [phase, setPhase] = useState<Phase>("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [enhancing, setEnhancing] = useState(false);

  const [clipTitle, setClipTitle] = useState("");
  const [styleBible, setStyleBible] = useState<StyleBible | undefined>(undefined);
  const [planFrames, setPlanFrames] = useState<StoryboardFramePlan[]>([]);
  const [keyframes, setKeyframes] = useState<GeneratedFrame[]>([]);
  const [activeFrames, setActiveFrames] = useState<GeneratedFrame[]>([]);
  const [interpStats, setInterpStats] = useState<{
    avgFlow: number;
    vectors: FlowVector[];
  } | null>(null);
  const [progressValue, setProgressValue] = useState(0);
  const [regeneratingIndex, setRegeneratingIndex] = useState<number | null>(null);

  // Preview playback
  const [isPlaying, setIsPlaying] = useState(false);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [showFlowOverlay, setShowFlowOverlay] = useState(false);
  const [savedClipId, setSavedClipId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const flowCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const parsedStoryboardJson = useMemo(() => {
    if (promptMode !== "json") return { ok: true as const, data: null, error: null };
    try {
      const obj = JSON.parse(jsonText) as Record<string, unknown>;
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return { ok: false as const, data: null, error: "Root JSON value must be an object." };
      }
      if (!Array.isArray(obj.frames) || obj.frames.length === 0) {
        return {
          ok: false as const,
          data: null,
          error: 'JSON must include a non-empty "frames" array.',
        };
      }
      const normalizedFrames: StoryboardFramePlan[] = obj.frames.slice(0, 10).map((raw, idx) => {
        const f = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        return {
          index: idx,
          title: String(f.title || `Frame ${idx + 1}`),
          cameraMove:
            typeof f.cameraMove === "string"
              ? (f.cameraMove as StoryboardFramePlan["cameraMove"])
              : "none",
          actionDelta: String(f.actionDelta || ""),
          visualPrompt: String(f.visualPrompt || f.prompt || ""),
          subjectPosition: String(f.subjectPosition || "center"),
        };
      });
      if (normalizedFrames.some((f) => !f.visualPrompt.trim())) {
        return {
          ok: false as const,
          data: null,
          error: 'Each frame needs a "visualPrompt" (or "prompt") string.',
        };
      }
      const ratioRaw = typeof obj.aspectRatio === "string" ? obj.aspectRatio : aspectRatio;
      const validRatio: AspectRatio =
        ratioRaw === "9:16" || ratioRaw === "1:1" || ratioRaw === "4:3" ? ratioRaw : "16:9";
      return {
        ok: true as const,
        error: null,
        data: {
          clipTitle: String(obj.clipTitle || "JSON Sequence"),
          style: typeof obj.style === "string" ? obj.style : style,
          aspectRatio: validRatio,
          styleBible:
            obj.styleBible && typeof obj.styleBible === "object"
              ? (obj.styleBible as StyleBible)
              : undefined,
          frames: normalizedFrames,
        },
      };
    } catch (err) {
      return {
        ok: false as const,
        data: null,
        error: err instanceof Error ? err.message : "Invalid JSON syntax.",
      };
    }
  }, [promptMode, jsonText, aspectRatio, style]);

  const displayFrames = activeFrames.length > 0 ? activeFrames : keyframes;
  const effectiveFps = useMemo(() => {
    if (displayFrames.length === 0) return 0;
    return Number((displayFrames.length / Math.max(0.5, clipDuration)).toFixed(1));
  }, [displayFrames.length, clipDuration]);

  useEffect(() => {
    if (!isPlaying || displayFrames.length <= 1) return;
    const msPerFrame = Math.max(40, (clipDuration * 1000) / displayFrames.length);
    const id = window.setInterval(() => {
      setPreviewIdx((prev) => (prev + 1) % displayFrames.length);
    }, msPerFrame);
    return () => window.clearInterval(id);
  }, [isPlaying, displayFrames.length, clipDuration]);

  useEffect(() => {
    if (previewIdx >= displayFrames.length && displayFrames.length > 0) {
      setPreviewIdx(0);
    }
  }, [displayFrames.length, previewIdx]);

  useEffect(() => {
    if (!showFlowOverlay || !flowCanvasRef.current || !interpStats?.vectors?.length) return;
    const baseSrc = keyframes[0]?.dataUrl;
    drawFlowVectorField(
      flowCanvasRef.current,
      interpStats.vectors as import("../types").FlowVector[],
      baseSrc,
    );
  }, [showFlowOverlay, interpStats, keyframes]);

  const handleEnhancePrompt = async () => {
    if (!prompt.trim() || enhancing) return;
    setEnhancing(true);
    setErrorMsg(null);
    try {
      const resp = await fetch("/api/generate/enhance-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, style, model }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Unable to enhance prompt.");
      }
      setPrompt(data.prompt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to enhance prompt.");
    } finally {
      setEnhancing(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase(keyframes.length > 0 ? "ready" : "idle");
    setStatusMessage("Generation stopped.");
  };

  const generateSingleFrameRequest = async (
    plan: StoryboardFramePlan,
    total: number,
    bible: StyleBible | undefined,
    previousSummary: string,
    signal: AbortSignal,
  ): Promise<GeneratedFrame> => {
    const resp = await fetch("/api/generate/frame", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        aspectRatio,
        style,
        frameIndex: plan.index,
        totalFrames: total,
        title: plan.title,
        visualPrompt: plan.visualPrompt,
        actionDelta: plan.actionDelta,
        subjectPosition: plan.subjectPosition,
        styleBible: bible,
        previousSummary,
      }),
      signal,
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || `Frame ${plan.index + 1} failed to generate.`);
    }
    const pngDataUrl = await rasterizeSvgToPng(data.svg, data.width, data.height);
    return {
      id: createId("kf"),
      index: plan.index,
      title: plan.title,
      prompt: plan.visualPrompt,
      dataUrl: pngDataUrl,
      svg: data.svg,
      model,
      cameraMove: plan.cameraMove,
      isInterpolated: false,
    };
  };

  const runInterpolation = async (
    sourceKeyframes: GeneratedFrame[],
    signal?: AbortSignal,
  ) => {
    if (!interpConfig.enabled || interpConfig.multiplier <= 1 || sourceKeyframes.length < 2) {
      setActiveFrames(sourceKeyframes);
      setInterpStats(null);
      return { frames: sourceKeyframes, avgFlowMagnitude: 0, sampleFlowVectors: [] };
    }
    setPhase("interpolating");
    setStatusMessage("Running frame interpolation pipeline...");
    const result = await interpolateClipFrames(
      sourceKeyframes,
      interpConfig,
      (p) => {
        const pct = p.total > 0 ? p.completed / p.total : 1;
        setProgressValue(Math.round(pct * 100));
        setStatusMessage(
          p.phase === "analyzing"
            ? `Analyzing optical flow between frames ${p.pairIndex + 1} and ${p.pairIndex + 2}...`
            : `Synthesizing intermediate frame ${p.completed}/${p.total}...`,
        );
      },
      signal,
    );
    setActiveFrames(result.frames);
    setInterpStats({
      avgFlow: result.avgFlowMagnitude,
      vectors: result.sampleFlowVectors,
    });
    return result;
  };

  const handlePlanOnly = async () => {
    if (!prompt.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMsg(null);
    setPhase("planning");
    setStatusMessage(`Planning ${frameCount} sequential keyframes with ${model}...`);
    setProgressValue(15);

    try {
      const resp = await fetch("/api/generate/storyboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, style, aspectRatio, frameCount, model }),
        signal: controller.signal,
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Could not create storyboard plan.");
      }
      setClipTitle(data.clipTitle);
      setStyleBible(data.styleBible);
      setPlanFrames(data.frames);
      setKeyframes([]);
      setActiveFrames([]);
      setInterpStats(null);
      setSavedClipId(null);
      setPhase("idle");
      setStatusMessage("Storyboard ready. Edit any frame prompt or click Generate Video.");
      setProgressValue(0);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setPhase("error");
      setErrorMsg(err instanceof Error ? err.message : "Storyboard planning failed.");
    }
  };

  const handleLoadJsonIntoPlan = () => {
    if (!parsedStoryboardJson.ok || !parsedStoryboardJson.data) {
      setErrorMsg(parsedStoryboardJson.error || "Fix JSON errors first.");
      return;
    }
    const spec = parsedStoryboardJson.data;
    setErrorMsg(null);
    setClipTitle(spec.clipTitle);
    setStyleBible(spec.styleBible);
    setPlanFrames(spec.frames);
    setAspectRatio(spec.aspectRatio);
    setFrameCount(Math.min(8, Math.max(3, spec.frames.length)));
    if (ART_STYLES.includes(spec.style as ArtStyle)) {
      setStyle(spec.style as ArtStyle);
    }
    setKeyframes([]);
    setActiveFrames([]);
    setInterpStats(null);
    setStatusMessage(`Loaded ${spec.frames.length} frames directly from JSON.`);
  };

  const handleGenerateSequence = async (reuseExistingPlan = false) => {
    if (promptMode === "text" && !prompt.trim()) return;
    if (promptMode === "json" && !parsedStoryboardJson.ok) {
      setErrorMsg(parsedStoryboardJson.error || "Fix JSON errors before generating.");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsPlaying(false);
    setErrorMsg(null);
    setSavedClipId(null);
    setProgressValue(5);
    setShowFlowOverlay(false);

    try {
      let currentTitle = clipTitle;
      let currentBible = styleBible;
      let plans = planFrames;

      if (promptMode === "json" && parsedStoryboardJson.data) {
        const spec = parsedStoryboardJson.data;
        currentTitle = spec.clipTitle;
        currentBible = spec.styleBible;
        plans = spec.frames;
        setClipTitle(currentTitle);
        setStyleBible(currentBible);
        setPlanFrames(plans);
        setAspectRatio(spec.aspectRatio);
        if (ART_STYLES.includes(spec.style as ArtStyle)) {
          setStyle(spec.style as ArtStyle);
        }
      } else if (!reuseExistingPlan || plans.length === 0) {
        setPhase("planning");
        setStatusMessage(`Directing storyboard with ${FREE_MODEL_LIST.find((m) => m.id === model)?.name}...`);
        const sbResp = await fetch("/api/generate/storyboard", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, style, aspectRatio, frameCount, model }),
          signal: controller.signal,
        });
        const sbData = await sbResp.json();
        if (!sbResp.ok) {
          throw new Error(sbData.error || "Failed to generate storyboard.");
        }
        currentTitle = sbData.clipTitle;
        currentBible = sbData.styleBible;
        plans = sbData.frames;
        setClipTitle(currentTitle);
        setStyleBible(currentBible);
        setPlanFrames(plans);
      }

      setPhase("generating_frames");
      const generated: GeneratedFrame[] = [];
      setKeyframes([]);
      setActiveFrames([]);

      for (let i = 0; i < plans.length; i++) {
        const plan = plans[i];
        setStatusMessage(`Drawing keyframe ${i + 1} of ${plans.length}: ${plan.title}`);
        setProgressValue(Math.round(((i) / plans.length) * 100));

        const prevSummary =
          i > 0
            ? `Frame ${i} showed: ${plans[i - 1].title}. Subject was at ${plans[i - 1].subjectPosition}. Action progressed by: ${plans[i - 1].actionDelta}`
            : "";

        const frame = await generateSingleFrameRequest(
          plan,
          plans.length,
          currentBible,
          prevSummary,
          controller.signal,
        );
        generated.push(frame);
        setKeyframes([...generated]);
        setPreviewIdx(generated.length - 1);
      }

      setProgressValue(100);
      const interpRes = await runInterpolation(generated, controller.signal);

      setPhase("ready");
      setPreviewIdx(0);
      setIsPlaying(true);
      setStatusMessage(
        interpConfig.enabled && interpRes.frames.length > generated.length
          ? `Ready: ${generated.length} keyframes expanded to ${interpRes.frames.length} smooth frames.`
          : `Ready: ${generated.length} keyframes generated.`,
      );
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setPhase("error");
      setErrorMsg(err instanceof Error ? err.message : "Frame generation failed.");
    }
  };

  const handleRegenerateSingleKeyframe = async (kfIdx: number) => {
    const plan = planFrames[kfIdx];
    if (!plan || regeneratingIndex !== null) return;
    setRegeneratingIndex(kfIdx);
    setErrorMsg(null);
    const controller = new AbortController();
    try {
      const prevSummary =
        kfIdx > 0
          ? `Previous frame was "${planFrames[kfIdx - 1].title}" at ${planFrames[kfIdx - 1].subjectPosition}`
          : "";
      const fresh = await generateSingleFrameRequest(
        plan,
        planFrames.length,
        styleBible,
        prevSummary,
        controller.signal,
      );
      const nextKeyframes = keyframes.map((k, idx) => (idx === kfIdx ? fresh : k));
      setKeyframes(nextKeyframes);
      await runInterpolation(nextKeyframes);
      setPhase("ready");
      setStatusMessage(`Keyframe ${kfIdx + 1} regenerated and sequence updated.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to regenerate frame.");
    } finally {
      setRegeneratingIndex(null);
    }
  };

  const buildAsset = (): VideoClipAsset => {
    const framesToSave = activeFrames.length > 0 ? activeFrames : keyframes;
    const id = savedClipId || createId("clip");
    return {
      id,
      title: clipTitle || "Generated Sequence",
      prompt,
      style,
      aspectRatio,
      model,
      createdAt: Date.now(),
      fps: Number((framesToSave.length / Math.max(0.5, clipDuration)).toFixed(2)),
      duration: clipDuration,
      styleBible,
      originalFrames: keyframes,
      frames: framesToSave,
      interpolation:
        interpConfig.enabled && interpStats
          ? {
              config: { ...interpConfig },
              avgFlowMagnitude: interpStats.avgFlow,
              sampleFlowVectors: interpStats.vectors as import("../types").FlowVector[],
              sourceFrameCount: keyframes.length,
              generatedAt: Date.now(),
            }
          : undefined,
      thumbnailUrl: keyframes[0]?.dataUrl || framesToSave[0]?.dataUrl || "",
    };
  };

  const handleSave = (sendToTimeline: boolean) => {
    if (displayFrames.length === 0) return;
    const asset = buildAsset();
    setSavedClipId(asset.id);
    onClipCreated(asset, sendToTimeline);
    if (sendToTimeline) {
      onOpenEditor();
    } else {
      setStatusMessage("Saved clip to Library.");
    }
  };

  const isBusy = phase === "planning" || phase === "generating_frames" || phase === "interpolating";
  const currentFrame = displayFrames[previewIdx];
  const aspectDims = getAspectDimensions(aspectRatio);

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0C0E]">
      <div className="max-w-[1400px] mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left column: Director Controls */}
        <section className="lg:col-span-5 space-y-6">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F9FAFB] [text-wrap:balance]">
              Frame-by-Frame Generator
            </h1>
            <p className="mt-1.5 text-sm text-[#9CA3AF] leading-relaxed">
              Direct sequences with free Gemini models—no paid video or image APIs. Each keyframe is rendered as crisp artwork and smoothed with optical-flow interpolation.
            </p>
          </div>

          {/* Prompt Mode & Editor */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#131519] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setPromptMode("text")}
                  className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                    promptMode === "text"
                      ? "bg-[#252932] text-[#F9FAFB]"
                      : "text-[#6B7280] hover:text-[#D1D5DB]"
                  }`}
                >
                  Text Prompt
                </button>
                <button
                  type="button"
                  onClick={() => setPromptMode("json")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors ${
                    promptMode === "json"
                      ? "bg-[#252932] text-[#F9FAFB]"
                      : "text-[#6B7280] hover:text-[#D1D5DB]"
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>JSON Mode</span>
                </button>
              </div>

              {promptMode === "text" ? (
                <button
                  type="button"
                  onClick={handleEnhancePrompt}
                  disabled={enhancing || isBusy || !prompt.trim()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FB923C] hover:text-[#FDBA74] disabled:opacity-40 transition-colors"
                >
                  {enhancing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>Enhance with Helium</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setJsonText(JSON.stringify(JSON_STORYBOARD_TEMPLATE, null, 2))}
                    className="text-[#9CA3AF] hover:text-white"
                  >
                    Template
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!parsedStoryboardJson.ok || !parsedStoryboardJson.data) return;
                      try {
                        setJsonText(JSON.stringify(JSON.parse(jsonText), null, 2));
                      } catch {
                        // ignore
                      }
                    }}
                    disabled={!parsedStoryboardJson.ok}
                    className="text-[#9CA3AF] hover:text-white disabled:opacity-40"
                  >
                    Format
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(jsonText);
                        setCopiedJson(true);
                        setTimeout(() => setCopiedJson(false), 1400);
                      } catch {
                        // ignore
                      }
                    }}
                    className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-white"
                  >
                    {copiedJson ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedJson ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              )}
            </div>

            {promptMode === "text" ? (
              <>
                <textarea
                  id="scene-prompt"
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe the setting, subject motion, mood, and lighting..."
                  className="w-full rounded-lg bg-[#131519] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#F97316] resize-none"
                />
                <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs text-[#6B7280]">
                  {PROMPT_PRESETS.map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPrompt(preset)}
                      className="hover:text-[#D1D5DB] transition-colors underline decoration-white/10 hover:decoration-white/40 underline-offset-2 text-left"
                    >
                      Idea {idx + 1}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="space-y-1.5">
                <textarea
                  rows={10}
                  value={jsonText}
                  onChange={(e) => setJsonText(e.target.value)}
                  spellCheck={false}
                  aria-label="Structured JSON storyboard prompt"
                  className={`w-full rounded-lg bg-[#0E1014] border px-3 py-2.5 font-mono text-xs text-[#E5E7EB] leading-relaxed focus:outline-none resize-y ${
                    parsedStoryboardJson.ok
                      ? "border-white/[0.1] focus:border-[#F97316]"
                      : "border-red-500/50 focus:border-red-400"
                  }`}
                />
                <div
                  className={`text-[11px] font-mono ${
                    parsedStoryboardJson.ok ? "text-emerald-400/90" : "text-red-300"
                  }`}
                >
                  {parsedStoryboardJson.ok && parsedStoryboardJson.data
                    ? `Valid JSON · ${parsedStoryboardJson.data.frames.length} frames ready (bypasses planning)`
                    : parsedStoryboardJson.error}
                </div>
              </div>
            )}
          </div>

          {/* Free Model Selector */}
          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-[#D1D5DB]">Free Gemini Model</span>
              <span className="text-[11px] text-[#6B7280]">Zero paid keys required</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {FREE_MODEL_LIST.map((m) => {
                const selected = model === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModel(m.id)}
                    disabled={isBusy}
                    className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${
                      selected
                        ? "bg-[#1C1F26] border-[#F97316] text-[#F9FAFB]"
                        : "bg-[#131519] border-white/[0.08] text-[#9CA3AF] hover:text-[#E5E7EB] hover:border-white/[0.16]"
                    }`}
                  >
                    <div className="text-xs font-semibold whitespace-nowrap">{m.shortName}</div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5">{m.speed}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Style & Format */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="art-style" className="text-xs font-medium text-[#D1D5DB]">
                Art Style
              </label>
              <select
                id="art-style"
                value={style}
                onChange={(e) => setStyle(e.target.value as ArtStyle)}
                disabled={isBusy}
                className="w-full rounded-lg bg-[#131519] border border-white/[0.1] px-3 py-2 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
              >
                {ART_STYLES.map((s) => (
                  <option key={s} value={s} className="bg-[#131519]">
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="aspect-ratio" className="text-xs font-medium text-[#D1D5DB]">
                Aspect Ratio
              </label>
              <select
                id="aspect-ratio"
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                disabled={isBusy}
                className="w-full rounded-lg bg-[#131519] border border-white/[0.1] px-3 py-2 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
              >
                <option value="16:9" className="bg-[#131519]">16:9 Landscape</option>
                <option value="9:16" className="bg-[#131519]">9:16 Vertical</option>
                <option value="1:1" className="bg-[#131519]">1:1 Square</option>
                <option value="4:3" className="bg-[#131519]">4:3 Classic</option>
              </select>
            </div>
          </div>

          {/* Frame Count & Duration */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="keyframe-count" className="font-medium text-[#D1D5DB]">
                  Keyframes
                </label>
                <span className="font-mono tabular-nums text-[#F3F4F6]">{frameCount}</span>
              </div>
              <input
                id="keyframe-count"
                type="range"
                min={3}
                max={8}
                step={1}
                value={frameCount}
                disabled={isBusy}
                onChange={(e) => setFrameCount(Number(e.target.value))}
                className="studio-slider w-full"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="clip-duration" className="font-medium text-[#D1D5DB]">
                  Clip Duration
                </label>
                <span className="font-mono tabular-nums text-[#F3F4F6]">{clipDuration}s</span>
              </div>
              <input
                id="clip-duration"
                type="range"
                min={3}
                max={16}
                step={1}
                value={clipDuration}
                disabled={isBusy}
                onChange={(e) => setClipDuration(Number(e.target.value))}
                className="studio-slider w-full"
              />
            </div>
          </div>

          {/* Frame Interpolation Pipeline Module */}
          <div className="border-t border-white/[0.08] pt-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#F3F4F6]">Frame Interpolation</h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Synthesize intermediate frames between static keyframes for smoother motion.
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={interpConfig.enabled}
                  onChange={(e) =>
                    setInterpConfig((prev) => ({ ...prev, enabled: e.target.checked }))
                  }
                  className="sr-only peer"
                />
                <span className="w-9 h-5 bg-white/10 rounded-full peer peer-checked:bg-[#EA580C] transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform peer-checked:after:translate-x-4" />
              </label>
            </div>

            {interpConfig.enabled && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="interp-method" className="text-xs text-[#9CA3AF]">
                      Method
                    </label>
                    <select
                      id="interp-method"
                      value={interpConfig.method}
                      onChange={(e) =>
                        setInterpConfig((prev) => ({
                          ...prev,
                          method: e.target.value as InterpolationMethod,
                        }))
                      }
                      className="w-full rounded-md bg-[#131519] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
                    >
                      <option value="motion_flow" className="bg-[#131519]">Optical Flow Warp</option>
                      <option value="linear_blend" className="bg-[#131519]">Smooth Cross-Blend</option>
                      <option value="motion_blur_drift" className="bg-[#131519]">Motion Blur Drift</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <span className="text-xs text-[#9CA3AF] block">Frame Multiplier</span>
                    <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#131519] rounded-md border border-white/[0.08]">
                      {([2, 3, 4] as const).map((mult) => (
                        <button
                          key={mult}
                          type="button"
                          onClick={() => setInterpConfig((prev) => ({ ...prev, multiplier: mult }))}
                          className={`py-1 text-xs font-mono tabular-nums rounded transition-colors ${
                            interpConfig.multiplier === mult
                              ? "bg-[#252932] text-[#F9FAFB]"
                              : "text-[#6B7280] hover:text-[#D1D5DB]"
                          }`}
                        >
                          {mult}x
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="text-xs text-[#6B7280] font-mono tabular-nums">
                  Output: {frameCount} keyframes →{" "}
                  {(frameCount - 1) * interpConfig.multiplier + 1} total frames
                </div>
              </div>
            )}
          </div>

          {/* Error Display */}
          {errorMsg && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200 leading-relaxed">
              {errorMsg}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isBusy ? (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#252932] hover:bg-[#2F3440] text-sm font-medium text-[#F9FAFB] transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleGenerateSequence(planFrames.length > 0 && keyframes.length === 0)}
                  disabled={promptMode === "text" ? !prompt.trim() : !parsedStoryboardJson.ok}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#EA580C] hover:bg-[#F97316] disabled:opacity-40 text-sm font-semibold text-white transition-colors whitespace-nowrap"
                >
                  <span>Generate Frames</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                {promptMode === "text" ? (
                  <button
                    type="button"
                    onClick={handlePlanOnly}
                    disabled={!prompt.trim()}
                    className="px-4 py-2.5 rounded-md bg-[#131519] hover:bg-[#1C1F26] border border-white/[0.1] disabled:opacity-40 text-sm font-medium text-[#E5E7EB] transition-colors whitespace-nowrap"
                  >
                    Plan Storyboard
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleLoadJsonIntoPlan}
                    disabled={!parsedStoryboardJson.ok}
                    className="px-4 py-2.5 rounded-md bg-[#131519] hover:bg-[#1C1F26] border border-white/[0.1] disabled:opacity-40 text-sm font-medium text-[#E5E7EB] transition-colors whitespace-nowrap"
                  >
                    Preview JSON Plan
                  </button>
                )}
              </>
            )}
          </div>
        </section>

        {/* Right column: Preview Monitor + Filmstrip + Editable Storyboard */}
        <section className="lg:col-span-7 space-y-6">
          {/* Preview Stage */}
          <div className="rounded-lg bg-[#131519] border border-white/[0.08] overflow-hidden">
            <div className="relative bg-[#050607] flex items-center justify-center aspect-video overflow-hidden">
              {showFlowOverlay && interpStats?.vectors?.length ? (
                <canvas
                  ref={flowCanvasRef}
                  width={960}
                  height={540}
                  className="w-full h-full object-contain"
                />
              ) : currentFrame ? (
                <img
                  src={currentFrame.dataUrl}
                  alt={currentFrame.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                  style={{
                    aspectRatio: `${aspectDims.width}/${aspectDims.height}`,
                  }}
                />
              ) : (
                <div className="px-8 text-center space-y-2 max-w-md">
                  <Layers className="w-8 h-8 text-[#4B5563] mx-auto" />
                  <div className="text-sm font-medium text-[#D1D5DB]">
                    {phase === "planning"
                      ? "Directing storyboard scenes..."
                      : "Your frame sequence will render here"}
                  </div>
                  <p className="text-xs text-[#6B7280] leading-relaxed">
                    Click Generate Frames to create sequential SVG artwork using your selected free Gemini model, then refine or interpolate before sending to the timeline.
                  </p>
                </div>
              )}

              {isBusy && (
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/70 to-transparent px-4 py-3 space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#F3F4F6]">
                    <span className="inline-flex items-center gap-2 truncate pr-4">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F97316] shrink-0" />
                      <span className="truncate">{statusMessage}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[#9CA3AF] shrink-0">
                      {progressValue}%
                    </span>
                  </div>
                  <div className="h-1 bg-white/15 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#F97316] transition-transform duration-200 origin-left"
                      style={{ transform: `scaleX(${Math.max(0.03, progressValue / 100)})` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Monitor Control Strip */}
            <div className="px-4 py-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  disabled={displayFrames.length <= 1}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1C1F26] hover:bg-[#252932] disabled:opacity-40 text-xs font-medium text-[#F3F4F6] transition-colors"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? "Pause" : "Preview"}</span>
                </button>
                <div className="text-xs text-[#9CA3AF] font-mono tabular-nums">
                  {displayFrames.length > 0
                    ? `Frame ${previewIdx + 1}/${displayFrames.length} · ${effectiveFps} fps`
                    : `${aspectRatio} · ${FREE_MODEL_LIST.find((m) => m.id === model)?.shortName}`}
                </div>
                {currentFrame?.isInterpolated && (
                  <span className="text-[11px] text-[#FB923C]">Interpolated</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {interpStats?.vectors && interpStats.vectors.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowFlowOverlay((v) => !v)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                      showFlowOverlay
                        ? "bg-[#EA580C]/20 border-[#F97316] text-[#FDBA74]"
                        : "bg-transparent border-white/[0.1] text-[#9CA3AF] hover:text-[#F3F4F6]"
                    }`}
                  >
                    Flow Vectors
                  </button>
                )}
                {displayFrames.length > 0 && !isBusy && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSave(false)}
                      className="px-3 py-1.5 rounded-md border border-white/[0.12] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06] transition-colors"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSave(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#EA580C] hover:bg-[#F97316] text-xs font-semibold text-white transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add to Timeline</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Generated Filmstrip */}
          {displayFrames.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#D1D5DB]">
                  {clipTitle || "Generated Sequence"}
                </span>
                <span className="text-[#6B7280] font-mono tabular-nums">
                  {keyframes.length} key · {displayFrames.length - keyframes.length} interpolated
                  {interpStats ? ` · avg flow ${interpStats.avgFlow}px` : ""}
                </span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-2">
                {displayFrames.map((f, idx) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setShowFlowOverlay(false);
                      setPreviewIdx(idx);
                    }}
                    className={`relative shrink-0 w-28 rounded-md overflow-hidden border transition-colors ${
                      previewIdx === idx
                        ? "border-[#F97316]"
                        : "border-white/[0.08] hover:border-white/[0.24]"
                    }`}
                  >
                    <img
                      src={f.dataUrl}
                      alt={f.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-16 object-cover bg-[#050607]"
                    />
                    <div className="px-1.5 py-1 bg-[#131519] flex items-center justify-between text-[10px] font-mono tabular-nums">
                      <span className={f.isInterpolated ? "text-[#FB923C]" : "text-[#D1D5DB]"}>
                        {f.isInterpolated ? `I${idx + 1}` : `K${idx + 1}`}
                      </span>
                      {f.isInterpolated && <span className="text-[#6B7280]">{Math.round((f.t || 0) * 100)}%</span>}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Style Bible & Editable Storyboard */}
          {planFrames.length > 0 && (
            <div className="border-t border-white/[0.08] pt-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#F3F4F6]">
                    Storyboard Plan {clipTitle ? `— ${clipTitle}` : ""}
                  </h2>
                  {styleBible?.palette && (
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className="text-[11px] text-[#6B7280]">Shared palette</span>
                      <div className="flex items-center gap-1">
                        {styleBible.palette.slice(0, 6).map((hex, i) => (
                          <span
                            key={i}
                            title={hex}
                            className="w-3.5 h-3.5 rounded-sm border border-white/20"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                {keyframes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => runInterpolation(keyframes)}
                    disabled={isBusy || keyframes.length < 2}
                    className="px-3 py-1.5 rounded-md border border-white/[0.1] bg-[#131519] hover:bg-[#1C1F26] text-xs font-medium text-[#E5E7EB] disabled:opacity-40 transition-colors"
                  >
                    Re-run Interpolation
                  </button>
                )}
              </div>

              <div className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
                {planFrames.map((plan, idx) => (
                  <div key={plan.index} className="py-3 flex gap-3 items-start">
                    <div className="w-6 shrink-0 font-mono tabular-nums text-xs text-[#6B7280] pt-1">
                      {String(idx + 1).padStart(2, "0")}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <input
                          type="text"
                          value={plan.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPlanFrames((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, title: val } : p)),
                            );
                          }}
                          className="bg-transparent text-xs font-semibold text-[#F3F4F6] focus:outline-none focus:underline"
                        />
                        <div className="flex items-center gap-3 text-[11px] text-[#6B7280]">
                          <span>{plan.cameraMove}</span>
                          {keyframes[idx] && (
                            <button
                              type="button"
                              onClick={() => handleRegenerateSingleKeyframe(idx)}
                              disabled={regeneratingIndex !== null || isBusy}
                              className="inline-flex items-center gap-1 text-[#FB923C] hover:text-[#FDBA74] disabled:opacity-40"
                            >
                              {regeneratingIndex === idx ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              <span>Regenerate</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        value={plan.visualPrompt}
                        onChange={(e) => {
                          const val = e.target.value;
                          setPlanFrames((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, visualPrompt: val } : p)),
                          );
                        }}
                        className="w-full rounded bg-[#131519] border border-white/[0.06] px-2.5 py-1.5 text-xs text-[#D1D5DB] focus:outline-none focus:border-[#F97316] resize-none"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!isBusy && statusMessage && (
            <div className="text-xs text-[#9CA3AF]">{statusMessage}</div>
          )}
        </section>
      </div>
    </div>
  );
};
