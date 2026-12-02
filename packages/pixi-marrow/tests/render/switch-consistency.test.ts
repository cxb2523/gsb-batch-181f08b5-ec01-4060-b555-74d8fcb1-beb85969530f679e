import { describe, expect, it } from 'vitest';
import { isNewer } from '../../src/pose/state';
import { colorByte } from '../../src/render/colors';
import {
    createRig,
    type Drawn,
    drawPose,
    fixtureFiles,
    type Rig,
    readDrawn,
    step,
    vertexData,
    visibleSlots,
} from './rig';

/*
 * The view a frame draws must read the same attachments, colors and draw order the pose engine
 * wrote. A switch of the skin or of the animation cannot leave the view on the attachment or the
 * color it had before: the stamps the engine sets make the view rebuild the layout for the new skin
 * and rewrite the data of the slots that changed, in place, without rebuilding the render group.
 *
 * These tests read the view from the outside, through the entries it actually draws, and hold
 * them against the pose state. They run in the mesh mode, where each drawn slot has its own
 * vertex range and color bytes that can be read back.
 */

const FIXTURE = '4.3/mix-and-match-pro.json';
const FRAME = 1 / 30;

/** The light color bytes the vertex range of a drawn slot holds, one value for the whole range. */
function packedLight(rig: Rig, drawn: Drawn): number {
    // this rig has no dark color, so the mesh color buffer is one Uint32 per vertex
    const { colors } = vertexData(rig.view);
    const lights = new Set(Array.from(colors.subarray(drawn.first, drawn.first + drawn.count)));

    expect(lights.size, `one light color for slot ${rig.model.slots.names[drawn.slot]}`).toBe(1);

    return [...lights][0] ?? 0;
}

/** The light color bytes the engine state and the attachment color combine to. */
function expectedLight(rig: Rig, drawn: Drawn): number {
    const state = rig.engine.state;
    const slot = drawn.slot;
    const attachment = drawn.attachment;
    const pack = (r: number, g: number, b: number, a: number): number => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;

    return pack(
        colorByte(Number(state.colors[slot * 4]) * Number(attachment.color[0])),
        colorByte(Number(state.colors[slot * 4 + 1]) * Number(attachment.color[1])),
        colorByte(Number(state.colors[slot * 4 + 2]) * Number(attachment.color[2])),
        colorByte(Number(state.colors[slot * 4 + 3]) * Number(attachment.color[3])),
    );
}

/** Asserts that the view draws exactly the visible entries of the engine, with its colors. */
function viewMatchesEngine(rig: Rig): void {
    const drawn = readDrawn(rig);

    expect(drawn.map((item) => item.slot)).toEqual(visibleSlots(rig).map((item) => item.slot));
    for (const item of drawn) {
        expect(item.attachment).toBe(rig.engine.state.attachments[item.slot]);
        expect(packedLight(rig, item)).toBe(expectedLight(rig, item));
    }
}

/** A skin index that stores an attachment for a slot and one that does not. */
function skinsFor(rig: Rig, slot: number): { withSkin: number; withoutSkin: number } {
    const owners = new Set<number>();

    for (let skin = 0; skin < rig.model.skins.length; skin++) {
        if (rig.model.skins[skin]?.attachments.some((entry) => entry.slot === slot)) owners.add(skin);
    }
    const withSkin = [...owners][0] ?? -1;
    const withoutSkin = rig.model.skins.findIndex((_, skin) => !owners.has(skin));

    if (withSkin < 0 || withoutSkin < 0) throw new Error(`no pair of skins differs on slot ${slot}`);

    return { withSkin, withoutSkin };
}

describe('the view after a switch of the skin (4.3, mesh mode)', () => {
    it('rebuilds the layout for the new skin and draws its attachments, not the old ones', async () => {
        const rig = await createRig(fixtureFiles(FIXTURE));

        rig.engine.setSkin(1);
        rig.engine.setupPoseSlots();
        step(rig, 0);
        const firstSkin = rig.view.parts.template.skin;
        const firstNames = visibleSlots(rig).map((item) => item.attachment.name);

        viewMatchesEngine(rig);
        rig.engine.setSkin(2);
        rig.engine.setupPoseSlots();
        step(rig, 0);
        expect(rig.view.parts.template.skin).not.toBe(firstSkin);
        expect(rig.view.parts.template.skin).toBe(rig.engine.state.skin);
        const secondNames = visibleSlots(rig).map((item) => item.attachment.name);

        expect(secondNames).not.toEqual(firstNames);
        viewMatchesEngine(rig);
    });

    it('drops a slot that the new skin leaves without an attachment', async () => {
        const rig = await createRig(fixtureFiles(FIXTURE));
        // find a slot for which two skins differ
        let slot = -1;
        let pair = { withSkin: -1, withoutSkin: -1 };

        for (let candidate = 0; candidate < rig.model.slots.count && slot < 0; candidate++) {
            const maybe = skinsFor(rig, candidate);

            if (maybe.withSkin >= 0 && maybe.withoutSkin >= 0) {
                slot = candidate;
                pair = maybe;
            }
        }
        expect(slot).toBeGreaterThanOrEqual(0);
        rig.engine.setSkin(pair.withSkin);
        rig.engine.setupPoseSlots();
        step(rig, 0);
        expect(visibleSlots(rig).some((item) => item.slot === slot)).toBe(true);

        rig.engine.setSkin(pair.withoutSkin);
        rig.engine.setupPoseSlots();
        step(rig, 0);
        // the engine holds no attachment and the view draws no entry for the slot
        expect(rig.engine.state.attachments[slot]).toBeNull();
        expect(readDrawn(rig).some((item) => item.slot === slot)).toBe(false);
        viewMatchesEngine(rig);
    });

    it('keeps the view in step with the engine while an attachment timeline plays across skins', async () => {
        const rig = await createRig(fixtureFiles(FIXTURE));
        const dressUp = rig.model.animations.findIndex((animation) =>
            animation.timelines.some((timeline) => timeline.kind === 'attachment'),
        );

        expect(dressUp).toBeGreaterThanOrEqual(0);
        rig.engine.setSkin(1);
        rig.engine.setupPoseSlots();
        rig.engine.setAnimation(0, dressUp, true);
        for (let frame = 0; frame < 24; frame++) {
            step(rig, FRAME);
            viewMatchesEngine(rig);
        }
        rig.engine.setSkin(2);
        rig.engine.setupPoseSlots();
        for (let frame = 0; frame < 24; frame++) {
            step(rig, FRAME);
            viewMatchesEngine(rig);
        }
    });
});

