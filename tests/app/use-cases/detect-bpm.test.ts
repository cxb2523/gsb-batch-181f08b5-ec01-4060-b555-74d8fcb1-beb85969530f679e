import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  abandonBpmDetection,
  abandonBpmDetectionForTrackNumber,
  clearBpmRequestState,
  detectBpmForAllTracks,
  detectBpmForTrack,
} from "@/app/use-cases/detect-bpm";
import { BPM_FETCH_ACTION } from "@/domain/bpm-audio-messages";
import { CORE_ACTIONS, coreActions } from "@/domain/ports/app-core";
import { FakeAppCore } from "../../fakes/FakeAppCore";

// Hoisted so the same vi.fn() references are available inside vi.mock factories
const mockSendMessage = vi.hoisted(() => vi.fn());
const mockAnalyze = vi.hoisted(() => vi.fn());

vi.mock("web-audio-beat-detector", () => ({ analyze: mockAnalyze }));
vi.mock("@/shared/browser", () => ({
  inferBrowserApi: () => ({ runtime: { sendMessage: mockSendMessage } }),
}));
vi.mock("@/shared/i18n", () => ({ getString: (k: string) => k }));
vi.mock("@/shared/logger", () => ({ logger: vi.fn(), CPL: { INFO: "INFO", WARN: "WARN" } }));

const TRACK_URL = "/track/my-track";
const AUDIO_URL = "https://t4.bcbits.com/stream/audio.mp3";
const FAKE_DATA = [1, 2, 3, 4];

let fakeAppCore = new FakeAppCore();
let fakeTrackAudio = makeFakeTrackAudio();

vi.mock("@/app/stores/AppCoreImpl", () => ({ getAppCoreInstance: () => fakeAppCore }));
vi.mock("@/app/stores/adapters", () => ({ getTrackAudioInstance: () => fakeTrackAudio }));

function makeFakeTrackAudio() {
  return {
    getTrackAudioInfos: vi.fn(() => [] as { trackNumber: number; trackUrl: string; audioStreamUrl: string }[]),
    getCachedBpm: vi.fn(async (_url: string) => null as number | null),
    getCachedBpms: vi.fn(async (_urls: string[]) => new Map<string, number>()),
    setCachedBpm: vi.fn(async (_url: string, _bpm: number) => {}),
  };
}

let fakeDecodeAudioData = vi.fn();
let fakeAudioContextClose = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  fakeAppCore = new FakeAppCore();
  fakeTrackAudio = makeFakeTrackAudio();
  clearBpmRequestState();

  mockSendMessage.mockResolvedValue({ ok: true, data: FAKE_DATA });
  mockAnalyze.mockResolvedValue(128);

  fakeDecodeAudioData = vi.fn().mockResolvedValue({} as AudioBuffer);
  fakeAudioContextClose = vi.fn().mockResolvedValue(undefined);
  // Must use a class/function (not arrow) so it works as a constructor with `new`
  vi.stubGlobal(
    "AudioContext",
    class {
      decodeAudioData = fakeDecodeAudioData;
      close = fakeAudioContextClose;
    } as unknown as typeof AudioContext
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("detectBpmForTrack", () => {
  it("dispatches LOADING then SUCCESS in order", async () => {
    const spy = vi.spyOn(fakeAppCore, "dispatch");
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(spy.mock.calls[0][0]).toMatchObject({ type: CORE_ACTIONS.SET_TRACK_BPM_LOADING, payload: TRACK_URL });
    expect(spy.mock.calls[1][0]).toMatchObject({ type: CORE_ACTIONS.SET_TRACK_BPM_SUCCESS });
  });

  it("stores the detected BPM in app state", async () => {
    mockAnalyze.mockResolvedValue(130.5);
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: 130.5, loading: false, error: false });
  });

  it("persists the detected BPM to cache", async () => {
    mockAnalyze.mockResolvedValue(130.5);
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(fakeTrackAudio.setCachedBpm).toHaveBeenCalledWith(TRACK_URL, 130.5);
  });

  it("sends BPM_FETCH_AUDIO to the background with the correct URL", async () => {
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(mockSendMessage).toHaveBeenCalledWith({ action: BPM_FETCH_ACTION, url: AUDIO_URL });
  });

  it("dispatches ERROR when background returns ok:false", async () => {
    mockSendMessage.mockResolvedValue({ ok: false, error: "HTTP 403" });
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: null, loading: false, error: true });
    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
  });

  it("dispatches ERROR when background returns ok:false without an error message", async () => {
    mockSendMessage.mockResolvedValue({ ok: false });
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: null, loading: false, error: true });
    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
  });

  it("dispatches ERROR when sendMessage rejects", async () => {
    mockSendMessage.mockRejectedValue(new Error("Could not establish connection"));
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: null, loading: false, error: true });
  });

  it("dispatches ERROR when decodeAudioData fails", async () => {
    fakeDecodeAudioData.mockRejectedValue(new Error("Decode error"));
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: null, loading: false, error: true });
    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
  });

  it("dispatches ERROR when beat-detector analysis throws", async () => {
    mockAnalyze.mockRejectedValue(new Error("Analysis failed"));
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: null, loading: false, error: true });
  });

  it("always closes AudioContext even when analysis fails", async () => {
    mockAnalyze.mockRejectedValue(new Error("Oops"));
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(fakeAudioContextClose).toHaveBeenCalledOnce();
  });
});

