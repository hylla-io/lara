/**
 * The agent on the notebook page, at iPad (1180x820) and phone (390x844) sizes, on its own lara-server in this process
 * with a fake agent model (no model is called, nothing leaves the Mac), and once more with no model at all:
 * - ≡ → Agent opens the sheet beside the page (a bottom sheet on a phone): which model answers, what is sent, the
 *   quick asks; the canvas still takes the pen beside it on the iPad.
 * - "Tidy this" on a rough triangle: a neat layer covers the ink (the paper no longer draws it; the stroke is still
 *   there); a two-finger tap takes the whole turn back, a three-finger tap does it again; the dot shows the ink.
 * - A section dragged by hand with the Select tool is one turn in the history; "put it back" makes the fake model read
 *   the history and move it back.
 * - The agent's question comes with answers to tap; a tap answers it.
 * - The History lists what changed, by whom; "Go back to here" takes back every later turn.
 * - With no model, Tidy still works, by rule, and the sheet says so.
 */
import { tempDir } from "./test-tmp.ts";
import { rm } from "node:fs/promises";

import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import type { Model, Request } from "../../../packages/uttag/src/index.ts";
import { roughTriangle, strokeJson } from "../../../apps/lara-delat/src/agent-fixture.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { chooseTool, draw, openMenu, PANEL } from "./notebook.ts";
import { penLine } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;

const textOf = (r: Request): string => r.messages.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n");

/** The fake agent: tidies the ink group it is shown as a neat triangle, moves back what the history says moved, asks when unsure. */
export function fakeAgent(): Model & { asked: string[] } {
  const asked: string[] = [];
  const reply = (actions: unknown[]) => ({ text: JSON.stringify({ actions }), usage: { inputTokens: 1800, outputTokens: 120, costUsd: 0.0123 }, model: "fake-agent" });
  return {
    id: "fake-agent",
    asked,
    async complete(r: Request) {
      const text = textOf(r);
      asked.push(text);
      const request = text.slice(text.lastIndexOf("The learner asks:") + 17).trim().toLowerCase();
      if (request.includes("nicer")) return reply([{ do: "ask", question: "Should I tidy the drawing or line up the sections?" }, { do: "say", text: "I can do either." }]);
      if (request.includes("put it back")) {
        const moves = [...text.matchAll(/you moved section \d+ (right|left) (\d+)(?: and (?:down|up) \d+)? \[(section:[^,\]]+)/g)];
        const last = moves.at(-1);
        if (last === undefined) return reply([{ do: "say", text: "I see nothing moved." }]);
        const dx = (last[1] === "right" ? -1 : 1) * Number(last[2]);
        return reply([{ do: "move", items: [last[3]], dx, dy: 0 }, { do: "say", text: "Put it back where it was." }]);
      }
      if (request.includes("tidy")) {
        const g = /"ref":"(group:[^"]+)","rect":\{"x":([-\d.]+),"y":([-\d.]+),"w":([-\d.]+),"h":([-\d.]+)\}/.exec(text);
        if (g === null) return reply([{ do: "say", text: "There is no loose ink to tidy." }]);
        const [x, y, w, h] = [Number(g[2]), Number(g[3]), Number(g[4]), Number(g[5])];
        const triangle = [[x, y + h], [x + w / 2, y], [x + w, y + h]];
        return reply([
          { do: "tidy", target: g[1], shapes: [{ k: "polyline", points: triangle, closed: true }], labels: [{ at: [x + w / 2 - 6, y + h + 6], text: "$A$", size: 18 }] },
          { do: "say", text: "I drew your triangle neatly over your ink, and named it $A$." },
        ]);
      }
      return reply([{ do: "say", text: "Tell me what to change." }]);
    },
  };
}

