import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AudioAsset,
  AudioTrackId,
  GeneratedPhoto,
  ProjectSettings,
  SelectionTarget,
  TimelineAudioClip,
  TimelineData,
  TimelineTitleClip,
  TimelineVideoClip,
  TransitionType,
  VideoClipAsset,
  VideoTrackId,
  WorkspaceTab,
} from "./types";
import { DEFAULT_COLOR_GRADE, createId } from "./types";
import { getBuiltInAudioTracks } from "./lib/audioSynth";
import {
  STARTER_CLIPS,
  STARTER_PROJECT_SETTINGS,
  createStarterTimeline,
} from "./lib/starterData";
import { getTimelineDuration } from "./lib/videoRenderer";
import { importVideoFileToAsset } from "./lib/videoImport";
import { TopBar } from "./components/TopBar";
import { GeneratorStudio } from "./components/GeneratorStudio";
import { PhotoStudio } from "./components/PhotoStudio";
import { LibraryView } from "./components/LibraryView";
import { MediaBin } from "./components/MediaBin";
import { ProgramMonitor } from "./components/ProgramMonitor";
import { Timeline } from "./components/Timeline";
import { Inspector } from "./components/Inspector";
import { ExportModal } from "./components/ExportModal";
import { ResizeHandle } from "./components/ResizeHandle";

const MAX_HISTORY = 40;
const PANEL_SIZES_KEY = "celframe_editor_panels_v1";
const DEFAULT_PANEL_SIZES = {
  leftWidth: 288,
  rightWidth: 320,
  timelineHeight: 312,
};

