// Projects inside Zephium: the page's /api/projects calls are answered from the host log, and a write is one pärm entry in it.
import { expect, test } from "bun:test";
import { createLocalApi } from "./applet-api.ts";
import { type BoardHost, type HostEntry, LogBoard, MemoryBoardCache } from "./log-board.ts";
import { entryBody, makeProject, movePage, parseEntryReply, parseProjects } from "./projects-data.ts";

function memoryHost(others: Omit<HostEntry, "order">[]) {
  const log: HostEntry[] = others.map((e, i) => ({ ...e, order: i + 1 }));
  let mine = 0;
  const host: BoardHost = {
    log: {
      append: async (e) => {
        mine += 1;
        const got = { order: log.length + 1, id: e.id, device: "this-device", seq: mine, time: 100 + mine, kind: e.kind, payload: e.payload };
        log.push(got);
        return got;
      },
      since: async (order = 0, limit = 500) => {
        const out = log.filter((e) => e.order > order).slice(0, limit);
        return { entries: out, last: out.at(-1)?.order ?? order, more: false };
      },
    },
    kv: { get: async () => null, set: async () => undefined },
  };
  return { host, log };
}

async function setup() {
  const { host, log } = memoryHost([{ id: "c1", device: "mac", seq: 1, time: 1, kind: "page.create", payload: { v: 1, page: "p1", title: "Algebra" } }]);
  let n = 0;
  const board = new LogBoard({ host, cache: new MemoryBoardCache(), newId: () => "id-" + ++n });
  const api = createLocalApi({ board, blobs: { put: async () => ({ hash: "", size: 0 }), get: async () => null } });
  const call = async (method: string, path: string, body?: string) => {
    const r = (await api.answer(method, path, body))!;
    return { status: r.status, body: (await r.json()) as unknown };
  };
  return { log, call };
}

test("GET folds the host log: Notes holds the device's pages", async () => {
  const s = await setup();
  const got = await s.call("GET", "/api/projects");
  expect(got.status).toBe(200);
  const state = parseProjects(got.body)!;
  expect(state.view.projects.map((p) => p.name)).toEqual(["Notes"]);
  expect(state.items.get("page:p1")).toBe("notes");
  expect(state.cursor).toStartWith("local.");
});

test("a new project and a move are pärm entries in the host log; the view answers", async () => {
  const s = await setup();
  const state = parseProjects((await s.call("GET", "/api/projects")).body)!;
  const made = await s.call("POST", "/api/projects/entry", entryBody(makeProject(state, "Math", () => 0)!));
  expect(made.status).toBe(200);
  const after = parseEntryReply(made.body)!.state;
  expect(after.view.projects.map((p) => [p.id, p.name])).toEqual([["notes", "Notes"], ["aaaaaaaaaa", "Math"]]);
  const moved = await s.call("POST", "/api/projects/entry", entryBody(movePage(after, "p1", "aaaaaaaaaa")));
  expect(parseEntryReply(moved.body)!.state.items.get("page:p1")).toBe("aaaaaaaaaa");
  // No meta.seen yet: this board has not pulled from the Mac, so it has seen no cursor (LogBoard adds one once it has).
  expect(s.log.slice(1).map((e) => [e.kind, (e.payload as { meta?: unknown }).meta])).toEqual([["parm.project.set", undefined], ["parm.item.move", undefined]]);
  expect((s.log.at(-1)!.payload as { from: string }).from).toBe("notes");
});

test("refusals as the server's: a fault 400 bad-entry, a refusal 409, nothing written", async () => {
  const s = await setup();
  expect((await s.call("POST", "/api/projects/entry", "{")).status).toBe(400);
  expect(await s.call("POST", "/api/projects/entry", JSON.stringify({ v: 1, kind: "parm.project.remove", payload: { v: 1, project: "notes", base: [] } }))).toEqual({
    status: 400,
    body: { error: "bad-entry", message: "parm.project.remove: the default project cannot be removed" },
  });
  expect(await s.call("POST", "/api/projects/entry", JSON.stringify({ v: 1, kind: "parm.item.move", payload: { v: 1, item: { kind: "page", id: "p1" }, to: "nope", base: [] } }))).toEqual({
    status: 409,
    body: { error: "refused", message: "That project does not exist." },
  });
  expect(s.log.length).toBe(1);
});
