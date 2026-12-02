const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Delaunay, Delaunator } = require('../dist/index.cjs');

// Flat coordinate layout: [x0, y0, x1, y1, ...].

const BOUNDS = [-20, -20, 120, 120]; // area 19600, points live well inside

function ringArea(ring) {
    let sum = 0;
    for (let i = 0; i < ring.length - 1; i++) {
        sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    }
    return Math.abs(sum) / 2;
}

function boundsArea(bounds) {
    return (bounds[2] - bounds[0]) * (bounds[3] - bounds[1]);
}

// Deterministic PRNG so the randomized fixtures are stable across machines.
function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function randomFlat(count, seed, min = 8, max = 92) {
    const rnd = mulberry32(seed);
    const flat = [];
    for (let i = 0; i < count; i++) flat.push(min + rnd() * (max - min), min + rnd() * (max - min));
    return flat;
}

function samePoint(a, b) {
    const tol = 1e-9 * Math.max(1, Math.abs(a[0]), Math.abs(b[0]), Math.abs(a[1]), Math.abs(b[1]));
    return Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;
}

// Independent brute-force Voronoi neighbor oracle: two cells are neighbors
// exactly when their closed clipped rings share a non-degenerate edge. This
// is computed straight from the polygons rather than from Delaunay adjacency.
function bruteNeighborSets(v, n) {
    const edgeLists = [];
    for (let i = 0; i < n; i++) {
        const ring = v.cellPolygon(i);
        const edges = [];
        for (let k = 0; k < ring.length - 1; k++) {
            const p = ring[k];
            const q = ring[k + 1];
            if (p[0] === q[0] && p[1] === q[1]) continue; // repeated closing point
            edges.push([p, q]);
        }
        edgeLists.push(edges);
    }
    const sets = Array.from({ length: n }, () => new Set());
    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            let shared = false;
            outer: for (const [p, q] of edgeLists[i]) {
                for (const [r, s] of edgeLists[j]) {
                    if (
                        (samePoint(p, r) && samePoint(q, s)) ||
                        (samePoint(p, s) && samePoint(q, r))
                    ) {
                        shared = true;
                        break outer;
                    }
                }
            }
            if (shared) {
                sets[i].add(j);
                sets[j].add(i);
            }
        }
    }
    return sets;
}