describe("track-switch isolation", () => {
  const TRACK_ONE = "/track/one";
  const TRACK_TWO = "/track/two";

  const setupTwoTracks = (currentTrackNumber: string): void => {
    fakeAppCore = new FakeAppCore({ trackNumber: currentTrackNumber });
    fakeTrackAudio.getTrackAudioInfos.mockReturnValue([
      { trackNumber: 1, trackUrl: TRACK_ONE, audioStreamUrl: "https://audio-one.mp3" },
      { trackNumber: 2, trackUrl: TRACK_TWO, audioStreamUrl: "https://audio-two.mp3" },
    ]);
  };

  it("discards a detection result when the player switched tracks mid-detection", async () => {
    setupTwoTracks("1/2");

    let resolveAnalysis!: (bpm: number) => void;
    mockAnalyze.mockReturnValue(new Promise((r) => (resolveAnalysis = r)));

    const detection = detectBpmForTrack(TRACK_ONE, "https://audio-one.mp3");

    // User switches to track 2 while track 1 is still being analyzed.
    fakeAppCore.dispatch(coreActions.setTrackNumber("2/2"));
    abandonBpmDetectionForTrackNumber("1/2");

    resolveAnalysis(128);
    await detection;

    // Track 1's late success must not land: no value, no persistent cache write.
    expect(fakeAppCore.getState().trackBpms[TRACK_ONE]).toEqual({ bpm: null, loading: false, error: true });
    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
  });

  it("discards a stale failure when the player switched tracks mid-detection", async () => {
    setupTwoTracks("1/2");

    let rejectAnalysis!: (error: Error) => void;
    mockAnalyze.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectAnalysis = reject;
      })
    );

    const detection = detectBpmForTrack(TRACK_ONE, "https://audio-one.mp3");
    fakeAppCore.dispatch(coreActions.setTrackNumber("2/2"));
    abandonBpmDetectionForTrackNumber("1/2");

    rejectAnalysis(new Error("Analysis failed"));
    await detection;

    // The old request is resolved out of "detecting" but its error is not re-applied on top
    // of anything the new track may have set.
    expect(fakeAppCore.getState().trackBpms[TRACK_TWO]).toBeUndefined();
    expect(fakeAppCore.getState().trackBpms[TRACK_ONE]?.loading).toBe(false);
    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
  });

  it("does not leave the new track stuck detecting after the old result lands", async () => {
    setupTwoTracks("1/2");

    let resolveAnalysis!: (bpm: number) => void;
    mockAnalyze.mockReturnValue(new Promise((r) => (resolveAnalysis = r)));

    detectBpmForTrack(TRACK_ONE, "https://audio-one.mp3");
    fakeAppCore.dispatch(coreActions.setTrackNumber("2/2"));
    abandonBpmDetectionForTrackNumber("1/2");

    // New track starts its own detection (loading on track 2).
    detectBpmForTrack(TRACK_TWO, "https://audio-two.mp3");

    // Old track 1 analysis resolves: it must not flip track 2 to success/error.
    resolveAnalysis(128);
    await Promise.resolve();
    await Promise.resolve();

    expect(fakeAppCore.getState().trackBpms[TRACK_TWO]).toEqual({ bpm: null, loading: true, error: false });
    expect(fakeAppCore.getState().trackBpms[TRACK_ONE]?.loading).toBe(false);
  });

  it("reuses the cached store value instead of refetching when triggered again", async () => {
    await detectBpmForTrack(TRACK_URL, AUDIO_URL);
    mockSendMessage.mockClear();
    fakeTrackAudio.setCachedBpm.mockClear();

    await detectBpmForTrack(TRACK_URL, AUDIO_URL);

    expect(mockSendMessage).not.toHaveBeenCalled();
    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
  });

  it("reuses one in-flight detection when the same track is triggered twice", async () => {
    let resolveFetch!: (value: { ok: boolean; data: number[] }) => void;
    mockSendMessage.mockReturnValue(new Promise((r) => (resolveFetch = r)));

    const first = detectBpmForTrack(TRACK_URL, AUDIO_URL);
    const second = detectBpmForTrack(TRACK_URL, AUDIO_URL);

    resolveFetch({ ok: true, data: FAKE_DATA });
    await Promise.all([first, second]);

    expect(mockSendMessage).toHaveBeenCalledOnce();
    expect(fakeTrackAudio.setCachedBpm).toHaveBeenCalledOnce();
    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: 128, loading: false, error: false });
  });

  it("does not write to the persistent cache when the request was superseded", async () => {
    let resolveFirst!: (value: { ok: boolean; data: number[] }) => void;
    mockSendMessage.mockReturnValueOnce(new Promise((r) => (resolveFirst = r)));
    mockSendMessage.mockResolvedValue({ ok: true, data: FAKE_DATA });

    // First run for the track, superseded by abandon (as a track switch would do).
    const first = detectBpmForTrack(TRACK_URL, AUDIO_URL);
    abandonBpmDetection(TRACK_URL);

    resolveFirst({ ok: true, data: FAKE_DATA });
    await first;

    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: null, loading: false, error: true });
  });

  it("keeps a previously known BPM when a re-detection is abandoned", async () => {
    fakeAppCore.dispatch(coreActions.setTrackBpmSuccess(TRACK_URL, 120));

    let resolveFetch!: (value: { ok: boolean; data: number[] }) => void;
    mockSendMessage.mockReturnValue(new Promise((r) => (resolveFetch = r)));
    const redetection = detectBpmForTrack(TRACK_URL, AUDIO_URL);
    abandonBpmDetection(TRACK_URL);

    resolveFetch({ ok: true, data: FAKE_DATA });
    await redetection;

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: 120, loading: false, error: false });
    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
  });

  it("does not abandon detection on a single-track page", async () => {
    fakeAppCore = new FakeAppCore({ trackNumber: "LABEL__TRACK" });
    fakeTrackAudio.getTrackAudioInfos.mockReturnValue([
      { trackNumber: 1, trackUrl: TRACK_URL, audioStreamUrl: AUDIO_URL },
    ]);

    let resolveFetch!: (value: { ok: boolean; data: number[] }) => void;
    mockSendMessage.mockReturnValue(new Promise((r) => (resolveFetch = r)));
    const detection = detectBpmForTrack(TRACK_URL, AUDIO_URL);

    // A counter update on a single-track page must not cancel the in-flight detection.
    abandonBpmDetectionForTrackNumber("LABEL__TRACK");

    resolveFetch({ ok: true, data: FAKE_DATA });
    await detection;

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: 128, loading: false, error: false });
    expect(fakeTrackAudio.setCachedBpm).toHaveBeenCalledWith(TRACK_URL, 128);
  });
});

