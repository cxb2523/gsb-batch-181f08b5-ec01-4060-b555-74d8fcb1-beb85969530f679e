import { GifEncoder } from "./gif.js";

/** GIF frames per second (higher makes much bigger files). */
const GIF_FPS = 10;
const GIF_MAX_WIDTH = 480;
/** GIF stops growing after this long or this many bytes; the video keeps going. */
const GIF_MAX_SECONDS = 30;
const GIF_MAX_BYTES = 20 * 1024 * 1024;
/** Video frames per second copied into the recording surface. */
const VIDEO_FPS = 30;
/** Recording stops automatically after this long. */
export const MAX_RECORDING_SECONDS = 120;
const VIDEO_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];

/**
 * @typedef {object} Recording
 * @property {Blob | null} video WebM or MP4, when MediaRecorder is supported.
 * @property {Blob | null} gif
 * @property {number} seconds
 * @property {boolean} gifTruncated The GIF stopped early to stay a reasonable size.
 * @property {string | null} failure Why the recording had to stop early, if it did.
 */

/**
 * @typedef {object} RecorderOptions
 * @property {() => HTMLCanvasElement} [createCanvas] Makes the internal GIF/video surfaces.
 * @property {typeof MediaRecorder} [MediaRecorder] Recording backend (default: the browser's).
 * @property {(canvas: HTMLCanvasElement, fps: number) => MediaStream} [captureStream]
 *   Starts a stream for the recording surface (default: `canvas.captureStream`).
 */

/**
 * Records the simulation canvas as a video (MediaRecorder) and, in parallel, as an
 * animated GIF sampled at {@link GIF_FPS}.
 *
 * The video is recorded from a stable internal surface instead of the renderer's
 * canvas directly. Every frame the current canvas is copied into that surface, so
 * when the renderer is recreated after a lost WebGL context the recording simply
 * starts copying from the new canvas: the single MediaRecorder keeps running, its
 * timeline is unbroken and it stops at (or just before) {@link MAX_RECORDING_SECONDS}
 * as usual. No stream is ever opened on (or left behind by) a canvas that is about
 * to be discarded.
 *
 * The GIF keeps its palette from the first frame. If the background changes, later
 * frames are encoded with a per-frame local palette by {@link GifEncoder}, so frames
 * already recorded are never rewritten.
 */
export class Recorder {
	/** @type {HTMLCanvasElement | null} */
	#source = null;
	/** @type {MediaRecorder | null} */
	#media = null;
	/** @type {Blob[]} */
	#chunks = [];
	/** Stop promises, one per MediaRecorder (a failed migration stops it before `stop()`). */
	#stopping = new WeakMap();
	/** @type {MediaStream | null} */
	#stream = null;
	/** @type {GifEncoder | null} */
	#gif = null;
	/** @type {{ canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, width: number, height: number } | null} */
	#surface = null;
	/** @type {HTMLCanvasElement | null} */
	#gifCanvas = null;
	/** @type {[number, number, number]} Background of the next GIF frame. */
	#background = [0, 0, 0];
	#gifTruncated = false;
	/** @type {string | null} */
	#failure = null;
	#videoBroken = false;
	#lastGifFrame = -Infinity;
	#lastVideoFrame = -Infinity;
	#startedAt = 0;
	#createCanvas;
	#MediaRecorder;
	#captureStream;

	/** @param {RecorderOptions} [options] */
	constructor({ createCanvas, MediaRecorder: MediaRecorderImpl, captureStream } = {}) {
		this.#createCanvas =
			createCanvas ??
			(() => /** @type {HTMLCanvasElement} */ (document.createElement("canvas")));
		this.#MediaRecorder =
			MediaRecorderImpl ?? (typeof MediaRecorder === "undefined" ? null : MediaRecorder);
		this.#captureStream = captureStream ?? ((canvas, fps) => canvas.captureStream(fps));
	}

	/** The best supported video MIME type, or null without MediaRecorder support. */
	static videoType() {
		if (typeof MediaRecorder === "undefined") return null;
		return VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
	}

