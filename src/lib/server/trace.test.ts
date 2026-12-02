import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	extractJsonFromModelText,
	orthogonalizeTracedPlan,
	runAiFloorPlanTrace,
	type TracedPlanInput
} from './trace.js';

describe('orthogonalizeTracedPlan', () => {
	it('straightens crooked hand-sketched walls (~5 deg off axis) and snaps near-touching corners watertightly', () => {
		// 10m x 8m room sketched with ~4-5 degree tilt and slight corner gaps (~0.15m)
		const input: TracedPlanInput = {
			walls: [
				// Top wall tilted ~4 deg
				{ x1: 0.1, y1: 0.12, x2: 0.9, y2: 0.08, exterior: true },
				// Right wall tilted ~4 deg with slight gap at top-right
				{ x1: 0.91, y1: 0.11, x2: 0.89, y2: 0.89, exterior: true },
				// Bottom wall tilted ~4 deg
				{ x1: 0.9, y1: 0.88, x2: 0.1, y2: 0.92, exterior: true },
				// Left wall tilted ~4 deg
				{ x1: 0.09, y1: 0.9, x2: 0.11, y2: 0.1, exterior: true }
			]
		};

		const { walls } = orthogonalizeTracedPlan(input, 10, 8);
		expect(walls).toHaveLength(4);

		const [top, right, bottom, left] = walls;
		// Top and bottom must be strictly horizontal
		expect(top.y1).toBe(top.y2);
		expect(bottom.y1).toBe(bottom.y2);
		// Left and right must be strictly vertical
		expect(left.x1).toBe(left.x2);
		expect(right.x1).toBe(right.x2);

		// Corners must close watertightly (exact shared coordinates)
		expect(top.x2).toBe(right.x1);
		expect(top.y2).toBe(right.y1);
		expect(right.x2).toBe(bottom.x1);
		expect(right.y2).toBe(bottom.y1);
		expect(bottom.x2).toBe(left.x1);
		expect(bottom.y2).toBe(left.y1);
		expect(left.x2).toBe(top.x1);
		expect(left.y2).toBe(top.y1);

		// Exterior walls get 6" (0.1524m) thickness
		expect(top.thickness).toBeCloseTo(0.1524, 4);
		expect(top.exterior).toBe(true);
	});

	it('preserves intentional 45-degree diagonal walls without snapping them to orthogonal', () => {
		const input: TracedPlanInput = {
			walls: [{ x1: 0.2, y1: 0.2, x2: 0.6, y2: 0.6, exterior: false }]
		};

		const { walls } = orthogonalizeTracedPlan(input, 10, 10);
		expect(walls).toHaveLength(1);
		expect(walls[0].x1).toBeCloseTo(2, 3);
		expect(walls[0].y1).toBeCloseTo(2, 3);
		expect(walls[0].x2).toBeCloseTo(6, 3);
		expect(walls[0].y2).toBeCloseTo(6, 3);
		expect(walls[0].thickness).toBeCloseTo(0.1143, 4);
	});

	it('filters micro-noise segments (< 0.3m) and deduplicates overlapping/reversed walls', () => {
		const input: TracedPlanInput = {
			walls: [
				{ x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.1, exterior: false },
				// Reversed duplicate of same wall, marked exterior
				{ x1: 0.9, y1: 0.102, x2: 0.1, y2: 0.098, exterior: true },
				// Micro noise segment (0.1m long in 10m plan)
				{ x1: 0.5, y1: 0.5, x2: 0.51, y2: 0.5, exterior: false },
				// Zero-length degenerate segment
				{ x1: 0.3, y1: 0.3, x2: 0.3, y2: 0.3, exterior: false }
			]
		};

		const { walls } = orthogonalizeTracedPlan(input, 10, 10);
		expect(walls).toHaveLength(1);
		expect(walls[0].exterior).toBe(true);
	});

	it('attaches doors and windows onto nearest valid walls with clamped t in [0.1, 0.9] and creates room anchors', () => {
		const input: TracedPlanInput = {
			walls: [
				{ x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.1, exterior: true },
				{ x1: 0.9, y1: 0.1, x2: 0.9, y2: 0.9, exterior: true },
				{ x1: 0.9, y1: 0.9, x2: 0.1, y2: 0.9, exterior: true },
				{ x1: 0.1, y1: 0.9, x2: 0.1, y2: 0.1, exterior: true }
			],
			openings: [
				// Door near top wall center
				{ x: 0.5, y: 0.11, kind: 'door_single', widthNorm: 0.09 },
				// Window near right wall very close to corner (should clamp t to [0.1, 0.9])
				{ x: 0.89, y: 0.12, kind: 'window', widthNorm: 0.12 },
				// Floating opening far away from any wall (should be ignored)
				{ x: 0.5, y: 0.5, kind: 'door_single' }
			],
			rooms: [
				{ name: 'Primary Bedroom', x: 0.3, y: 0.5 },
				{ name: 'Kitchen', x: 0.7, y: 0.5 }
			]
		};

		const { walls, openings, rooms } = orthogonalizeTracedPlan(input, 10, 10);
		expect(walls).toHaveLength(4);
		expect(openings).toHaveLength(2);

		const door = openings[0];
		expect(door.wallId).toBe('wall_trace_1');
		expect(door.kind).toBe('door_single');
		expect(door.t).toBeCloseTo(0.5, 2);
		expect(door.sillHeight).toBe(0);
		expect(door.tag).toBe('D1');

		const win = openings[1];
		expect(win.wallId).toBe('wall_trace_2');
		expect(win.kind).toBe('window_single');
		expect(win.t).toBeGreaterThanOrEqual(0.1);
		expect(win.t).toBeLessThanOrEqual(0.9);
		expect(win.sillHeight).toBeGreaterThan(0);
		expect(win.tag).toBe('W1');

		expect(rooms).toHaveLength(2);
		expect(rooms[0].name).toBe('Primary Bedroom');
		expect(rooms[0].floorMaterial).toBe('carpet');
		expect(rooms[1].name).toBe('Kitchen');
		expect(rooms[1].floorMaterial).toBe('tile');
	});

	it('handles empty or malformed inputs gracefully without throwing', () => {
		const res = orthogonalizeTracedPlan(
			{
				walls: [{ x1: Number.NaN, y1: 0, x2: 1, y2: 1 }],
				openings: [{ x: 0.5, y: 0.5, kind: 'door' }],
				rooms: [{ name: '   ', x: 0.5, y: 0.5 }]
			},
			Number.NaN
		);
		expect(res.walls).toEqual([]);
		expect(res.openings).toEqual([]);
		expect(res.rooms).toEqual([]);
	});
});

