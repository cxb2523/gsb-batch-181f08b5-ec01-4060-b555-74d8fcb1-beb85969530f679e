/**
 * Tests for safe mid-playback bank switching (AdlMidiCore.switchBank)
 *
 * Verifies that switching the FM bank while a MIDI file is loaded/playing:
 *  - preserves the playback position (no rewind to zero)
 *  - re-resolves instruments so playback continues with non-silent audio
 *  - fails atomically for invalid bank indices (bank and position unchanged)
 *  - leaves bank-unrelated configuration (sample rate, chip count) untouched
 *  - throws "not initialized" after close() instead of crashing
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CORE_PATH = join(__dirname, '..', '..', 'dist', 'libadlmidi.nuked.core.js');
const CANYON_PATH = join(__dirname, '..', '..', 'test-files', 'canyon.mid');

let AdlMidiCore;
let canyonData;

beforeAll(async () => {
    const module = await import('../../src/core.js');
    AdlMidiCore = module.AdlMidiCore;
    canyonData = readFileSync(CANYON_PATH);
});

async function createPlayingSynth() {
    const synth = await AdlMidiCore.create({ corePath: CORE_PATH });
    synth.init(44100);
    expect(synth.loadMidi(canyonData)).toBe(true);
    return synth;
}

function isSilent(samples) {
    for (let i = 0; i < samples.length; i++) {
        if (samples[i] !== 0) return false;
    }
    return true;
}

describe('AdlMidiCore.switchBank', () => {
    it('continues playback from the same position after switching banks', async () => {
        const synth = await createPlayingSynth();
        try {
            synth.setBank(0);
            synth.setLoopEnabled(true);
            synth.setLoopCount(-1);

            // Play ~1 second of the song
            synth.play(44100);
            const posBefore = synth.position;
            expect(posBefore).toBeGreaterThan(0);

            const targetBank = 72;
            expect(synth.switchBank(targetBank)).toBe(true);
            expect(synth.currentBank).toBe(targetBank);

            // Position must not have been reset to zero
            const posAfter = synth.position;
            expect(posAfter).toBeGreaterThan(0);
            expect(Math.abs(posAfter - posBefore)).toBeLessThan(0.5);

            // Playback still produces non-silent audio with the new bank
            const audio = synth.play(44100);
            expect(isSilent(audio)).toBe(false);
            expect(synth.position).toBeGreaterThan(posAfter);
        } finally {
            synth.close();
        }
    });

    it('rejects invalid bank indices without changing bank or position', async () => {
        const synth = await createPlayingSynth();
        try {
            synth.setBank(72);
            synth.play(22050);
            const posBefore = synth.position;
            const nameBefore = synth.getCurrentBankName();
            expect(nameBefore).toBeTruthy();

            const count = synth.getBankCount();
            expect(synth.switchBank(count + 100)).toBe(false);
            expect(synth.switchBank(-1)).toBe(false);
            expect(synth.switchBank(1.5)).toBe(false);

            // Bank and playback position are fully preserved
            expect(synth.currentBank).toBe(72);
            expect(synth.getCurrentBankName()).toBe(nameBefore);
            expect(Math.abs(synth.position - posBefore)).toBeLessThan(0.001);

            // And playback still works afterwards
            expect(isSilent(synth.play(22050))).toBe(false);
        } finally {
            synth.close();
        }
    });

    it('supports consecutive switches and throws after close()', async () => {
        const synth = await createPlayingSynth();
        synth.play(22050);

        expect(synth.switchBank(72)).toBe(true);
        expect(synth.currentBank).toBe(72);
        expect(synth.switchBank(0)).toBe(true);
        expect(synth.currentBank).toBe(0);

        // Still generates non-silent audio after two switches
        expect(isSilent(synth.play(22050))).toBe(false);

        synth.close();
        expect(() => synth.switchBank(72)).toThrow('not initialized');
    });

    it('does not change sample rate or chip count', async () => {
        const synth = await createPlayingSynth();
        try {
            synth.setNumChips(6);
            const chipsBefore = synth.getNumChipsObtained();
            synth.play(22050);

            expect(synth.switchBank(72)).toBe(true);

            expect(synth.sampleRate).toBe(44100);
            expect(synth.getNumChipsObtained()).toBe(chipsBefore);
        } finally {
            synth.close();
        }
    });

    it('restores loop, channel and track settings across a switch', async () => {
        const synth = await createPlayingSynth();
        try {
            synth.setLoopEnabled(true);
            synth.setLoopCount(3);
            synth.setChannelEnabled(5, false);
            synth.setTrackOptions(0, 2); // TrackOption.OFF

            synth.play(22050);
            const posBefore = synth.position;

            expect(synth.switchBank(72)).toBe(true);

            // Shadow state must be preserved by the switch
            expect(synth._loopEnabled).toBe(true);
            expect(synth._loopCount).toBe(3);
            expect(synth._channelEnabled[5]).toBe(false);
            expect(synth._trackOptions.get(0)).toBe(2);
            expect(Math.abs(synth.position - posBefore)).toBeLessThan(0.5);
        } finally {
            synth.close();
        }
    });
});
