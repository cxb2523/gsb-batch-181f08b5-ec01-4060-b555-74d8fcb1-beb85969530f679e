import { describe, it, expect, beforeEach, vi } from "vitest";
import { AudioStore } from "./audio-store.svelte.js";
import type { Track } from "./html-audio.js";

const STORAGE_KEY = "test:audio:store";

function makeTracks(): Track[] {
	return [
		{ id: "a", url: "https://example.com/a.mp3", title: "A" },
		{ id: "b", url: "https://example.com/b.mp3", title: "B" },
		{ id: "c", url: "https://example.com/c.mp3", title: "C" },
		{ id: "d", url: "https://example.com/d.mp3", title: "D" },
	];
}

/** Minimal HtmlAudio stub — store tests only need to observe pause() calls. */
function makeFakeHtmlAudio() {
	return {
		pause: vi.fn(),
		play: vi.fn(() => Promise.resolve()),
		isLive: vi.fn(() => false),
	} as unknown as AudioStore["htmlAudio"];
}

function createStore() {
	localStorage.clear();
	const store = new AudioStore(makeFakeHtmlAudio(), STORAGE_KEY);
	// Start from a deterministic, playing state: [a b c d], current = b (index 1).
	store.setQueueAndPlay(makeTracks(), 1);
	vi.mocked(store.htmlAudio.pause).mockClear();
	return store;
}

