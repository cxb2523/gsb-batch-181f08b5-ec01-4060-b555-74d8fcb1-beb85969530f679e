import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRng } from "../src/physics/rng.js";
import { GifEncoder } from "../src/ui/gif.js";
import { decodeGif } from "./support/gifDecoder.js";

/** @typedef {import("./support/gifDecoder.js").DecodedFrame} DecodedFrame */

/** @type {[number, number, number]} */
const BG = [13, 15, 20];

/**
 * @param {number} width
 * @param {number} height
 * @param {(x: number, y: number) => [number, number, number]} [color]
 */
function makeFrame(width, height, color = () => /** @type {[number, number, number]} */ (BG)) {
	const rgba = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const [r, g, b] = color(x, y);
			const o = (y * width + x) * 4;
			rgba[o] = r;
			rgba[o + 1] = g;
			rgba[o + 2] = b;
			rgba[o + 3] = 255;
		}
	}
	return rgba;
}

/**
 * Simulation-like frame: background, fading trails and bright dots.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} seed
 */
function sceneFrame(width, height, seed) {
	const rng = createRng(seed);
	const rgba = makeFrame(width, height);
	const plot = (
		/** @type {number} */ x,
		/** @type {number} */ y,
		/** @type {number[]} */ c,
		/** @type {number} */ a,
	) => {
		if (x < 0 || y < 0 || x >= width || y >= height) return;
		const o = (Math.floor(y) * width + Math.floor(x)) * 4;
		for (let k = 0; k < 3; k++) rgba[o + k] = rgba[o + k] * (1 - a) + c[k] * a;
	};
	for (let body = 0; body < 40; body++) {
		const color = [rng() * 255, rng() * 255, rng() * 255];
		let x = rng() * width;
		let y = rng() * height;
		const vx = rng() * 4 - 2;
		const vy = rng() * 4 - 2;
		for (let t = 0; t < 60; t++) {
			plot(x, y, color, 0.6 * (t / 60));
			x += vx;
			y += vy;
		}
		for (let dy = -2; dy <= 2; dy++) {
			for (let dx = -2; dx <= 2; dx++)
				if (dx * dx + dy * dy <= 5) plot(x + dx, y + dy, color, 1);
		}
	}
	return rgba;
}

/**
 * @param {Uint8Array} palette
 * @param {number} r
 * @param {number} g
 * @param {number} b
 */
function nearestDistance(palette, r, g, b) {
	let best = Infinity;
	for (let i = 0; i < palette.length; i += 3) {
		const d = (r - palette[i]) ** 2 + (g - palette[i + 1]) ** 2 + (b - palette[i + 2]) ** 2;
		best = Math.min(best, d);
	}
	return best;
}