describe('the view after a switch of the animation (4.3, mesh mode)', () => {
    it('draws the attachments and colors each new animation poses, frame by frame', async () => {
        const rig = await createRig(fixtureFiles(FIXTURE));
        const walk = rig.model.animations.findIndex((animation) => animation.name === 'walk');
        const dance = rig.model.animations.findIndex((animation) => animation.name === 'dance');

        expect(walk).toBeGreaterThanOrEqual(0);
        expect(dance).toBeGreaterThanOrEqual(0);
        rig.engine.setAnimation(0, walk, true);
        for (let frame = 0; frame < 10; frame++) {
            step(rig, FRAME);
            viewMatchesEngine(rig);
        }
        rig.engine.setAnimation(0, dance, true);
        for (let frame = 0; frame < 10; frame++) {
            step(rig, FRAME);
            viewMatchesEngine(rig);
        }
    });

    it('packs a slot color written between updates into the vertex bytes of the next frame', async () => {
        const rig = await createRig(fixtureFiles(FIXTURE));

        rig.engine.setSkin(1);
        rig.engine.setupPoseSlots();
        step(rig, 0);
        const drawn = readDrawn(rig);

        expect(drawn.length).toBeGreaterThan(0);
        const target = drawn[0];

        expect(target).toBeDefined();
        if (target === undefined) throw new Error('the rig draws no slot');
        const before = packedLight(rig, target);

        // a write from outside the engine, as a slot handle makes it, then a frame that draws it
        rig.engine.setColor(target.slot, 0.25, 0.5, 0.75, 0.9);
        step(rig, 0);
        const after = packedLight(rig, target);

        expect(after).not.toBe(before);
        expect(after).toBe(expectedLight(rig, target));
        viewMatchesEngine(rig);
    });
});

describe('the draw order the view draws (4.3, mesh mode)', () => {
    it('follows the draw order stamp when the order of two drawn slots changes', async () => {
        const rig = await createRig(fixtureFiles(FIXTURE));

        rig.engine.setSkin(1);
        rig.engine.setupPoseSlots();
        step(rig, 0);
        const visible = visibleSlots(rig);

        expect(visible.length).toBeGreaterThan(1);
        const first = visible[0];
        const second = visible[1];

        expect(first).toBeDefined();
        expect(second).toBeDefined();
        if (first === undefined || second === undefined) throw new Error('the rig draws fewer than two slots');
        /** The slots the view's visible list holds, in the order it draws them. */
        const drawnOrder = (): number[] => {
            const { template, seen } = rig.view.parts;

            return Array.from({ length: seen.count }, (_, i) => Number(template.slots[Number(seen.list[i])]));
        };
        const before = drawnOrder();

        expect(before.indexOf(first.slot)).toBeLessThan(before.indexOf(second.slot));
        // swap the two slots in the draw order, as a draw order timeline does, and take a frame
        const state = rig.engine.state;
        const atFirst = state.drawOrder.indexOf(first.slot);
        const atSecond = state.drawOrder.indexOf(second.slot);

        state.drawOrder[atFirst] = second.slot;
        state.drawOrder[atSecond] = first.slot;
        drawPose(rig.view, state);
        const after = drawnOrder();

        // the same slots draw, in the new order
        expect([...after].sort((a, b) => a - b)).toEqual([...before].sort((a, b) => a - b));
        expect(after.indexOf(first.slot)).toBeGreaterThan(after.indexOf(second.slot));
        // and the indices the view sends to the GPU follow that order too
        expect(readDrawn(rig).map((item) => item.slot)).toEqual(after);
    });
});

describe('the stamps that drive the view (4.3)', () => {
    it('stamps every slot whose attachment a skin switch changes', async () => {
        const rig = await createRig(fixtureFiles(FIXTURE));

        rig.engine.setSkin(1);
        rig.engine.setupPoseSlots();
        step(rig, 0);
        const seenVersion = rig.engine.state.version;

        rig.engine.setSkin(2);
        rig.engine.setupPoseSlots();
        const state = rig.engine.state;
        const stamped = [];

        for (let slot = 0; slot < state.model.slots.count; slot++) {
            if (isNewer(Number(state.slotStamps[slot]), seenVersion)) stamped.push(slot);
        }
        expect(stamped.length).toBeGreaterThan(0);
        // the view taking the new pose draws exactly what the engine holds
        step(rig, 0);
        viewMatchesEngine(rig);
    });
});
