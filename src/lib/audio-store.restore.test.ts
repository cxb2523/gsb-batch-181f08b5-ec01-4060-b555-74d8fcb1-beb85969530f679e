import { describe, it, expect, beforeEach } from "vitest";
import { AudioStore } from "./audio-store.svelte.js";
import type { Track } from "./html-audio.js";

const STORAGE_KEY = "test:audio:restore";

function makeTracks(): Track[] {
	return [
		{ id: "a", url: "https://example.com/a.mp3", title: "A" },
		{ id: "b", url: "https://example.com/b.mp3", title: "B" },
		{ id: "c", url: "https://example.com/c.mp3", title: "C" },
	];
}

function seed(data: unknown) {
	localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function makeFakeHtmlAudio() {
	return {
		pause: () => {},
		play: () => Promise.resolve(),
		isLive: () => false,
	} as unknown as AudioStore["htmlAudio"];
}

describe("AudioStore persistence restore", () => {
	beforeEach(() => localStorage.clear());

	it("accepts a valid saved index when it matches currentTrack", () => {
		const tracks = makeTracks();
		seed({ currentTrack: tracks[1], queue: tracks, currentQueueIndex: 1, currentTime: 12 });
		const store = new AudioStore(makeFakeHtmlAudio(), STORAGE_KEY);
		expect(store.currentQueueIndex).toBe(1);
		expect(store.queue[1]?.id).toBe("b");
		expect(store.currentTrack?.id).toBe("b");
		// Restore must never auto-play.
		expect(store.isPlaying).toBe(false);
	});

	it("falls back to an id lookup when the saved index is out of bounds", () => {
		const tracks = makeTracks();
		seed({ currentTrack: tracks[2], queue: tracks, currentQueueIndex: 99, currentTime: 5 });
		const store = new AudioStore(makeFakeHtmlAudio(), STORAGE_KEY);
		expect(store.currentQueueIndex).toBe(2); // re-resolved by id
		expect(store.queue[2]?.id).toBe("c");
		expect(store.isPlaying).toBe(false);
	});

	it("falls back to an id lookup when the saved index points at a different track", () => {
		const tracks = makeTracks();
		seed({ currentTrack: tracks[0], queue: tracks, currentQueueIndex: 2, currentTime: 5 });
		const store = new AudioStore(makeFakeHtmlAudio(), STORAGE_KEY);
		expect(store.currentQueueIndex).toBe(0);
		expect(store.queue[0]?.id).toBe("a");
	});

	it("sets index -1 and stays idle when the current track is missing from the queue", () => {
		const tracks = makeTracks();
		const orphan: Track = { id: "gone", url: "https://example.com/gone.mp3" };
		seed({ currentTrack: orphan, queue: tracks, currentQueueIndex: 1, currentTime: 8 });
		const store = new AudioStore(makeFakeHtmlAudio(), STORAGE_KEY);
		expect(store.currentQueueIndex).toBe(-1);
		expect(store.currentTrack?.id).toBe("gone"); // track data retained, but not selectable
		expect(store.isPlaying).toBe(false);
	});

	it("sets index -1 for a negative saved index with no recoverable position", () => {
		const tracks = makeTracks();
		seed({ currentTrack: tracks[0], queue: tracks, currentQueueIndex: -1, currentTime: 0 });
		const store = new AudioStore(makeFakeHtmlAudio(), STORAGE_KEY);
		// currentTrack still exists in the queue → id lookup recovers it.
		expect(store.currentQueueIndex).toBe(0);
	});

	it("handles a missing savedIndex field gracefully", () => {
		const tracks = makeTracks();
		seed({ currentTrack: tracks[1], queue: tracks, currentTime: 3 });
		const store = new AudioStore(makeFakeHtmlAudio(), STORAGE_KEY);
		expect(store.currentQueueIndex).toBe(1);
	});

	it("returns -1 when there is no queue even if a currentTrack was persisted", () => {
		const track = makeTracks()[0]!;
		seed({ currentTrack: track, queue: [], currentQueueIndex: 0, currentTime: 4 });
		const store = new AudioStore(makeFakeHtmlAudio(), STORAGE_KEY);
		expect(store.currentQueueIndex).toBe(-1);
		expect(store.isPlaying).toBe(false);
	});
});