async function agentServer(model: Model | null) {
  const data = await tempDir("lara-page-agent-browser-");
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined,
    env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    agentModel: model,
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

interface Place { readonly tri: readonly [number, number]; readonly sec: { x: number; y: number; w: number; h: number } }
const PLACES: Record<"ipad" | "phone", Place> = { ipad: { tri: [100, 140], sec: { x: 100, y: 420, w: 200, h: 80 } }, phone: { tri: [40, 110], sec: { x: 40, y: 290, w: 180, h: 60 } } };

async function seed(page: Page, base: string, pg: string, at: Place, sid: string): Promise<void> {
  const post = async (path: string, data: unknown, method: "post" | "put" = "post") => {
    const r = await page.request[method](base + path, { data });
    assert(r.ok(), method + " " + path + " answered " + r.status());
  };
  await post("/api/strokes?page=" + pg, strokeJson("tri-" + pg, roughTriangle(at.tri[0], at.tri[1])));
  const s = at.sec;
  await post("/api/strokes?page=" + pg, strokeJson("ink-" + sid, [[s.x + 20, s.y + 30], [s.x + 60, s.y + 50], [s.x + 100, s.y + 30]]));
  await post("/api/canvas/region", { page: pg, region: { id: sid, rect: s, strokeIds: ["ink-" + sid] } }, "put");
}

async function fresh(page: Page, base: string, pg: string): Promise<void> {
  await page.goto(base + "/?page=" + pg);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
}

async function summon(page: Page): Promise<void> {
  await openMenu(page);
  await page.click(PANEL + " #agent-open");
  // One Agent in the menu: with nothing selected it opens on Explain (the tutor); the switch at the top goes to Do.
  await page.locator("#agent-sheet:visible, #note-tutor:visible").first().waitFor();
  if (await page.locator("#note-tutor").isVisible()) {
    assert((await page.getAttribute("#tutor-mode-explain", "aria-pressed")) === "true", "Explain is not marked with nothing selected");
    await page.click("#tutor-mode-do");
  }
  await page.locator("#agent-sheet").waitFor({ state: "visible" });
  assert(!(await page.locator("#note-tutor").isVisible()), "the tutor's sheet stayed open beside the agent's");
  assert((await page.getAttribute("#agent-mode-do", "aria-pressed")) === "true", "Do is not marked in the agent's sheet");
  await eventually("the model line", async () => ((await page.textContent("#agent-model")) ?? "") !== "");
}

/** The darkest pixel of the paper (the committed ink's canvas) in a small square round a page point. */
async function paperInk(page: Page, x: number, y: number): Promise<number> {
  return page.evaluate(([px, py]) => {
    const c = document.querySelector<HTMLCanvasElement>("#ink-paper")!;
    const k = c.width / c.getBoundingClientRect().width;
    const d = c.getContext("2d")!.getImageData(Math.round(px! * k) - 4, Math.round(py! * k) - 4, 9, 9).data;
    let alpha = 0;
    for (let i = 3; i < d.length; i += 4) alpha = Math.max(alpha, d[i]!);
    return alpha;
  }, [x, y]);
}

const neatPaths = (page: Page): Promise<number> => page.locator("#neat-layer svg path").count();
const regionX = async (page: Page, base: string, pg: string, sid: string): Promise<number> => {
  const r = await page.request.get(base + "/api/canvas?page=" + pg);
  const c = (await r.json()) as { regions: { id: string; rect: { x: number } }[] };
  return c.regions.find((x) => x.id === sid)?.rect.x ?? NaN;
};
let pointer = 600;
async function fingers(page: Page, points: number[][]): Promise<void> {
  await page.evaluate((args) => {
    const target = document.querySelector("#ink")!;
    const o = target.getBoundingClientRect();
    const fire = (type: string, id: number, x: number, y: number, buttons: number): void => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: "touch", isPrimary: id === args.ids, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons ? 0.5 : 0, width: 12, height: 12, clientX: o.left + x, clientY: o.top + y }));
    };
    args.points.forEach(([x = 0, y = 0], i) => fire("pointerdown", args.ids + i, x, y, 1));
    args.points.forEach(([x = 0, y = 0], i) => fire("pointerup", args.ids + i, x, y, 0));
  }, { points, ids: (pointer += 10) });
}

