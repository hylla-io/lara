import { expect, test } from "bun:test";
import { DOCK_CSS, markPlaying, wireDock } from "./dock.ts";
import { renderMakePage } from "./make-page.ts";
import { renderPage } from "./page.ts";
import { FakeEl } from "./testing/fake-dom.ts";

const dockOf = (html: string) => /<section class="dock" id="dock"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";

test("both pages have one dock, under the bar and before the page, holding the one audio element and the status", () => {
  for (const [html, audio] of [
    [renderPage([], null), "player"],
    [renderMakePage(), "sample"],
  ] as const) {
    const dock = dockOf(html);
    expect(html.indexOf('<header class="h-bar"')).toBeLessThan(html.indexOf('id="dock"'));
    expect(html.indexOf('id="dock"')).toBeLessThan(html.indexOf("<main"));
    expect(dock).toContain(`<audio id="${audio}" preload="none"></audio>`);
    expect(html.match(/<audio/g)?.length).toBe(1);
    // the status lives in the dock and is its only live region; the native controls are not shown
    expect(dock.match(/aria-live/g)?.length).toBe(1);
    expect(dock).toContain('id="status" class="h-status dock-status" role="status" aria-live="polite"');
    expect(html.match(/id="status"/g)?.length).toBe(1);
    expect(dock).not.toContain("controls");
    expect(dock).toMatch(/<button type="button" class="h-btn dock-toggle" id="dock-toggle" aria-label="Play" disabled>/);
  }
});

test("the dock is fixed under the bar with room kept for it, safe area included, and its button is at least 44 px", () => {
  expect(DOCK_CSS).toContain("--dock-top: calc(60px + var(--sat))");
  expect(DOCK_CSS).toMatch(/\.dock \{ position: fixed;[^}]*top: var\(--dock-top\)/);
  expect(DOCK_CSS).toContain(".dock-space { height: var(--dock-h); }");
  expect(DOCK_CSS).toContain("scroll-padding-top");
  expect(DOCK_CSS).toMatch(/\.dock-toggle \{[^}]*width: 46px;[^}]*height: 46px;/);
});

test("the progress line follows the clip, and the button names what it will do", () => {
  const audio = Object.assign(new FakeEl("AUDIO"), {
    paused: true,
    ended: false,
    currentTime: 0,
    duration: Number.NaN,
    play() {
      audio.paused = false;
      return Promise.resolve();
    },
    pause() {
      audio.paused = true;
    },
  });
  const toggle = new FakeEl("BUTTON").append(new FakeEl("SPAN"));
  const bar = new FakeEl("I");
  wireDock(audio, toggle, bar, () => undefined);
  audio.fire("timeupdate");
  expect(bar.style.transform).toBe("scaleX(0)");
  audio.duration = 8;
  audio.currentTime = 2;
  audio.fire("timeupdate");
  expect(bar.style.transform).toBe("scaleX(0.25)");
  toggle.fire("click");
  audio.fire("play");
  expect([audio.paused, toggle.getAttribute("aria-label")]).toEqual([false, "Pause"]);
});

test("on the make page the prices link sits on its own quiet line below the primary button, not beside it", () => {
  const html = renderMakePage();
  const row = /<div class="h-btn-row step-actions">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
  expect(row).toContain('id="show"');
  expect(row).not.toContain('id="refresh"');
  expect(html).toContain(
    '<p class="refresh-line"><button type="button" class="h-btn h-btn--quiet" id="refresh">Refresh prices<span class="h-sr"> from openrouter.ai; no key is sent</span></button></p>',
  );
  expect(html.indexOf('id="show"')).toBeLessThan(html.indexOf('class="refresh-line"'));
  expect(html).toContain('class="h-chips filters" role="group" aria-label="Show voices"');
});

test("the dock names the voice playing apart from its model, and on a narrow screen shows the name only", () => {
  const voice = new FakeEl("SPAN", { id: "dock-voice" });
  const model = new FakeEl("SPAN", { id: "dock-model" });
  const toggle = new FakeEl("BUTTON", { id: "dock-toggle" });
  toggle.disabled = true;
  const row = (v: string) => new FakeEl("LI", { "data-voice": v });
  const a = row("a");
  a.className = "h-row v-row";
  const b = row("b");
  b.className = "h-row v-row";
  const root = new FakeEl("DIV").append(voice, model, toggle, a, b);
  markPlaying(root as unknown as ParentNode, "b", "bf_isabella", "Kokoro 82M, served by Together");
  expect([voice.textContent, model.textContent, toggle.disabled]).toEqual(["bf_isabella", ", Kokoro 82M, served by Together", false]);
  expect([a.classList.contains("is-playing"), b.classList.contains("is-playing"), b.getAttribute("aria-current")]).toEqual([false, true, "true"]);
  markPlaying(root as unknown as ParentNode, "a", "af_heart", "");
  expect([model.textContent, a.getAttribute("aria-current"), b.getAttribute("aria-current")]).toEqual(["", "true", null]);
  expect(DOCK_CSS).toMatch(/@media \(max-width: 699px\) \{ \.dock-model \{ display: none; \} \}/);
});