describe("GifEncoder background changes", () => {
	const NEW_BG = /** @type {[number, number, number]} */ ([40, 20, 70]);

	/** @param {DecodedFrame} frame @param {[number, number, number]} color */
	const assertSpace = (frame, color) =>
		assert.deepEqual(
			[...frame.rgba.subarray(0, 3)],
			color,
			"empty space is the frame's background",
		);

	it("keeps the global palette and adds a local table for the new background", () => {
		const gif = new GifEncoder(3, 2, { background: BG });
		gif.addFrame(makeFrame(3, 2, () => BG));
		gif.addFrame(
			makeFrame(3, 2, () => NEW_BG),
			NEW_BG,
		);
		gif.addFrame(
			makeFrame(3, 2, () => NEW_BG),
			NEW_BG,
		);
		const decoded = decodeGif(gif.finish());
		assert.deepEqual([...decoded.palette.subarray(0, 3)], BG, "global table untouched");
		assert.equal(decoded.frames[0].localPalette, null);
		const local1 = decoded.frames[1].localPalette;
		const local2 = decoded.frames[2].localPalette;
		assert.ok(local1);
		assert.ok(local2);
		assert.deepEqual([...local1.subarray(0, 3)], NEW_BG);
		// Same new color again: a local table is still needed, with the same contents.
		assert.deepEqual([...local2.subarray(0, 3)], NEW_BG);
		// Every frame's empty space is its own background, never the stale one.
		assertSpace(decoded.frames[0], BG);
		assertSpace(decoded.frames[1], NEW_BG);
		assertSpace(decoded.frames[2], NEW_BG);
	});

	it("does not rewrite earlier frames when the background changes later", () => {
		const gif = new GifEncoder(4, 1, { background: BG });
		gif.addFrame(makeFrame(4, 1, (x) => (x < 2 ? [255, 0, 0] : BG)));
		const earlyBytes = gif.byteLength;
		gif.addFrame(
			makeFrame(4, 1, () => NEW_BG),
			NEW_BG,
		);
		const decoded = decodeGif(gif.finish());
		// The first frame's pixels still decode exactly as encoded.
		assert.equal(decoded.frames[0].localPalette, null);
		assert.deepEqual([...decoded.frames[0].rgba.subarray(0, 3)], [255, 0, 0]);
		assert.deepEqual([...decoded.frames[0].rgba.subarray(8, 11)], BG);
		// The file only grew: nothing before the second frame was rewritten.
		assert.ok(gif.byteLength > earlyBytes);
	});

	it("falls back to the global table when the background returns to it", () => {
		const gif = new GifEncoder(2, 1, { background: BG });
		gif.addFrame(makeFrame(2, 1, () => BG));
		gif.addFrame(
			makeFrame(2, 1, () => NEW_BG),
			NEW_BG,
		);
		gif.addFrame(
			makeFrame(2, 1, () => BG),
			BG,
		);
		const { frames } = decodeGif(gif.finish());
		assert.notEqual(frames[1].localPalette, null);
		assert.equal(frames[2].localPalette, null);
		assert.deepEqual([...frames[2].rgba.subarray(0, 3)], BG);
	});

	it("encodes a background close to the old one exactly, not as a stale index 0", () => {
		const gif = new GifEncoder(2, 1, { background: BG });
		gif.addFrame(makeFrame(2, 1, () => BG));
		// Close enough to the global background that the stale palette would have snapped
		// it to index 0 (the old color).
		const close = /** @type {[number, number, number]} */ ([14, 22, 26]);
		gif.addFrame(
			makeFrame(2, 1, () => close),
			close,
		);
		const { frames } = decodeGif(gif.finish());
		assert.deepEqual([...frames[1].rgba.subarray(0, 3)], close);
	});

	it("local tables are the same size as the global one (LZW format unchanged)", () => {
		const gif = new GifEncoder(2, 2, { background: BG });
		gif.addFrame(makeFrame(2, 2));
		gif.addFrame(
			makeFrame(2, 2, () => NEW_BG),
			NEW_BG,
		);
		const local = decodeGif(gif.finish()).frames[1].localPalette;
		assert.ok(local);
		assert.equal(local.length, 256 * 3);
	});

	it("a frame with no background argument goes back to the global table", () => {
		const gif = new GifEncoder(2, 1, { background: BG });
		gif.addFrame(makeFrame(2, 1, () => BG));
		gif.addFrame(
			makeFrame(2, 1, () => NEW_BG),
			NEW_BG,
		);
		// No background stated: the frame is quantized with the global palette and has
		// no local table, so its index 0 must decode to the global background.
		gif.addFrame(makeFrame(2, 1, () => BG));
		const { frames } = decodeGif(gif.finish());
		assert.equal(frames[2].localPalette, null);
		assert.deepEqual([...frames[2].rgba.subarray(0, 3)], BG);
	});
});

