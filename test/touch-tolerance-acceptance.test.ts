// Acceptance checks A1–A5 for the touch/pen hit-tolerance flow (task 65027):
// the touchHitTolerance band flows from the pointer entry through every hit-test
// branch, the mouse always keeps the 6 px slop and never counts fill backgrounds,
// selected filled shapes are grabbable by touch but pass the mouse through, and
// multi-finger cancel / pointercancel leave no widened-tolerance state behind.
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultStyleFor, hitTestKind } from "../src";
import { hitTolerance, withHitTolerance } from "../src/core/_shared";
import { ptr, setup } from "./pointer-harness";

afterEach(() => vi.unstubAllGlobals());

type S = ReturnType<typeof setup>;

/** A thin horizontal trend line whose body is the screen row y = 200, x in [100, 300]. */
function addThinLine(s: S, style: Record<string, unknown> = {}) {
  return s.dm.add({
    kind: "trend-line",
    points: [
      { time: 100 as never, price: 300 },
      { time: 300 as never, price: 300 },
    ],
    style: { ...defaultStyleFor("trend-line"), ...style },
  });
}

/** A filled rectangle with screen corners (50,150)–(350,350); (150,300) is deep inside its fill. */
function addFilledRect(s: S) {
  return s.dm.add({
    kind: "rectangle",
    points: [
      { time: 50 as never, price: 350 },
      { time: 350 as never, price: 150 },
    ],
    style: { ...defaultStyleFor("rectangle") },
  });
}

function tap(s: S, type: string, x: number, y: number, extra: Record<string, unknown> = {}) {
  s.el.dispatchEvent(ptr("pointerdown", type, x, y, extra));
  s.doc.dispatchEvent(ptr("pointerup", type, x, y, extra));
}

describe("A1/A2: the widened band selects a thin line a few px off; the mouse never widens", () => {
  it("A1: a touch 8 px off a 1 px line selects it with touchHitTolerance 16", () => {
    const s = setup({ touchHitTolerance: 16 });
    const id = addThinLine(s);
    tap(s, "touch", 200, 208);
    expect(s.dm.selection()).toEqual([id]);
  });

  it("A1: a pen press uses the same widened band", () => {
    const s = setup({ touchHitTolerance: 16 });
    const id = addThinLine(s);
    tap(s, "pen", 200, 208);
    expect(s.dm.selection()).toEqual([id]);
  });

  it("A2: a mouse at the same 8 px offset misses (6 px slop)", () => {
    const s = setup({ touchHitTolerance: 16 });
    addThinLine(s);
    const down = ptr("pointerdown", "mouse", 200, 208);
    const stop = vi.spyOn(down, "stopPropagation");
    s.el.dispatchEvent(down);
    s.doc.dispatchEvent(ptr("pointerup", "mouse", 200, 208));
    expect(s.dm.selection()).toEqual([]);
    expect(stop).not.toHaveBeenCalled();
    expect(s.chart.applyOptions).not.toHaveBeenCalled();
  });

  it("A2: with no option set, a touch also keeps the 6 px mouse band", () => {
    const s = setup();
    const id = addThinLine(s);
    // 8 px is past the default 6 px slop for every pointer.
    tap(s, "touch", 200, 208);
    expect(s.dm.selection()).toEqual([]);
    // 5 px is inside the default band.
    tap(s, "touch", 200, 205);
    expect(s.dm.selection()).toEqual([id]);
  });

  it("width-scaled stroke slop stacks the touch extra: a 10 px line at 12 px off", () => {
    const s = setup();
    const id = addThinLine(s, { width: 10 });
    const d = s.dm.get(id)!;
    const pts = [
      { x: 100, y: 200 },
      { x: 300, y: 200 },
    ];
    const c = { x: 200, y: 212 }; // 12 px from the centreline; a width-10 stroke's mouse tol is 7
    expect(hitTestKind(d, pts, c, 800, 500, null, false)).toBeNull();
    expect(hitTestKind(d, pts, c, 800, 500, null, false, 16)).toEqual({ hit: "body" });
  });

  it("through the manager: the width-scaled band selects by touch at 12 px off, the mouse misses", () => {
    const s = setup({ touchHitTolerance: 16 });
    const id = addThinLine(s, { width: 10 });
    tap(s, "touch", 200, 212, { pointerId: 1 });
    expect(s.dm.selection()).toEqual([id]);
    s.dm.select([]);
    const down = ptr("pointerdown", "mouse", 200, 212);
    const stop = vi.spyOn(down, "stopPropagation");
    s.el.dispatchEvent(down);
    s.doc.dispatchEvent(ptr("pointerup", "mouse", 200, 212));
    expect(stop).not.toHaveBeenCalled();
    expect(s.dm.selection()).toEqual([]);
  });
});

