import type {
  FlowVector,
  GeneratedFrame,
  InterpolationConfig,
  InterpolationEasing,
} from "../types";
import { createId } from "../types";
import { loadImage } from "./svgRasterizer";

export interface InterpolationResult {
  frames: GeneratedFrame[];
  avgFlowMagnitude: number;
  sampleFlowVectors: FlowVector[];
}

export interface InterpolationProgress {
  completed: number;
  total: number;
  pairIndex: number;
  totalPairs: number;
  phase: "analyzing" | "synthesizing" | "complete";
}

function applyEasing(t: number, easing: InterpolationEasing): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (easing) {
    case "smoothstep":
      return clamped * clamped * (3 - 2 * clamped);
    case "easeInOut":
      return clamped < 0.5
        ? 4 * clamped * clamped * clamped
        : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
    case "linear":
    default:
      return clamped;
  }
}

function imageToLuminance(data: Uint8ClampedArray, width: number, height: number): Float32Array {
  const luma = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  return luma;
}

interface FlowGrid {
  cols: number;
  rows: number;
  blockSize: number;
  dx: Float32Array;
  dy: Float32Array;
  confidence: Float32Array;
}

/**
 * Computes a coarse dense block-matching optical flow field from lumaA to lumaB
 * using Sum of Absolute Differences (SAD) with a center-bias regularization term
 * and 3x3 spatial box smoothing to eliminate noisy outlier vectors.
 */
