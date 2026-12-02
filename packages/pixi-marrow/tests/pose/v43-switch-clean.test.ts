import { describe, expect, it } from 'vitest';
import {
    createPoseEngine,
    importSkeleton,
    LOCAL_STRIDE,
    type PoseEngine,
    type PoseEvent,
    type SkeletonModel,
} from '../../src/core';
import { loadPoseRig } from '../parity/pose-official';
import { attachmentLabels, engineSubject, officialSubject, runScript } from '../parity/pose-run';
import { type ScriptBuilder, script } from '../parity/pose-script';

/*
 * A switch of the animation of a track starts the new animation from a clean current state.
 *
 * The rule is the one of the official 4.3 `AnimationState`, which the engine ports to the bit:
 *
 * - With an instant switch (no mix duration) the old entry mixes out at alpha 0 from the setup
 *   pose, so every property it wrote and the new entry does not write goes back to setup. A
 *   property the new entry keys starts from the setup pose plus its first key.
 * - With a timed mix the old entry fades its properties toward the setup pose while the new entry
 *   fades in, again from the setup pose. At the end of the mix a property only the old entry
 *   keyed stands at its setup value.
 * - Attachment, color and alpha timelines follow the same rule through their own modes, and a
 *   null attachment key shows an empty slot.
 * - The entry that is replaced reports interrupt, then end and dispose, and its event and
 *   completion callbacks never fire again. The current entry alone reports its events.
 *
 * The last test of each group also runs the same calls on the official core and compares the whole
 * pose, so the documented behavior cannot drift away from the specification.
 */

/** One page and the regions the rig below refers to. */
const ATLAS = [
    'page.png',
    '\tsize: 8, 8',
    ...'head hat head2 hat2'.split(' ').flatMap((name) => [name, '\tbounds: 0, 0, 8, 8']),
].join('\n');

/**
 * A rig built for the switch tests.
 *
 * Bones: `keyed` is rotated, translated, scaled and sheared by `old` only. `other` is moved by
 * `new` only. Slots: `face` gets a color and an alpha from `old`, and an attachment timeline from
 * `new` that first clears the slot and then shows its attachment. `head` keeps one attachment the
 * whole time. Each animation carries one event, so the test can tell whose events fire.
 */
const RIG = `{
"skeleton": { "spine": "4.3.39-beta" },
"bones": [
    { "name": "root" },
    { "name": "keyed", "parent": "root", "x": 1, "y": 2, "rotation": 10, "scaleX": 1, "scaleY": 1, "shearX": 3, "shearY": 4 },
    { "name": "other", "parent": "root", "x": 5 }
],
"slots": [
    { "name": "head", "bone": "root", "attachment": "head" },
    { "name": "face", "bone": "keyed", "color": "ffffffff", "attachment": "head" }
],
"skins": [
    { "name": "default", "attachments": {
        "head": { "head": { "width": 4, "height": 4 } },
        "face": { "head": { "width": 4, "height": 4 } }
    } },
    { "name": "hat", "attachments": {
        "head": { "head": { "path": "hat", "width": 4, "height": 4 } },
        "face": { "head": { "path": "hat2", "width": 4, "height": 4 } }
    } }
],
"events": { "oldEvent": {}, "newEvent": {} },
"animations": {
    "old": {
        "bones": {
            "keyed": {
                "rotate": [{ "value": 40 }, { "time": 0.5, "value": 90 }],
                "translate": [{ "x": 20, "y": 10 }],
                "scale": [{ "x": 2, "y": 2 }],
                "shear": [{ "x": 12, "y": 8 }],
                "inherit": [{ "inherit": "onlyTranslation" }]
            }
        },
        "slots": {
            "face": {
                "rgba": [{ "color": "ff000080" }],
                "alpha": [{ "value": 0.5 }]
            }
        },
        "events": [{ "time": 0.2, "name": "oldEvent" }]
    },
    "new": {
        "bones": {
            "other": { "translate": [{ "x": 30 }] }
        },
        "slots": {
            "face": {
                "attachment": [{ "name": null }, { "time": 0.3, "name": "head" }]
            }
        },
        "events": [{ "time": 0.2, "name": "newEvent" }]
    }
}
}`;