// Full acceptance invariant for the current state of a reused Delaunay/Voronoi
// pair: cell count, closure, finiteness, area partition, neighbor agreement
// with the brute-force edge oracle, find/contains/nearest consistency and
// exact-length cache lifecycle.
function assertDiagramConsistent(d, v, coords, bounds, label) {
    const n = coords.length / 2;
    const expectedArea = boundsArea(bounds);

    const cells = [...v.cellPolygons()];
    assert.equal(cells.length, n, `${label}: cellPolygons yields one cell per point`);

    let areaSum = 0;
    for (let i = 0; i < n; i++) {
        const cell = v.cellPolygon(i);
        assert.ok(Array.isArray(cell), `${label}: cell ${i} exists`);
        assert.ok(
            cell.length >= 4,
            `${label}: cell ${i} has at least 3 vertices plus closing point`,
        );
        assert.deepEqual(cell[0], cell[cell.length - 1], `${label}: cell ${i} is closed`);
        for (const p of cell) {
            assert.ok(Array.isArray(p) && p.length === 2, `${label}: cell ${i} vertex is [x, y]`);
            assert.ok(
                Number.isFinite(p[0]) && Number.isFinite(p[1]),
                `${label}: cell ${i} coordinates are finite`,
            );
        }
        const area = ringArea(cell);
        assert.ok(area > 1e-8, `${label}: cell ${i} has positive area (${area})`);
        areaSum += area;
    }
    assert.ok(
        Math.abs(areaSum - expectedArea) <= 1e-7 * expectedArea + 1e-6,
        `${label}: sum of cell areas ${areaSum} equals clipping bounds area ${expectedArea}`,
    );

    const expectedNeighbors = bruteNeighborSets(v, n);
    for (let i = 0; i < n; i++) {
        const got = [...v.neighbors(i)].sort((a, b) => a - b);
        const expected = [...expectedNeighbors[i]].sort((a, b) => a - b);
        assert.deepEqual(
            got,
            expected,
            `${label}: Voronoi neighbors of cell ${i} match brute force`,
        );

        const delaunayNeighbors = [...d.neighbors(i)];
        for (const j of delaunayNeighbors) {
            assert.ok(
                Number.isInteger(j) && j >= 0 && j < n,
                `${label}: Delaunay neighbor ${j} of ${i} is in current range`,
            );
        }
        for (const j of expectedNeighbors[i]) {
            assert.ok(
                delaunayNeighbors.includes(j),
                `${label}: Delaunay adjacency of ${i} includes Voronoi neighbor ${j}`,
            );
        }
    }

    // Location queries: every returned index must own the query point, and the
    // index must be a nearest site (brute force over the current coordinates).
    const rnd = mulberry32(0x51a7c0de);
    const queries = [];
    for (let i = 0; i < n; i++) queries.push([coords[2 * i], coords[2 * i + 1], i]);
    for (let k = 0; k < 120; k++) {
        queries.push([
            bounds[0] + rnd() * (bounds[2] - bounds[0]),
            bounds[1] + rnd() * (bounds[3] - bounds[1]),
            null,
        ]);
    }
    for (const [qx, qy, siteIndex] of queries) {
        const idx = d.find(qx, qy);
        assert.ok(
            Number.isInteger(idx) && idx >= 0 && idx < n,
            `${label}: find(${qx}, ${qy}) returns in-range index, got ${idx}`,
        );
        assert.equal(
            v.contains(idx, qx, qy),
            true,
            `${label}: cell ${idx} contains query (${qx}, ${qy})`,
        );

        let best = 0;
        let bestDist2 = Infinity;
        for (let i = 0; i < n; i++) {
            const dx = qx - coords[2 * i];
            const dy = qy - coords[2 * i + 1];
            const dist2 = dx * dx + dy * dy;
            if (dist2 < bestDist2) {
                bestDist2 = dist2;
                best = i;
            }
        }
        const dx = qx - coords[2 * idx];
        const dy = qy - coords[2 * idx + 1];
        assert.ok(
            dx * dx + dy * dy <= bestDist2 + 1e-6,
            `${label}: find index ${idx} is a nearest site (brute-force best ${best})`,
        );
        if (siteIndex !== null)
            assert.equal(idx, siteIndex, `${label}: find at site ${siteIndex} returns that site`);
    }

    // Caches must be exactly sized for the current triangulation/point count.
    assert.equal(
        v.circumcenters.length,
        (d.triangles.length / 3) * 2,
        `${label}: circumcenter cache length follows triangle count`,
    );
    assert.equal(
        v.vectors.length,
        coords.length * 2,
        `${label}: ray vector cache length follows point count`,
    );
    assert.ok(
        v._circumcenters === v.circumcenters,
        `${label}: circumcenter backing array is the active cache`,
    );
    assert.ok(
        v.circumcenters.every(Number.isFinite),
        `${label}: every cached circumcenter is finite`,
    );
}

