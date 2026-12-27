import React, { useMemo, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  Plus,
  Wand2,
} from "lucide-react";
import type {
  ArtStyle,
  AspectRatio,
  FreeModelId,
  GeneratedPhoto,
  VideoClipAsset,
} from "../types";
import {
  ART_STYLES,
  FREE_MODEL_LIST,
  createId,
  getAspectDimensions,
} from "../types";
import { rasterizeSvgToPng } from "../lib/svgRasterizer";

interface PhotoStudioProps {
  photos: GeneratedPhoto[];
  onPhotoGenerated: (photo: GeneratedPhoto) => void;
  onSendPhotoToEditor: (clip: VideoClipAsset, addToTimeline: boolean) => void;
  onOpenEditor: () => void;
}

const PHOTO_PRESETS = [
  "A serene cedar teahouse perched over a misty emerald canyon at dawn, golden sunlight piercing soft valley fog",
  "Minimalist architectural courtyard bathed in late afternoon diagonal shadows, sandstone arches and a calm reflecting pool",
  "Solitary vintage bicycle leaning beside a rain-slicked harbor wall under warm amber streetlamps at blue hour",
  "Editorial desert botanical study showing sculpted agave silhouettes against a muted terracotta twilight horizon",
];

const JSON_PHOTO_TEMPLATE = {
  title: "Amber Harbor Reflection",
  subject: "A lone wooden rowboat moored beside a weathered cedar pier with one glowing paper lantern",
  setting: "Calm mountain river harbor framed by distant pine ridges and soft low mist",
  lighting: "Blue-hour twilight with warm golden key reflection across dark indigo ripples",
  camera: {
    framing: "Wide establishing shot, rule of thirds",
    depth: "Foreground dock edge, sharp midground boat, atmospheric hazy mountains",
  },
  palette: ["#0D1B2A", "#1B263B", "#415A77", "#E09F3E", "#F4D35E"],
  mood: "Quiet, contemplative, cinematic",
};

