import { describe, expect, test } from "bun:test";
import { createDeviceKeep, hostKv, type KvLike, type StorageLike } from "./device-keep.ts";

function memoryStorage(seed: Record<string, string> = {}): StorageLike & { all: Map<string, string> } {
  const all = new Map(Object.entries(seed));
  return { all, getItem: (k) => all.get(k) ?? null, setItem: (k, v) => void all.set(k, v), removeItem: (k) => void all.delete(k) };
}

function fakeKv(seed: Record<string, unknown> = {}, fail = false): KvLike & { all: Map<string, unknown>; calls: string[] } {
  const all = new Map(Object.entries(seed));
  const calls: string[] = [];
  return {
    all,
    calls,
    async get(k) {
      calls.push("get " + k);
      return all.get(k) ?? null;
    },
    async set(k, v) {
      calls.push("set " + k);
      if (fail) throw new Error("kv.set: the value is larger than allowed");
      all.set(k, v);
    },
    async delete(k) {
      calls.push("delete " + k);
      if (fail) throw new Error("no");
      return all.delete(k);
    },
  };
}

describe("what this device keeps for itself", () => {
  test("in a plain browser: localStorage, read and written at once", async () => {
    const local = memoryStorage({ a: "1" });
    const keep = createDeviceKeep({ kv: () => null, local: () => local });
    expect(keep.where()).toBe("local");
    expect(keep.get("a")).toBe("1");
    expect(await keep.load("a")).toBe("1");
    expect(await keep.set("b", "2")).toBe(true);
    expect(local.all.get("b")).toBe("2");
    expect(await keep.set("a", null)).toBe(true);
    expect(local.all.has("a")).toBe(false);
  });

  test("inside ro: the host's kv, never localStorage; nothing is read before load", async () => {
    const local = memoryStorage();
    const kv = fakeKv({ "lara.models.thisDevice": '{"read":{"route":"claude-code","model":"haiku"}}' });
    const keep = createDeviceKeep({ kv: () => kv, local: () => local });
    expect(keep.where()).toBe("kv");
    expect(keep.get("lara.models.thisDevice")).toBeNull();
    expect(await keep.load("lara.models.thisDevice")).toBe('{"read":{"route":"claude-code","model":"haiku"}}');
    expect(keep.get("lara.models.thisDevice")).toBe('{"read":{"route":"claude-code","model":"haiku"}}');
    // Loaded once.
    await keep.load("lara.models.thisDevice");
    expect(kv.calls.filter((c) => c.startsWith("get"))).toEqual(["get lara.models.thisDevice"]);
    expect(await keep.set("lara.speech.thisDevice", '{"listener":"x"}')).toBe(true);
    expect(kv.all.get("lara.speech.thisDevice")).toBe('{"listener":"x"}');
    expect(keep.get("lara.speech.thisDevice")).toBe('{"listener":"x"}');
    expect(await keep.set("lara.models.thisDevice", null)).toBe(true);
    expect(kv.all.has("lara.models.thisDevice")).toBe(false);
    expect(keep.get("lara.models.thisDevice")).toBeNull();
    expect(local.all.size).toBe(0);
  });

  test("inside ro: a value an older page left in localStorage moves to the kv once", async () => {
    const local = memoryStorage({ "lara-paper-new": '{"colour":"auto","style":"grid"}' });
    const kv = fakeKv();
    const keep = createDeviceKeep({ kv: () => kv, local: () => local });
    expect(await keep.load("lara-paper-new")).toBe('{"colour":"auto","style":"grid"}');
    expect(kv.all.get("lara-paper-new")).toBe('{"colour":"auto","style":"grid"}');
    expect(local.all.has("lara-paper-new")).toBe(false);
  });

  test("inside ro: a write the kv refuses says so, and the value before stays", async () => {
    const kv = fakeKv({ k: "before" }, true);
    const keep = createDeviceKeep({ kv: () => kv, local: () => memoryStorage() });
    await keep.load("k");
    expect(await keep.set("k", "after")).toBe(false);
    expect(keep.get("k")).toBe("before");
    expect(await keep.set("k", null)).toBe(false);
    expect(keep.get("k")).toBe("before");
  });

  test("the host's kv only on an applet page: an https page in ro has appletHost without the door", () => {
    const kv = fakeKv();
    expect(hostKv({ appletHost: { request: () => undefined, kv } })).toBe(kv);
    expect(hostKv({ appletHost: { name: "zephium", pencilStream: () => undefined } })).toBeNull();
    expect(hostKv({ appletHost: { request: () => undefined } })).toBeNull();
    expect(hostKv({})).toBeNull();
  });
});