describe('extractJsonFromModelText', () => {
	it('parses JSON wrapped in markdown code fences or surrounding prose', () => {
		const fenced = 'Here is the plan:\n```json\n{"walls":[{"x1":0,"y1":0,"x2":1,"y2":0}]}\n```';
		expect(extractJsonFromModelText(fenced).walls).toHaveLength(1);

		const prose = 'Result: {"walls":[],"openings":[],"rooms":[{"name":"Den","x":0.5,"y":0.5}]} done.';
		expect(extractJsonFromModelText(prose).rooms?.[0]?.name).toBe('Den');
	});
});

describe('runAiFloorPlanTrace fallback', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('falls back to secondary model when primary returns zero walls', async () => {
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ text: '{"walls":[],"openings":[],"rooms":[]}', model: 'vision-primary' }), {
					status: 200
				})
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						text: JSON.stringify({
							walls: [
								{ x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.1, exterior: true },
								{ x1: 0.9, y1: 0.1, x2: 0.9, y2: 0.9, exterior: true }
							],
							openings: [],
							rooms: []
						}),
						model: 'vision-fallback'
					}),
					{ status: 200 }
				)
			);

		const res = await runAiFloorPlanTrace('AAAA', 12, 4 / 3);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(res.walls).toHaveLength(2);
		expect(res.modelUsed).toBe('vision-fallback');
	});
});