	/** @returns {string | null} */
	#videoType() {
		const MediaRecorderImpl = this.#MediaRecorder;
		if (!MediaRecorderImpl || typeof MediaRecorderImpl.isTypeSupported !== "function")
			return null;
		return VIDEO_TYPES.find((t) => MediaRecorderImpl.isTypeSupported(t)) ?? null;
	}

	get recording() {
		return this.#source !== null;
	}

	/** Seconds since recording started. */
	get seconds() {
		return this.recording ? (performance.now() - this.#startedAt) / 1000 : 0;
	}

	/** GIF frames encoded so far. */
	get gifFrames() {
		return this.#gif?.frameCount ?? 0;
	}

	/**
	 * The canvas currently being recorded, or null when not recording.
	 *
	 * @returns {HTMLCanvasElement | null}
	 */
	get source() {
		return this.#source;
	}

	/**
	 * @param {HTMLCanvasElement} canvas
	 * @param {[number, number, number]} background RGB of empty space (exact in the GIF palette).
	 */
	start(canvas, background) {
		if (this.recording) return;
		this.#source = canvas;
		this.#background = toBackground(background);
		this.#startedAt = performance.now();
		this.#lastGifFrame = -Infinity;
		this.#lastVideoFrame = -Infinity;
		this.#gifTruncated = false;
		this.#failure = null;
		this.#videoBroken = false;
		// This recording's chunks, even if another starts before its last one arrives.
		/** @type {Blob[]} */
		const chunks = [];
		this.#chunks = chunks;

		const gifCanvas = this.#createCanvas();
		const scale = Math.min(1, GIF_MAX_WIDTH / canvas.width);
		gifCanvas.width = Math.max(1, Math.round(canvas.width * scale));
		gifCanvas.height = Math.max(1, Math.round(canvas.height * scale));
		this.#gifCanvas = gifCanvas;
		this.#gif = new GifEncoder(gifCanvas.width, gifCanvas.height, {
			delayMs: 1000 / GIF_FPS,
			background: this.#background,
		});

		this.#startVideo(canvas, chunks);
	}

	/**
	 * Sets up the stable surface the video is captured from and starts MediaRecorder.
	 *
	 * @param {HTMLCanvasElement} canvas
	 * @param {Blob[]} chunks
	 */
	#startVideo(canvas, chunks) {
		const type = this.#videoType();
		if (
			!type ||
			typeof canvas.captureStream !== "function" ||
			typeof this.#MediaRecorder !== "function"
		) {
			return;
		}
		const surface = this.#createCanvas();
		surface.width = Math.max(1, canvas.width);
		surface.height = Math.max(1, canvas.height);
		const ctx = surface.getContext("2d");
		if (!ctx) return;
		/** @type {{ canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, width: number, height: number }} */
		const recordSurface = {
			canvas: surface,
			ctx,
			width: surface.width,
			height: surface.height,
		};
		this.#surface = recordSurface;
		// Draw the current frame before the recorder starts, so the video opens on what
		// was on screen (not a blank surface).
		if (!this.#drawSurface(canvas)) {
			this.#surface = null;
			return;
		}
		/** @type {MediaStream} */
		let stream;
		try {
			stream = this.#captureStream(surface, VIDEO_FPS);
		} catch (error) {
			console.warn("Recording surface could not be captured; recording a GIF only.", error);
			this.#surface = null;
			return;
		}
		const tracks = stream.getVideoTracks();
		if (tracks.length === 0) {
			stream.getTracks().forEach((t) => t.stop());
			this.#surface = null;
			return;
		}
		try {
			const media = new this.#MediaRecorder(stream, {
				mimeType: type,
				videoBitsPerSecond: 8_000_000,
			});
			media.addEventListener("dataavailable", (e) => {
				if (e.data.size > 0) chunks.push(e.data);
			});
			media.start(1000);
			this.#media = media;
			this.#stream = stream;
		} catch (error) {
			console.warn("MediaRecorder could not start; recording a GIF only.", error);
			stream.getTracks().forEach((t) => t.stop());
			this.#surface = null;
		}
	}

	/**
	 * Changes the background used for the GIF's next frames. Frames already encoded
	 * are left alone; {@link GifEncoder} adds a local palette for the new background.
	 *
	 * @param {[number, number, number]} background RGB of empty space.
	 */
	setBackground(background) {
		this.#background = toBackground(background);
	}

	/**
	 * Changes which canvas is recorded, without restarting the recording. Call this
	 * after the renderer is recreated (a lost WebGL context can't be recovered on the
	 * same canvas): the video keeps its timeline and the stream continues in one piece.
	 *
	 * @param {HTMLCanvasElement} canvas The new renderer canvas.
	 * @param {[number, number, number]} [background] Its empty-space color, if it changed.
	 * @returns {boolean} False when the recording could not be moved; it is then stopped
	 *   (with its resources released) and {@link stop} reports why.
	 */
	adoptSource(canvas, background) {
		if (!this.recording) return true;
		if (background) this.setBackground(background);
		if (!isDrawableCanvas(canvas)) {
			this.#fail("the new view could not be recorded");
			return false;
		}
		// Draw the new canvas into the surface first: if that fails, nothing has been
		// switched and the recording is ended rather than left half-connected.
		if (this.#surface && !this.#drawSurface(canvas)) {
			this.#fail("the new view could not be recorded");
			return false;
		}
		this.#source = canvas;
		return true;
	}

	/**
	 * Copies the current canvas into the video surface. A failure here (for example a
	 * canvas whose context is being torn down) just skips the frame: the renderer is
	 * replaced a moment later, and {@link adoptSource} then decides whether the
	 * recording can continue.
	 *
	 * @param {HTMLCanvasElement} source
	 * @returns {boolean}
	 */
	#drawSurface(source) {
		const surface = this.#surface;
		if (!surface || this.#videoBroken) return true;
		try {
			surface.ctx.drawImage(source, 0, 0, surface.width, surface.height);
			return true;
		} catch (error) {
			console.warn("Could not copy a frame to the recording surface.", error);
			return false;
		}
	}

	/**
	 * Call once per rendered frame, after drawing. Copies the frame into the video
	 * surface and samples a GIF frame when due.
	 *
	 * @param {number} now `performance.now()`
	 */
	captureFrame(now) {
		const source = this.#source;
		const gif = this.#gif;
		if (!source || !gif) return;
		if (now - this.#lastVideoFrame >= 1000 / VIDEO_FPS) {
			this.#lastVideoFrame = now;
			this.#drawSurface(source);
		}
		if (now - this.#lastGifFrame < 1000 / GIF_FPS) return;
		this.#lastGifFrame = now;
		if (this.seconds > GIF_MAX_SECONDS || gif.byteLength > GIF_MAX_BYTES) {
			this.#gifTruncated = true;
			return;
		}
		const gifCanvas = this.#gifCanvas;
		if (!gifCanvas) return;
		const ctx = gifCanvas.getContext("2d", { willReadFrequently: true });
		if (!ctx) return;
		const { width, height } = gifCanvas;
		try {
			ctx.drawImage(source, 0, 0, width, height);
		} catch (error) {
			// A frame from a canvas that is going away: skip it, the next one is fine.
			console.warn("Could not copy a GIF frame.", error);
			return;
		}
		gif.addFrame(ctx.getImageData(0, 0, width, height).data, this.#background);
	}

	/**
	 * Stops the recording. It counts as stopped straight away (so `recording` is false
	 * and a second call does nothing), though the video may take a moment to finish.
	 *
	 * @returns {Promise<Recording | null>} Null if it wasn't recording.
	 */
	async stop() {
		if (!this.recording) return null;
		const seconds = this.seconds;
		const chunks = this.#chunks;
		const encoder = this.#gif;
		const gifTruncated = this.#gifTruncated;
		const failure = this.#failure;
		this.#source = null;
		this.#gif = null;
		this.#gifCanvas = null;
		this.#chunks = [];
		this.#surface = null;
		this.#videoBroken = false;

		const video = await this.#finishVideo(chunks);
		this.#stopStream();

		const gif =
			encoder && encoder.frameCount > 0
				? new Blob([/** @type {BlobPart} */ (encoder.finish())], { type: "image/gif" })
				: null;
		return { video, gif, seconds, gifTruncated, failure };
	}

	/**
	 * Finishes the MediaRecorder (if it is still running) and assembles its chunks.
	 * A video can't be finished on its own (there are no partial files): when the
	 * recording failed, the incomplete video is dropped rather than offered as complete.
	 *
	 * @param {Blob[]} chunks
	 * @returns {Promise<Blob | null>}
	 */
	async #finishVideo(chunks) {
		const media = this.#media;
		this.#media = null;
		if (!media) return null;
		await this.#stopMedia(media);
		if (this.#failure) return null;
		const mimeType = media.mimeType || this.#videoType() || "video/webm";
		return chunks.length > 0 ? new Blob(chunks, { type: mimeType }) : null;
	}

	/**
	 * Stops a MediaRecorder once, waiting for its final data chunk. Safe to call more
	 * than once (a failed migration may already have stopped it).
	 *
	 * @param {MediaRecorder} media
	 * @returns {Promise<void>}
	 */
	#stopMedia(media) {
		let stopped = this.#stopping.get(media);
		if (stopped) return stopped;
		stopped = new Promise((resolve) => {
			if (media.state === "inactive") {
				resolve(undefined);
				return;
			}
			media.addEventListener("stop", () => resolve(undefined), { once: true });
			try {
				media.stop();
			} catch {
				resolve(undefined);
			}
		});
		this.#stopping.set(media, stopped);
		return stopped;
	}

	/** Releases the recording surface's stream (its one track feeds the video). */
	#stopStream() {
		const stream = this.#stream;
		this.#stream = null;
		stream?.getTracks().forEach((track) => track.stop());
	}

	/**
	 * Ends the recording after it can't be moved to a new canvas: the surface stream
	 * is released straight away (so no second capture is left running) and `stop()`
	 * later reports the failure. The caller decides when to finish the recording.
	 *
	 * @param {string} reason
	 */
	#fail(reason) {
		this.#failure = reason;
		this.#videoBroken = true;
		const media = this.#media;
		if (media) void this.#stopMedia(media);
		this.#stopStream();
		this.#surface = null;
	}
}

/**
 * @param {[number, number, number]} background
 * @returns {[number, number, number]}
 */
function toBackground(background) {
	return [
		Math.min(255, Math.max(0, Math.round(background[0] || 0))),
		Math.min(255, Math.max(0, Math.round(background[1] || 0))),
		Math.min(255, Math.max(0, Math.round(background[2] || 0))),
	];
}

/**
 * @param {unknown} canvas
 * @returns {boolean}
 */
function isDrawableCanvas(canvas) {
	if (!canvas || typeof canvas !== "object") return false;
	const { width, height } = /** @type {HTMLCanvasElement} */ (canvas);
	return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
}