test('editing coordinates and adding points then update() rebuilds cells, neighbors and find consistently', () => {
    const initial = randomFlat(14, 101);
    const d = Delaunay.from(initial);
    const v = d.voronoi(BOUNDS);

    assertDiagramConsistent(d, v, d.points, BOUNDS, 'initial 14 points');

    // Record the baseline areas and neighbor sets, as in the acceptance flow.
    const baselineAreas = [...v.cellPolygons()].map(ringArea);
    const baselineNeighbors = Array.from({ length: 14 }, (_, i) =>
        [...v.neighbors(i)].sort((a, b) => a - b),
    );
    assert.ok(baselineAreas.every((a) => a > 0));
    assert.ok(baselineNeighbors.some((ns) => ns.length > 0));

    // Edit coordinates in place (same backing array, same point count).
    const moves = new Map([
        [0, [12.5, 14.25]],
        [4, [47.5, 53.25]],
        [9, [88.25, 91.75]],
        [13, [33.5, 28.75]],
    ]);
    for (const [i, [x, y]] of moves) {
        d.points[2 * i] = x;
        d.points[2 * i + 1] = y;
    }

    // Add three points by replacing the points array (cardinality change).
    const added = [20.5, 62.25, 82.25, 58.5, 62.5, 22.75];
    const nextPoints = new Float64Array(d.points.length + added.length);
    nextPoints.set(d.points, 0);
    nextPoints.set(added, d.points.length);
    d.points = nextPoints;

    // Rebuild through both update entry points: Delaunay.update() rebuilds the
    // triangulation; Voronoi.update() additionally rebuilds circumcenters/rays
    // and itself calls Delaunay.update() (so this also covers a repeated rebuild).
    assert.equal(d.update(), d);
    assert.equal(v.update(), v);

    assert.equal(d.points.length / 2, 17);
    assert.ok(
        d._delaunator.coords === d.points,
        'Delaunator coordinates alias the current points after update',
    );
    assert.equal(d.points[0], 12.5, 'in-place coordinate edit is visible');
    assert.equal(d.points[2 * 14], added[0], 'appended point coordinates are visible');

    assertDiagramConsistent(d, v, d.points, BOUNDS, 'after coordinate moves and 3 additions');

    // The rebuild must reflect the edits rather than replay the baseline.
    const rebuiltAreas = [...v.cellPolygons()].map(ringArea);
    assert.equal(rebuiltAreas.length, 17);
    assert.ok(
        Math.abs(rebuiltAreas[0] - baselineAreas[0]) > 1e-6,
        'moved point 0 cell area changed after rebuild',
    );
    const rebuiltNeighbors = Array.from({ length: 14 }, (_, i) =>
        [...v.neighbors(i)].sort((a, b) => a - b),
    );
    assert.notDeepEqual(
        rebuiltNeighbors.slice(0, 14),
        baselineNeighbors,
        'neighbor relations were rebuilt, not reused',
    );

    // Repeated updates without further edits are deterministic and stable.
    const snapshot = JSON.stringify(
        [...v.cellPolygons()].map((cell) => cell.map((p) => p.map((x) => Number(x.toFixed(12))))),
    );
    v.update();
    const snapshotAgain = JSON.stringify(
        [...v.cellPolygons()].map((cell) => cell.map((p) => p.map((x) => Number(x.toFixed(12))))),
    );
    assert.equal(snapshotAgain, snapshot, 'repeated update rebuilds the same polygons');
    assertDiagramConsistent(d, v, d.points, BOUNDS, 'after a repeated update');
});

