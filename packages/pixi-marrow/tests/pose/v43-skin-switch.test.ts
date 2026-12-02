import { describe, expect, it } from 'vitest';
import { createPoseEngine, importSkeleton, type PoseEngine, type SkeletonModel } from '../../src/core';
import { KEPT_SKINS } from '../../src/pose/shared/combine-skins';
import { createAttachmentLookup } from '../../src/pose/shared/lookup';
import { clipOf, prepareRig } from '../../src/pose/v43/rig';
import type { Timeline43 } from '../../src/pose/v43/types';
import { fixtureFiles, importRig } from '../api/helpers';
import { listFixtures, readFixture } from '../parity/fixtures';
import { loadPoseRig } from '../parity/pose-official';
import { attachmentLabels, engineSubject, officialSubject, runScript } from '../parity/pose-run';
import { type ScriptBuilder, script } from '../parity/pose-script';

/*
 * A new skin list starts from a clean current state.
 *
 * After `setSkins` every slot attachment is resolved again against the new combined skin. A slot
 * the combination has no attachment for shows nothing once the slots take their setup pose, as the
 * `skins` setter of the display object does right after `setSkins`. The lookup a combined skin
 * shares takes effect at once, before the next update. The rows an attachment timeline caches per
 * skin follow the active skin, and a combined skin that is freed takes its row with it, so an index
 * that is used again cannot return an attachment the old skin resolved.
 *
 * The behavior is the official 4.3 `Skeleton.setSkin` with a skin `Skin.addSkin` built, so the
 * last test runs the same calls on the official core and compares the whole pose.
 */

const FIXTURE = '4.3/mix-and-match-pro.json';
const FRAME = 1 / 30;

/** The attachment each slot shows, by name. Null shows nothing. */
const shownNames = (engine: PoseEngine): (string | null)[] =>
    engine.state.attachments.map((attachment) => attachment?.name ?? null);

/** The names of the skins a combined-skin index is made of, in order. */
const partsOf = (model: SkeletonModel, index: number): readonly number[] => createAttachmentLookup(model).parts(index);

/** Loads the fixture as a fresh model object, so its attachment lookup and its idle set are its own. */
async function freshFixtureModel(): Promise<SkeletonModel> {
    const fixture = listFixtures().find((candidate) => candidate.id === FIXTURE);

    if (fixture === undefined) throw new Error(`no fixture ${FIXTURE}`);

    return importSkeleton(readFixture(fixture).skeleton);
}

/** The first attachment timeline of the first animation that has one, with the clip built. */
function attachmentTimelineOf(rig: ReturnType<typeof prepareRig>, animation: number): Timeline43 {
    const timeline = clipOf(rig, animation)?.timelines.find((candidate) => candidate.kind === 'attachment');

    if (timeline === undefined) throw new Error('the clip has no attachment timeline');

    return timeline;
}

/** Asserts every populated entry of a shown row equals a fresh lookup against its skin. */
function rowResolvesToSkin(
    lookup: ReturnType<typeof createAttachmentLookup>,
    timeline: Timeline43,
    row: (unknown | undefined)[] | undefined,
    skin: number,
): void {
    expect(row).toBeDefined();
    for (let key = 0; key < timeline.names.length; key++) {
        const cached = row?.[key];

        if (cached === undefined) continue;
        const name = timeline.names[key];

        if (name === null || name === undefined) {
            expect(cached).toBeNull();
            continue;
        }
        const fresh = lookup.find(skin, timeline.target, name) ?? null;

        expect(cached).toBe(fresh);
    }
}

/** The pairs of model skins that differ from the one the engine starts on, each once. */
function otherPairs(model: SkeletonModel, skip: readonly [number, number]): number[][] {
    const pairs: number[][] = [];

    for (let a = 1; a < model.skins.length; a++) {
        for (let b = a + 1; b < model.skins.length; b++) {
            if (a === skip[0] && b === skip[1]) continue;
            pairs.push([a, b]);
        }
    }

    return pairs;
}

/** Switches through lists until the combined skin at `index` is freed. Returns how many lists it took. */
function freeSkin(
    engine: PoseEngine,
    lookup: ReturnType<typeof createAttachmentLookup>,
    index: number,
    pairs: number[][],
): number {
    let walked = 0;

    for (const pair of pairs) {
        engine.setSkins(pair);
        engine.update(FRAME);
        walked++;
        if (lookup.skin(index) === undefined) break;
    }

    return walked;
}