describe("A3: a selected filled shape is grabbed by touch but passes the mouse through", () => {
  it("touch: the fill of an already selected rectangle starts a body drag", () => {
    const s = setup({ touchHitTolerance: 22 });
    const rect = addFilledRect(s);
    s.dm.select([rect]);
    const before = s.dm.get(rect)!.points.map((p) => ({ ...p }));

    const down = ptr("pointerdown", "touch", 150, 300, { pointerId: 1 });
    const stop = vi.spyOn(down, "stopPropagation");
    s.el.dispatchEvent(down);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(s.chart.applyOptions.mock.calls).toEqual([[{ handleScroll: false, handleScale: false }]]);

    s.doc.dispatchEvent(ptr("pointermove", "touch", 190, 300, { pointerId: 1 }));
    s.doc.dispatchEvent(ptr("pointerup", "touch", 190, 300, { pointerId: 1 }));

    const after = s.dm.get(rect)!.points;
    expect(after).not.toEqual(before);
    // Screen dx = +40 maps 1:1 to the time coordinate; price (y) unchanged.
    expect(after.map((p) => p.time)).toEqual([90, 390]);
    expect(after.map((p) => p.price)).toEqual([350, 150]);
  });

  it("mouse: the same press inside the selected fill is ignored (background filter) and does not drag", () => {
    const s = setup({ touchHitTolerance: 22 });
    const rect = addFilledRect(s);
    s.dm.select([rect]);
    const before = s.dm.get(rect)!.points.map((p) => ({ ...p }));

    const down = ptr("pointerdown", "mouse", 150, 300);
    const stop = vi.spyOn(down, "stopPropagation");
    s.el.dispatchEvent(down);
    // The fill is a background hit: the manager must not take the gesture.
    expect(stop).not.toHaveBeenCalled();
    expect(s.chart.applyOptions).not.toHaveBeenCalled();
    expect(s.dm.selection()).toEqual([]);

    s.doc.dispatchEvent(ptr("pointerup", "mouse", 150, 300));
    expect(s.dm.get(rect)!.points).toEqual(before);
  });

  it("mouse still grabs the selected rectangle's border and anchors", () => {
    const s = setup({ touchHitTolerance: 22 });
    const rect = addFilledRect(s);
    s.dm.select([rect]);
    // On the bottom edge (y = 350).
    const down = ptr("pointerdown", "mouse", 150, 350);
    const stop = vi.spyOn(down, "stopPropagation");
    s.el.dispatchEvent(down);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(s.chart.applyOptions).toHaveBeenCalled();
    s.doc.dispatchEvent(ptr("pointerup", "mouse", 150, 350));
    expect(s.dm.selection()).toEqual([rect]);
  });

  // Every kind whose fill was historically converted to a body while selected (#32 / #40):
  // the pointer gate must treat its interior as a background hit for the mouse and as a
  // grabbable selected body for touch. Probes are deep inside the fill, > 6 px from any stroke.
  const FAMILY: { name: string; add: (s: S) => string; at: [number, number] }[] = [
    { name: "rectangle", add: (s) => addFilledRect(s), at: [150, 300] },
    {
      name: "circle",
      add: (s) =>
        s.dm.add({
          kind: "circle",
          points: [
            { time: 300 as never, price: 250 }, // centre screen (300, 250)
            { time: 400 as never, price: 250 }, // radius 100 px to the right
          ],
          style: { ...defaultStyleFor("circle") },
        }),
      at: [320, 280],
    },
    {
      name: "ellipse",
      add: (s) =>
        s.dm.add({
          kind: "ellipse",
          points: [
            { time: 200 as never, price: 250 }, // major axis ends → screen (200,250)-(400,250)
            { time: 400 as never, price: 250 },
            { time: 300 as never, price: 170 }, // half-height point → screen (300,330)
          ],
          style: { ...defaultStyleFor("ellipse") },
        }),
      at: [260, 230],
    },
    {
      name: "price-range",
      add: (s) =>
        s.dm.add({
          kind: "price-range",
          points: [
            { time: 100 as never, price: 400 }, // screen (100,100)
            { time: 300 as never, price: 200 }, // screen (300,300)
          ],
          style: { ...defaultStyleFor("price-range") },
        }),
      at: [150, 200],
    },
    {
      name: "date-range",
      add: (s) =>
        s.dm.add({
          kind: "date-range",
          points: [
            { time: 100 as never, price: 400 }, // screen (100,100)
            { time: 300 as never, price: 200 }, // screen (300,300)
          ],
          style: { ...defaultStyleFor("date-range") },
        }),
      at: [150, 150],
    },
    {
      name: "date-and-price-range",
      add: (s) =>
        s.dm.add({
          kind: "date-and-price-range",
          points: [
            { time: 100 as never, price: 400 },
            { time: 300 as never, price: 200 },
          ],
          style: { ...defaultStyleFor("date-and-price-range") },
        }),
      at: [150, 250],
    },
  ];

  it.each(FAMILY)("$name: selected fill — touch takes the gesture, mouse passes through", ({ add, at }) => {
    // Touch: the selected fill is grabbed (chart held, event stopped).
    {
      const s = setup({ touchHitTolerance: 16 });
      const id = add(s);
      s.dm.select([id]);
      const down = ptr("pointerdown", "touch", at[0], at[1], { pointerId: 1 });
      const stop = vi.spyOn(down, "stopPropagation");
      s.el.dispatchEvent(down);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(s.chart.applyOptions.mock.calls).toEqual([[{ handleScroll: false, handleScale: false }]]);
      s.doc.dispatchEvent(ptr("pointerup", "touch", at[0], at[1], { pointerId: 1 }));
      expect(s.dm.selection()).toEqual([id]);
      vi.unstubAllGlobals();
    }
    // Mouse: the same interior press is a background hit the pointer gate drops.
    {
      const s = setup({ touchHitTolerance: 16 });
      const id = add(s);
      s.dm.select([id]);
      const before = s.dm.get(id)!.points.map((p) => ({ ...p }));
      const down = ptr("pointerdown", "mouse", at[0], at[1]);
      const stop = vi.spyOn(down, "stopPropagation");
      s.el.dispatchEvent(down);
      expect(stop).not.toHaveBeenCalled();
      expect(s.chart.applyOptions).not.toHaveBeenCalled();
      expect(s.dm.selection()).toEqual([]);
      s.doc.dispatchEvent(ptr("pointerup", "mouse", at[0], at[1]));
      expect(s.dm.get(id)!.points).toEqual(before);
      vi.unstubAllGlobals();
    }
  });
});