describe("detectBpmForAllTracks", () => {
  it("does nothing when there are no track infos", async () => {
    fakeTrackAudio.getTrackAudioInfos.mockReturnValue([]);
    await detectBpmForAllTracks();

    expect(fakeTrackAudio.getCachedBpms).not.toHaveBeenCalled();
    expect(mockSendMessage).not.toHaveBeenCalled();
  });

  it("seeds the store from cache without making network requests", async () => {
    fakeTrackAudio.getTrackAudioInfos.mockReturnValue([
      { trackNumber: 1, trackUrl: TRACK_URL, audioStreamUrl: AUDIO_URL },
    ]);
    fakeTrackAudio.getCachedBpms.mockResolvedValue(new Map([[TRACK_URL, 120]]));

    await detectBpmForAllTracks();

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: 120, loading: false, error: false });
    expect(mockSendMessage).not.toHaveBeenCalled();
    expect(fakeTrackAudio.setCachedBpm).not.toHaveBeenCalled();
  });

  it("fetches and stores BPM for uncached tracks", async () => {
    fakeTrackAudio.getTrackAudioInfos.mockReturnValue([
      { trackNumber: 1, trackUrl: TRACK_URL, audioStreamUrl: AUDIO_URL },
    ]);
    fakeTrackAudio.getCachedBpms.mockResolvedValue(new Map());

    await detectBpmForAllTracks();

    expect(fakeAppCore.getState().trackBpms[TRACK_URL]).toEqual({ bpm: 128, loading: false, error: false });
    expect(fakeTrackAudio.setCachedBpm).toHaveBeenCalledWith(TRACK_URL, 128);
  });

  it("only fetches uncached tracks when some are already cached", async () => {
    const CACHED = "/track/cached";
    const UNCACHED = "/track/uncached";
    fakeTrackAudio.getTrackAudioInfos.mockReturnValue([
      { trackNumber: 1, trackUrl: CACHED, audioStreamUrl: "https://audio1.mp3" },
      { trackNumber: 2, trackUrl: UNCACHED, audioStreamUrl: "https://audio2.mp3" },
    ]);
    fakeTrackAudio.getCachedBpms.mockResolvedValue(new Map([[CACHED, 100]]));

    await detectBpmForAllTracks();

    expect(fakeAppCore.getState().trackBpms[CACHED]).toEqual({ bpm: 100, loading: false, error: false });
    expect(fakeAppCore.getState().trackBpms[UNCACHED]).toEqual({ bpm: 128, loading: false, error: false });
    expect(mockSendMessage).toHaveBeenCalledOnce();
    expect(fakeTrackAudio.setCachedBpm).toHaveBeenCalledOnce();
    expect(fakeTrackAudio.setCachedBpm).toHaveBeenCalledWith(UNCACHED, 128);
  });
});