describe("GifEncoder", () => {
	it("writes a GIF89a with a 256-color global table and an infinite loop", () => {
		const gif = new GifEncoder(4, 3);
		gif.addFrame(makeFrame(4, 3));
		const decoded = decodeGif(gif.finish());
		assert.equal(decoded.width, 4);
		assert.equal(decoded.height, 3);
		assert.equal(decoded.palette.length, 256 * 3);
		assert.equal(decoded.loop, 0);
		assert.deepEqual([...decoded.palette.subarray(0, 3)], BG);
		assert.equal(decoded.backgroundIndex, 0);
	});

	it("omits the loop extension when loop is false", () => {
		const gif = new GifEncoder(2, 2, { loop: false });
		gif.addFrame(makeFrame(2, 2));
		assert.equal(decodeGif(gif.finish()).loop, null);
	});

	it("maps the background, and colors close to it, to the exact background color", () => {
		const gif = new GifEncoder(8, 2);
		gif.addFrame(makeFrame(8, 2, (x, y) => (y === 0 ? [13, 15, 20] : [14 + (x % 3), 13, 22])));
		const [frame] = decodeGif(gif.finish()).frames;
		for (let i = 0; i < 16; i++) {
			assert.deepEqual([...frame.rgba.subarray(i * 4, i * 4 + 3)], BG, `pixel ${i}`);
		}
	});

	it("honors a custom background color", () => {
		const background = /** @type {[number, number, number]} */ ([40, 20, 70]);
		const gif = new GifEncoder(3, 1, { background });
		gif.addFrame(makeFrame(3, 1, () => background));
		const [frame] = decodeGif(gif.finish()).frames;
		assert.deepEqual([...frame.rgba.subarray(0, 3)], background);
		assert.deepEqual([...frame.rgba.subarray(8, 11)], background);
	});

	it("round-trips primary colors within quantization tolerance", () => {
		/** @type {[number, number, number][]} */
		const colors = [
			[255, 0, 0],
			[0, 255, 0],
			[0, 0, 255],
			[255, 255, 255],
			[0, 0, 0],
			[255, 255, 0],
			[0, 255, 255],
			[255, 0, 255],
			[128, 128, 128],
			[250, 140, 30],
		];
		const gif = new GifEncoder(colors.length, 1);
		gif.addFrame(makeFrame(colors.length, 1, (x) => colors[x]));
		const [frame] = decodeGif(gif.finish()).frames;
		colors.forEach((color, i) => {
			for (let k = 0; k < 3; k++) {
				const error = Math.abs(frame.rgba[i * 4 + k] - color[k]);
				assert.ok(error <= 26, `color ${color} channel ${k} off by ${error}`);
			}
		});
		assert.deepEqual([...frame.rgba.subarray(0, 3)], [255, 0, 0]);
		assert.deepEqual([...frame.rgba.subarray(12, 15)], [255, 255, 255]);
	});

	it("encodes several frames with the requested delay", () => {
		const gif = new GifEncoder(5, 4, { delayMs: 100 });
		for (let f = 0; f < 3; f++) {
			gif.addFrame(makeFrame(5, 4, (x) => (x === f ? [255, 255, 255] : BG)));
		}
		assert.equal(gif.frameCount, 3);
		const { frames } = decodeGif(gif.finish());
		assert.equal(frames.length, 3);
		frames.forEach((frame, f) => {
			assert.equal(frame.delayCs, 10);
			assert.deepEqual([...frame.rgba.subarray(f * 4, f * 4 + 3)], [255, 255, 255]);
			assert.deepEqual(
				[...frame.rgba.subarray(((f + 1) % 5) * 4, ((f + 1) % 5) * 4 + 3)],
				BG,
			);
		});
	});

	it("rounds delays to centiseconds with a 2 cs minimum", () => {
		for (const [delayMs, expected] of [
			[undefined, 7],
			[0, 2],
			[14, 2],
			[34, 3],
			[1000, 100],
		]) {
			const gif = new GifEncoder(1, 1, delayMs === undefined ? {} : { delayMs });
			gif.addFrame(makeFrame(1, 1));
			assert.equal(decodeGif(gif.finish()).frames[0].delayCs, expected, `delayMs ${delayMs}`);
		}
	});

	it("survives dictionary resets on a large noisy frame", () => {
		const rng = createRng(1234);
		const width = 300;
		const height = 211;
		const input = makeFrame(width, height, () => [
			Math.floor(rng() * 256),
			Math.floor(rng() * 256),
			Math.floor(rng() * 256),
		]);
		const gif = new GifEncoder(width, height);
		gif.addFrame(input);
		const decoded = decodeGif(gif.finish());
		const [frame] = decoded.frames;
		assert.ok(frame.clears > 5, `expected several table resets, got ${frame.clears}`);
		// Every pixel decodes to a nearest palette entry: exercises both the quantizer and LZW.
		for (let i = 0; i < width * height; i++) {
			const [r, g, b] = input.subarray(i * 4, i * 4 + 3);
			const d =
				(r - frame.rgba[i * 4]) ** 2 +
				(g - frame.rgba[i * 4 + 1]) ** 2 +
				(b - frame.rgba[i * 4 + 2]) ** 2;
			assert.equal(d, nearestDistance(decoded.palette, r, g, b), `pixel ${i}`);
		}
	});

	it("round-trips long repetitive runs and patterns", () => {
		const width = 640;
		const height = 97;
		const input = makeFrame(width, height, (x, y) =>
			(x * 7 + y * 3) % 13 < 2 ? [255, 255, 255] : x % 50 === 0 ? [0, 255, 0] : BG,
		);
		const gif = new GifEncoder(width, height);
		gif.addFrame(input);
		gif.addFrame(sceneFrame(width, height, 9));
		const { frames } = decodeGif(gif.finish());
		for (let i = 0; i < width * height * 4; i += 4) {
			const expected =
				input[i] === 255 ? [255, 255, 255] : input[i + 1] === 255 ? [0, 255, 0] : BG;
			assert.deepEqual([...frames[0].rgba.subarray(i, i + 3)], expected);
		}
		assert.equal(frames[1].indices.length, width * height);
	});

	describe("code width at the end of a frame", () => {
		/**
		 * One row of noise drawn from exact palette (cube) colors, so it must round-trip exactly.
		 *
		 * @param {() => number} rng
		 * @param {number} n
		 */
		const cubeNoiseRow = (rng, n) =>
			makeFrame(n, 1, () => [
				Math.floor(rng() * 6) * 51,
				Math.round(Math.floor(rng() * 7) * 42.5),
				Math.floor(rng() * 6) * 51,
			]);

		/** @param {Uint8ClampedArray} input */
		const assertExactRoundTrip = (input) => {
			const n = input.length / 4;
			const gif = new GifEncoder(n, 1);
			gif.addFrame(input);
			const [frame] = decodeGif(gif.finish()).frames;
			for (let i = 0; i < n * 4; i += 4) {
				assert.deepEqual(
					[...frame.rgba.subarray(i, i + 3)],
					[...input.subarray(i, i + 3)],
					`n=${n} pixel ${i / 4}`,
				);
			}
		};

		it("round-trips frames ending just below, at and above 512 / 1024 / 2048 entries", () => {
			// Noise yields roughly one code per pixel, so these lengths straddle each boundary.
			const rng = createRng(77);
			for (const center of [254, 766, 1790]) {
				for (let n = center - 24; n <= center + 24; n++)
					assertExactRoundTrip(cubeNoiseRow(rng, n));
			}
		});

		it("widens the end code when the decoder's dictionary reaches a power of two", () => {
			// Found by search: after two table resets this stream ends with 1024 entries and the
			// last data code ending on a byte boundary, so an end code written one bit too narrow
			// would be truncated rather than hidden by zero padding.
			assertExactRoundTrip(cubeNoiseRow(createRng(5), 8655));
		});
	});

	it("handles 1×1 and odd sizes", () => {
		for (const [width, height] of [
			[1, 1],
			[1, 7],
			[13, 1],
			[3, 5],
			[17, 11],
		]) {
			const gif = new GifEncoder(width, height);
			gif.addFrame(makeFrame(width, height, (x, y) => ((x + y) % 2 ? [255, 0, 0] : BG)));
			gif.addFrame(makeFrame(width, height));
			const decoded = decodeGif(gif.finish());
			assert.equal(decoded.width, width);
			assert.equal(decoded.height, height);
			assert.equal(decoded.frames.length, 2);
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const i = (y * width + x) * 4;
					const expected = (x + y) % 2 ? [255, 0, 0] : BG;
					assert.deepEqual([...decoded.frames[0].rgba.subarray(i, i + 3)], expected);
				}
			}
		}
	});

	it("rejects invalid dimensions and frames of the wrong length", () => {
		assert.throws(() => new GifEncoder(0, 10), RangeError);
		assert.throws(() => new GifEncoder(10.5, 10), RangeError);
		assert.throws(() => new GifEncoder(70000, 10), RangeError);
		const gif = new GifEncoder(4, 4);
		assert.throws(() => gif.addFrame(new Uint8ClampedArray(4 * 4 * 4 - 1)), RangeError);
		assert.throws(() => gif.addFrame(new Uint8Array(4 * 4 * 3)), RangeError);
		assert.equal(gif.frameCount, 0);
	});

	it("refuses frames after finish() and returns the same bytes again", () => {
		const gif = new GifEncoder(2, 2);
		gif.addFrame(makeFrame(2, 2));
		const bytes = gif.finish();
		assert.throws(() => gif.addFrame(makeFrame(2, 2)), /finish/);
		assert.equal(gif.finish(), bytes);
		assert.equal(gif.frameCount, 1);
		assert.equal(bytes[bytes.length - 1], 0x3b);
	});

	it("tracks byteLength as frames are added", () => {
		const gif = new GifEncoder(48, 30);
		const header = gif.byteLength;
		assert.ok(header >= 13 + 768, "header and palette are written up front");
		gif.addFrame(sceneFrame(48, 30, 1));
		const afterOne = gif.byteLength;
		assert.ok(afterOne > header);
		gif.addFrame(sceneFrame(48, 30, 2));
		assert.ok(gif.byteLength > afterOne);
		assert.equal(gif.finish().length, gif.byteLength);
	});

	it("encodes a 480×300 simulation frame quickly and compactly", () => {
		const width = 480;
		const height = 300;
		const frames = [1, 2, 3, 4].map((seed) => sceneFrame(width, height, seed));
		const gif = new GifEncoder(width, height);
		gif.addFrame(frames[0]); // warm-up
		let best = Infinity;
		for (const frame of frames.slice(1)) {
			const start = performance.now();
			gif.addFrame(frame);
			best = Math.min(best, performance.now() - start);
		}
		assert.ok(best < 50, `best frame took ${best.toFixed(1)} ms`);
		const bytes = gif.finish();
		assert.ok(bytes.length / 4 < 40_000, `average frame ${bytes.length / 4} bytes`);
		assert.equal(decodeGif(bytes).frames.length, 4);
	});
});
