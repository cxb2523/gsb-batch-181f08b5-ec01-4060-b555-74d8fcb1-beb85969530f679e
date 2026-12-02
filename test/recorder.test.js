import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Recorder } from "../src/ui/recorder.js";
import { decodeGif } from "./support/gifDecoder.js";

/**
 * A fake canvas: enough of the 2D API for the Recorder's drawImage / getImageData path.
 * Drawing onto it copies the source's solid color.
 */
class FakeCanvas {
	width = 1;
	height = 1;
	/** @type {Map<string, FakeContext>} */
	contexts = new Map();
	/** @type {string} */
	color = "#000000";
	/** Set to make drawImage() of this canvas throw (a detached or torn-down canvas). */
	throwOnDraw = false;

	/** @param {string} type @param {Record<string, unknown>} [options] */
	getContext(type, options) {
		const key = `${type}:${JSON.stringify(options ?? null)}`;
		let ctx = this.contexts.get(key);
		if (!ctx) {
			ctx = new FakeContext(this);
			this.contexts.set(key, ctx);
		}
		return ctx;
	}

	/** @param {string} color */
	fill(color) {
		this.color = color;
	}

	/** Present so the Recorder recognises this as a canvas it may capture. */
	captureStream() {
		return /** @type {any} */ ({});
	}
}

class FakeContext {
	/** @type {FakeCanvas} */
	canvas;
	/** The solid color of the pixels last drawn into this canvas. @type {string | null} */
	drawn = null;
	copies = 0;

	/** @param {FakeCanvas} canvas */
	constructor(canvas) {
		this.canvas = canvas;
	}

	/** @param {FakeCanvas} source */
	drawImage(source) {
		if (!source || typeof source !== "object") throw new TypeError("bad source");
		if (source.throwOnDraw) throw new Error("Source canvas cannot be drawn");
		this.copies++;
		this.drawn = source.color ?? "#000000";
	}

	/**
	 * @param {number} _x @param {number} _y @param {number} width @param {number} height
	 */
	getImageData(_x, _y, width, height) {
		const [r, g, b] = hexToRgb(this.drawn ?? this.canvas.color);
		const data = new Uint8ClampedArray(width * height * 4);
		for (let i = 0; i < width * height; i++) {
			data[i * 4] = r;
			data[i * 4 + 1] = g;
			data[i * 4 + 2] = b;
			data[i * 4 + 3] = 255;
		}
		return { data };
	}
}