describe("A4: a second finger cancelling an unfinished placement leaves the mouse on 6 px", () => {
  it("after the cancel (tool disarmed), a mouse press 8 px off a thin line misses", () => {
    const s = setup({ touchHitTolerance: 16 });
    const line = addThinLine(s);

    // First finger: the first point of a trend line is placed at the press.
    s.dm.setTool("trend-line");
    s.el.dispatchEvent(ptr("pointerdown", "touch", 100, 200, { pointerId: 1 }));
    s.win.dispatchEvent(ptr("pointerup", "touch", 100, 200, { pointerId: 1 }));
    expect(s.dm.tool()).toBe("trend-line");
    expect(s.dm.drawings()).toHaveLength(1); // only the pre-existing line

    // Second finger: cancels the unfinished placement.
    s.el.dispatchEvent(ptr("pointerdown", "touch", 400, 100, { pointerId: 2, isPrimary: false }));
    s.win.dispatchEvent(ptr("pointerup", "touch", 400, 100, { pointerId: 2 }));
    expect(s.dm.drawings()).toHaveLength(1);
    expect(s.dm.tool()).toBe("trend-line");

    // The user leaves placement mode and presses with the mouse.
    s.dm.setTool(null);
    const down = ptr("pointerdown", "mouse", 200, 208);
    const stop = vi.spyOn(down, "stopPropagation");
    s.el.dispatchEvent(down);
    s.doc.dispatchEvent(ptr("pointerup", "mouse", 200, 208));
    expect(stop).not.toHaveBeenCalled();
    expect(s.dm.selection()).toEqual([]);
    expect(s.dm.get(line)!.points).toEqual([
      { time: 100, price: 300 },
      { time: 300, price: 300 },
    ]);
  });

  it("the cancelled touch itself used the wide band and a later mouse still uses 6 px", () => {
    const s = setup({ touchHitTolerance: 16 });
    const line = addThinLine(s);
    // A touch press 14 px off (inside 16, outside 6) starts the tap selection path.
    s.el.dispatchEvent(ptr("pointerdown", "touch", 200, 214, { pointerId: 1 }));
    // The browser cancels the touch gesture.
    s.doc.dispatchEvent(ptr("pointercancel", "touch", 200, 214, { pointerId: 1 }));
    expect(s.dm.selection()).toEqual([]);
    // The next mouse press at the same 14 px offset is strictly 6 px behaviour.
    s.el.dispatchEvent(ptr("pointerdown", "mouse", 200, 214));
    s.doc.dispatchEvent(ptr("pointerup", "mouse", 200, 214));
    expect(s.dm.selection()).toEqual([]);
    // A mouse press within 6 px still hits.
    s.el.dispatchEvent(ptr("pointerdown", "mouse", 200, 205));
    s.doc.dispatchEvent(ptr("pointerup", "mouse", 200, 205));
    expect(s.dm.selection()).toEqual([line]);
  });
});