function computeFlowGrid(
  lumaA: Float32Array,
  lumaB: Float32Array,
  width: number,
  height: number,
  blockSize: number,
  searchRadius: number,
): FlowGrid {
  const cols = Math.ceil(width / blockSize);
  const rows = Math.ceil(height / blockSize);
  const rawDx = new Float32Array(cols * rows);
  const rawDy = new Float32Array(cols * rows);
  const confidence = new Float32Array(cols * rows);

  // Use stride of 2 inside each block for fast interactive performance
  const step = 2;

  for (let row = 0; row < rows; row++) {
    const y0 = row * blockSize;
    const y1 = Math.min(height, y0 + blockSize);
    for (let col = 0; col < cols; col++) {
      const x0 = col * blockSize;
      const x1 = Math.min(width, x0 + blockSize);

      let bestSad = Infinity;
      let zeroSad = 0;
      let bestDx = 0;
      let bestDy = 0;

      for (let dy = -searchRadius; dy <= searchRadius; dy += 2) {
        for (let dx = -searchRadius; dx <= searchRadius; dx += 2) {
          let sad = 0;
          let count = 0;
          for (let y = y0; y < y1; y += step) {
            const by = Math.max(0, Math.min(height - 1, y + dy));
            const rowOffsetA = y * width;
            const rowOffsetB = by * width;
            for (let x = x0; x < x1; x += step) {
              const bx = Math.max(0, Math.min(width - 1, x + dx));
              sad += Math.abs(lumaA[rowOffsetA + x] - lumaB[rowOffsetB + bx]);
              count++;
            }
          }
          const avgSad = count > 0 ? sad / count : 255;
          if (dx === 0 && dy === 0) {
            zeroSad = avgSad;
          }
          // Gentle penalty favoring shorter plausible motion in flat sky/water areas
          const regularized = avgSad + 0.35 * (Math.abs(dx) + Math.abs(dy));
          if (regularized < bestSad) {
            bestSad = regularized;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      // Refine around winning coarse offset at 1px precision
      const coarseDx = bestDx;
      const coarseDy = bestDy;
      for (let dy = coarseDy - 1; dy <= coarseDy + 1; dy++) {
        for (let dx = coarseDx - 1; dx <= coarseDx + 1; dx++) {
          if (Math.abs(dx) > searchRadius || Math.abs(dy) > searchRadius) continue;
          let sad = 0;
          let count = 0;
          for (let y = y0; y < y1; y += step) {
            const by = Math.max(0, Math.min(height - 1, y + dy));
            const rowOffsetA = y * width;
            const rowOffsetB = by * width;
            for (let x = x0; x < x1; x += step) {
              const bx = Math.max(0, Math.min(width - 1, x + dx));
              sad += Math.abs(lumaA[rowOffsetA + x] - lumaB[rowOffsetB + bx]);
              count++;
            }
          }
          const avgSad = count > 0 ? sad / count : 255;
          const regularized = avgSad + 0.35 * (Math.abs(dx) + Math.abs(dy));
          if (regularized < bestSad) {
            bestSad = regularized;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      const idx = row * cols + col;
      // Suppress weak motion matches where displacement didn't materially beat stationary match
      const improvement = Math.max(0, zeroSad - bestSad);
      rawDx[idx] = improvement > 1.2 ? bestDx : 0;
      rawDy[idx] = improvement > 1.2 ? bestDy : 0;
      confidence[idx] = Math.max(0, Math.min(1, 1 - bestSad / 64));
    }
  }

  // 3x3 weighted spatial smoothing to prevent blocky tears during warping
  const dx = new Float32Array(cols * rows);
  const dy = new Float32Array(cols * rows);

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let sumX = 0;
      let sumY = 0;
      let wSum = 0;
      for (let ky = -1; ky <= 1; ky++) {
        const nr = row + ky;
        if (nr < 0 || nr >= rows) continue;
        for (let kx = -1; kx <= 1; kx++) {
          const nc = col + kx;
          if (nc < 0 || nc >= cols) continue;
          const weight = ky === 0 && kx === 0 ? 4 : ky === 0 || kx === 0 ? 2 : 1;
          const nIdx = nr * cols + nc;
          sumX += rawDx[nIdx] * weight;
          sumY += rawDy[nIdx] * weight;
          wSum += weight;
        }
      }
      const idx = row * cols + col;
      dx[idx] = sumX / wSum;
      dy[idx] = sumY / wSum;
    }
  }

  return { cols, rows, blockSize, dx, dy, confidence };
}

function sampleFlowBilinear(
  grid: FlowGrid,
  x: number,
  y: number,
  width: number,
  height: number,
): { dx: number; dy: number } {
  const gx = Math.max(0, Math.min(grid.cols - 1.001, (x / width) * grid.cols - 0.5));
  const gy = Math.max(0, Math.min(grid.rows - 1.001, (y / height) * grid.rows - 0.5));
  const x0 = Math.max(0, Math.floor(gx));
  const y0 = Math.max(0, Math.floor(gy));
  const x1 = Math.min(grid.cols - 1, x0 + 1);
  const y1 = Math.min(grid.rows - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;

  const i00 = y0 * grid.cols + x0;
  const i10 = y0 * grid.cols + x1;
  const i01 = y1 * grid.cols + x0;
  const i11 = y1 * grid.cols + x1;

  const dxTop = grid.dx[i00] + (grid.dx[i10] - grid.dx[i00]) * fx;
  const dxBot = grid.dx[i01] + (grid.dx[i11] - grid.dx[i01]) * fx;
  const dyTop = grid.dy[i00] + (grid.dy[i10] - grid.dy[i00]) * fx;
  const dyBot = grid.dy[i01] + (grid.dy[i11] - grid.dy[i01]) * fx;

  return {
    dx: dxTop + (dxBot - dxTop) * fy,
    dy: dyTop + (dyBot - dyTop) * fy,
  };
}

function samplePixelBilinear(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
): [number, number, number] {
  const cx = Math.max(0, Math.min(width - 1.001, x));
  const cy = Math.max(0, Math.min(height - 1.001, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const p00 = (y0 * width + x0) * 4;
  const p10 = (y0 * width + x1) * 4;
  const p01 = (y1 * width + x0) * 4;
  const p11 = (y1 * width + x1) * 4;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  return [
    src[p00] * w00 + src[p10] * w10 + src[p01] * w01 + src[p11] * w11,
    src[p00 + 1] * w00 + src[p10 + 1] * w10 + src[p01 + 1] * w01 + src[p11 + 1] * w11,
    src[p00 + 2] * w00 + src[p10 + 2] * w10 + src[p01 + 2] * w01 + src[p11 + 2] * w11,
  ];
}

function extractSampleVectors(grid: FlowGrid, width: number, height: number): {
  vectors: FlowVector[];
  avgMagnitude: number;
} {
  const vectors: FlowVector[] = [];
  let sumMag = 0;
  let count = 0;

  const strideRow = Math.max(1, Math.floor(grid.rows / 10));
  const strideCol = Math.max(1, Math.floor(grid.cols / 16));

  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const idx = row * grid.cols + col;
      const dx = grid.dx[idx];
      const dy = grid.dy[idx];
      const mag = Math.hypot(dx, dy);
      sumMag += mag;
      count++;

      if (row % strideRow === 0 && col % strideCol === 0) {
        vectors.push({
          x: ((col + 0.5) * grid.blockSize) / width,
          y: ((row + 0.5) * grid.blockSize) / height,
          dx,
          dy,
          magnitude: mag,
        });
      }
    }
  }

  return {
    vectors,
    avgMagnitude: count > 0 ? sumMag / count : 0,
  };
}

function warpAndBlend(
  dataA: Uint8ClampedArray,
  dataB: Uint8ClampedArray,
  flowAB: FlowGrid,
  flowBA: FlowGrid,
  width: number,
  height: number,
  t: number,
  strength: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const invT = 1 - t;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const fwd = sampleFlowBilinear(flowAB, x, y, width, height);
      const bwd = sampleFlowBilinear(flowBA, x, y, width, height);

      // Backward pull along estimated bidirectional flow for hole-free warping
      const ax = x - fwd.dx * t * strength;
      const ay = y - fwd.dy * t * strength;
      const bx = x - bwd.dx * invT * strength;
      const by = y - bwd.dy * invT * strength;

      const [rA, gA, bA] = samplePixelBilinear(dataA, width, height, ax, ay);
      const [rB, gB, bB] = samplePixelBilinear(dataB, width, height, bx, by);

      const p = (y * width + x) * 4;
      out[p] = Math.round(rA * invT + rB * t);
      out[p + 1] = Math.round(gA * invT + gB * t);
      out[p + 2] = Math.round(bA * invT + bB * t);
      out[p + 3] = 255;
    }
  }

  return out;
}

function linearBlend(
  dataA: Uint8ClampedArray,
  dataB: Uint8ClampedArray,
  t: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dataA.length);
  const invT = 1 - t;
  for (let i = 0; i < dataA.length; i += 4) {
    out[i] = Math.round(dataA[i] * invT + dataB[i] * t);
    out[i + 1] = Math.round(dataA[i + 1] * invT + dataB[i + 1] * t);
    out[i + 2] = Math.round(dataA[i + 2] * invT + dataB[i + 2] * t);
    out[i + 3] = 255;
  }
  return out;
}

function yieldToUI(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Generates intermediate frames between consecutive static keyframes using
 * motion-compensated optical flow warping, linear/smoothstep blending, or
 * temporal motion-blur drift.
 */
export async function interpolateClipFrames(
  keyframes: GeneratedFrame[],
  config: InterpolationConfig,
  onProgress?: (progress: InterpolationProgress) => void,
  signal?: AbortSignal,
): Promise<InterpolationResult> {
  if (!config.enabled || config.multiplier <= 1 || keyframes.length < 2) {
    return {
      frames: keyframes,
      avgFlowMagnitude: 0,
      sampleFlowVectors: [],
    };
  }

  const intermediateCount = config.multiplier - 1;
  const totalPairs = keyframes.length - 1;
  const totalSteps = totalPairs * intermediateCount;

  // Load all source images
  const images = await Promise.all(keyframes.map((kf) => loadImage(kf.dataUrl)));

  // Determine aspect-preserving working resolution for fast smooth synthesis
  const srcW = images[0].naturalWidth || 960;
  const srcH = images[0].naturalHeight || 540;
  const aspect = srcW / Math.max(1, srcH);

  // Flow analysis runs at compact width for snappy interactive compute
  const analysisWidth = Math.min(320, Math.max(200, Math.round(srcW * 0.35)));
  const analysisHeight = Math.max(112, Math.round(analysisWidth / aspect));

  // Output interpolated PNG resolution stays crisp and responsive
  const outputWidth = Math.min(960, srcW);
  const outputHeight = Math.max(240, Math.round(outputWidth / aspect));

  const analysisCanvas = document.createElement("canvas");
  analysisCanvas.width = analysisWidth;
  analysisCanvas.height = analysisHeight;
  const analysisCtx = analysisCanvas.getContext("2d", { willReadFrequently: true });

  const outCanvas = document.createElement("canvas");
  outCanvas.width = outputWidth;
  outCanvas.height = outputHeight;
  const outCtx = outCanvas.getContext("2d");

  if (!analysisCtx || !outCtx) {
    throw new Error("Canvas 2D context is required for frame interpolation.");
  }

  const resultFrames: GeneratedFrame[] = [];
  let flowSampleVectors: FlowVector[] = [];
  let totalFlowMag = 0;
  let completed = 0;

  for (let i = 0; i < keyframes.length; i++) {
    if (signal?.aborted) {
      throw new DOMException("Interpolation cancelled", "AbortError");
    }

    // Always preserve original keyframe
    resultFrames.push({
      ...keyframes[i],
      index: resultFrames.length,
      isInterpolated: false,
    });

    if (i === keyframes.length - 1) break;

    onProgress?.({
      completed,
      total: totalSteps,
      pairIndex: i,
      totalPairs,
      phase: "analyzing",
    });

    const imgA = images[i];
    const imgB = images[i + 1];

    // Extract pixel arrays at analysis size
    analysisCtx.drawImage(imgA, 0, 0, analysisWidth, analysisHeight);
    const frameAData = analysisCtx.getImageData(0, 0, analysisWidth, analysisHeight).data;
    analysisCtx.drawImage(imgB, 0, 0, analysisWidth, analysisHeight);
    const frameBData = analysisCtx.getImageData(0, 0, analysisWidth, analysisHeight).data;

    let flowAB: FlowGrid | null = null;
    let flowBA: FlowGrid | null = null;

    if (config.method === "motion_flow") {
      const lumaA = imageToLuminance(frameAData, analysisWidth, analysisHeight);
      const lumaB = imageToLuminance(frameBData, analysisWidth, analysisHeight);
      await yieldToUI();
      flowAB = computeFlowGrid(lumaA, lumaB, analysisWidth, analysisHeight, config.blockSize, config.searchRadius);
      await yieldToUI();
      flowBA = computeFlowGrid(lumaB, lumaA, analysisWidth, analysisHeight, config.blockSize, config.searchRadius);

      const extracted = extractSampleVectors(flowAB, analysisWidth, analysisHeight);
      totalFlowMag += extracted.avgMagnitude;
      if (i === 0) {
        flowSampleVectors = extracted.vectors;
      }
    } else if (config.method === "motion_blur_drift") {
      const lumaA = imageToLuminance(frameAData, analysisWidth, analysisHeight);
      const lumaB = imageToLuminance(frameBData, analysisWidth, analysisHeight);
      flowAB = computeFlowGrid(lumaA, lumaB, analysisWidth, analysisHeight, 16, 8);
      const extracted = extractSampleVectors(flowAB, analysisWidth, analysisHeight);
      totalFlowMag += extracted.avgMagnitude;
      if (i === 0) {
        flowSampleVectors = extracted.vectors;
      }
    }

    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = analysisWidth;
    tempCanvas.height = analysisHeight;
    const tempCtx = tempCanvas.getContext("2d");

    for (let s = 1; s <= intermediateCount; s++) {
      if (signal?.aborted) {
        throw new DOMException("Interpolation cancelled", "AbortError");
      }

      const rawT = s / config.multiplier;
      const easedT = applyEasing(rawT, config.easing);

      onProgress?.({
        completed,
        total: totalSteps,
        pairIndex: i,
        totalPairs,
        phase: "synthesizing",
      });

      let dataUrl: string;

      if (config.method === "motion_flow" && flowAB && flowBA && tempCtx) {
        const warped = warpAndBlend(
          frameAData,
          frameBData,
          flowAB,
          flowBA,
          analysisWidth,
          analysisHeight,
          easedT,
          config.flowStrength,
        );
        const imgData = new ImageData(new Uint8ClampedArray(warped), analysisWidth, analysisHeight);
        tempCtx.putImageData(imgData, 0, 0);

        // Upscale smoothly & subtly anchor crispness with low-opacity direct crossfade
        outCtx.save();
        outCtx.clearRect(0, 0, outputWidth, outputHeight);
        outCtx.imageSmoothingEnabled = true;
        outCtx.imageSmoothingQuality = "high";
        outCtx.drawImage(tempCanvas, 0, 0, outputWidth, outputHeight);
        outCtx.globalAlpha = 0.22;
        outCtx.drawImage(imgA, 0, 0, outputWidth, outputHeight);
        outCtx.globalAlpha = 0.22 * easedT;
        outCtx.drawImage(imgB, 0, 0, outputWidth, outputHeight);
        outCtx.restore();
        dataUrl = outCanvas.toDataURL("image/png");
      } else if (config.method === "motion_blur_drift") {
        // Multi-tap shutter trail drift blending eased A->B with subtle directional push
        outCtx.save();
        outCtx.clearRect(0, 0, outputWidth, outputHeight);
        outCtx.globalAlpha = 1;
        outCtx.drawImage(imgA, 0, 0, outputWidth, outputHeight);

        const trailSpread = config.blurTrail * 0.032;
        const taps = [-trailSpread, 0, trailSpread];
        const scaleMid = 1 + Math.sin(easedT * Math.PI) * (0.025 * config.flowStrength);

        for (const tapOffset of taps) {
          const tt = Math.max(0, Math.min(1, easedT + tapOffset));
          outCtx.save();
          outCtx.translate(outputWidth / 2, outputHeight / 2);
          outCtx.scale(scaleMid, scaleMid);
          outCtx.translate(-outputWidth / 2, -outputHeight / 2);
          outCtx.globalAlpha = tt * (1 / taps.length) + (tapOffset === 0 ? 0.35 * tt : 0);
          outCtx.drawImage(imgB, 0, 0, outputWidth, outputHeight);
          outCtx.restore();
        }
        outCtx.restore();
        dataUrl = outCanvas.toDataURL("image/png");
      } else if (tempCtx) {
        const blended = linearBlend(frameAData, frameBData, easedT);
        const imgData = new ImageData(new Uint8ClampedArray(blended), analysisWidth, analysisHeight);
        tempCtx.putImageData(imgData, 0, 0);

        // Full-res crisp blend
        outCtx.save();
        outCtx.clearRect(0, 0, outputWidth, outputHeight);
        outCtx.globalAlpha = 1;
        outCtx.drawImage(imgA, 0, 0, outputWidth, outputHeight);
        outCtx.globalAlpha = easedT;
        outCtx.drawImage(imgB, 0, 0, outputWidth, outputHeight);
        outCtx.restore();
        dataUrl = outCanvas.toDataURL("image/png");
      } else {
        dataUrl = keyframes[i].dataUrl;
      }

      resultFrames.push({
        id: createId("interp"),
        index: resultFrames.length,
        title: `${keyframes[i].title} → ${Math.round(rawT * 100)}%`,
        prompt: `Interpolated between frame ${i + 1} and frame ${i + 2}`,
        dataUrl,
        model: "interpolated",
        cameraMove: keyframes[i].cameraMove,
        isInterpolated: true,
        interpolationMethod: config.method,
        sourcePair: [i, i + 1],
        t: rawT,
      });

      completed++;
      onProgress?.({
        completed,
        total: totalSteps,
        pairIndex: i,
        totalPairs,
        phase: "synthesizing",
      });

      await yieldToUI();
    }
  }

  onProgress?.({
    completed: totalSteps,
    total: totalSteps,
    pairIndex: totalPairs,
    totalPairs,
    phase: "complete",
  });

  return {
    frames: resultFrames,
    avgFlowMagnitude: totalPairs > 0 ? Number((totalFlowMag / totalPairs).toFixed(2)) : 0,
    sampleFlowVectors: flowSampleVectors,
  };
}

/**
 * Draws an optical flow vector field overlay onto a preview canvas so users
 * can inspect detected inter-frame motion between keyframes.
 */
export function drawFlowVectorField(
  canvas: HTMLCanvasElement,
  vectors: FlowVector[],
  baseImageSrc?: string,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;

  const paintVectors = () => {
    ctx.save();
    for (const v of vectors) {
      const sx = v.x * width;
      const sy = v.y * height;
      const mag = v.magnitude;
      const ex = sx + v.dx * 2.1;
      const ey = sy + v.dy * 2.1;

      const intensity = Math.min(1, mag / 10);
      ctx.strokeStyle = intensity > 0.25 ? `rgba(249, 115, 22, ${0.45 + intensity * 0.5})` : "rgba(255, 255, 255, 0.26)";
      ctx.lineWidth = intensity > 0.25 ? 1.5 : 1;

      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      ctx.fillStyle = intensity > 0.25 ? "#fb923c" : "rgba(255,255,255,0.45)";
      ctx.beginPath();
      ctx.arc(ex, ey, intensity > 0.25 ? 2.1 : 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  ctx.fillStyle = "#111317";
  ctx.fillRect(0, 0, width, height);

  if (baseImageSrc) {
    loadImage(baseImageSrc)
      .then((img) => {
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.drawImage(img, 0, 0, width, height);
        ctx.restore();
        paintVectors();
      })
      .catch(() => {
        paintVectors();
      });
  } else {
    paintVectors();
  }
}