function applyPostProcess(
  dataUrl: string,
  width: number,
  height: number,
  grain: boolean,
  vignette: boolean,
): Promise<string> {
  if (!grain && !vignette) return Promise.resolve(dataUrl);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      if (vignette) {
        const grad = ctx.createRadialGradient(
          width / 2,
          height / 2,
          Math.min(width, height) * 0.28,
          width / 2,
          height / 2,
          Math.max(width, height) * 0.72,
        );
        grad.addColorStop(0, "rgba(0,0,0,0)");
        grad.addColorStop(1, "rgba(0,0,0,0.48)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      if (grain) {
        const imgData = ctx.getImageData(0, 0, width, height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const n = (Math.random() - 0.5) * 18;
          d[i] = Math.max(0, Math.min(255, d[i] + n));
          d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
          d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
        }
        ctx.putImageData(imgData, 0, 0);
      }

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export const PhotoStudio: React.FC<PhotoStudioProps> = ({
  photos,
  onPhotoGenerated,
  onSendPhotoToEditor,
  onOpenEditor,
}) => {
  const [inputMode, setInputMode] = useState<"text" | "json">("text");
  const [prompt, setPrompt] = useState(PHOTO_PRESETS[0]);
  const [jsonText, setJsonText] = useState(() =>
    JSON.stringify(JSON_PHOTO_TEMPLATE, null, 2),
  );
  const [style, setStyle] = useState<ArtStyle>("Painterly Editorial");
  const [model, setModel] = useState<FreeModelId>("gemini-helium");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("16:9");
  const [filmGrain, setFilmGrain] = useState(true);
  const [vignette, setVignette] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  const parsedJson = useMemo(() => {
    if (inputMode !== "json") return { ok: true as const, data: null, error: null };
    try {
      const obj = JSON.parse(jsonText);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return {
          ok: false as const,
          data: null,
          error: "JSON root must be an object ({ ... }).",
        };
      }
      return { ok: true as const, data: obj as Record<string, unknown>, error: null };
    } catch (err) {
      return {
        ok: false as const,
        data: null,
        error: err instanceof Error ? err.message : "Invalid JSON syntax.",
      };
    }
  }, [inputMode, jsonText]);

  const activePhoto =
    photos.find((p) => p.id === activePhotoId) || photos[0] || null;

  const handleEnhance = async () => {
    if (inputMode !== "text" || !prompt.trim() || enhancing || isGenerating) return;
    setEnhancing(true);
    setErrorMsg(null);
    try {
      const resp = await fetch("/api/generate/enhance-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, style, model }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Unable to enhance prompt.");
      setPrompt(data.prompt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to enhance prompt.");
    } finally {
      setEnhancing(false);
    }
  };

  const handleFormatJson = () => {
    if (!parsedJson.ok || !parsedJson.data) return;
    setJsonText(JSON.stringify(parsedJson.data, null, 2));
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleGenerate = async () => {
    if (isGenerating) return;
    if (inputMode === "text" && !prompt.trim()) return;
    if (inputMode === "json" && !parsedJson.ok) {
      setErrorMsg(parsedJson.error || "Fix JSON errors before generating.");
      return;
    }

    setIsGenerating(true);
    setErrorMsg(null);

    try {
      const resp = await fetch("/api/generate/photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          aspectRatio,
          style,
          prompt: inputMode === "text" ? prompt : undefined,
          jsonSpec: inputMode === "json" ? parsedJson.data : undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Photo generation failed.");
      }

      const rawPng = await rasterizeSvgToPng(data.svg, data.width, data.height);
      const finalPng = await applyPostProcess(
        rawPng,
        data.width,
        data.height,
        filmGrain,
        vignette,
      );

      const photo: GeneratedPhoto = {
        id: createId("photo"),
        title: data.title || "Generated Photo",
        prompt:
          inputMode === "text"
            ? prompt
            : String(parsedJson.data?.subject || parsedJson.data?.title || "JSON photo prompt"),
        style,
        aspectRatio,
        model,
        dataUrl: finalPng,
        svg: data.svg,
        createdAt: Date.now(),
        width: data.width,
        height: data.height,
      };

      onPhotoGenerated(photo);
      setActivePhotoId(photo.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not generate photo.");
    } finally {
      setIsGenerating(false);
    }
  };

  const photoToClip = (photo: GeneratedPhoto): VideoClipAsset => {
    const frame = {
      id: createId("pf"),
      index: 0,
      title: photo.title,
      prompt: photo.prompt,
      dataUrl: photo.dataUrl,
      svg: photo.svg,
      model: photo.model,
      cameraMove: "zoom-in" as const,
    };
    return {
      id: createId("clip_photo"),
      title: photo.title,
      prompt: photo.prompt,
      style: photo.style,
      aspectRatio: photo.aspectRatio,
      model: photo.model,
      createdAt: photo.createdAt,
      fps: 1,
      duration: 4,
      originalFrames: [frame],
      frames: [frame],
      thumbnailUrl: photo.dataUrl,
    };
  };

  const handleDownloadPng = (photo: GeneratedPhoto) => {
    const link = document.createElement("a");
    link.download = `${photo.title.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "celframe_photo"}.png`;
    link.href = photo.dataUrl;
    link.click();
  };

  const handleDownloadSvg = (photo: GeneratedPhoto) => {
    const blob = new Blob([photo.svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = `${photo.title.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "celframe_photo"}.svg`;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const dims = getAspectDimensions(activePhoto?.aspectRatio || aspectRatio);

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0C0E]">
      <div className="max-w-[1400px] mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Controls */}
        <section className="lg:col-span-5 space-y-6">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F9FAFB] [text-wrap:balance]">
              Photo Generator
            </h1>
            <p className="mt-1.5 text-sm text-[#9CA3AF] leading-relaxed">
              Generate standalone artwork and still frames using free Gemini models—no paid image APIs. Switch between natural text or structured JSON prompts.
            </p>
          </div>

          {/* Prompt Mode Toggle */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#131519] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setInputMode("text")}
                  className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                    inputMode === "text"
                      ? "bg-[#252932] text-[#F9FAFB]"
                      : "text-[#6B7280] hover:text-[#D1D5DB]"
                  }`}
                >
                  Text Prompt
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode("json")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors ${
                    inputMode === "json"
                      ? "bg-[#252932] text-[#F9FAFB]"
                      : "text-[#6B7280] hover:text-[#D1D5DB]"
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>JSON Prompt</span>
                </button>
              </div>

              {inputMode === "text" ? (
                <button
                  type="button"
                  onClick={handleEnhance}
                  disabled={enhancing || isGenerating || !prompt.trim()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FB923C] hover:text-[#FDBA74] disabled:opacity-40"
                >
                  {enhancing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>Enhance</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setJsonText(JSON.stringify(JSON_PHOTO_TEMPLATE, null, 2))}
                    className="text-[#9CA3AF] hover:text-white"
                  >
                    Template
                  </button>
                  <button
                    type="button"
                    onClick={handleFormatJson}
                    disabled={!parsedJson.ok}
                    className="text-[#9CA3AF] hover:text-white disabled:opacity-40"
                  >
                    Format
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyJson}
                    className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-white"
                  >
                    {copiedJson ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedJson ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              )}
            </div>

            {inputMode === "text" ? (
              <>
                <textarea
                  rows={4}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe your subject, lighting, framing, color palette, and mood..."
                  className="w-full rounded-lg bg-[#131519] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#F97316] resize-none"
                />
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#6B7280]">
                  {PHOTO_PRESETS.map((p, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPrompt(p)}
                      className="hover:text-[#D1D5DB] underline decoration-white/10 hover:decoration-white/40 underline-offset-2"
                    >
                      Preset {idx + 1}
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
                  className={`w-full rounded-lg bg-[#0E1014] border px-3 py-2.5 font-mono text-xs text-[#E5E7EB] leading-relaxed focus:outline-none resize-y ${
                    parsedJson.ok
                      ? "border-white/[0.1] focus:border-[#F97316]"
                      : "border-red-500/50 focus:border-red-400"
                  }`}
                />
                <div className={`text-[11px] font-mono ${parsedJson.ok ? "text-emerald-400/90" : "text-red-300"}`}>
                  {parsedJson.ok ? "Valid JSON specification" : parsedJson.error}
                </div>
              </div>
            )}
          </div>

          {/* Model Selector */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-[#D1D5DB] block">Free Gemini Model</span>
            <div className="grid grid-cols-3 gap-2">
              {FREE_MODEL_LIST.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setModel(m.id)}
                  disabled={isGenerating}
                  className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${
                    model === m.id
                      ? "bg-[#1C1F26] border-[#F97316] text-[#F9FAFB]"
                      : "bg-[#131519] border-white/[0.08] text-[#9CA3AF] hover:text-[#E5E7EB]"
                  }`}
                >
                  <div className="text-xs font-semibold whitespace-nowrap">{m.shortName}</div>
                  <div className="text-[11px] text-[#6B7280] mt-0.5">{m.speed}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Style & Aspect */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="photo-style" className="text-xs font-medium text-[#D1D5DB]">
                Art Style
              </label>
              <select
                id="photo-style"
                value={style}
                onChange={(e) => setStyle(e.target.value as ArtStyle)}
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
              <label htmlFor="photo-ratio" className="text-xs font-medium text-[#D1D5DB]">
                Aspect Ratio
              </label>
              <select
                id="photo-ratio"
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                className="w-full rounded-lg bg-[#131519] border border-white/[0.1] px-3 py-2 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#F97316]"
              >
                <option value="16:9" className="bg-[#131519]">16:9 Landscape</option>
                <option value="9:16" className="bg-[#131519]">9:16 Portrait</option>
                <option value="1:1" className="bg-[#131519]">1:1 Square</option>
                <option value="4:3" className="bg-[#131519]">4:3 Classic</option>
              </select>
            </div>
          </div>

          {/* Post Finish */}
          <div className="flex items-center gap-6 text-xs text-[#D1D5DB]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={filmGrain}
                onChange={(e) => setFilmGrain(e.target.checked)}
                className="accent-[#F97316]"
              />
              <span>Film Grain Finish</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={vignette}
                onChange={(e) => setVignette(e.target.checked)}
                className="accent-[#F97316]"
              />
              <span>Soft Vignette</span>
            </label>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200 leading-relaxed">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating || (inputMode === "text" ? !prompt.trim() : !parsedJson.ok)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#EA580C] hover:bg-[#F97316] disabled:opacity-40 text-sm font-semibold text-white transition-colors"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Generating Photo...</span>
              </>
            ) : (
              <span>Generate Photo</span>
            )}
          </button>
        </section>

        {/* Right Stage & Session Gallery */}
        <section className="lg:col-span-7 space-y-6">
          <div className="rounded-lg bg-[#131519] border border-white/[0.08] overflow-hidden">
            <div className="relative bg-[#050607] aspect-video flex items-center justify-center overflow-hidden">
              {activePhoto ? (
                <img
                  src={activePhoto.dataUrl}
                  alt={activePhoto.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                  style={{ aspectRatio: `${dims.width}/${dims.height}` }}
                />
              ) : (
                <div className="px-8 text-center space-y-2 max-w-md">
                  <ImageIcon className="w-8 h-8 text-[#4B5563] mx-auto" />
                  <div className="text-sm font-medium text-[#D1D5DB]">
                    {isGenerating ? "Composing still frame..." : "Your generated photo appears here"}
                  </div>
                  <p className="text-xs text-[#6B7280] leading-relaxed">
                    Generate crisp standalone images in text or JSON mode, download PNG/SVG files, or drop them right into your video editor timeline.
                  </p>
                </div>
              )}
            </div>

            {activePhoto && (
              <div className="px-4 py-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#F3F4F6] truncate">
                    {activePhoto.title}
                  </div>
                  <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                    {activePhoto.width}×{activePhoto.height} · {activePhoto.aspectRatio} ·{" "}
                    {FREE_MODEL_LIST.find((m) => m.id === activePhoto.model)?.shortName || activePhoto.model}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadPng(activePhoto)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.12] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadSvg(activePhoto)}
                    className="px-3 py-1.5 rounded-md border border-white/[0.12] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                  >
                    SVG
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendPhotoToEditor(photoToClip(activePhoto), false)}
                    className="px-3 py-1.5 rounded-md border border-white/[0.12] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                  >
                    Save to Library
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSendPhotoToEditor(photoToClip(activePhoto), true);
                      onOpenEditor();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#EA580C] hover:bg-[#F97316] text-xs font-semibold text-white"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add to Timeline</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {photos.length > 0 && (
            <div className="space-y-3">
              <div className="text-xs font-medium text-[#D1D5DB]">
                Generated Photos ({photos.length})
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {photos.map((photo) => {
                  const selected = activePhoto?.id === photo.id;
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      onClick={() => setActivePhotoId(photo.id)}
                      className={`rounded-md overflow-hidden border text-left bg-[#131519] transition-colors ${
                        selected
                          ? "border-[#F97316]"
                          : "border-white/[0.08] hover:border-white/[0.24]"
                      }`}
                    >
                      <img
                        src={photo.dataUrl}
                        alt={photo.title}
                        referrerPolicy="no-referrer"
                        className="w-full aspect-video object-cover bg-[#050607]"
                      />
                      <div className="px-2.5 py-1.5">
                        <div className="text-[11px] font-medium text-[#F3F4F6] truncate">
                          {photo.title}
                        </div>
                        <div className="text-[10px] font-mono text-[#6B7280]">
                          {photo.aspectRatio}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