describe("AudioStore queue/playback consistency", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	// ── removeFromQueue ────────────────────────────────────────────────────────

	it("removeFromQueue: deleting the current track stops playback and clears current state", () => {
		const store = createStore();
		expect(store.currentTrack?.id).toBe("b");
		expect(store.currentQueueIndex).toBe(1);
		expect(store.isPlaying).toBe(true);

		store.removeFromQueue("b");

		expect(store.queue.map((t) => t.id)).toEqual(["a", "c", "d"]);
		expect(store.currentTrack).toBeNull();
		expect(store.currentQueueIndex).toBe(-1);
		expect(store.isPlaying).toBe(false);
		expect(store.isLoading).toBe(false);
		expect(store.isBuffering).toBe(false);
		expect(store.htmlAudio.pause).toHaveBeenCalledTimes(1);
	});

	it("removeFromQueue: deleting a track before the current one shifts currentQueueIndex down", () => {
		const store = createStore(); // current b at index 1
		store.removeFromQueue("a"); // removes index 0
		expect(store.queue.map((t) => t.id)).toEqual(["b", "c", "d"]);
		expect(store.currentQueueIndex).toBe(0);
		expect(store.currentTrack?.id).toBe("b");
		expect(store.isPlaying).toBe(true);
		// The index must still resolve to the real current track.
		expect(store.queue[store.currentQueueIndex]?.id).toBe(store.currentTrack?.id);
	});

	it("removeFromQueue: deleting a track after the current one leaves the index untouched", () => {
		const store = createStore();
		store.removeFromQueue("c");
		expect(store.currentQueueIndex).toBe(1);
		expect(store.queue[store.currentQueueIndex]?.id).toBe("b");
	});

	it("removeFromQueue: works when callers pass a numeric id", () => {
		const store = createStore();
		const numeric = new AudioStore(makeFakeHtmlAudio(), null);
		numeric.setQueueAndPlay(
			[
				{ id: 1, url: "u1" },
				{ id: 2, url: "u2" },
			],
			0
		);
		numeric.removeFromQueue(1);
		expect(numeric.currentTrack).toBeNull();
		expect(numeric.currentQueueIndex).toBe(-1);
		expect(store.currentTrack?.id).toBe("b");
	});

	// ── moveInQueue ────────────────────────────────────────────────────────────

	it("moveInQueue: moving the current track moves currentQueueIndex with it", () => {
		const store = createStore(); // b is current at index 1
		store.moveInQueue(1, 3); // b goes to the end
		expect(store.queue.map((t) => t.id)).toEqual(["a", "c", "d", "b"]);
		expect(store.currentQueueIndex).toBe(3);
		expect(store.queue[store.currentQueueIndex]?.id).toBe("b");
		expect(store.currentTrack?.id).toBe("b");
	});

	it("moveInQueue: moving an earlier track past the current one shifts the index back", () => {
		const store = createStore(); // b current at 1
		store.moveInQueue(0, 2); // a moves after b
		expect(store.queue.map((t) => t.id)).toEqual(["b", "c", "a", "d"]);
		expect(store.currentQueueIndex).toBe(0);
		expect(store.queue[store.currentQueueIndex]?.id).toBe("b");
	});

	it("moveInQueue: moving a later track before the current one shifts the index forward", () => {
		const store = createStore(); // b current at 1
		store.moveInQueue(3, 0); // d moves to front
		expect(store.queue.map((t) => t.id)).toEqual(["d", "a", "b", "c"]);
		expect(store.currentQueueIndex).toBe(2);
		expect(store.queue[store.currentQueueIndex]?.id).toBe("b");
	});

	it("moveInQueue: ignores out-of-range and no-op moves", () => {
		const store = createStore();
		store.moveInQueue(1, 1);
		expect(store.currentQueueIndex).toBe(1);
		store.moveInQueue(-1, 2);
		store.moveInQueue(0, 99);
		expect(store.queue.map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
		expect(store.currentQueueIndex).toBe(1);
	});

	// ── shuffle / unshuffle ────────────────────────────────────────────────────

	it("shuffle: currentQueueIndex always resolves to the real current track (never blindly 0)", () => {
		const store = createStore(); // b current at index 1
		vi.spyOn(Math, "random").mockReturnValue(0); // deterministic shuffle order
		store.shuffle();
		expect(store.shuffleEnabled).toBe(true);
		expect(store.queue[store.currentQueueIndex]?.id).toBe("b");
		expect(store.currentTrack?.id).toBe("b");
		expect(store.queue[0]?.id).toBe("b"); // current track is first after shuffle
		expect(store.currentQueueIndex).toBe(0); // and index correctly derived, not assumed
	});

	it("shuffle: keeps correct index even when the current track is not at index 0 beforehand", () => {
		const store = new AudioStore(makeFakeHtmlAudio(), null);
		store.setQueueAndPlay(makeTracks(), 3); // d current, last position
		vi.spyOn(Math, "random").mockReturnValue(0.999);
		store.shuffle();
		expect(store.queue[store.currentQueueIndex]?.id).toBe("d");
		expect(store.currentTrack?.id).toBe("d");
	});

	it("unshuffle: index follows the current track's real position instead of staying fixed", () => {
		const store = createStore();
		vi.spyOn(Math, "random").mockReturnValue(0);
		store.shuffle(); // b now at index 0
		expect(store.currentQueueIndex).toBe(0);

		// Simulate a reorder that leaves the current track b at index 2. unshuffle
		// must follow its real position rather than keeping the shuffle-era index.
		const byId = (id: string) => store.queue.find((t) => t.id === id)!;
		const reordered = [byId("a"), byId("c"), byId("b"), byId("d")];
		store.setQueue(reordered, 2);
		expect(store.currentTrack?.id).toBe("b");
		expect(store.currentQueueIndex).toBe(2);

		store.unshuffle();
		expect(store.shuffleEnabled).toBe(false);
		expect(store.currentQueueIndex).toBe(2);
		expect(store.queue[store.currentQueueIndex]?.id).toBe("b");
	});

	it("shuffle is a no-op with fewer than two tracks and unshuffle resets to -1 without a track", () => {
		const single = new AudioStore(makeFakeHtmlAudio(), null);
		single.setQueueAndPlay([{ id: "solo", url: "u" }], 0);
		single.shuffle();
		expect(single.shuffleEnabled).toBe(false);

		const empty = new AudioStore(makeFakeHtmlAudio(), null);
		empty.unshuffle();
		expect(empty.currentQueueIndex).toBe(-1);
	});

	// ── next() / getNextIndex() parity ─────────────────────────────────────────

	it("getNextIndex is the single source used by next() (sequential and repeat-all)", () => {
		const store = createStore(); // b at 1, shuffle off, repeat none
		expect(store.getNextIndex()).toBe(2);
		store.next();
		expect(store.currentTrack?.id).toBe("c");
		expect(store.currentQueueIndex).toBe(2);

		store.setRepeatMode("all");
		store.setQueueAndPlay(makeTracks(), 3); // d last
		expect(store.getNextIndex()).toBe(0);
		store.next();
		expect(store.currentTrack?.id).toBe("a");
	});

	it("getNextIndex with shuffle on returns a valid different index", () => {
		const store = createStore();
		store.shuffle();
		const idx = store.getNextIndex();
		expect(idx).toBeGreaterThanOrEqual(0);
		expect(idx).toBeLessThan(store.queue.length);
		expect(idx).not.toBe(store.currentQueueIndex);
	});
});