/** @param {string} hex */
function hexToRgb(hex) {
	const n = Number.parseInt(hex.slice(1), 16);
	return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/**
 * @param {FakeCanvas} canvas
 * @param {number} width
 * @param {number} height
 */
function sized(canvas, width, height) {
	canvas.width = width;
	canvas.height = height;
	return /** @type {HTMLCanvasElement} */ (/** @type {any} */ (canvas));
}

/** A fake MediaStream whose tracks count how often they were stopped. */
class FakeStream {
	/** @type {{ stop(): void, stops: number }[]} */
	tracks = [];

	constructor() {
		this.tracks = [
			{
				stops: 0,
				stop() {
					this.stops++;
				},
			},
		];
	}

	getVideoTracks() {
		return this.tracks;
	}

	getTracks() {
		return this.tracks;
	}
}

/** A fake MediaRecorder: records the stream it was given and emits data on demand. */
class FakeMediaRecorder extends EventTarget {
	/** @param {string} type */
	static isTypeSupported(type) {
		return type === "video/webm;codecs=vp9";
	}

	/** @type {FakeStream} */
	stream;
	/** @type {string} */
	mimeType;
	/** @type {'inactive' | 'recording'} */
	state = "inactive";
	/** @type {number} */
	slice = 0;
	/** How many times stop() was called while recording. */
	stops = 0;
	/** @type {Blob[]} */
	chunks = [];
	#data = new Blob([new Uint8Array([1, 2, 3])]);

	/** @param {FakeStream} stream @param {{ mimeType: string }} options */
	constructor(stream, options) {
		super();
		this.stream = stream;
		this.mimeType = options.mimeType;
	}

	/** @param {number} slice */
	start(slice) {
		this.slice = slice;
		this.state = "recording";
	}

	stop() {
		if (this.state !== "recording") return;
		this.stops++;
		this.state = "inactive";
		this.dispatchEvent(new Event("stop"));
	}

	/** Simulate the next timeslice arriving (so `stop()` can assemble a video). */
	emit() {
		if (this.state !== "recording") return;
		this.chunks.push(this.#data);
		this.dispatchEvent(new MessageEvent("dataavailable", { data: this.#data }));
	}
}

/**
 * A Recorder wired to fake backends. `media()` returns the fake MediaRecorder it
 * created (or null when it never got that far).
 *
 * @param {{ canRecord?: boolean }} [options]
 */
function makeRecorder({ canRecord = true } = {}) {
	/** @type {FakeCanvas[]} */
	const canvases = [];
	/** @type {FakeStream[]} */
	const streams = [];
	/** @type {FakeMediaRecorder[]} */
	const media = [];

	/** Captures every MediaRecorder the Recorder creates. */
	class TestMediaRecorder extends FakeMediaRecorder {
		/** @param {FakeStream} stream @param {{ mimeType: string }} options */
		constructor(stream, options) {
			super(stream, options);
			media.push(this);
		}
	}

	const recorder = new Recorder({
		createCanvas: () => {
			const canvas = new FakeCanvas();
			canvases.push(canvas);
			return /** @type {any} */ (canvas);
		},
		...(canRecord
			? {
					MediaRecorder: /** @type {any} */ (TestMediaRecorder),
					captureStream: (/** @type {any} */ _canvas, /** @type {number} */ _fps) => {
						const stream = new FakeStream();
						streams.push(stream);
						return /** @type {any} */ (stream);
					},
				}
			: {}),
	});
	return {
		recorder,
		canvases,
		streams,
		media,
		/** @returns {FakeMediaRecorder | null} */
		created: () => media[0] ?? null,
	};
}

describe("Recorder GIF sampling", () => {
	it("encodes later frames with the new background, never rewriting earlier ones", async () => {
		const gifCanvas = new FakeCanvas();
		const local = new Recorder({ createCanvas: () => /** @type {any} */ (gifCanvas) });
		const source = new FakeCanvas();
		source.fill("#0d0f14");
		const bg = /** @type {[number, number, number]} */ ([13, 15, 20]);
		local.start(sized(source, 10, 5), bg);
		const gifCtx = gifCanvas.getContext("2d", { willReadFrequently: true });

		local.captureFrame(0);
		local.captureFrame(110);
		assert.equal(local.gifFrames, 2);
		local.setBackground([40, 20, 70]);
		local.captureFrame(220);
		assert.equal(local.gifFrames, 3, "frames keep growing after the change");
		assert.ok(gifCtx.copies >= 3);
		assert.equal(gifCtx.drawn, "#0d0f14", "pixels come from the source canvas");

		const result = await local.stop();
		assert.ok(result?.gif);
		const decoded = decodeGif(new Uint8Array(await result.gif.arrayBuffer()));
		assert.deepEqual([...decoded.palette.subarray(0, 3)], bg, "global palette from the start");
		assert.equal(decoded.frames[0].localPalette, null);
		assert.equal(decoded.frames[1].localPalette, null);
		const palette = decoded.frames[2].localPalette;
		assert.ok(palette);
		assert.deepEqual([...palette.subarray(0, 3)], [40, 20, 70]);
	});

	it("does not emit a GIF frame faster than GIF_FPS", () => {
		const gifCanvas = new FakeCanvas();
		const recorder = new Recorder({ createCanvas: () => /** @type {any} */ (gifCanvas) });
		const source = new FakeCanvas();
		recorder.start(sized(source, 4, 4), [0, 0, 0]);
		for (const now of [0, 40, 80, 120]) recorder.captureFrame(now);
		// 100 ms per frame: the captures at 0 and 120 ms only (the one at 80 is too soon).
		assert.equal(recorder.gifFrames, 2);
	});

	it("keeps sampling GIF frames from the new canvas after a renderer swap", async () => {
		const gifCanvas = new FakeCanvas();
		const recorder = new Recorder({ createCanvas: () => /** @type {any} */ (gifCanvas) });
		const old = new FakeCanvas();
		old.fill("#0d0f14");
		recorder.start(sized(old, 10, 5), [13, 15, 20]);
		recorder.captureFrame(0);
		assert.equal(recorder.gifFrames, 1);

		const next = new FakeCanvas();
		next.fill("#203a5c");
		assert.equal(recorder.adoptSource(sized(next, 10, 5)), true);
		recorder.captureFrame(110);
		assert.equal(recorder.gifFrames, 2, "the frame count keeps growing");
		assert.equal(
			gifCanvas.getContext("2d", { willReadFrequently: true }).drawn,
			"#203a5c",
			"the new canvas is what gets sampled",
		);
		assert.equal(recorder.recording, true, "the recording itself never restarted");
	});
});

describe("Recorder video migration", () => {
	it("copies the live canvas into the recorded surface and adopts the new one", async () => {
		const { recorder, canvases, streams, created } = makeRecorder();
		const source = new FakeCanvas();
		source.fill("#112233");
		recorder.start(sized(source, 12, 8), [13, 15, 20]);
		const media = created();
		assert.ok(media);
		assert.equal(media.state, "recording");
		assert.equal(streams.length, 1);

		// The surface is the second canvas the recorder made, sized like the renderer.
		const surface = canvases.at(-1);
		assert.ok(surface);
		assert.equal(surface.width, 12);
		assert.equal(surface.height, 8);
		// Starting the recorder already painted one frame onto the surface.
		assert.equal(surface.getContext("2d").drawn, "#112233");

		recorder.captureFrame(50);
		const painted = surface.getContext("2d");
		assert.ok(painted.copies >= 2);

		// A renderer swap moves the recording onto the new canvas without restarting it.
		const next = new FakeCanvas();
		next.fill("#445566");
		assert.equal(recorder.adoptSource(sized(next, 12, 8)), true);
		assert.equal(media.stops, 0, "MediaRecorder keeps running");
		recorder.captureFrame(120);
		assert.equal(painted.drawn, "#445566", "the surface shows the new canvas");

		media.emit();
		const result = await recorder.stop();
		assert.ok(result?.video, "the video covers the whole recording");
		assert.equal(result.seconds > 0, true);
		assert.equal(recorder.recording, false);
		assert.ok(streams[0].tracks[0].stops > 0, "the surface stream is released");
		assert.equal(media.stops, 1, "the recorder was stopped exactly once");
	});

	it("releases the old stream when migration fails, and reports it", async () => {
		const { recorder, streams, created } = makeRecorder();
		const source = new FakeCanvas();
		source.fill("#0d0f14");
		recorder.start(sized(source, 10, 6), [13, 15, 20]);
		recorder.captureFrame(0);
		const media = created();
		assert.ok(media);
		const oldStream = streams[0];

		// A new canvas whose pixels can't be copied into the recording surface.
		const next = new FakeCanvas();
		next.throwOnDraw = true;
		assert.equal(recorder.adoptSource(sized(next, 10, 6)), false);
		assert.ok(oldStream.tracks[0].stops > 0, "the surface stream is stopped");
		assert.equal(media.state, "inactive", "the MediaRecorder is stopped");

		const result = await recorder.stop();
		assert.ok(result);
		assert.equal(result.failure, "the new view could not be recorded");
		assert.equal(result.video, null, "no partial video is handed back as complete");
		assert.ok(result.gif, "the GIF frames recorded up to then are kept");
	});

	it("never opens a stream on a canvas that can't be recorded", () => {
		const { recorder, streams, created } = makeRecorder();
		const source = new FakeCanvas();
		// Drawing fails from the very first copy, so no MediaRecorder (and no stream) starts.
		source.throwOnDraw = true;
		recorder.start(sized(source, 10, 6), [13, 15, 20]);
		assert.equal(created(), null);
		assert.equal(streams.length, 0);
		// GIF capture also skips the undrawable frames, without ending the recording.
		recorder.captureFrame(0);
		assert.equal(recorder.gifFrames, 0);
		assert.equal(recorder.recording, true);
	});

	it("stops the stream and the MediaRecorder on a normal stop", async () => {
		const { recorder, streams, created } = makeRecorder();
		const source = new FakeCanvas();
		recorder.start(sized(source, 8, 4), [0, 0, 0]);
		const media = created();
		assert.ok(media);
		media.emit();
		const result = await recorder.stop();
		assert.ok(result?.video);
		assert.equal(media.stops, 1);
		assert.ok(streams[0].tracks[0].stops > 0);
		assert.equal(media.state, "inactive");
	});
});

describe("Recorder without a video backend", () => {
	it("still records a GIF and reports no failure", async () => {
		const gifCanvas = new FakeCanvas();
		const recorder = new Recorder({ createCanvas: () => /** @type {any} */ (gifCanvas) });
		const source = new FakeCanvas();
		source.fill("#abcdef");
		recorder.start(sized(source, 6, 3), [13, 15, 20]);
		recorder.captureFrame(0);
		const result = await recorder.stop();
		assert.ok(result);
		assert.equal(result.video, null);
		assert.equal(result.failure, null);
		assert.ok(result.gif);
		assert.equal(result.gifTruncated, false);
	});

	it("returns null when stopped while not recording", async () => {
		const gifCanvas = new FakeCanvas();
		const recorder = new Recorder({ createCanvas: () => /** @type {any} */ (gifCanvas) });
		assert.equal(await recorder.stop(), null);
	});
});