describe("A5: pointercancel resets the press state; the next touch uses its own tolerance", () => {
  it("a cancelled wide touch does not leave a widened slop for the following touch", () => {
    const s = setup({ touchHitTolerance: 16 });
    const id = addThinLine(s);
    // Wide touch at 14 px off: hit under the widened band, then cancelled before lift.
    s.el.dispatchEvent(ptr("pointerdown", "touch", 200, 214, { pointerId: 1 }));
    s.doc.dispatchEvent(ptr("pointercancel", "touch", 200, 214, { pointerId: 1 }));
    expect(s.dm.selection()).toEqual([]);
    // A fresh touch at 8 px off is still within the configured 16 px band and selects.
    tap(s, "touch", 200, 208, { pointerId: 2 });
    expect(s.dm.selection()).toEqual([id]);
  });

  it("after a pointercancel during placement, the next touch placement works with the option", () => {
    const s = setup({ touchHitTolerance: 16 });
    s.dm.setTool("trend-line");
    s.el.dispatchEvent(ptr("pointerdown", "touch", 100, 200, { pointerId: 1 }));
    s.win.dispatchEvent(ptr("pointercancel", "touch", 100, 200, { pointerId: 1 }));
    // Point 1 stays pending (the cancel ended the release listener only); a new press at a new spot...
    // The first point of a multi-point tool was already placed at the first press; the cancelled
    // window release did not drop it. A second press places point 2 at the lift (touch lift-place).
    s.el.dispatchEvent(ptr("pointerdown", "touch", 300, 300, { pointerId: 2 }));
    s.doc.dispatchEvent(ptr("pointermove", "touch", 310, 305, { pointerId: 2 }));
    s.win.dispatchEvent(ptr("pointerup", "touch", 320, 310, { pointerId: 2 }));
    expect(s.dm.drawings()).toHaveLength(1);
    expect(s.dm.drawings()[0].points).toEqual([
      { time: 100, price: 300 },
      { time: 320, price: 190 },
    ]);
  });
});

describe("tolerance scope hygiene", () => {
  it("hitTestKind with a wide tolerance restores the 6 px slop for the next bare call", () => {
    const s = setup();
    const id = addThinLine(s);
    const d = s.dm.get(id)!;
    const pts = [
      { x: 100, y: 200 },
      { x: 300, y: 200 },
    ];
    const far = { x: 200, y: 214 }; // 14 px
    expect(hitTestKind(d, pts, far, 800, 500, null, false, 16)).toEqual({ hit: "body" });
    expect(hitTestKind(d, pts, far, 800, 500, null)).toBeNull();
    // A narrow tolerance never narrows below the mouse slop.
    expect(hitTestKind(d, pts, { x: 200, y: 205 }, 800, 500, null, false, 1)).toEqual({ hit: "body" });
    expect(hitTestKind(d, pts, far, 800, 500, null)).toBeNull();
  });

  it("withHitTolerance restores the previous slop even when the hit test throws", () => {
    expect(hitTolerance()).toBe(6);
    expect(() =>
      withHitTolerance(22, () => {
        expect(hitTolerance()).toBe(22);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(hitTolerance()).toBe(6);
    // Nested scopes restore the outer value.
    withHitTolerance(18, () => {
      expect(hitTolerance()).toBe(18);
      withHitTolerance(24, () => expect(hitTolerance()).toBe(24));
      expect(hitTolerance()).toBe(18);
    });
    expect(hitTolerance()).toBe(6);
  });

  it("the second-finger cancel sequence leaves the shared slop at the mouse 6 px", () => {
    const s = setup({ touchHitTolerance: 22 });
    addThinLine(s);
    s.dm.setTool("trend-line");
    s.el.dispatchEvent(ptr("pointerdown", "touch", 100, 200, { pointerId: 1 }));
    s.win.dispatchEvent(ptr("pointerup", "touch", 100, 200, { pointerId: 1 }));
    s.el.dispatchEvent(ptr("pointerdown", "touch", 400, 100, { pointerId: 2, isPrimary: false }));
    // The cancel path runs no hit-test scope; the request-scoped slop must be back to 6.
    expect(hitTolerance()).toBe(6);
    s.win.dispatchEvent(ptr("pointerup", "touch", 400, 100, { pointerId: 2 }));
    expect(hitTolerance()).toBe(6);
  });
});
