// The one door out of the app for a sound. WAV today; the JS snippet and the raw JSON join
// it here rather than beside it, so usage gating has a single place to live.

import { isReversiblePatch } from "../invert";
import { bakeVolume } from "../loudness";
import { renderToBuffer } from "../offline";
import type { Patch } from "../patch";
import { toSnippet, toSoundJs } from "./snippet";
import { encodeWav, reverseSamples, trimAndFade } from "./wav";

export { PLAYER_JS, parseSound, toSnippet, toSoundJs, type ParsedSound } from "./snippet";

export interface WavOptions {
  /** The play-time loudness multiplier (loudness.ts). Baked in so the file is the sound that was heard. */
  volume?: number;
  sampleRate?: number;
}

// A noise layer draws fresh grains every render, so an exported file is the same recipe but
// not the same sample stream as the click that played it.
export async function patchToWav(patch: Patch, opts: WavOptions = {}): Promise<Blob> {
  const rate = opts.sampleRate ?? 44100;
  const buffer = await renderToBuffer(bakeVolume(patch, opts.volume ?? 1), rate);
  const samples = trimAndFade(buffer.getChannelData(0).slice(), buffer.sampleRate);
  return new Blob([encodeWav(samples, buffer.sampleRate)], { type: "audio/wav" });
}

export function wavFilename(name: string | undefined): string {
  const slug = (name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "sound"}.wav`;
}

// Trigger the browser download for an already-encoded WAV blob. The revoke is deferred:
// revoking in the same tick cancels the download in some browsers.
export async function downloadWavBlob(blob: Blob, filename: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadPatchWav(
  patch: Patch,
  name: string | undefined,
  opts: WavOptions = {},
): Promise<void> {
  const blob = await patchToWav(patch, opts);
  await downloadWavBlob(blob, wavFilename(name));
}

export interface WavPair {
  forward: Blob;
  reverse: Blob;
}

// Build a transition's send/return pair from ONE volume-baked render. The forward file is
// exactly the usual patchToWav path (render -> trim/fade -> 16-bit PCM); the reverse file
// is that same rendered stream sample-reversed and then put through the SAME trim/fade and
// 16-bit encoding. Sharing the render is what makes the pair truly paired: both files carry
// the identical bakeVolume multiplier (peak/RMS match by construction) and the forward's
// last sound is the reverse's first, peak for peak at the mirrored position. Layers,
// envelopes and effects (delay/reverb tails included) all come along for the reversal.
//
// A recipe with no usable timeline (empty layers, no source, NaN timing) cannot be reversed:
// the reverse side falls back to the ordinary export of the ORIGINAL patch instead of a
// silent/empty placeholder. The input patch is never mutated and the forward samples are
// untouched by the reversal.
export async function patchTransitionPairToWavs(
  patch: Patch,
  opts: WavOptions = {},
): Promise<WavPair> {
  if (!isReversiblePatch(patch)) {
    const forward = await patchToWav(patch, opts);
    return { forward, reverse: forward };
  }

  const rate = opts.sampleRate ?? 44100;
  const buffer = await renderToBuffer(bakeVolume(patch, opts.volume ?? 1), rate);
  const sampleRate = buffer.sampleRate;
  const channel = buffer.getChannelData(0);

  const forwardSamples = trimAndFade(channel.slice(), sampleRate);
  const reverseSamplesOut = trimAndFade(reverseSamples(channel.slice()), sampleRate);

  return {
    forward: new Blob([encodeWav(forwardSamples, sampleRate)], { type: "audio/wav" }),
    reverse: new Blob([encodeWav(reverseSamplesOut, sampleRate)], { type: "audio/wav" }),
  };
}

export interface ExportableSound {
  patch: Patch;
  name?: string;
  category?: string | null;
  volume?: number;
}

// A transition is a PAIR: the send and the return are the same asset, and an interface that
// only got the send would have to invent the way back. Every surface exports through here so
// they cannot disagree about that.
export async function downloadSoundWav(sound: ExportableSound): Promise<void> {
  const opts: WavOptions = { volume: sound.volume };
  if (sound.category !== "transition") {
    await downloadPatchWav(sound.patch, sound.name, opts);
    return;
  }
  const pair = await patchTransitionPairToWavs(sound.patch, opts);
  await downloadWavBlob(pair.forward, wavFilename(sound.name));
  await downloadWavBlob(pair.reverse, wavFilename(`${sound.name ?? "sound"} reverse`));
}

// The copy button gives the SOUND. The player is a separate, one-time copy.
export function soundToSnippet(sound: ExportableSound): string {
  return toSoundJs(sound.patch, { volume: sound.volume, name: sound.name });
}

export function soundToStandaloneSnippet(sound: ExportableSound): string {
  return toSnippet(sound.patch, { volume: sound.volume, name: sound.name });
}