/** The local numbers of one bone, in the order of {@link LOCAL_STRIDE}. */
function localOf(engine: PoseEngine, bone: number): number[] {
    return [...engine.state.local.subarray(bone * LOCAL_STRIDE, (bone + 1) * LOCAL_STRIDE)];
}

/** The setup local numbers of one bone from the model. */
function setupLocal(model: SkeletonModel, bone: number): number[] {
    return [...model.bones.setup.subarray(bone * LOCAL_STRIDE, (bone + 1) * LOCAL_STRIDE)];
}

/** The r, g, b, a color of one slot. */
const colorOf = (engine: PoseEngine, slot: number): number[] => [
    ...engine.state.colors.subarray(slot * 4, slot * 4 + 4),
];

/** The indices of the two animations and the two slots, by name. */
function animIndex(model: SkeletonModel, name: string): number {
    const at = model.animations.findIndex((animation) => animation.name === name);

    if (at < 0) throw new Error(`no animation ${name}`);

    return at;
}

/** Plays the old animation long enough for every key to have written the pose. */
async function engineOnOld(): Promise<{ engine: PoseEngine; model: SkeletonModel }> {
    const model = await importSkeleton(RIG);
    const engine = await createPoseEngine(model);

    engine.setAnimation(0, animIndex(model, 'old'), false);
    for (let i = 0; i < 30; i++) engine.update(1 / 30);
    engine.takeEvents();

    return { engine, model };
}

/** Runs the same script on this engine and on the official 4.3 core, comparing the whole pose. */
async function equalsOfficial(build: (s: ScriptBuilder) => void): Promise<void> {
    const model = await importSkeleton(RIG);
    const labels = attachmentLabels(model);
    const rig = loadPoseRig('4.3', { skeleton: RIG, atlas: ATLAS });
    const engine = await createPoseEngine(model);
    const failure = runScript(
        script('switch parity', build),
        engineSubject(engine, labels.ofObject),
        officialSubject(rig.createDriver(), labels.ofRef),
    );

    if (failure !== null) expect.fail(failure);
}

describe('an instant switch of the animation of a track (4.3)', () => {
    it('writes the bone properties the new animation keys over the setup pose', async () => {
        const { engine, model } = await engineOnOld();
        const other = model.bones.names.indexOf('other');

        expect(localOf(engine, other)).toEqual(setupLocal(model, other));
        engine.setAnimation(0, animIndex(model, 'new'), false);
        engine.update(1 / 30);
        // the first key of `new` is at time 0: `other` is posed from the setup pose plus the key
        expect(localOf(engine, other)[0] ?? Number.NaN).toBeCloseTo(
            (setupLocal(model, other)[0] ?? Number.NaN) + 30,
            10,
        );
    });

    it('returns the bone properties the new animation does not key to the setup pose', async () => {
        const { engine, model } = await engineOnOld();
        const keyed = model.bones.names.indexOf('keyed');
        const before = localOf(engine, keyed);

        // the old animation moved every local property of `keyed` away from setup, including inherit
        expect(before).not.toEqual(setupLocal(model, keyed));
        expect(engine.state.inherit[keyed]).not.toBe(model.bones.inherit[keyed]);
        engine.setAnimation(0, animIndex(model, 'new'), false);
        engine.update(1 / 30);
        // `new` has no timeline for `keyed`: the instant mix out wrote its setup values and inherit mode
        expect(localOf(engine, keyed)).toEqual(setupLocal(model, keyed));
        expect(engine.state.inherit[keyed]).toBe(model.bones.inherit[keyed]);
    });

    it('returns the color and alpha the new animation does not key to the setup color', async () => {
        const { engine, model } = await engineOnOld();
        const face = model.slots.names.indexOf('face');

        expect(colorOf(engine, face)).not.toEqual([...model.slots.colors.subarray(face * 4, face * 4 + 4)]);
        engine.setAnimation(0, animIndex(model, 'new'), false);
        engine.update(1 / 30);
        expect(colorOf(engine, face)).toEqual([...model.slots.colors.subarray(face * 4, face * 4 + 4)]);
    });

    it('clears a slot on a null attachment key and shows it again on the next key', async () => {
        const { engine, model } = await engineOnOld();
        const face = model.slots.names.indexOf('face');

        expect(engine.state.attachments[face]).not.toBeNull();
        engine.setAnimation(0, animIndex(model, 'new'), false);
        // the first key of the attachment timeline is a null key at time 0
        engine.update(1 / 30);
        expect(engine.state.attachments[face]).toBeNull();
        for (let i = 0; i < 12; i++) engine.update(1 / 30);
        // past the second key the slot shows again, resolved from the active skin
        expect(engine.state.attachments[face]).not.toBeNull();
    });

    it('poses the same as a fresh engine that only plays the new animation', async () => {
        const { engine, model } = await engineOnOld();
        const fresh = await createPoseEngine(model);

        engine.setAnimation(0, animIndex(model, 'new'), false);
        fresh.setAnimation(0, animIndex(model, 'new'), false);
        for (let i = 0; i < 10; i++) {
            engine.update(1 / 30);
            fresh.update(1 / 30);
        }
        const other = model.bones.names.indexOf('other');
        const face = model.slots.names.indexOf('face');

        expect(localOf(engine, other)).toEqual(localOf(fresh, other));
        expect(engine.state.attachments[face]).toEqual(fresh.state.attachments[face]);
        expect([...engine.state.colors]).toEqual([...fresh.state.colors]);
    });

    it('equals the official core for the whole pose, with and without a timed mix', async () => {
        await equalsOfficial((s) => {
            s.set(0, 0, false);
            s.update(1 / 30, 30);
            // an instant switch: the unkeyed properties return to setup at once
            s.set(0, 1, false);
            s.update(1 / 30, 12);
        });
        await equalsOfficial((s) => {
            s.defaultMix(0.3);
            s.set(0, 0, false);
            s.update(1 / 30, 30);
            // a timed switch: the old values fade to setup while the new animation fades in
            s.set(0, 1, false);
            s.update(1 / 30, 30);
        });
    });
});