/** A slot and two skins: the first stores an attachment for it, the second does not. */
async function slotWithAndWithout(): Promise<{
    engine: PoseEngine;
    model: SkeletonModel;
    slot: number;
    withSkin: number;
    withoutSkin: number;
}> {
    const { model } = await importRig(FIXTURE);
    const engine = await createPoseEngine(model);
    let slot = -1;
    let withSkin = -1;
    let withoutSkin = -1;

    outer: for (let candidate = 0; candidate < model.slots.count; candidate++) {
        const owners = new Set<number>();

        for (let skin = 0; skin < model.skins.length; skin++) {
            if (model.skins[skin]?.attachments.some((entry) => entry.slot === candidate)) owners.add(skin);
        }
        for (const owner of owners) {
            const missing = model.skins.findIndex((_, skin) => !owners.has(skin));

            if (missing >= 0) {
                slot = candidate;
                withSkin = owner;
                withoutSkin = missing;
                break outer;
            }
        }
    }
    if (slot < 0) throw new Error('the fixture has no slot that one skin has and another lacks');

    return { engine, model, slot, withSkin, withoutSkin };
}

describe('setting a new skin list on the 4.3 engine', () => {
    it('changes the active skin and resolves it before the next update', async () => {
        const { model } = await importRig(FIXTURE);
        const engine = await createPoseEngine(model);
        const list = [1, 2];

        engine.setSkins(list);
        // the combined skin is active at once: no update was run
        expect(engine.skins).toEqual(list);
        expect(partsOf(model, engine.state.skin)).toEqual(list);
        expect(createAttachmentLookup(model).skin(engine.state.skin)).toBeDefined();
    });

    it('re-resolves every slot attachment against the new combination', async () => {
        const { model } = await importRig(FIXTURE);
        const engine = await createPoseEngine(model);
        const lookup = createAttachmentLookup(model);

        engine.setSkins([1]);
        engine.setupPoseSlots();
        const first = shownNames(engine);

        engine.setSkins([2]);
        engine.setupPoseSlots();
        const second = shownNames(engine);

        // every attachment that is shown is one the active combined skin stores for the slot
        for (let slot = 0; slot < model.slots.count; slot++) {
            const shown = engine.state.attachments[slot];
            const setupName = model.slots.attachments[slot];
            const expected = setupName ? (lookup.find(engine.state.skin, slot, setupName) ?? null) : null;

            expect(shown).toBe(expected);
        }
        // the two lists do not leave every slot on the same attachment
        expect(second).not.toEqual(first);
    });

    it('lets the later skin win where two store an attachment under one slot and name', async () => {
        const { model } = await importRig(FIXTURE);
        const engine = await createPoseEngine(model);
        const lookup = createAttachmentLookup(model);
        // a slot that two skins both hold
        const slot = model.slots.names.indexOf('nose');
        const a = model.skins.findIndex((skin) => skin.attachments.some((entry) => entry.slot === slot));
        const b = model.skins.findIndex(
            (skin, index) => index !== a && skin.attachments.some((entry) => entry.slot === slot),
        );

        expect(a).toBeGreaterThanOrEqual(0);
        expect(b).toBeGreaterThanOrEqual(0);
        engine.setSkins([a, b]);
        engine.setupPoseSlots();
        const winsLater = engine.state.attachments[slot];
        const fromB = lookup.get(engine.state.skin, slot, model.slots.attachments[slot] ?? '');

        expect(winsLater).toBe(fromB);
        engine.setSkins([b, a]);
        engine.setupPoseSlots();
        expect(engine.state.attachments[slot]).not.toBe(winsLater);
    });

    it('shows an empty slot, not the old attachment, when the combination lacks it', async () => {
        const { engine, model, slot, withSkin, withoutSkin } = await slotWithAndWithout();

        engine.setSkin(withSkin);
        engine.setupPoseSlots();
        expect(engine.state.attachments[slot]).not.toBeNull();
        engine.setSkin(withoutSkin);
        engine.setupPoseSlots();
        // the slots take their setup pose against the new skin: nothing resolves, so the slot is empty
        expect(engine.state.attachments[slot]).toBeNull();
        expect(model.slots.names[slot]).toBeDefined();
    });

    it('draws nothing for the empty slot through the next update and stays empty', async () => {
        const { engine, slot, withSkin, withoutSkin } = await slotWithAndWithout();

        engine.setSkin(withSkin);
        engine.setupPoseSlots();
        engine.setSkin(withoutSkin);
        engine.setupPoseSlots();
        for (let i = 0; i < 5; i++) engine.update(FRAME);
        expect(engine.state.attachments[slot]).toBeNull();
        // the slot was stamped, so a renderer that reads the stamps sees it changed
        engine.takeEvents();
    });

    it('supports no skin and a combined skin again, resolving attachments each time', async () => {
        const { model } = await importRig(FIXTURE);
        const engine = await createPoseEngine(model);
        const slot = model.slots.names.indexOf('nose');

        engine.setSkins([1]);
        engine.setupPoseSlots();
        const withSkin = engine.state.attachments[slot];

        engine.setSkin(-1);
        engine.setupPoseSlots();
        // with no active skin only the default skin can supply an attachment
        engine.setSkins([1, 2]);
        engine.setupPoseSlots();
        expect(engine.state.attachments[slot]).toBeDefined();
        expect(engine.skins).toEqual([1, 2]);
        expect(withSkin === null || engine.state.attachments[slot] !== null).toBe(true);
    });

    it('equals the official core for combined skins, an empty slot and the switch back', async () => {
        const build = (s: ScriptBuilder): void => {
            s.skins([1, 2]);
            s.setupPoseSlots();
            s.update(FRAME, 3);
            s.skins([3]);
            s.setupPoseSlots();
            s.update(FRAME, 3);
            s.skins([2, 1]);
            s.update(FRAME, 3);
            s.skin(-1);
            s.setupPoseSlots();
            s.update(FRAME, 2);
            s.skins([1]);
            s.setupPose();
            s.update(FRAME, 3);
        };
        const { model } = await importRig(FIXTURE);
        const labels = attachmentLabels(model);
        const engine = await createPoseEngine(model);
        const officialRig = loadPoseRig('4.3', fixtureFiles(FIXTURE));
        const failure = runScript(
            script('skin switch parity', build),
            engineSubject(engine, labels.ofObject),
            officialSubject(officialRig.createDriver(), labels.ofRef),
        );

        expect(failure).toBeNull();
    });
});

