import assert from "node:assert/strict";

/**
 * Minimal, strict GIF decoder: just enough to verify the encoder's output. Shared by
 * the GIF-encoder tests and the recorder tests (which check what the recorder writes).
 *
 * @typedef {{ delayCs: number | null, width: number, height: number, indices: Uint8Array,
 *   rgba: Uint8Array, clears: number, localPalette: Uint8Array | null }} DecodedFrame
 * @typedef {{ width: number, height: number, backgroundIndex: number, palette: Uint8Array,
 *   loop: number | null, frames: DecodedFrame[] }} DecodedGif
 */

/**
 * @param {Uint8Array} bytes
 * @returns {DecodedGif}
 */
export function decodeGif(bytes) {
	let p = 0;
	const u8 = () => {
		if (p >= bytes.length) throw new Error("unexpected end of file");
		return bytes[p++];
	};
	const u16 = () => u8() | (u8() << 8);
	const ascii = (/** @type {number} */ n) =>
		String.fromCharCode(...Array.from({ length: n }, u8));
	const subBlocks = () => {
		/** @type {number[]} */
		const data = [];
		for (let size = u8(); size !== 0; size = u8()) {
			for (let i = 0; i < size; i++) data.push(u8());
		}
		return Uint8Array.from(data);
	};

	assert.equal(ascii(6), "GIF89a");
	const width = u16();
	const height = u16();
	const packed = u8();
	const backgroundIndex = u8();
	u8(); // aspect
	assert.ok(packed & 0x80, "global color table present");
	const palette = Uint8Array.from({ length: 3 * (2 << (packed & 7)) }, u8);

	/** @type {number | null} */
	let loop = null;
	/** @type {number | null} */
	let delayCs = null;
	/** @type {DecodedFrame[]} */
	const frames = [];
	for (;;) {
		const introducer = u8();
		if (introducer === 0x3b) break;
		if (introducer === 0x21) {
			const label = u8();
			if (label === 0xf9) {
				assert.equal(u8(), 4);
				u8(); // packed
				delayCs = u16();
				u8(); // transparent index
				assert.equal(u8(), 0, "GCE terminator");
			} else if (label === 0xff) {
				assert.equal(u8(), 11);
				const app = ascii(11);
				const data = subBlocks();
				if (app === "NETSCAPE2.0") {
					assert.equal(data[0], 1);
					loop = data[1] | (data[2] << 8);
				}
			} else {
				subBlocks();
			}
		} else if (introducer === 0x2c) {
			u16(); // left
			u16(); // top
			const w = u16();
			const h = u16();
			const imagePacked = u8();
			/** @type {Uint8Array | null} */
			let localPalette = null;
			if (imagePacked & 0x80) {
				assert.equal(imagePacked & 0x40, 0, "local table not sorted");
				localPalette = Uint8Array.from({ length: 3 * (2 << (imagePacked & 7)) }, u8);
			}
			const minCodeSize = u8();
			const { indices, clears } = lzwDecode(subBlocks(), minCodeSize, w * h);
			const rgba = new Uint8Array(w * h * 4);
			for (let i = 0; i < indices.length; i++) {
				const offset = indices[i] * 3;
				const table = localPalette ?? palette;
				rgba[i * 4] = table[offset];
				rgba[i * 4 + 1] = table[offset + 1];
				rgba[i * 4 + 2] = table[offset + 2];
				rgba[i * 4 + 3] = 255;
			}
			frames.push({ delayCs, width: w, height: h, indices, rgba, clears, localPalette });
			delayCs = null;
		} else {
			throw new Error(`unknown block 0x${introducer.toString(16)} at ${p - 1}`);
		}
	}
	assert.equal(p, bytes.length, "nothing after the trailer");
	return { width, height, backgroundIndex, palette, loop, frames };
}

/**
 * @param {Uint8Array} data Concatenated image data sub-blocks.
 * @param {number} minCodeSize
 * @param {number} pixelCount
 */
function lzwDecode(data, minCodeSize, pixelCount) {
	const clearCode = 1 << minCodeSize;
	const endCode = clearCode + 1;
	const prefix = new Int32Array(4096);
	const suffix = new Uint8Array(4096);
	const first = new Uint8Array(4096);
	const length = new Int32Array(4096);
	for (let i = 0; i < clearCode; i++) {
		suffix[i] = i;
		first[i] = i;
		length[i] = 1;
	}
	const out = new Uint8Array(pixelCount);
	let op = 0;
	let codeSize = minCodeSize + 1;
	let nextCode = endCode + 1;
	let prev = -1;
	let clears = 0;
	let bitPos = 0;
	let ended = false;

	/** @param {number} code */
	const writeSequence = (code) => {
		const n = length[code];
		if (op + n > pixelCount) throw new Error("too many pixels");
		for (let i = n - 1, c = code; i >= 0; i--, c = prefix[c]) out[op + i] = suffix[c];
		op += n;
	};

	while (bitPos + codeSize <= data.length * 8) {
		let code = 0;
		for (let i = 0; i < codeSize; i++, bitPos++) {
			code |= ((data[bitPos >> 3] >> (bitPos & 7)) & 1) << i;
		}
		if (code === clearCode) {
			clears++;
			codeSize = minCodeSize + 1;
			nextCode = endCode + 1;
			prev = -1;
			continue;
		}
		if (code === endCode) {
			ended = true;
			break;
		}
		if (prev === -1) {
			if (code >= clearCode) throw new Error(`bad first code ${code}`);
			writeSequence(code);
			prev = code;
			continue;
		}
		let firstChar;
		if (code < nextCode) {
			writeSequence(code);
			firstChar = first[code];
		} else if (code === nextCode && nextCode < 4096) {
			firstChar = first[prev];
			writeSequence(prev);
			if (op >= pixelCount) throw new Error("too many pixels");
			out[op++] = firstChar;
		} else {
			throw new Error(`code ${code} out of range (next ${nextCode})`);
		}
		if (nextCode < 4096) {
			prefix[nextCode] = prev;
			suffix[nextCode] = firstChar;
			first[nextCode] = first[prev];
			length[nextCode] = length[prev] + 1;
			nextCode++;
			if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
		}
		prev = code;
	}
	assert.ok(ended, "end-of-information code present");
	assert.ok(data.length - Math.ceil(bitPos / 8) === 0, "no trailing data after end code");
	assert.equal(op, pixelCount, "pixel count");
	return { indices: out, clears };
}