describe('the events of an animation switch (4.3)', () => {
    it('reports interrupt on the switch and the end and dispose of the old entry once', async () => {
        const { engine, model } = await engineOnOld();
        const oldIndex = animIndex(model, 'old');

        engine.setAnimation(0, animIndex(model, 'new'), false);
        expect(engine.takeEvents().map((event) => event.type)).toEqual(['interrupt', 'start']);
        // the instant mix resolves over the next updates, which end and dispose the replaced entry
        const seen: PoseEvent[] = [];

        for (let i = 0; i < 5; i++) {
            engine.update(1 / 30);
            seen.push(...engine.takeEvents());
        }
        expect(seen.filter((event) => event.type === 'end').map((event) => event.animation)).toEqual([oldIndex]);
        expect(seen.filter((event) => event.type === 'dispose').map((event) => event.animation)).toEqual([oldIndex]);
        // the new entry started exactly once, on the switch, not again afterwards
        expect(seen.filter((event) => event.type === 'start')).toHaveLength(0);
    });

    it('fires the event timeline of the current animation only', async () => {
        const { engine, model } = await engineOnOld();
        const fired: PoseEvent[] = [];

        engine.setAnimation(0, animIndex(model, 'new'), true);
        for (let i = 0; i < 60; i++) {
            engine.update(1 / 30);
            fired.push(...engine.takeEvents());
        }
        const eventAnimations = fired.filter((event) => event.type === 'event').map((event) => event.animation);

        expect(eventAnimations.length).toBeGreaterThan(0);
        expect(new Set(eventAnimations)).toEqual(new Set([animIndex(model, 'new')]));
        expect(eventAnimations).not.toContain(animIndex(model, 'old'));
    });

    it('bases the completion callback on the current entry only', async () => {
        const { engine, model } = await engineOnOld();

        engine.setAnimation(0, animIndex(model, 'new'), false);
        for (let i = 0; i < 60; i++) engine.update(1 / 30);
        const complete = engine.takeEvents().filter((event) => event.type === 'complete');

        expect(complete.map((event) => event.animation)).toEqual([animIndex(model, 'new')]);
    });

    it('equals the official core for the order and the entry of every event', async () => {
        await equalsOfficial((s) => {
            s.set(0, 0, true);
            s.update(1 / 30, 30);
            s.set(0, 1, true);
            s.update(1 / 30, 60);
        });
    });
});