test('shrinking the point set on the same Voronoi object removes old cells, neighbors and cache residue', () => {
    const coords = randomFlat(18, 202);
    const d = Delaunay.from(coords);
    const v = d.voronoi(BOUNDS);
    assertDiagramConsistent(d, v, d.points, BOUNDS, 'before shrink 18 points');

    const oldCircumcenters = v._circumcenters;
    const oldVectors = v.vectors;
    const oldCircumLength = v.circumcenters.length;
    assert.ok(v.cellPolygon(17) !== null, 'old maximum index had a cell before shrink');
    assert.ok(oldCircumLength > 2, 'large triangulation used a sizable circumcenter cache');

    // Shrink to five points: four corners plus the center.
    d.points = new Float64Array([20, 20, 80, 20, 80, 80, 20, 80, 50, 50]);
    v.update();
    assertDiagramConsistent(d, v, d.points, BOUNDS, 'after shrink to 5 points');

    // Caches are fresh, exactly sized and no longer retain the old arrays.
    assert.notEqual(
        v._circumcenters,
        oldCircumcenters,
        'circumcenter cache is reallocated on shrink',
    );
    assert.notEqual(v.vectors, oldVectors, 'ray vector cache is reallocated on shrink');
    assert.equal(v.circumcenters.length, (d.triangles.length / 3) * 2);
    assert.equal(v.vectors.length, d.points.length * 2);
    assert.ok(
        v.circumcenters.length < oldCircumLength,
        'circumcenter cache shrank with the triangle count',
    );

    // Indices belonging to the old, larger set are dead: no cells, no neighbors.
    for (const staleIndex of [5, 10, 17, 31]) {
        assert.equal(
            v.cellPolygon(staleIndex),
            null,
            `cellPolygon(${staleIndex}) is null after shrink`,
        );
        assert.equal(
            [...v.neighbors(staleIndex)].length,
            0,
            `v.neighbors(${staleIndex}) is empty after shrink`,
        );
        assert.equal(
            [...d.neighbors(staleIndex)].length,
            0,
            `d.neighbors(${staleIndex}) is empty after shrink`,
        );
        assert.equal(
            v.contains(staleIndex, 50, 50),
            false,
            `v.contains(${staleIndex}, ...) is false after shrink`,
        );
    }
    for (let i = 0; i < 5; i++) {
        for (const j of v.neighbors(i))
            assert.ok(j >= 0 && j < 5, `shrunk Voronoi neighbor ${j} of ${i} stays in range`);
        for (const j of d.neighbors(i))
            assert.ok(j >= 0 && j < 5, `shrunk Delaunay neighbor ${j} of ${i} stays in range`);
        // Each new site is located by find and its own cell contains it.
        const x = d.points[2 * i];
        const y = d.points[2 * i + 1];
        assert.equal(d.find(x, y), i, `find locates shrunk site ${i}`);
        assert.equal(v.contains(i, x, y), true, `cell ${i} contains its own site after shrink`);
    }

    // Shrink again to a non-collinear triangle on the same objects.
    d.points = new Float64Array([25, 25, 75, 25, 50, 75]);
    v.update();
    assertDiagramConsistent(d, v, d.points, BOUNDS, 'after shrink to 3 points');
    assert.equal(v.circumcenters.length, 2, 'single triangle -> two circumcenter floats');

    // Degenerate two-point line: two strip cells partition the whole bounds.
    d.points = new Float64Array([30, 45, 90, 55]);
    v.update();
    assertDiagramConsistent(d, v, d.points, BOUNDS, 'after shrink to 2 points');

    // Degenerate singleton: the single cell is the entire clipping rectangle.
    d.points = new Float64Array([55, 60]);
    v.update();
    assertDiagramConsistent(d, v, d.points, BOUNDS, 'after shrink to 1 point');
    const onlyCell = v.cellPolygon(0);
    assert.ok(onlyCell);
    assert.ok(
        Math.abs(ringArea(onlyCell) - boundsArea(BOUNDS)) < 1e-9,
        'singleton cell covers the whole bounds',
    );
    assert.deepEqual([...v.neighbors(0)], [], 'singleton cell has no self/old neighbors');

    // Shrink to the empty set must not throw and yields no cells/caches.
    d.points = new Float64Array(0);
    v.update();
    assert.deepEqual([...v.cellPolygons()], [], 'empty point set yields no cells');
    assert.equal(v.circumcenters.length, 0);
    assert.equal(v.vectors.length, 0);
    assert.equal(d.find(0, 0), -1);
});

