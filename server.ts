import express from "express";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

// Only free-tier Gemini models are permitted in CelFrame.
const FREE_MODELS = [
  {
    id: "gemini-helium",
    name: "Gemini Helium",
    tagline: "Balanced creative quality & scene coherence",
    speed: "Fast",
    bestFor: "Default storyboard & detailed layered frames",
  },
  {
    id: "gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash Lite",
    tagline: "Ultra-fast high-throughput frame bursts",
    speed: "Fastest",
    bestFor: "Rapid animatics & long frame sequences",
  },
  {
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    tagline: "Strong multi-element reasoning & geometry",
    speed: "Balanced",
    bestFor: "Complex architecture, perspective & dramatic scenes",
  },
] as const;

const ALLOWED_MODEL_IDS = new Set<string>(FREE_MODELS.map((m) => m.id));

const ASPECT_DIMENSIONS: Record<string, { width: number; height: number }> = {
  "16:9": { width: 1280, height: 720 },
  "9:16": { width: 720, height: 1280 },
  "1:1": { width: 960, height: 960 },
  "4:3": { width: 1024, height: 768 },
};

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error("Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.");
    (err as Error & { status?: number }).status = 400;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function resolveModel(input: unknown): string {
  if (typeof input === "string" && ALLOWED_MODEL_IDS.has(input)) {
    return input;
  }
  return "gemini-helium";
}