function loadPanelSizes() {
  try {
    const raw = localStorage.getItem(PANEL_SIZES_KEY);
    if (!raw) return DEFAULT_PANEL_SIZES;
    const parsed = JSON.parse(raw);
    return {
      leftWidth: Math.max(200, Math.min(500, Number(parsed.leftWidth) || DEFAULT_PANEL_SIZES.leftWidth)),
      rightWidth: Math.max(230, Math.min(520, Number(parsed.rightWidth) || DEFAULT_PANEL_SIZES.rightWidth)),
      timelineHeight: Math.max(170, Math.min(540, Number(parsed.timelineHeight) || DEFAULT_PANEL_SIZES.timelineHeight)),
    };
  } catch {
    return DEFAULT_PANEL_SIZES;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("editor");
  const [exportOpen, setExportOpen] = useState(false);

  const [settings, setSettings] = useState<ProjectSettings>(STARTER_PROJECT_SETTINGS);
  const [assets, setAssets] = useState<VideoClipAsset[]>(STARTER_CLIPS);
  const [photos, setPhotos] = useState<GeneratedPhoto[]>([]);
  const [audioAssets, setAudioAssets] = useState<AudioAsset[]>([]);
  const [timeline, setTimeline] = useState<TimelineData>(() => createStarterTimeline());
  const [historyPast, setHistoryPast] = useState<TimelineData[]>([]);
  const [historyFuture, setHistoryFuture] = useState<TimelineData[]>([]);

  const [selection, setSelection] = useState<SelectionTarget>({
    kind: "video",
    id: "tl_v_harbor",
  });

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [panelSizes, setPanelSizes] = useState(loadPanelSizes);

  useEffect(() => {
    try {
      localStorage.setItem(PANEL_SIZES_KEY, JSON.stringify(panelSizes));
    } catch {
      // ignore storage quota errors
    }
  }, [panelSizes]);

  const monitorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioPlayersRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const currentTimeRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  currentTimeRef.current = currentTime;

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  // Load real synthesized background audio tracks and attach Amber Horizon to starter timeline
  useEffect(() => {
    let active = true;
    getBuiltInAudioTracks()
      .then((tracks) => {
        if (!active) return;
        setAudioAssets(tracks);
        if (tracks[0]) {
          setTimeline((prev) => {
            if (prev.audioClips.length > 0) return prev;
            return {
              ...prev,
              audioClips: [
                {
                  id: "tl_a_score",
                  assetId: tracks[0].id,
                  trackId: "A1",
                  name: tracks[0].title,
                  startTime: 0,
                  duration: 13,
                  trimStart: 0,
                  sourceDuration: tracks[0].duration,
                  volume: 0.72,
                  fadeIn: 1.2,
                  fadeOut: 2.0,
                },
              ],
            };
          });
        }
      })
      .catch(() => {
        // Leave audio bin gracefully empty if Web Audio is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const totalDuration = useMemo(() => getTimelineDuration(timeline), [timeline]);

  const commitHistory = useCallback(() => {
    setHistoryPast((prev) => [...prev.slice(-MAX_HISTORY + 1), structuredClone(timeline)]);
    setHistoryFuture([]);
  }, [timeline]);

  const handleUndo = useCallback(() => {
    setHistoryPast((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setHistoryFuture((f) => [structuredClone(timeline), ...f.slice(0, MAX_HISTORY - 1)]);
      setTimeline(previous);
      showToast("Undid last change");
      return prev.slice(0, -1);
    });
  }, [timeline, showToast]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[0];
      setHistoryPast((p) => [...p.slice(-MAX_HISTORY + 1), structuredClone(timeline)]);
      setTimeline(next);
      showToast("Redid change");
      return prev.slice(1);
    });
  }, [timeline, showToast]);

  // Sync HTMLAudioElement pool with active timeline audio clips during playback
  const syncAudioPlayback = useCallback(
    (time: number, playing: boolean) => {
      const pool = audioPlayersRef.current;
      const audioMap = new Map(audioAssets.map((a) => [a.id, a]));
      const trackMap = new Map(timeline.tracks.map((t) => [t.id, t]));
      const activeIds = new Set<string>();

      for (const clip of timeline.audioClips) {
        activeIds.add(clip.id);
        const asset = audioMap.get(clip.assetId);
        const track = trackMap.get(clip.trackId);
        if (!asset) continue;

        let el = pool.get(clip.id);
        if (!el) {
          el = new Audio(asset.url);
          el.preload = "auto";
          pool.set(clip.id, el);
        } else if (el.src !== asset.url && !el.src.endsWith(asset.url)) {
          el.src = asset.url;
        }

        const within = time >= clip.startTime && time < clip.startTime + clip.duration;
        const shouldPlay = playing && !isMuted && !track?.muted && within;

        if (shouldPlay) {
          const localT = time - clip.startTime;
          const targetAudioTime = Math.max(0, clip.trimStart + localT);
          let gain = clip.volume;
          if (clip.fadeIn > 0.01 && localT < clip.fadeIn) {
            gain *= localT / clip.fadeIn;
          }
          if (clip.fadeOut > 0.01 && localT > clip.duration - clip.fadeOut) {
            gain *= Math.max(0, (clip.duration - localT) / clip.fadeOut);
          }
          el.volume = Math.max(0, Math.min(1, gain));

          if (Math.abs(el.currentTime - targetAudioTime) > 0.25) {
            try {
              el.currentTime = targetAudioTime;
            } catch {
              // ignore unbuffered seek
            }
          }
          if (el.paused) {
            el.play().catch(() => {});
          }
        } else if (!el.paused) {
          el.pause();
        }
      }

      // Clean up removed clips
      for (const [id, el] of pool.entries()) {
        if (!activeIds.has(id)) {
          el.pause();
          pool.delete(id);
        }
      }
    },
    [audioAssets, timeline.audioClips, timeline.tracks, isMuted],
  );

  // Stop audio whenever playback pauses or leaves Editor tab
  useEffect(() => {
    if (!isPlaying || activeTab !== "editor") {
      audioPlayersRef.current.forEach((el) => el.pause());
    } else {
      syncAudioPlayback(currentTimeRef.current, true);
    }
  }, [isPlaying, activeTab, syncAudioPlayback]);

  // Smooth requestAnimationFrame timeline playback loop
  useEffect(() => {
    if (!isPlaying || activeTab !== "editor") return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      let nextTime = currentTimeRef.current + dt;

      if (nextTime >= totalDuration) {
        if (isLooping) {
          nextTime = 0;
        } else {
          nextTime = totalDuration;
          setCurrentTime(totalDuration);
          setIsPlaying(false);
          syncAudioPlayback(totalDuration, false);
          return;
        }
      }

      currentTimeRef.current = nextTime;
      setCurrentTime(nextTime);
      syncAudioPlayback(nextTime, true);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, isLooping, totalDuration, activeTab, syncAudioPlayback]);

  const handleSeek = useCallback(
    (time: number) => {
      const clamped = Math.max(0, Math.min(totalDuration + 6, time));
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      syncAudioPlayback(clamped, isPlaying);
    },
    [totalDuration, isPlaying, syncAudioPlayback],
  );

  // Timeline CRUD helpers
  const updateVideoClip = useCallback(
    (id: string, patch: Partial<TimelineVideoClip>, record = false) => {
      if (record) commitHistory();
      setTimeline((prev) => ({
        ...prev,
        videoClips: prev.videoClips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      }));
    },
    [commitHistory],
  );

  const updateTitleClip = useCallback(
    (id: string, patch: Partial<TimelineTitleClip>, record = false) => {
      if (record) commitHistory();
      setTimeline((prev) => ({
        ...prev,
        titleClips: prev.titleClips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      }));
    },
    [commitHistory],
  );

  const updateAudioClip = useCallback(
    (id: string, patch: Partial<TimelineAudioClip>, record = false) => {
      if (record) commitHistory();
      setTimeline((prev) => ({
        ...prev,
        audioClips: prev.audioClips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      }));
    },
    [commitHistory],
  );

  const addVideoAssetToTimeline = useCallback(
    (asset: VideoClipAsset, trackId: VideoTrackId = "V1", atTime?: number, linkedAudio?: AudioAsset) => {
      commitHistory();
      setTimeline((prev) => {
        const trackClips = prev.videoClips.filter((c) => c.trackId === trackId);
        const end = trackClips.reduce((acc, c) => Math.max(acc, c.startTime + c.duration), 0);
        const startAt = typeof atTime === "number" ? atTime : end;
        const clip: TimelineVideoClip = {
          id: createId("tlv"),
          assetId: asset.id,
          trackId,
          name: asset.title,
          startTime: startAt,
          duration: asset.duration,
          trimStart: 0,
          sourceDuration: asset.duration,
          speed: 1,
          opacity: trackId === "V2" ? 0.9 : 1,
          blendMode: "source-over",
          motion: asset.mediaKind === "video" ? "none" : "zoom-in",
          grade: { ...DEFAULT_COLOR_GRADE },
          transitionIn: {
            type: trackClips.length > 0 ? "crossfade" : "none",
            duration: 0.8,
          },
          scale: 1,
          offsetX: 0,
          offsetY: 0,
        };
        setSelection({ kind: "video", id: clip.id });

        const matchedAudio =
          linkedAudio ||
          (asset.linkedAudioAssetId
            ? audioAssets.find((a) => a.id === asset.linkedAudioAssetId)
            : undefined);

        const nextAudioClips = matchedAudio
          ? [
              ...prev.audioClips,
              {
                id: createId("tla"),
                assetId: matchedAudio.id,
                trackId: "A2" as AudioTrackId,
                name: matchedAudio.title,
                startTime: startAt,
                duration: Math.min(asset.duration, matchedAudio.duration),
                trimStart: 0,
                sourceDuration: matchedAudio.duration,
                volume: 1,
                fadeIn: 0.05,
                fadeOut: 0.1,
              },
            ]
          : prev.audioClips;

        return {
          ...prev,
          videoClips: [...prev.videoClips, clip],
          audioClips: nextAudioClips,
        };
      });
      showToast(`Added "${asset.title}" to ${trackId}`);
    },
    [commitHistory, showToast, audioAssets],
  );

  const addAudioAssetToTimeline = useCallback(
    (asset: AudioAsset, trackId: AudioTrackId = "A1", atTime?: number) => {
      commitHistory();
      const targetDur = Math.min(asset.duration, Math.max(6, totalDuration));
      const clip: TimelineAudioClip = {
        id: createId("tla"),
        assetId: asset.id,
        trackId,
        name: asset.title,
        startTime: typeof atTime === "number" ? atTime : 0,
        duration: targetDur,
        trimStart: 0,
        sourceDuration: asset.duration,
        volume: 0.72,
        fadeIn: 0.8,
        fadeOut: 1.5,
      };
      setTimeline((prev) => ({ ...prev, audioClips: [...prev.audioClips, clip] }));
      setSelection({ kind: "audio", id: clip.id });
      showToast(`Added "${asset.title}" to ${trackId}`);
    },
    [commitHistory, totalDuration, showToast],
  );

  const addTitleClipToTimeline = useCallback(
    (preset?: Partial<TimelineTitleClip>, atTime?: number) => {
      commitHistory();
      const clip: TimelineTitleClip = {
        id: createId("tlt"),
        trackId: "T1",
        text: preset?.text || "NEW TITLE",
        subtitle: preset?.subtitle ?? "Subtitle text",
        startTime: typeof atTime === "number" ? atTime : currentTimeRef.current,
        duration: preset?.duration || 3.2,
        position: preset?.position || "bottom",
        fontSize: preset?.fontSize || 38,
        color: preset?.color || "#F9FAFB",
        scrim: preset?.scrim ?? true,
        fadeIn: preset?.fadeIn ?? 0.5,
        fadeOut: preset?.fadeOut ?? 0.5,
      };
      setTimeline((prev) => ({ ...prev, titleClips: [...prev.titleClips, clip] }));
      setSelection({ kind: "title", id: clip.id });
      showToast("Added title overlay");
    },
    [commitHistory, showToast],
  );

  const handleApplyTransitionToClip = useCallback(
    (clipId: string, type: TransitionType) => {
      commitHistory();
      setTimeline((prev) => ({
        ...prev,
        videoClips: prev.videoClips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                transitionIn: {
                  type,
                  duration: Math.max(0.4, Math.min(c.duration * 0.5, c.transitionIn.duration || 0.8)),
                },
              }
            : c,
        ),
      }));
      setSelection({ kind: "transition", clipId });
      showToast(`Applied ${type.replace("-", " ")} transition`);
    },
    [commitHistory, showToast],
  );

  const handleApplyTransitionToSelected = useCallback(
    (type: TransitionType) => {
      if (selection?.kind === "video") {
        handleApplyTransitionToClip(selection.id, type);
      } else if (selection?.kind === "transition") {
        handleApplyTransitionToClip(selection.clipId, type);
      } else if (timeline.videoClips.length > 0) {
        handleApplyTransitionToClip(timeline.videoClips[timeline.videoClips.length - 1].id, type);
      }
    },
    [selection, timeline.videoClips, handleApplyTransitionToClip],
  );

  const handleSplitAtPlayhead = useCallback(() => {
    const t = currentTimeRef.current;
    // Split selected video/audio/title clip if playhead sits inside it, otherwise first video clip under playhead
    let targetVideo =
      selection?.kind === "video"
        ? timeline.videoClips.find((c) => c.id === selection.id && t > c.startTime + 0.25 && t < c.startTime + c.duration - 0.25)
        : undefined;
    if (!targetVideo) {
      targetVideo = timeline.videoClips.find(
        (c) => t > c.startTime + 0.25 && t < c.startTime + c.duration - 0.25,
      );
    }
    if (targetVideo) {
      commitHistory();
      const leftDur = Number((t - targetVideo.startTime).toFixed(3));
      const rightDur = Number((targetVideo.duration - leftDur).toFixed(3));
      const rightClip: TimelineVideoClip = {
        ...targetVideo,
        id: createId("tlv"),
        startTime: Number(t.toFixed(3)),
        duration: rightDur,
        trimStart: Number((targetVideo.trimStart + leftDur * targetVideo.speed).toFixed(3)),
        transitionIn: { type: "none", duration: 0.6 },
      };
      setTimeline((prev) => ({
        ...prev,
        videoClips: prev.videoClips
          .map((c) => (c.id === targetVideo!.id ? { ...c, duration: leftDur } : c))
          .concat(rightClip),
      }));
      setSelection({ kind: "video", id: rightClip.id });
      showToast("Split video clip at playhead");
      return;
    }

    if (selection?.kind === "audio") {
      const targetAudio = timeline.audioClips.find(
        (c) => c.id === selection.id && t > c.startTime + 0.25 && t < c.startTime + c.duration - 0.25,
      );
      if (targetAudio) {
        commitHistory();
        const leftDur = Number((t - targetAudio.startTime).toFixed(3));
        const rightDur = Number((targetAudio.duration - leftDur).toFixed(3));
        const rightClip: TimelineAudioClip = {
          ...targetAudio,
          id: createId("tla"),
          startTime: Number(t.toFixed(3)),
          duration: rightDur,
          trimStart: Number((targetAudio.trimStart + leftDur).toFixed(3)),
          fadeIn: 0.1,
        };
        setTimeline((prev) => ({
          ...prev,
          audioClips: prev.audioClips
            .map((c) => (c.id === targetAudio.id ? { ...c, duration: leftDur, fadeOut: 0.1 } : c))
            .concat(rightClip),
        }));
        setSelection({ kind: "audio", id: rightClip.id });
        showToast("Split audio clip at playhead");
        return;
      }
    }

    showToast("Move the playhead inside a clip to split it");
  }, [selection, timeline, commitHistory, showToast]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selection || selection.kind === "transition") return;
    commitHistory();
    if (selection.kind === "video") {
      const orig = timeline.videoClips.find((c) => c.id === selection.id);
      if (!orig) return;
      const copy: TimelineVideoClip = {
        ...orig,
        id: createId("tlv"),
        startTime: Number((orig.startTime + orig.duration).toFixed(3)),
      };
      setTimeline((prev) => ({ ...prev, videoClips: [...prev.videoClips, copy] }));
      setSelection({ kind: "video", id: copy.id });
      showToast("Duplicated video clip");
    } else if (selection.kind === "title") {
      const orig = timeline.titleClips.find((c) => c.id === selection.id);
      if (!orig) return;
      const copy: TimelineTitleClip = {
        ...orig,
        id: createId("tlt"),
        startTime: Number((orig.startTime + orig.duration + 0.2).toFixed(3)),
      };
      setTimeline((prev) => ({ ...prev, titleClips: [...prev.titleClips, copy] }));
      setSelection({ kind: "title", id: copy.id });
      showToast("Duplicated title");
    } else if (selection.kind === "audio") {
      const orig = timeline.audioClips.find((c) => c.id === selection.id);
      if (!orig) return;
      const copy: TimelineAudioClip = {
        ...orig,
        id: createId("tla"),
        startTime: Number((orig.startTime + orig.duration).toFixed(3)),
      };
      setTimeline((prev) => ({ ...prev, audioClips: [...prev.audioClips, copy] }));
      setSelection({ kind: "audio", id: copy.id });
      showToast("Duplicated audio track");
    }
  }, [selection, timeline, commitHistory, showToast]);

  const handleDeleteSelected = useCallback(() => {
    if (!selection || selection.kind === "transition") return;
    commitHistory();
    if (selection.kind === "video") {
      setTimeline((prev) => ({
        ...prev,
        videoClips: prev.videoClips.filter((c) => c.id !== selection.id),
      }));
    } else if (selection.kind === "title") {
      setTimeline((prev) => ({
        ...prev,
        titleClips: prev.titleClips.filter((c) => c.id !== selection.id),
      }));
    } else if (selection.kind === "audio") {
      setTimeline((prev) => ({
        ...prev,
        audioClips: prev.audioClips.filter((c) => c.id !== selection.id),
      }));
    }
    setSelection(null);
    showToast("Removed from timeline");
  }, [selection, commitHistory, showToast]);

  // Global keyboard shortcuts for Editor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTab !== "editor" || exportOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "Space") {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (e.key.toLowerCase() === "s" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key.toLowerCase() === "d" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        handleDuplicateSelected();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        handleDeleteSelected();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleSeek(Math.max(0, currentTimeRef.current - 1 / settings.exportFps));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleSeek(currentTimeRef.current + 1 / settings.exportFps);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeTab,
    exportOpen,
    handleUndo,
    handleRedo,
    handleSplitAtPlayhead,
    handleDuplicateSelected,
    handleDeleteSelected,
    handleSeek,
    settings.exportFps,
  ]);

  const handleToggleTrackFlag = (
    trackId: "T1" | "V2" | "V1" | "A1" | "A2",
    flag: "muted" | "hidden" | "locked",
  ) => {
    setTimeline((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id === trackId ? { ...t, [flag]: !t[flag] } : t,
      ),
    }));
  };

  const handleDropMediaOnTrack = (
    trackId: "T1" | "V2" | "V1" | "A1" | "A2",
    time: number,
    payload: {
      kind: "video" | "audio" | "title" | "transition";
      assetId?: string;
      preset?: Partial<TimelineTitleClip>;
      transitionType?: TransitionType;
    },
  ) => {
    if (payload.kind === "video" && payload.assetId) {
      const asset = assets.find((a) => a.id === payload.assetId);
      if (!asset) return;
      const targetTrack: VideoTrackId = trackId === "V2" ? "V2" : "V1";
      addVideoAssetToTimeline(asset, targetTrack, time);
    } else if (payload.kind === "audio" && payload.assetId) {
      const asset = audioAssets.find((a) => a.id === payload.assetId);
      if (!asset) return;
      const targetTrack: AudioTrackId = trackId === "A2" ? "A2" : "A1";
      addAudioAssetToTimeline(asset, targetTrack, time);
    } else if (payload.kind === "title") {
      addTitleClipToTimeline(payload.preset, time);
    } else if (payload.kind === "transition" && payload.transitionType) {
      // Find nearest video clip start near drop time
      const candidates = timeline.videoClips.filter((c) => c.trackId === trackId);
      const nearest = candidates.sort(
        (a, b) => Math.abs(a.startTime - time) - Math.abs(b.startTime - time),
      )[0];
      if (nearest) {
        handleApplyTransitionToClip(nearest.id, payload.transitionType);
      }
    }
  };

  const handleClipCreated = (clip: VideoClipAsset, addToTimeline: boolean) => {
    setAssets((prev) => {
      const exists = prev.some((c) => c.id === clip.id);
      return exists ? prev.map((c) => (c.id === clip.id ? clip : c)) : [clip, ...prev];
    });
    if (addToTimeline) {
      addVideoAssetToTimeline(clip, "V1");
    } else {
      showToast(`Saved "${clip.title}" to Library`);
    }
  };

  const handleUpdateAsset = (updated: VideoClipAsset) => {
    setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
  };

  const handleDeleteAsset = (clipId: string) => {
    const target = assets.find((a) => a.id === clipId);
    if (target?.videoUrl) {
      URL.revokeObjectURL(target.videoUrl);
    }
    const linkedAudioId = target?.linkedAudioAssetId;
    setAssets((prev) => prev.filter((a) => a.id !== clipId));
    if (linkedAudioId) {
      setAudioAssets((prev) => prev.filter((a) => a.id !== linkedAudioId));
    }
    setTimeline((prev) => ({
      ...prev,
      videoClips: prev.videoClips.filter((c) => c.assetId !== clipId),
      audioClips: linkedAudioId
        ? prev.audioClips.filter((c) => c.assetId !== linkedAudioId)
        : prev.audioClips,
    }));
    showToast("Deleted clip from library");
  };

  const handleVideoImported = (
    clip: VideoClipAsset,
    extractedAudio?: AudioAsset,
    addToTimeline = false,
    targetTrack: VideoTrackId = "V1",
    atTime?: number,
  ) => {
    setAssets((prev) => [clip, ...prev]);
    if (extractedAudio) {
      setAudioAssets((prev) => [extractedAudio, ...prev]);
    }
    if (addToTimeline) {
      addVideoAssetToTimeline(clip, targetTrack, atTime, extractedAudio);
    } else {
      showToast(
        extractedAudio
          ? `Imported "${clip.title}" with audio track`
          : `Imported "${clip.title}"`,
      );
    }
  };

  const handleDropExternalVideoFile = async (trackId: VideoTrackId, time: number, file: File) => {
    showToast(`Importing "${file.name}"...`);
    try {
      const { clip, audioAsset } = await importVideoFileToAsset(file);
      handleVideoImported(clip, audioAsset, true, trackId, time);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not import video file.");
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0B0C0E] text-[#F3F4F6]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setIsPlaying(false);
          setActiveTab(tab);
        }}
        onOpenExport={() => {
          setIsPlaying(false);
          setExportOpen(true);
        }}
      />

      {activeTab === "generate" && (
        <GeneratorStudio
          onClipCreated={handleClipCreated}
          onOpenEditor={() => setActiveTab("editor")}
        />
      )}

      {activeTab === "photo" && (
        <PhotoStudio
          photos={photos}
          onPhotoGenerated={(photo) => {
            setPhotos((prev) => [photo, ...prev]);
            showToast(`Generated "${photo.title}"`);
          }}
          onSendPhotoToEditor={handleClipCreated}
          onOpenEditor={() => setActiveTab("editor")}
        />
      )}

      {activeTab === "library" && (
        <LibraryView
          clips={assets}
          onAddToTimeline={(clip) => {
            addVideoAssetToTimeline(clip, "V1");
            setActiveTab("editor");
          }}
          onDeleteClip={handleDeleteAsset}
          onUploadClip={(clip, audioAsset) => handleVideoImported(clip, audioAsset, false)}
          onOpenGenerator={() => setActiveTab("generate")}
        />
      )}

      {activeTab === "editor" && (
        <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 flex min-h-0 overflow-hidden">
            <MediaBin
              width={panelSizes.leftWidth}
              clips={assets}
              audioAssets={audioAssets}
              onAddVideoClipToTimeline={(asset) => addVideoAssetToTimeline(asset, "V1")}
              onAddAudioClipToTimeline={(audio) => addAudioAssetToTimeline(audio, "A1")}
              onAddTitleClipToTimeline={(preset) => addTitleClipToTimeline(preset)}
              onApplyTransitionToSelected={handleApplyTransitionToSelected}
              onUploadVideoClip={(clip, audioAsset, addToTimeline) =>
                handleVideoImported(clip, audioAsset, addToTimeline)
              }
              onUploadAudioAsset={(audio) => {
                setAudioAssets((prev) => [audio, ...prev]);
                showToast(`Uploaded audio "${audio.title}"`);
              }}
            />

            <ResizeHandle
              orientation="vertical"
              ariaLabel="Resize media panel"
              value={panelSizes.leftWidth}
              min={200}
              max={500}
              direction={1}
              onResize={(leftWidth) => setPanelSizes((p) => ({ ...p, leftWidth }))}
              onReset={() => setPanelSizes((p) => ({ ...p, leftWidth: DEFAULT_PANEL_SIZES.leftWidth }))}
            />

            <ProgramMonitor
              timeline={timeline}
              assets={assets}
              settings={settings}
              currentTime={currentTime}
              totalDuration={totalDuration}
              isPlaying={isPlaying}
              isLooping={isLooping}
              isMuted={isMuted}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onSeek={handleSeek}
              onToggleLoop={() => setIsLooping((l) => !l)}
              onToggleMute={() => setIsMuted((m) => !m)}
              canvasRef={monitorCanvasRef}
            />

            <ResizeHandle
              orientation="vertical"
              ariaLabel="Resize inspector panel"
              value={panelSizes.rightWidth}
              min={230}
              max={520}
              direction={-1}
              onResize={(rightWidth) => setPanelSizes((p) => ({ ...p, rightWidth }))}
              onReset={() => setPanelSizes((p) => ({ ...p, rightWidth: DEFAULT_PANEL_SIZES.rightWidth }))}
            />

            <Inspector
              width={panelSizes.rightWidth}
              timeline={timeline}
              assets={assets}
              settings={settings}
              selection={selection}
              onUpdateSettings={(patch) => setSettings((s) => ({ ...s, ...patch }))}
              onUpdateVideoClip={updateVideoClip}
              onUpdateTitleClip={updateTitleClip}
              onUpdateAudioClip={updateAudioClip}
              onUpdateAsset={handleUpdateAsset}
              onSelect={setSelection}
            />
          </div>

          <ResizeHandle
            orientation="horizontal"
            ariaLabel="Resize timeline panel"
            value={panelSizes.timelineHeight}
            min={170}
            max={540}
            direction={-1}
            onResize={(timelineHeight) => setPanelSizes((p) => ({ ...p, timelineHeight }))}
            onReset={() => setPanelSizes((p) => ({ ...p, timelineHeight: DEFAULT_PANEL_SIZES.timelineHeight }))}
          />

          <Timeline
            height={panelSizes.timelineHeight}
            timeline={timeline}
            assets={assets}
            audioAssets={audioAssets}
            currentTime={currentTime}
            totalDuration={totalDuration}
            selection={selection}
            canUndo={historyPast.length > 0}
            canRedo={historyFuture.length > 0}
            onSelect={setSelection}
            onSeek={handleSeek}
            onSplitAtPlayhead={handleSplitAtPlayhead}
            onDuplicateSelected={handleDuplicateSelected}
            onDeleteSelected={handleDeleteSelected}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onAddTitleAtPlayhead={() => addTitleClipToTimeline()}
            onToggleTrackFlag={handleToggleTrackFlag}
            onUpdateVideoClip={updateVideoClip}
            onUpdateTitleClip={updateTitleClip}
            onUpdateAudioClip={updateAudioClip}
            onDropMediaOnTrack={handleDropMediaOnTrack}
            onApplyTransitionToClip={handleApplyTransitionToClip}
            onDropExternalVideoFile={handleDropExternalVideoFile}
            onCommitHistory={commitHistory}
          />
        </main>
      )}

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        timeline={timeline}
        assets={assets}
        audioAssets={audioAssets}
        settings={settings}
        monitorCanvasRef={monitorCanvasRef}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-3.5 py-2 rounded-md bg-[#1C1F26] border border-white/[0.14] text-xs font-medium text-[#F9FAFB] shadow-xl pointer-events-none"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