describe('the per-skin shown cache of an attachment timeline (4.3)', () => {
    it('resolves the keys of one timeline against each skin in a row of its own', async () => {
        const { model } = await importRig(FIXTURE);
        const rig = prepareRig(model);
        const engine = await createPoseEngine(model);
        const lookup = rig.lookup;
        const animation = model.animations.findIndex((clip) => clip.timelines.some((t) => t.kind === 'attachment'));

        expect(animation).toBeGreaterThanOrEqual(0);
        engine.setAnimation(0, animation, true);
        const timeline = attachmentTimelineOf(rig, animation);
        const lists = [
            [1, 2],
            [3, 4],
            [1, 2],
        ];

        for (const list of lists) {
            engine.setSkins(list);
            for (let i = 0; i < 8; i++) engine.update(FRAME);
            // an entry the play never reached stays undefined, and so is not part of the cache yet
            rowResolvesToSkin(lookup, timeline, timeline.shown[engine.state.skin + 1], engine.state.skin);
        }
    });

    it('drops the row of a freed combined skin and never leaks it to a reused index', async () => {
        // a fresh model object: its lookup is its own, so the idle set is empty when this test starts
        const model = await freshFixtureModel();
        const rig = prepareRig(model);
        const engine = await createPoseEngine(model);
        const lookup = rig.lookup;
        const animation = model.animations.findIndex((clip) => clip.timelines.some((t) => t.kind === 'attachment'));

        engine.setAnimation(0, animation, true);
        // the first combined skin, played so its shown row is filled
        engine.setSkins([1, 2]);
        for (let i = 0; i < 8; i++) engine.update(FRAME);
        const freedIndex = engine.state.skin;
        const timeline = attachmentTimelineOf(rig, animation);

        expect(timeline.shown[freedIndex + 1]).toBeDefined();
        const pairs = otherPairs(model, [1, 2]);

        expect(pairs.length).toBeGreaterThan(KEPT_SKINS);
        const walked = freeSkin(engine, lookup, freedIndex, pairs);

        // the first combined skin left the kept set and was freed, taking its attachment row with it
        expect(lookup.skin(freedIndex)).toBeUndefined();
        expect(walked).toBeLessThanOrEqual(pairs.length);
        expect(timeline.shown[freedIndex + 1]).toBeUndefined();
        // the same list again makes a new combined skin on a freed index, with no cached row
        engine.setSkins([1, 2]);
        const rebuilt = engine.state.skin;

        expect(lookup.skin(rebuilt)).toBeDefined();
        expect(timeline.shown[rebuilt + 1]).toBeUndefined();
        for (let i = 0; i < 8; i++) engine.update(FRAME);
        rowResolvesToSkin(lookup, timeline, timeline.shown[rebuilt + 1], rebuilt);
    });

    it('re-resolves after a skin cycle back to the same combined skin', async () => {
        const { model } = await importRig(FIXTURE);
        const rig = prepareRig(model);
        const engine = await createPoseEngine(model);
        const animation = model.animations.findIndex((clip) => clip.timelines.some((t) => t.kind === 'attachment'));

        engine.setAnimation(0, animation, true);
        engine.setSkins([1, 2]);
        for (let i = 0; i < 8; i++) engine.update(FRAME);
        const first = engine.state.skin;
        const before = clipOf(rig, animation)?.timelines.find((candidate) => candidate.kind === 'attachment')?.shown[
            first + 1
        ];

        engine.setSkins([3, 4]);
        for (let i = 0; i < 4; i++) engine.update(FRAME);
        engine.setSkins([1, 2]);
        for (let i = 0; i < 4; i++) engine.update(FRAME);
        // the same list gives the same index, and the cached row is still the one of that skin
        expect(engine.state.skin).toBe(first);
        expect(
            clipOf(rig, animation)?.timelines.find((candidate) => candidate.kind === 'attachment')?.shown[first + 1],
        ).toBe(before);
    });
});
