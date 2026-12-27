import type { AudioAsset } from "../types";
import { createId } from "../types";

function encodeWav(audioBuffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export function extractWaveformPeaks(buffer: AudioBuffer, bars = 140): number[] {
  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / bars));
  const peaks: number[] = [];
  let maxPeak = 0.01;

  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j += 4) {
      const val = Math.abs(channel[j]);
      if (val > peak) peak = val;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

function schedulePadChord(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  freqs: number[],
  startTime: number,
  duration: number,
  gainLevel: number,
  type: OscillatorType = "triangle",
) {
  const chordGain = ctx.createGain();
  chordGain.gain.setValueAtTime(0.0001, startTime);
  chordGain.gain.linearRampToValueAtTime(gainLevel, startTime + Math.min(1.2, duration * 0.3));
  chordGain.gain.setValueAtTime(gainLevel * 0.85, startTime + duration * 0.7);
  chordGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(920, startTime);
  filter.frequency.linearRampToValueAtTime(1450, startTime + duration * 0.5);
  filter.frequency.linearRampToValueAtTime(680, startTime + duration);

  chordGain.connect(filter);
  filter.connect(dest);

  for (const f of freqs) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f, startTime);
    osc.detune.setValueAtTime((Math.random() - 0.5) * 6, startTime);
    osc.connect(chordGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.05);
  }
}

function schedulePluck(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  freq: number,
  startTime: number,
  duration: number,
  gainLevel: number,
  wave: OscillatorType = "sine",
) {
  const osc = ctx.createOscillator();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(gainLevel, startTime + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.04);
}

function createNoiseBuffer(ctx: OfflineAudioContext, duration: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    // gentle pink-ish smoothing
    last = (last + 0.04 * white) / 1.04;
    data[i] = last * 3.0;
  }
  return buffer;
}

