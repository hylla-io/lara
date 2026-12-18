// Fakes for the command-line tests. Not part of the public surface.
import { type FakeModel, type Ledger, memoryLedger } from "uttag";
import { type CliDeps, type ModelSpec, USAGE } from "./cli.ts";
import { fixtureText } from "./sample.test-support.ts";
import { memoryStore, type StateStore } from "./state.ts";

export type Reply = { status: number; body: string };

export function deps(model: FakeModel, reply: Reply = { status: 200, body: "{}" }) {
  const files = new Map<string, string>([["book.md", fixtureText]]);
  const lines: string[] = [];
  const specs: ModelSpec[] = [];
  const ledgers = new Map<string, Ledger>();
  const sent: { url: string; body: string }[] = [];
  const d: CliDeps = {
    readText: async (p) => {
      const t = files.get(p);
      if (t === undefined) throw new Error(`no file ${p}`);
      return t;
    },
    writeText: async (p, t) => {
      files.set(p, t);
    },
    print: (l) => lines.push(l),
    makeModel: (s) => {
      specs.push(s);
      return model;
    },
    store: memoryStore(),
    ledger: (path) => {
      const l = ledgers.get(path) ?? memoryLedger();
      ledgers.set(path, l);
      return l;
    },
    now: () => 0,
    fetch: async (url, init) => {
      sent.push({ url, body: init.body });
      return { status: reply.status, text: async () => reply.body };
    },
  };
  return { d, files, lines, specs, ledgers, sent };
}

export const USAGE_LINES = USAGE.length;
export const readArgs = ["read", "book.md", "--id", "calc", "--title", "Limits", "--author", "Test", "--licence", "public-domain",
  "--redistributable", "--state", "job", "--out", "calc.json", "--model", "test-model", "--max-usd", "5", "--usd-in", "3", "--usd-out", "15"];


/** A store that stops (throws) once, at the first write the test picks: a crash at that point. */
export function stopOnce(inner: StateStore, when: (path: string, text: string) => boolean): StateStore {
  let stopped = false;
  const check = (path: string, text: string): void => {
    if (!stopped && when(path, text)) {
      stopped = true;
      throw new Error("stopped");
    }
  };
  return {
    read: (p) => inner.read(p),
    write: async (p, t) => {
      check(p, t);
      await inner.write(p, t);
    },
    appendSynced: async (p, t) => {
      check(p, t);
      await inner.appendSynced(p, t);
    },
    rename: (from, to) => inner.rename(from, to),
  };
}
