import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, act } from "@testing-library/svelte";
import type { Track } from "../html-audio.js";

// ── Mock HtmlAudio (no real <audio> element or network) ──────────────────────

const audioElementStub = {
	addEventListener: vi.fn(),
	removeEventListener: vi.fn(),
	load: vi.fn(),
	play: vi.fn(() => Promise.resolve()),
	pause: vi.fn(),
	currentTime: 0,
	duration: 0,
	paused: true,
	src: "",
	muted: false,
	volume: 1,
	readyState: 0,
	HAVE_METADATA: 1,
};

vi.mock("$lib/html-audio.js", () => {
	class HtmlAudio {
		init() {}
		getAudioElement() {
			return audioElementStub;
		}
		load() {
			return Promise.resolve();
		}
		play() {
			return Promise.resolve();
		}
		pause() {}
		setVolume() {}
		setMuted() {}
		setPlaybackRate() {}
		setCurrentTime() {}
		isLive() {
			return false;
		}
		addEventListener() {}
		removeEventListener() {}
		cleanup() {}
	}
	return { HtmlAudio };
});

/** Hidden preload element stand-in: records every src assigned to it. */
class FakePreloadAudio {
	src = "";
	muted = false;
	preload = "none";
	static instances: FakePreloadAudio[] = [];
	constructor() {
		FakePreloadAudio.instances.push(this);
	}
	load() {}
}

/** Latest src ever assigned to any preload element (survives remounts). */
function latestPreloadSrc(): string {
	const instances = FakePreloadAudio.instances;
	for (let i = instances.length - 1; i >= 0; i--) {
		if (instances[i]!.src !== "") return instances[i]!.src;
	}
	return instances.at(-1)?.src ?? "";
}

import Harness from "./provider-harness.svelte";
import type { AudioStore } from "../audio-store.svelte.js";

function tracks(): Track[] {
	return [
		{ id: "a", url: "https://example.com/a.mp3", title: "A" },
		{ id: "b", url: "https://example.com/b.mp3", title: "B" },
		{ id: "c", url: "https://example.com/c.mp3", title: "C" },
		{ id: "d", url: "https://example.com/d.mp3", title: "D" },
	];
}

function mountHarness(startIndex = 0) {
	let store!: AudioStore;
	const mounted = render(Harness, {
		props: { initial: tracks(), startIndex, storeRef: (s: AudioStore) => (store = s) },
	});
	return {
		mounted,
		get store() {
			return store;
		},
	};
}

describe("AudioProvider preload consistency", () => {
	beforeEach(() => {
		FakePreloadAudio.instances = [];
		vi.stubGlobal("Audio", FakePreloadAudio);
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it("preloads exactly what next() would play and refreshes on add/remove/reorder/shuffle", async () => {
		const { mounted, store } = mountHarness(0);
		await act();
		await act();

		// Current = a at index 0; next() must resolve to b, and so must preload.
		expect(store.currentTrack?.id).toBe("a");
		expect(store.getNextIndex()).toBe(1);
		const preload = FakePreloadAudio.instances.at(-1)!;
		expect(preload).toBeTruthy();
		expect(preload.src).toBe("https://example.com/b.mp3");

		// Delete the preloaded track: preload must retarget, never hold a dead url.
		await act(() => store.removeFromQueue("b"));
		expect(store.queue.map((t) => t.id)).toEqual(["a", "c", "d"]);
		expect(store.queue[store.getNextIndex()]?.id).toBe("c");
		expect(preload.src).toBe("https://example.com/c.mp3");

		// Reorder: d moves ahead of c → preload follows the real next track.
		await act(() => store.moveInQueue(2, 1));
		expect(store.queue.map((t) => t.id)).toEqual(["a", "d", "c"]);
		expect(store.queue[store.getNextIndex()]?.id).toBe("d");
		expect(preload.src).toBe("https://example.com/d.mp3");

		// Shuffle on: preload must retarget to the same shuffle-aware index that
		// next() would use. Pin Math.random to a deterministic sequence so the index
		// drawn inside the preload effect equals the one we read afterwards. The
		// returned values are chosen so getRandomShuffleIndex's do/while (which
		// rejects idx === currentIndex) always exits on the first draw.
		const randomValues = [0.4, 0.9, 0.2, 0.7, 0.5, 0.1, 0.8, 0.3];
		let r = 0;
		const randomSpy = vi
			.spyOn(Math, "random")
			.mockImplementation(() => randomValues[r++ % randomValues.length]!);
		await act(() => store.shuffle());
		const shuffledIdx = store.getNextIndex();
		expect(shuffledIdx).toBeGreaterThanOrEqual(0);
		expect(store.queue[shuffledIdx]?.id).not.toBe("a");
		expect(store.currentQueueIndex).toBe(store.queue.findIndex((t) => t.id === "a"));
		expect(preload.src).toBe(store.queue[shuffledIdx]!.url);
		randomSpy.mockRestore();

		// Delete the current track: playback stops, no next track → preload cleared.
		await act(() => store.removeFromQueue("a"));
		expect(store.currentTrack).toBeNull();
		expect(store.currentQueueIndex).toBe(-1);
		expect(store.isPlaying).toBe(false);
		expect(preload.src).toBe("");

		mounted.unmount();
	});

	it("clears preload and stops playback when the whole queue is cleared", async () => {
		const { mounted, store } = mountHarness(1);
		await act();
		await act();

		const preload = FakePreloadAudio.instances.at(-1)!;
		expect(preload.src).not.toBe("");

		await act(() => store.clearQueue());
		await act(); // flush the reactive preload-refresh effect
		expect(store.queue).toHaveLength(0);
		expect(store.currentQueueIndex).toBe(-1);
		expect(store.currentTrack).toBeNull();
		expect(latestPreloadSrc()).toBe("");

		mounted.unmount();
	});
});