async function synthTrack(
  preset: "amber" | "rain" | "kinetic" | "lanterns",
): Promise<AudioAsset> {
  const duration = 20;
  const sampleRate = 22050;
  const ctx = new OfflineAudioContext(2, sampleRate * duration, sampleRate);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.85, 0);
  master.connect(ctx.destination);

  if (preset === "amber") {
    // Warm evolving ambient pad chords + soft sub pulse (92 BPM)
    const chords = [
      [146.83, 220.0, 261.63, 329.63], // Dm7
      [130.81, 196.0, 246.94, 329.63], // Cmaj7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [146.83, 220.0, 293.66, 349.23], // Dm
    ];
    chords.forEach((chord, idx) => {
      schedulePadChord(ctx, master, chord, idx * 5, 5.4, 0.11, "triangle");
      schedulePadChord(ctx, master, [chord[0] / 2], idx * 5, 5.3, 0.14, "sine");
    });
    const sparkle = [587.33, 523.25, 440, 392, 523.25, 659.25];
    for (let t = 0.6; t < duration - 1; t += 1.65) {
      const note = sparkle[Math.floor(t / 1.65) % sparkle.length];
      schedulePluck(ctx, master, note, t, 1.5, 0.045, "sine");
    }

    const buffer = await ctx.startRendering();
    const blob = encodeWav(buffer);
    return {
      id: "audio_amber_horizon",
      title: "Amber Horizon",
      subtitle: "Warm evolving pad & soft pulse",
      source: "synth",
      duration,
      bpm: 92,
      url: URL.createObjectURL(blob),
      peaks: extractWaveformPeaks(buffer),
    };
  }

  if (preset === "rain") {
    // Soft rain hiss + sparse felt-piano notes
    const noise = ctx.createBufferSource();
    noise.buffer = createNoiseBuffer(ctx, duration);
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = "bandpass";
    rainFilter.frequency.setValueAtTime(1100, 0);
    rainFilter.Q.setValueAtTime(0.6, 0);
    const rainGain = ctx.createGain();
    rainGain.gain.setValueAtTime(0.08, 0);
    rainGain.gain.linearRampToValueAtTime(0.11, 8);
    rainGain.gain.linearRampToValueAtTime(0.06, duration);
    noise.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(master);
    noise.start(0);

    const melody = [
      { t: 0.4, f: 261.63 },
      { t: 1.9, f: 311.13 },
      { t: 3.1, f: 392.0 },
      { t: 5.0, f: 349.23 },
      { t: 6.7, f: 293.66 },
      { t: 8.6, f: 233.08 },
      { t: 10.2, f: 261.63 },
      { t: 12.1, f: 392.0 },
      { t: 14.0, f: 466.16 },
      { t: 15.8, f: 392.0 },
      { t: 17.5, f: 311.13 },
    ];
    for (const n of melody) {
      schedulePluck(ctx, master, n.f, n.t, 2.8, 0.14, "sine");
      schedulePluck(ctx, master, n.f * 0.5, n.t, 3.2, 0.09, "triangle");
    }

    const buffer = await ctx.startRendering();
    const blob = encodeWav(buffer);
    return {
      id: "audio_night_rain",
      title: "Night Rain & Keys",
      subtitle: "Filtered rainfall & sparse piano",
      source: "synth",
      duration,
      bpm: 72,
      url: URL.createObjectURL(blob),
      peaks: extractWaveformPeaks(buffer),
    };
  }

  if (preset === "kinetic") {
    // Rhythmic minimalist arpeggio & muted kick pulse (120 BPM)
    const beat = 0.5;
    const arp = [220, 261.63, 329.63, 392, 440, 329.63, 293.66, 261.63];
    for (let i = 0; i < Math.floor(duration / beat); i++) {
      const t = i * beat;
      // Soft kick
      const kick = ctx.createOscillator();
      kick.type = "sine";
      kick.frequency.setValueAtTime(125, t);
      kick.frequency.exponentialRampToValueAtTime(42, t + 0.14);
      const kg = ctx.createGain();
      kg.gain.setValueAtTime(0.24, t);
      kg.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      kick.connect(kg);
      kg.connect(master);
      kick.start(t);
      kick.stop(t + 0.24);

      // Arpeggio 8th notes
      schedulePluck(ctx, master, arp[(i * 2) % arp.length], t, 0.28, 0.075, "triangle");
      schedulePluck(ctx, master, arp[(i * 2 + 1) % arp.length], t + beat / 2, 0.22, 0.055, "sine");
    }
    const buffer = await ctx.startRendering();
    const blob = encodeWav(buffer);
    return {
      id: "audio_kinetic_cut",
      title: "Kinetic Cut",
      subtitle: "Minimalist pulse & synth arpeggio",
      source: "synth",
      duration,
      bpm: 120,
      url: URL.createObjectURL(blob),
      peaks: extractWaveformPeaks(buffer),
    };
  }

  // Paper Lanterns: pentatonic plucked strings + airy drone
  schedulePadChord(ctx, master, [130.81, 196.0], 0, duration, 0.08, "sine");
  const penta = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33];
  for (let i = 0; i < 24; i++) {
    const t = 0.25 + i * 0.8 + (i % 3 === 0 ? 0.15 : 0);
    if (t >= duration - 0.5) break;
    const f = penta[(i * 5 + 2) % penta.length];
    schedulePluck(ctx, master, f, t, 1.9, 0.095, "triangle");
  }
  const buffer = await ctx.startRendering();
  const blob = encodeWav(buffer);
  return {
    id: "audio_paper_lanterns",
    title: "Paper Lanterns",
    subtitle: "Pentatonic strings & airy drone",
    source: "synth",
    duration,
    bpm: 80,
    url: URL.createObjectURL(blob),
    peaks: extractWaveformPeaks(buffer),
  };
}

let cachedBuiltInTracks: Promise<AudioAsset[]> | null = null;

export function getBuiltInAudioTracks(): Promise<AudioAsset[]> {
  if (!cachedBuiltInTracks) {
    cachedBuiltInTracks = Promise.all([
      synthTrack("amber"),
      synthTrack("rain"),
      synthTrack("kinetic"),
      synthTrack("lanterns"),
    ]);
  }
  return cachedBuiltInTracks;
}

export async function decodeAudioFileToAsset(file: File): Promise<AudioAsset> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const peaks = extractWaveformPeaks(decoded, 160);
    const url = URL.createObjectURL(file);
    return {
      id: createId("audio_up"),
      title: file.name.replace(/\.[^/.]+$/, ""),
      subtitle: "Uploaded audio track",
      source: "uploaded",
      duration: Number(decoded.duration.toFixed(2)),
      url,
      peaks,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}
