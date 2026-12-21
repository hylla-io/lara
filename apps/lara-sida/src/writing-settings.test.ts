import { describe, expect, test } from "bun:test";
import { ALL_CAPS_KEY } from "./hand-caps.ts";
import { DEFAULT_PEN, PEN_PROFILE_KEY } from "./pen-profile.ts";
import { ERASER_SIZE, ptOfPx } from "./tool-sizes.ts";
import { createWritingStore, DEFAULT_WRITING, effectiveWriting, type LocalStore, MAC_DID_NOT_KEEP, parseWriting, SAVED_EVERYWHERE, SAVED_HERE, WRITING_HERE_KEY, WRITING_SHARED_KEY, writingPart } from "./writing-settings.ts";

function memory(init: Record<string, string> = {}): LocalStore & { all: Map<string, string> } {
  const all = new Map(Object.entries(init));
  return { all, get: (k) => all.get(k) ?? null, set: (k, v) => (v === null ? all.delete(k) : all.set(k, v)) as unknown as void };
}

/** A Mac that keeps the settings' writing part, or refuses. */
function mac(keeps = true) {
  let part: unknown = undefined;
  const puts: unknown[] = [];
  return {
    puts,
    shared: () => part,
    async putShared(p: unknown) {
      puts.push(p);
      if (!keeps) return false;
      part = p === null ? undefined : p;
      return true;
    },
  };
}

describe("the writing setting", () => {
  test("reads what it can", () => {
    expect(parseWriting(null)).toEqual(DEFAULT_WRITING);
    expect(parseWriting('{"pen":{"tip":"pencil"},"allCaps":true}')).toEqual({ pen: { ...DEFAULT_PEN, tip: "pencil" }, allCaps: true, toolSizes: { eraser: ERASER_SIZE.start, pen: ptOfPx(DEFAULT_PEN.width) }, eraserMode: "precise" });
    expect(parseWriting({ allCaps: "yes" }).allCaps).toBe(false);
  });

  test("the kind the Select bar converts to rides along, and is kept only once chosen", () => {
    expect(parseWriting({ convertKind: "text" }).convertKind).toBe("text");
    expect("convertKind" in parseWriting({})).toBe(false);
    expect("convertKind" in parseWriting({ convertKind: "pdf" })).toBe(false);
    expect(writingPart(parseWriting({ convertKind: "latex" })).convertKind).toBe("latex");
    expect("convertKind" in writingPart(DEFAULT_WRITING)).toBe(false);
  });

  test("this device's own wins, then the shared one, then what the device kept before", () => {
    const local = memory({ [PEN_PROFILE_KEY]: JSON.stringify({ ...DEFAULT_PEN, width: 4 }), [ALL_CAPS_KEY]: "true" });
    expect(effectiveWriting(undefined, local)).toEqual({ writing: { pen: { ...DEFAULT_PEN, width: 4 }, allCaps: true, toolSizes: { eraser: ERASER_SIZE.start, pen: ptOfPx(4) }, eraserMode: "precise" }, here: false });
    expect(effectiveWriting({ allCaps: false, pen: { tip: "fineliner" } }, local).writing.pen.tip).toBe("fineliner");
    local.set(WRITING_HERE_KEY, JSON.stringify({ allCaps: true, pen: { tip: "pencil" } }));
    expect(effectiveWriting({ allCaps: false }, local)).toEqual({ writing: { pen: { ...DEFAULT_PEN, tip: "pencil" }, allCaps: true, toolSizes: { eraser: ERASER_SIZE.start, pen: ptOfPx(DEFAULT_PEN.width) }, eraserMode: "precise" }, here: true });
  });

  test("a change is shared, Only on this device keeps it here and puts the others back, Use everywhere shares it again", async () => {
    const m = mac();
    const local = memory();
    const store = createWritingStore({ local, shared: m.shared, putShared: m.putShared });
    const caps = { ...DEFAULT_WRITING, allCaps: true };
    expect(await store.set(caps)).toEqual({ words: SAVED_EVERYWHERE, offer: "only-here" });
    expect(m.shared()).toEqual(writingPart(caps));
    expect(store.now().allCaps).toBe(true);
    expect(await store.onlyHere()).toEqual({ words: SAVED_HERE, offer: "everywhere" });
    expect(m.puts.at(-1)).toBe(null);
    expect(m.shared()).toBeUndefined();
    expect(store.here()).toBe(true);
    expect(store.now().allCaps).toBe(true);
    // Another device sees the shared one: none, so the app's.
    expect(effectiveWriting(m.shared(), memory()).writing).toEqual(DEFAULT_WRITING);
    // A change while this device keeps its own stays here.
    await store.set({ ...caps, pen: { ...DEFAULT_PEN, width: 5 } });
    expect(m.puts.length).toBe(2);
    expect(store.now().pen.width).toBe(5);
    expect(await store.everywhere()).toEqual({ words: SAVED_EVERYWHERE, offer: null });
    expect(store.here()).toBe(false);
    expect(parseWriting(m.shared()).pen.width).toBe(5);
    expect(JSON.parse(local.get(WRITING_SHARED_KEY)!)).toEqual(m.shared());
  });

  test("a Mac that does not keep it leaves the change on this device, and says so", async () => {
    const m = mac(false);
    const local = memory();
    const store = createWritingStore({ local, shared: m.shared, putShared: m.putShared });
    expect(await store.set({ ...DEFAULT_WRITING, allCaps: true })).toEqual({ words: MAC_DID_NOT_KEEP, offer: "everywhere" });
    expect(store.here()).toBe(true);
    expect(store.now().allCaps).toBe(true);
  });
});

describe("the tool sizes and the eraser's way ride in the writing setting", () => {
  test("kept, read back in range, and sent to the Mac with the rest; the pen's size is its width in points", () => {
    const w = parseWriting({ pen: { tip: "pen", width: 3.7 }, allCaps: false, toolSizes: { eraser: 400, pen: 99 }, eraserMode: "stroke" });
    expect(w.toolSizes).toEqual({ eraser: ERASER_SIZE.max, pen: ptOfPx(3.7) });
    expect(w.eraserMode).toBe("stroke");
    expect(writingPart(w)).toEqual({ pen: w.pen, allCaps: false, toolSizes: { eraser: ERASER_SIZE.max, pen: ptOfPx(3.7) }, eraserMode: "stroke" });
    expect(parseWriting(JSON.stringify(writingPart(w)))).toEqual(w);
  });
  test("a setting from before: its eraser size in points is kept; a way it named is kept; else the start", () => {
    expect(parseWriting({ eraser: 22.5 }).toolSizes.eraser).toBe(22.5);
    expect(parseWriting({ eraser: 500 }).toolSizes.eraser).toBe(ERASER_SIZE.max);
    expect(parseWriting({ eraser: "stroke" }).eraserMode).toBe("stroke");
    expect(parseWriting({ eraser: "stroke" }).toolSizes.eraser).toBe(ERASER_SIZE.start);
    expect(parseWriting({ eraser: "big" })).toEqual(DEFAULT_WRITING);
    expect(parseWriting({}).eraserMode).toBe("precise");
    // toolSizes wins over the older field.
    expect(parseWriting({ eraser: 30, toolSizes: { eraser: 40 } }).toolSizes.eraser).toBe(40);
  });
});
