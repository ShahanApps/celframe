export type FreeModelId =
  | "gemini-helium"
  | "gemini-3.5-flash-lite"
  | "gemini-4-hydrogen";

export type AspectRatio = "16:9" | "9:16" | "1:1" | "4:3";

export type ArtStyle =
  | "Realistic"
  | "Painterly Editorial"
  | "Woodblock Print"
  | "Sci-Fi Cel Animation"
  | "Bauhaus Motion"
  | "Ink & Atmospheric Wash"
  | "Mid-Century Poster"
  | "Paper Cutout Diorama";

export type CameraMotion =
  | "none"
  | "zoom-in"
  | "zoom-out"
  | "pan-left"
  | "pan-right"
  | "float";

export type TransitionType =
  | "none"
  | "crossfade"
  | "dip-black"
  | "dip-white"
  | "slide-left"
  | "slide-right"
  | "wipe-iris"
  | "zoom-blur";

export type InterpolationMethod =
  | "motion_flow"
  | "linear_blend"
  | "motion_blur_drift";

export type InterpolationEasing = "linear" | "smoothstep" | "easeInOut";

export interface InterpolationConfig {
  enabled: boolean;
  multiplier: 2 | 3 | 4;
  method: InterpolationMethod;
  easing: InterpolationEasing;
  flowStrength: number; // 0.3 to 1.5
  blockSize: 8 | 12 | 16;
  searchRadius: 6 | 10 | 14;
  blurTrail: number; // 0 to 1
}

export interface FlowVector {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  dx: number; // pixel displacement in analysis space
  dy: number;
  magnitude: number;
}

export interface StyleBible {
  palette: string[];
  lighting: string;
  visualRules: string;
  recurringSubject: string;
}

export interface StoryboardFramePlan {
  index: number;
  title: string;
  cameraMove: CameraMotion;
  actionDelta: string;
  visualPrompt: string;
  subjectPosition: string;
}

export interface GeneratedFrame {
  id: string;
  index: number;
  title: string;
  prompt: string;
  dataUrl: string; // PNG data URL or bundled asset path
  svg?: string;
  model: FreeModelId | "starter" | "uploaded" | "interpolated";
  cameraMove?: CameraMotion;
  isInterpolated?: boolean;
  interpolationMethod?: InterpolationMethod;
  sourcePair?: [number, number];
  t?: number;
}

export interface VideoClipAsset {
  id: string;
  title: string;
  prompt: string;
  style: ArtStyle | string;
  aspectRatio: AspectRatio;
  model: FreeModelId | "starter" | "uploaded";
  createdAt: number;
  fps: number; // native playback rate (frames per second)
  duration: number; // default timeline duration in seconds
  styleBible?: StyleBible;
  originalFrames: GeneratedFrame[];
  frames: GeneratedFrame[]; // active frames (includes interpolated frames when applied)
  interpolation?: {
    config: InterpolationConfig;
    avgFlowMagnitude: number;
    sampleFlowVectors: FlowVector[];
    sourceFrameCount: number;
    generatedAt: number;
  };
  thumbnailUrl: string;
  mediaKind?: "frames" | "video";
  videoUrl?: string;
  videoWidth?: number;
  videoHeight?: number;
  linkedAudioAssetId?: string;
}

export interface ColorGrade {
  brightness: number; // 0.4 - 1.8
  contrast: number; // 0.4 - 1.8
  saturation: number; // 0 - 2.0
  sepia: number; // 0 - 1.0
  vignette: number; // 0 - 1.0
}

export type VideoTrackId = "V1" | "V2";
export type AudioTrackId = "A1" | "A2";

export interface TimelineVideoClip {
  id: string;
  assetId: string;
  trackId: VideoTrackId;
  name: string;
  startTime: number; // position on timeline (seconds)
  duration: number; // visible duration on timeline (seconds)
  trimStart: number; // offset into source clip (seconds)
  sourceDuration: number; // total base duration of asset at 1x speed
  speed: number; // 0.25 - 4.0
  opacity: number; // 0 - 1
  blendMode: GlobalCompositeOperation;
  motion: CameraMotion;
  grade: ColorGrade;
  transitionIn: {
    type: TransitionType;
    duration: number; // seconds
  };
  scale: number; // 0.5 - 1.5 (useful for V2 overlay PiP)
  offsetX: number; // -0.5 to 0.5
  offsetY: number; // -0.5 to 0.5
}

export interface TimelineTitleClip {
  id: string;
  trackId: "T1";
  text: string;
  subtitle: string;
  startTime: number;
  duration: number;
  position: "top" | "center" | "bottom";
  fontSize: number; // px relative to 720p canvas
  color: string;
  scrim: boolean;
  fadeIn: number;
  fadeOut: number;
}