test('collinear jitter rebuild republishes the Delaunator and stays consistent across later updates', () => {
    const bounds = [-10, -10, 110, 110];

    // Exactly collinear horizontal points trigger the jitter rebuild in _init.
    const horizontal = [];
    for (let i = 0; i < 8; i++) horizontal.push(10 + i * 12, 50);
    const d = Delaunay.from(horizontal);
    const v = d.voronoi(bounds);

    assert.ok(
        d.collinear instanceof Int32Array && d.collinear.length === 8,
        'collinear order index is recorded',
    );
    assert.ok(d._delaunator instanceof Delaunator, 'active triangulator is a Delaunator');
    assert.ok(d._delaunator.coords === d.points, 'jittered Delaunator aliases the current points');
    assertDiagramConsistent(d, v, d.points, bounds, 'collinear horizontal after jitter');

    const jitteredInstance = d._delaunator;

    // Replace with a fresh exactly-collinear vertical set (cardinality unchanged
    // but a different array and geometry): the update must rebuild from it and
    // publish a new jittered Delaunator instead of reusing the old instance.
    const vertical = [];
    for (let i = 0; i < 8; i++) vertical.push(45, 8 + i * 12);
    d.points = new Float64Array(vertical);
    v.update();

    assert.ok(
        d.collinear instanceof Int32Array && d.collinear.length === 8,
        'second collinear set triggers jitter again',
    );
    assert.ok(d._delaunator instanceof Delaunator, 'new active triangulator is a Delaunator');
    assert.ok(d._delaunator.coords === d.points, 'new Delaunator aliases the replaced points');
    assert.notEqual(
        d._delaunator,
        jitteredInstance,
        'collinear jitter rebuild replaces the internal Delaunator reference',
    );
    assertDiagramConsistent(d, v, d.points, bounds, 'collinear vertical after replacement update');

    // Overwrite the current (jittered) array in place with a diagonal collinear
    // line and rebuild; this exercises the in-place mutation path on top of a
    // previously jittered instance.
    for (let i = 0; i < 8; i++) {
        d.points[2 * i] = 10 + i * 11;
        d.points[2 * i + 1] = 10 + i * 11;
    }
    v.update();
    assert.ok(d.collinear instanceof Int32Array, 'diagonal collinear edit triggers jitter');
    assert.ok(
        d._delaunator.coords === d.points,
        'Delaunator reference stays synced after in-place collinear edit',
    );
    assertDiagramConsistent(d, v, d.points, bounds, 'collinear diagonal after in-place edit');

    // A further update with no edit must keep using a triangulation over the
    // current points (the jittered general-position coordinates), never the
    // pre-jitter instance.
    v.update();
    assert.ok(
        d._delaunator.coords === d.points,
        'repeated update keeps Delaunator and points in sync',
    );
    assert.ok(d.triangles.length > 0, 'repeated update produces a real triangulation');
    assertDiagramConsistent(d, v, d.points, bounds, 'collinear flow after a repeated update');
});

test('invalid bounds still throw and out-of-range cell indices return null or empty', () => {
    const d = Delaunay.from([0, 0, 4, 0, 4, 4, 0, 4, 2, 2]);
    assert.throws(() => d.voronoi([10, 0, 0, 10]), /invalid bounds/, 'xmax < xmin throws');
    assert.throws(() => d.voronoi([0, 10, 10, 0]), /invalid bounds/, 'ymax < ymin throws');

    const v = d.voronoi([-1, -1, 5, 5]);
    assert.equal(v.cellPolygon(-1), null, 'negative index -> null');
    assert.equal(v.cellPolygon(5), null, 'index at point count -> null');
    assert.equal(v.cellPolygon(99), null, 'large out-of-range index -> null');
    assert.equal(v.cellPolygon(1.5), null, 'non-integer index -> null');
    assert.equal(v.cellPolygon(NaN), null, 'NaN index -> null');

    assert.equal(v.contains(99, 2, 2), false, 'contains with out-of-range cell is false');
    assert.equal(v.contains(-1, 2, 2), false, 'contains with negative cell is false');
    assert.deepEqual([...v.neighbors(99)], [], 'neighbors of out-of-range cell is empty');
    assert.deepEqual([...d.neighbors(99)], [], 'Delaunay neighbors of out-of-range index is empty');

    // Valid queries on the unchanged five-point diagram still work.
    assert.equal(v.contains(4, 2, 2), true, 'center site cell contains its own location');
    assert.equal(d.find(2, 2), 4, 'find locates the center site');
    const cells = [...v.cellPolygons()];
    assert.equal(cells.length, 5);
    let areaSum = 0;
    for (const cell of cells) areaSum += ringArea(cell);
    assert.ok(
        Math.abs(areaSum - 36) < 1e-6,
        'known five-point diagram still partitions [-1,5]^2 (area 36)',
    );
});