function mapGeminiError(error: unknown): { status: number; message: string } {
  const errObj = error as { status?: number; code?: number; message?: string };
  const rawMsg = errObj?.message || "Unexpected error contacting Gemini.";
  const status = typeof errObj?.status === "number" ? errObj.status : 500;

  if (status === 403 || rawMsg.includes("PERMISSION_DENIED")) {
    return {
      status: 403,
      message: "Access denied by Gemini API. Please check your GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (rawMsg.includes("API_KEY_INVALID") || rawMsg.includes("API key not valid")) {
    return {
      status: 400,
      message: "Invalid Gemini API key. Please update GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (status === 429 || rawMsg.includes("RESOURCE_EXHAUSTED")) {
    return {
      status: 429,
      message: "Rate limit reached on the free tier. Wait a few seconds and retry, or switch to Gemini 3.5 Flash Lite.",
    };
  }
  if (status === 404 || rawMsg.includes("NOT_FOUND")) {
    return {
      status: 404,
      message: "The selected Gemini model was unavailable. Try switching to Gemini Helium.",
    };
  }
  return { status: status >= 400 && status < 600 ? status : 500, message: rawMsg };
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const errStatus = (err as { status?: number })?.status;
      const isTransient = errStatus === 500 || errStatus === 503 || errStatus === 504 || errStatus === undefined;
      if (!isTransient || attempt === maxRetries) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function sanitizeSvg(raw: string, width: number, height: number): string {
  // Strip markdown code fences if the model wrapped output
  let text = raw.trim();
  const fenced = text.match(/```(?:svg|xml)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    text = fenced[1].trim();
  }

  const start = text.indexOf("<svg");
  const end = text.lastIndexOf("</svg>");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("The model did not return a complete SVG frame. Try regenerating this frame.");
  }

  let svg = text.slice(start, end + 6);

  // Strip dangerous elements & attributes
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object[\s\S]*?<\/object>/gi, "")
    .replace(/<embed[^>]*>/gi, "")
    .replace(/<image[^>]*>/gi, "")
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1")
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "")
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, "")
    .replace(/(?:xlink:)?href\s*=\s*"(?:https?:|javascript:|data:text)[^"]*"/gi, "")
    .replace(/(?:xlink:)?href\s*=\s*'(?:https?:|javascript:|data:text)[^']*'/gi, "");

  // Ensure xmlns and exact viewBox exist on root <svg>
  svg = svg.replace(/<svg\b([^>]*)>/i, (_match, attrs: string) => {
    let cleanAttrs = attrs
      .replace(/\bwidth\s*=\s*"[^"]*"/gi, "")
      .replace(/\bheight\s*=\s*"[^"]*"/gi, "")
      .replace(/\bviewBox\s*=\s*"[^"]*"/gi, "")
      .replace(/\bxmlns\s*=\s*"[^"]*"/gi, "")
      .trim();

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"${cleanAttrs ? " " + cleanAttrs : ""}>`;
  });

  return svg;
}

const app = express();
app.use(express.json({ limit: "4mb" }));

app.get("/api/models", (_req, res) => {
  res.json({ models: FREE_MODELS });
});

app.post("/api/generate/enhance-prompt", async (req, res) => {
  try {
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const style = typeof req.body?.style === "string" ? req.body.style.trim() : "Painterly Editorial";
    const model = resolveModel(req.body?.model);

    if (!prompt || prompt.length < 3) {
      res.status(400).json({ error: "Please enter a short scene idea first." });
      return;
    }

    const ai = getGeminiClient();
    const interaction = await withRetry(() =>
      ai.interactions.create({
        model,
        system_instruction:
          "You are a film director and visual development artist. Expand the user's short idea into one crisp, cinematic 2-sentence visual prompt suitable for frame-by-frame vector/cel animation. Describe subject motion, setting depth, lighting mood, color palette, and camera framing. Do not include preamble or quotes.",
        input: `Scene idea: ${prompt}\nArt style: ${style}`,
        store: false,
      }),
    );

    const enhanced = interaction.output_text?.trim();
    if (!enhanced) {
      throw new Error("Empty response returned from Gemini.");
    }
    res.json({ prompt: enhanced, model });
  } catch (error) {
    const mapped = mapGeminiError(error);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

app.post("/api/generate/storyboard", async (req, res) => {
  try {
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const style = typeof req.body?.style === "string" ? req.body.style.trim() : "Painterly Editorial";
    const aspectRatio = typeof req.body?.aspectRatio === "string" && ASPECT_DIMENSIONS[req.body.aspectRatio]
      ? req.body.aspectRatio
      : "16:9";
    const frameCount = Math.min(10, Math.max(2, Number(req.body?.frameCount) || 5));
    const model = resolveModel(req.body?.model);

    if (!prompt || prompt.length < 3) {
      res.status(400).json({ error: "Please enter a video prompt before generating a storyboard." });
      return;
    }

    const ai = getGeminiClient();

    const schema = {
      type: "object",
      properties: {
        clipTitle: {
          type: "string",
          description: "Short evocative 2-5 word title for this clip.",
        },
        styleBible: {
          type: "object",
          properties: {
            palette: {
              type: "array",
              items: { type: "string" },
              description: "Exactly 5 cohesive hex colors used across every frame.",
            },
            lighting: {
              type: "string",
              description: "Consistent lighting mood and light direction.",
            },
            visualRules: {
              type: "string",
              description: "Consistent rendering style, shapes, atmosphere, and line rules.",
            },
            recurringSubject: {
              type: "string",
              description: "Consistent description of the main subject or landmark across frames.",
            },
          },
          required: ["palette", "lighting", "visualRules", "recurringSubject"],
        },
        frames: {
          type: "array",
          items: {
            type: "object",
            properties: {
              index: { type: "integer" },
              title: { type: "string" },
              cameraMove: {
                type: "string",
                enum: ["none", "zoom-in", "zoom-out", "pan-left", "pan-right", "float"],
              },
              actionDelta: {
                type: "string",
                description: "Specific visible movement or change compared to the previous frame.",
              },
              visualPrompt: {
                type: "string",
                description: "Detailed layered composition instructions for drawing this single frame in SVG.",
              },
              subjectPosition: {
                type: "string",
                description: "Approximate x/y placement (e.g. 'lower-left 28%, 68%') so motion progresses smoothly.",
              },
            },
            required: ["index", "title", "cameraMove", "actionDelta", "visualPrompt", "subjectPosition"],
          },
        },
      },
      required: ["clipTitle", "styleBible", "frames"],
    };

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model,
        system_instruction:
          "You are a senior storyboard director for animated cinema. Break the user's video idea into a cohesive sequence of consecutive keyframes designed for smooth frame-by-frame motion and optical-flow interpolation. Keep the background architecture, palette, and recurring subject strongly consistent while progressing the subject's position, pose, lighting, or camera angle smoothly across every frame. Output valid JSON strictly matching the schema.",
        input: `Video prompt: "${prompt}"\nArt style: ${style}\nAspect ratio: ${aspectRatio}\nNumber of consecutive keyframes: ${frameCount}\n\nDesign exactly ${frameCount} sequential frames (index 0 through ${frameCount - 1}) that flow seamlessly from start to end.`,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema,
        },
        store: false,
      }),
    );

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      throw new Error("Gemini returned an empty storyboard.");
    }

    const parsed = JSON.parse(rawText);
    if (!parsed || !Array.isArray(parsed.frames) || parsed.frames.length === 0) {
      throw new Error("Storyboard response was missing frames. Please try again.");
    }

    res.json({
      clipTitle: String(parsed.clipTitle || "Untitled Sequence"),
      styleBible: parsed.styleBible,
      frames: parsed.frames.slice(0, frameCount).map((f: Record<string, unknown>, idx: number) => ({
        index: idx,
        title: String(f.title || `Frame ${idx + 1}`),
        cameraMove: typeof f.cameraMove === "string" ? f.cameraMove : "none",
        actionDelta: String(f.actionDelta || ""),
        visualPrompt: String(f.visualPrompt || prompt),
        subjectPosition: String(f.subjectPosition || "center"),
      })),
      model,
      aspectRatio,
    });
  } catch (error) {
    const mapped = mapGeminiError(error);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

app.post("/api/generate/frame", async (req, res) => {
  try {
    const model = resolveModel(req.body?.model);
    const aspectRatio = typeof req.body?.aspectRatio === "string" && ASPECT_DIMENSIONS[req.body.aspectRatio]
      ? req.body.aspectRatio
      : "16:9";
    const dims = ASPECT_DIMENSIONS[aspectRatio];

    const style = typeof req.body?.style === "string" ? req.body.style : "Painterly Editorial";
    const frameIndex = Number(req.body?.frameIndex) || 0;
    const totalFrames = Number(req.body?.totalFrames) || 1;
    const title = typeof req.body?.title === "string" ? req.body.title : `Frame ${frameIndex + 1}`;
    const visualPrompt = typeof req.body?.visualPrompt === "string" ? req.body.visualPrompt.trim() : "";
    const actionDelta = typeof req.body?.actionDelta === "string" ? req.body.actionDelta.trim() : "";
    const subjectPosition = typeof req.body?.subjectPosition === "string" ? req.body.subjectPosition.trim() : "";
    const styleBible = req.body?.styleBible || {};
    const previousSummary = typeof req.body?.previousSummary === "string" ? req.body.previousSummary.trim() : "";

    if (!visualPrompt) {
      res.status(400).json({ error: "Frame prompt is required." });
      return;
    }

    const paletteList = Array.isArray(styleBible.palette) ? styleBible.palette.join(", ") : "";

    const systemInstruction = `You are a master vector cinema illustrator creating ONE stunning, high-craft SVG animation frame.
RULES:
- Output ONLY raw valid <svg>...</svg> markup with NO markdown fences, NO commentary, and NO extra text.
- Root tag MUST be <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dims.width} ${dims.height}" width="${dims.width}" height="${dims.height}">.
- Use rich layered artwork:
  1) <defs> with multi-stop <linearGradient> and <radialGradient> for sky, atmosphere, lighting glow, reflections, and soft shadows.
  2) Subtle <filter> Gaussian blur glow ONLY for lights/atmosphere (keep filter count <= 3 for fast canvas rendering).
  3) Deep parallax layers: sky & celestial elements, distant background silhouettes, midground terrain/architecture with atmospheric haze, detailed focal subject drawn with expressive paths/shapes, foreground framing elements, light shafts/particles/ripples.
- Compose with balanced cinematic depth and generous rich colors. Never output plain blank boxes, crude stick figures, or debug labels/text inside the scene.
- NEVER include <script>, <foreignObject>, <image>, event handlers, or external URLs.
- Maintain strict visual continuity with the Style Bible and previous frame so optical-flow interpolation between frames looks silky smooth.`;

    const inputPrompt = [
      `Frame ${frameIndex + 1} of ${totalFrames}: "${title}"`,
      `Dimensions: ${dims.width}x${dims.height} (${aspectRatio})`,
      `Art style: ${style}`,
      style === "Realistic"
        ? "Style directive (Realistic): Render with true-to-life proportions, vanishing-point perspective, natural photographic lighting falloff, crisp specular highlights, soft atmospheric depth-of-field haze, subtle bounced ambient light, and rich layered tonal gradients with NO thick dark cartoon outlines."
        : "",
      paletteList ? `Shared color palette: ${paletteList}` : "",
      styleBible.lighting ? `Lighting: ${styleBible.lighting}` : "",
      styleBible.visualRules ? `Visual rules: ${styleBible.visualRules}` : "",
      styleBible.recurringSubject ? `Recurring subject: ${styleBible.recurringSubject}` : "",
      previousSummary ? `Previous frame continuity: ${previousSummary}` : "",
      subjectPosition ? `Target subject placement: ${subjectPosition}` : "",
      actionDelta ? `Motion change in this frame: ${actionDelta}` : "",
      `Scene composition for this frame: ${visualPrompt}`,
      `Produce a deeply detailed, cinema-grade layered SVG painting with at least 25 well-crafted geometric/path/gradient elements.`,
    ]
      .filter(Boolean)
      .join("\n");

    const ai = getGeminiClient();
    const interaction = await withRetry(() =>
      ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input: inputPrompt,
        store: false,
      }),
    );

    const rawOutput = interaction.output_text || "";
    const cleanSvg = sanitizeSvg(rawOutput, dims.width, dims.height);

    res.json({
      svg: cleanSvg,
      width: dims.width,
      height: dims.height,
      frameIndex,
      title,
      model,
    });
  } catch (error) {
    const mapped = mapGeminiError(error);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

app.post("/api/generate/photo", async (req, res) => {
  try {
    const model = resolveModel(req.body?.model);
    const aspectRatio =
      typeof req.body?.aspectRatio === "string" && ASPECT_DIMENSIONS[req.body.aspectRatio]
        ? req.body.aspectRatio
        : "16:9";
    const dims = ASPECT_DIMENSIONS[aspectRatio];
    const style = typeof req.body?.style === "string" ? req.body.style : "Painterly Editorial";
    const rawPrompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const jsonSpec = req.body?.jsonSpec && typeof req.body.jsonSpec === "object" ? req.body.jsonSpec : null;

    if (!rawPrompt && !jsonSpec) {
      res.status(400).json({ error: "Please enter a photo prompt or JSON specification." });
      return;
    }

    const titleHint =
      (jsonSpec && typeof jsonSpec.title === "string" && jsonSpec.title.trim()) ||
      (rawPrompt ? rawPrompt.slice(0, 42) : "Generated Photo");

    const systemInstruction = `You are a master editorial photographer, art director, and vector illustrator creating ONE standalone gallery-grade still image rendered in layered SVG.
RULES:
- Output ONLY raw valid <svg>...</svg> markup with NO markdown fences, NO preamble, and NO explanation.
- Root tag MUST be <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dims.width} ${dims.height}" width="${dims.width}" height="${dims.height}">.
- Aim for extraordinary photographic/editorial composition:
  1) <defs> with multi-stop atmospheric <linearGradient> and <radialGradient> lighting (golden hour, rim light, bounced skylight, soft shadows, water/glass reflections).
  2) Up to 3 subtle <filter> Gaussian blur elements for bokeh glow, soft haze, or light bloom.
  3) Strong foreground/midground/background depth separation, rule-of-thirds balance, expressive curved <path> silhouettes, crisp geometric highlights, and layered surface details (at least 35 crafted SVG elements).
- NEVER include <script>, <foreignObject>, <image>, event handlers, external URLs, watermarks, or debug labels/text inside the scene.`;

    const inputParts: string[] = [
      `Dimensions: ${dims.width}x${dims.height} (${aspectRatio})`,
      `Art style: ${style}`,
      ...(style === "Realistic"
        ? [
            "Style directive (Realistic): Aim for a realistic photographic aesthetic using layered multi-stop lighting gradients, true-to-life proportions, believable vanishing-point perspective, bounced light, specular reflections, soft atmospheric depth-of-field blur/haze, and fine surface detailing with zero thick cartoon outlines.",
          ]
        : []),
    ];

    if (jsonSpec) {
      inputParts.push(`Structured JSON image specification:\n${JSON.stringify(jsonSpec, null, 2)}`);
    } else {
      inputParts.push(`Image prompt: ${rawPrompt}`);
    }

    inputParts.push(
      "Create one rich, finished, standalone gallery-worthy illustration/still frame matching every detail of the prompt.",
    );

    const ai = getGeminiClient();
    const interaction = await withRetry(() =>
      ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input: inputParts.join("\n\n"),
        store: false,
      }),
    );

    const rawOutput = interaction.output_text || "";
    const cleanSvg = sanitizeSvg(rawOutput, dims.width, dims.height);

    res.json({
      svg: cleanSvg,
      width: dims.width,
      height: dims.height,
      title: titleHint,
      model,
      aspectRatio,
    });
  } catch (error) {
    const mapped = mapGeminiError(error);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

// Ensure unknown API routes and body-parser errors always return JSON, never HTML.
app.all("/api/*", (_req, res) => {
  res.status(404).json({ error: "API route not found." });
});

app.use((err: Error & { status?: number; type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = typeof err.status === "number" ? err.status : 500;
  res.status(status).json({
    error: err.type === "entity.too.large" ? "Request payload is too large." : err.message || "Unexpected server error.",
  });
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`CelFrame studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