export interface AudioAsset {
  id: string;
  title: string;
  subtitle: string;
  source: "synth" | "uploaded";
  duration: number;
  bpm?: number;
  url: string;
  peaks: number[]; // normalized 0..1 waveform peaks
}

export interface TimelineAudioClip {
  id: string;
  assetId: string;
  trackId: AudioTrackId;
  name: string;
  startTime: number;
  duration: number;
  trimStart: number;
  sourceDuration: number;
  volume: number; // 0 - 1.5
  fadeIn: number;
  fadeOut: number;
}

export interface TrackMeta {
  id: "T1" | "V2" | "V1" | "A1" | "A2";
  label: string;
  kind: "title" | "video" | "audio";
  muted: boolean;
  hidden: boolean;
  locked: boolean;
}

export interface ProjectSettings {
  name: string;
  aspectRatio: AspectRatio;
  exportFps: number;
  filmGrain: boolean;
  letterbox: boolean;
  backgroundColor: string;
}

export type SelectionTarget =
  | { kind: "video"; id: string }
  | { kind: "transition"; clipId: string }
  | { kind: "title"; id: string }
  | { kind: "audio"; id: string }
  | null;

export interface TimelineData {
  videoClips: TimelineVideoClip[];
  titleClips: TimelineTitleClip[];
  audioClips: TimelineAudioClip[];
  tracks: TrackMeta[];
}

export type WorkspaceTab = "generate" | "photo" | "library" | "editor";

export interface GeneratedPhoto {
  id: string;
  title: string;
  prompt: string;
  style: ArtStyle | string;
  aspectRatio: AspectRatio;
  model: FreeModelId;
  dataUrl: string;
  svg: string;
  createdAt: number;
  width: number;
  height: number;
}

export const FREE_MODEL_LIST: Array<{
  id: FreeModelId;
  name: string;
  shortName: string;
  tagline: string;
  speed: string;
}> = [
  {
    id: "gemini-helium",
    name: "Gemini Helium",
    shortName: "Helium",
    tagline: "Balanced creative direction & rich layered SVG frames",
    speed: "Fast",
  },
  {
    id: "gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash Lite",
    shortName: "Flash Lite",
    tagline: "High-throughput bursts for rapid frame sequences",
    speed: "Fastest",
  },
  {
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    shortName: "Hydrogen",
    tagline: "Strong spatial reasoning & multi-object geometry",
    speed: "Balanced",
  },
];

export const ART_STYLES: ArtStyle[] = [
  "Realistic",
  "Painterly Editorial",
  "Woodblock Print",
  "Sci-Fi Cel Animation",
  "Bauhaus Motion",
  "Ink & Atmospheric Wash",
  "Mid-Century Poster",
  "Paper Cutout Diorama",
];

export const TRANSITION_OPTIONS: Array<{
  type: TransitionType;
  label: string;
  description: string;
}> = [
  { type: "none", label: "Hard Cut", description: "Instant frame cut" },
  { type: "crossfade", label: "Cross Dissolve", description: "Smooth opacity blend" },
  { type: "dip-black", label: "Dip to Black", description: "Fade through black" },
  { type: "dip-white", label: "Dip to White", description: "Flash fade through white" },
  { type: "slide-left", label: "Slide Left", description: "Horizontal push left" },
  { type: "slide-right", label: "Slide Right", description: "Horizontal push right" },
  { type: "wipe-iris", label: "Iris Wipe", description: "Circular reveal expand" },
  { type: "zoom-blur", label: "Zoom Cross", description: "Dynamic zoom blend" },
];

export const DEFAULT_COLOR_GRADE: ColorGrade = {
  brightness: 1,
  contrast: 1,
  saturation: 1,
  sepia: 0,
  vignette: 0.18,
};

export const DEFAULT_INTERPOLATION_CONFIG: InterpolationConfig = {
  enabled: true,
  multiplier: 3,
  method: "motion_flow",
  easing: "smoothstep",
  flowStrength: 1.0,
  blockSize: 12,
  searchRadius: 10,
  blurTrail: 0.25,
};

export function getAspectDimensions(ratio: AspectRatio): { width: number; height: number } {
  switch (ratio) {
    case "9:16":
      return { width: 720, height: 1280 };
    case "1:1":
      return { width: 960, height: 960 };
    case "4:3":
      return { width: 1024, height: 768 };
    case "16:9":
    default:
      return { width: 1280, height: 720 };
  }
}

export function formatTimecode(seconds: number, fps = 24): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * fps);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

export function createId(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