export async function pageAgentSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await agentServer(fakeAgent());
  const base = server.base;
  try {
    for (const [name, viewport] of SIZES) {
      for (const scheme of ["light", "dark"] as const) {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
        // A Pencil has been seen on this device: one finger moves the page, so two fingers tap (with no pen ever seen, a finger writes).
        await ctx.addInitScript(() => localStorage.setItem("lara-pen-seen", "1"));
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const pg = "agent-" + name + "-" + scheme;
        const sid = "sec-" + name + "-" + scheme;
        const at = PLACES[name];
        const tri = { x: at.tri[0], y: at.tri[1] };
        const full = name === "ipad" && scheme === "light";

        await suite.step("page agent (" + name + ", " + scheme + "): summoned from ≡, the sheet says who answers and what is sent; nothing of it at rest", async () => {
          await seed(page, base, pg, at, sid);
          await fresh(page, base, pg);
          assert(!(await page.locator("#agent-sheet").isVisible()), "the agent's sheet shows at rest");
          assert((await page.locator("#overlay .neat-handle").count()) === 0, "a neat dot at rest on a page with no neat drawing");
          await summon(page);
          const model = (await page.textContent("#agent-model")) ?? "";
          // The model's human name, never its route id.
          assert(model === "Answers: Fake Agent.", "the model line: " + model);
          const sends = (await page.textContent("#agent-sends")) ?? "";
          assert(sends.includes("no picture") && sends.includes("Fake Agent") && !sends.includes("fake-agent"), "the sends line: " + sends);
          assert(await page.locator("#agent-q").evaluate((e) => document.activeElement === e || document.activeElement?.closest("#agent-sheet") !== null), "the focus did not move into the sheet");
          const quick = await page.locator("#agent-sheet .agent-quick button").allTextContents();
          assert(JSON.stringify(quick) === JSON.stringify(["Tidy this", "Line these up", "Make this a section"]), "the quick asks: " + JSON.stringify(quick));
          for (const b of await page.locator("#agent-sheet button:visible").all()) {
            const box = (await b.boundingBox())!;
            assert(box.height >= 43.5, "a sheet button under 44 points: " + (await b.textContent()) + " " + box.height);
          }
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-agent-sheet.png") });
          noErrors(watch, "summon " + name);
        });

        await suite.step("page agent (" + name + ", " + scheme + "): Tidy this on a rough triangle lays a neat layer over the ink; two fingers take it back, three do it again", async () => {
          await eventually("the triangle on the paper", async () => (await paperInk(page, tri.x + 60, tri.y)) > 100);
          const strokes = await page.getAttribute("#ink", "aria-label");
          await page.click("#agent-sheet [data-quick='tidy']");
          await eventually("the neat triangle", async () => (await neatPaths(page)) === 1);
          await page.locator("#agent-thread .agent-cost").last().waitFor();
          const cost = (await page.locator("#agent-thread .agent-cost").last().textContent()) ?? "";
          assert(cost.startsWith("This turn cost about $0.01") && cost.includes("1,920 tokens"), "the cost line: " + cost);
          const said = (await page.locator("#agent-thread .msg.tutor").last().textContent()) ?? "";
          assert(said.includes("neatly over your ink"), "the agent's words: " + said);
          await eventually("the ink under the neat layer is not drawn", async () => (await paperInk(page, tri.x + 60, tri.y)) < 40);
          assert((await page.getAttribute("#ink", "aria-label")) === strokes, "a stroke was deleted or added");
          assert((await page.locator("#neat-layer .neat-label").count()) === 1, "the label with maths");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-agent-tidy.png") });
          if (full) {
            await page.click("#agent-sheet [data-act='close-agent']");
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-agent-neat-at-rest.png") });
            const two = [[520, 640], [600, 650]];
            await fingers(page, two);
            await eventually("two fingers take the tidy back", async () => (await neatPaths(page)) === 0);
            await eventually("the ink drawn again", async () => (await paperInk(page, tri.x + 60, tri.y)) > 100);
            // Taken back: the tidy's one row in the conversation says so.
            await summon(page);
            await eventually("the tidy's row says it is taken back", async () => ((await page.locator("#agent-thread .agent-cost").last().textContent()) ?? "").endsWith(" Taken back."));
            await page.click("#agent-sheet [data-act='close-agent']");
            await fingers(page, [[520, 640], [580, 650], [640, 645]]);
            await eventually("three fingers do it again", async () => (await neatPaths(page)) === 1);
            await eventually("the ink covered again", async () => (await paperInk(page, tri.x + 60, tri.y)) < 40);
            // Done again: still one row for the tidy, applied, with the cost of its one call; no second row with no cost.
            await summon(page);
            await eventually("one row for the tidy done again", async () => !((await page.locator("#agent-thread .agent-cost").last().textContent()) ?? "").includes("Taken back"));
            const rowsNow = await page.locator("#agent-thread .msg.tutor .agent-cost").allTextContents();
            assert(rowsNow.length === 1 && rowsNow[0]!.startsWith("This turn cost about $0.01") && rowsNow[0]!.includes("1,920 tokens"), "the conversation after done again: " + JSON.stringify(rowsNow));
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-agent-done-again.png") });
            await page.click("#agent-sheet [data-act='close-agent']");
            // The dot shows the ink with one tap, the neat drawing with the next.
            const dot = page.locator("#overlay .neat-handle");
            assert((await dot.getAttribute("aria-label")) === "Neat drawing: show my ink", "the dot's name");
            await dot.click();
            await eventually("one tap shows the ink", async () => (await neatPaths(page)) === 0 && (await paperInk(page, tri.x + 60, tri.y)) > 100);
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-agent-show-ink.png") });
            await dot.click();
            await eventually("the next shows the neat drawing", async () => (await neatPaths(page)) === 1);
          }
          noErrors(watch, "tidy " + name);
        });

        if (full) {
          await suite.step("page agent (ipad): a section dragged by hand is one turn; put it back reads the history and moves it back", async () => {
            const x0 = await regionX(page, base, pg, sid);
            await chooseTool(page, "select");
            const s = at.sec;
            await draw(page, penLine([s.x + s.w / 2, s.y + 10], [s.x + s.w / 2 + 120, s.y + 10], 10));
            await eventually("the section moved right 120", async () => Math.abs((await regionX(page, base, pg, sid)) - (x0 + 120)) < 0.5);
            await summon(page);
            await page.fill("#agent-q", "put it back");
            await page.click("#agent-send");
            await eventually("put back", async () => Math.abs((await regionX(page, base, pg, sid)) - x0) < 0.5);
            noErrors(watch, "drag");
          });

          await suite.step("page agent (ipad): the agent's question has answers to tap; a tap answers it", async () => {
            await page.fill("#agent-q", "Make it nicer");
            await page.click("#agent-send");
            await page.locator("#agent-thread .agent-answers button").first().waitFor();
            const answers = await page.locator("#agent-thread .agent-answers button").allTextContents();
            assert(JSON.stringify(answers) === JSON.stringify(["Tidy the drawing", "Line up the sections"]), "the answers: " + JSON.stringify(answers));
            await page.screenshot({ path: join(shots, "ipad-light-agent-ask.png") });
            await page.click("#agent-thread .agent-answers button >> text=Tidy the drawing");
            await eventually("the answer acted", async () => ((await page.locator("#agent-thread .msg.tutor").last().textContent()) ?? "").includes("neatly"));
            noErrors(watch, "ask");
          });

          await suite.step("page agent (ipad): the History lists what changed and by whom; Go back to here takes back every later turn", async () => {
            // History is a view of its own, in the conversation's place, with Back (agent-page.ts).
            await page.click("#agent-history-open");
            await page.locator("#agent-history").waitFor({ state: "visible" });
            const rows = await page.locator("#agent-history li > span").allTextContents();
            for (const want of ["You undid: agent tidied the triangle", "Agent did again: tidied the triangle", "You moved section 1 to the right", "Agent moved section 1 to the left"]) assert(rows.includes(want), "the history lacks " + JSON.stringify(want) + ": " + JSON.stringify(rows));
            // One line per event: a turn taken back is said by its undo line, not also by its own line marked taken back.
            assert(!rows.some((r) => r.endsWith("(taken back)")), "a taken-back turn is said twice: " + JSON.stringify(rows));
            // The tidy taken back is said once, by its undo line, before it was done again.
            const undid = rows.indexOf("You undid: agent tidied the triangle");
            assert(undid > 0 && rows[undid - 1] !== "Agent tidied the triangle", "the tidy taken back still has its own line: " + JSON.stringify(rows));
            await page.screenshot({ path: join(shots, "ipad-light-agent-history.png") });
            const x0 = await regionX(page, base, pg, sid);
            await page.locator("#agent-history li", { hasText: "You moved section 1 to the right" }).getByRole("button", { name: /Go back to before/ }).click();
            await eventually("back to before the drag", async () => {
              const t = await page.locator("#agent-history li > span").allTextContents();
              return t.includes("You undid: moved section 1 to the right") && t.includes("You undid: agent moved section 1 to the left") && !t.includes("You moved section 1 to the right");
            });
            assert(Math.abs((await regionX(page, base, pg, sid)) - x0) < 0.5, "the section moved when both its moves were taken back");
            noErrors(watch, "history");
          });

          await suite.step("page agent (ipad): keyboard reach and names with the sheet open", async () => {
            await checkKeyboard(page, "agent sheet");
            noErrors(watch, "keyboard agent");
          });
        }

        if (name === "phone" && scheme === "light") {
          await suite.step("page agent (phone): the sheet at the bottom, keyboard reach and names", async () => {
            await checkKeyboard(page, "agent sheet on a phone");
            noErrors(watch, "keyboard agent phone");
          });
        }
        await ctx.close();
      }
    }
  } finally {
    await server.stop();
  }

  const none = await agentServer(null);
  try {
    const ctx = await browser.newContext({ viewport: SIZES[0][1], hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await suite.step("page agent with no model: Tidy works by rule and says so; no box", async () => {
      const at = PLACES.ipad;
      await seed(page, none.base, "rule-p", at, "sec-rule");
      await fresh(page, none.base, "rule-p");
      await summon(page);
      const model = (await page.textContent("#agent-model")) ?? "";
      assert(model.startsWith("No model is set up for the agent"), "the model line: " + model);
      assert(!(await page.locator("#agent-form").isVisible()), "a box for a model that is not there");
      await page.click("#agent-sheet [data-quick='tidy']");
      await eventually("the neat layer by rule", async () => (await neatPaths(page)) >= 1);
      const said = (await page.locator("#agent-thread .msg.tutor").last().textContent()) ?? "";
      assert(said.includes("by rule, with no model") && said.includes("no cost"), "the rule's words: " + said);
      await page.screenshot({ path: join(shots, "ipad-light-agent-no-model.png") });
      noErrors(watch, "no model");
    });
    await ctx.close();
  } finally {
    await none.stop();
  }
}
