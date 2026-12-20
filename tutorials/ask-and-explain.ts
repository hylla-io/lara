import { tutorial } from "./format.ts";
import { seedTextSection } from "./seed.ts";

const PAGE = "ask-and-explain";
const SID = "sec-even";
const TEXT = "f(x) = x^2 is an even function";

export default tutorial({
  id: "ask-and-explain",
  title: "Ask and Explain",
  summary: "Ask the tutor about a section, or have it made into a short explainer.",
  device: "ipad",
  tryIt: { href: "/", label: "Open the Library" },
  poster: 4,
  async setup(page, kit) {
    await seedTextSection(kit, PAGE, SID, { x: 140, y: 150, w: 320, h: 90 }, TEXT, [[160, 190], [240, 200], [320, 185], [420, 205]]);
    await kit.go("/?page=" + PAGE);
    await page.locator("#overlay .handle").first().waitFor();
  },
  steps: [
    {
      say: "This section was converted to text. Tap the section. A small handle appears. Tap it.",
      do: async (_page, kit) => {
        await kit.openHandle('#overlay .handle[aria-controls="card-' + SID + '"]');
        await kit.see("#card-" + SID);
      },
    },
    {
      say: "Open More, then tap Ask about this. The Agent opens on Explain, about this section.",
      do: async (page, kit) => {
        const card = page.locator("#card-" + SID);
        await kit.tap(card.locator("details.more > summary"));
        await kit.tap(card.locator('[data-act="ask"]'));
        await page.locator("#note-form").waitFor({ state: "visible" });
      },
    },
    {
      say: "The sheet says what is sent: only the text of this section, to the tutor's model.",
      do: async (_page, kit) => {
        await kit.see("#note-goes", "Sends the text of this section");
      },
    },
    {
      say: "Type your question, and press Return. The answer comes beside your page.",
      hold: 900,
      do: async (_page, kit) => {
        await kit.type("#note-q", "Why is it even?");
        await kit.key("Enter", "Return");
        await kit.see("#note-tutor .msg.tutor .body:not(.thinking)", "Even means");
      },
    },
    {
      say: "Explain this to me makes a short animated explainer of the same section.",
      do: async (page, kit) => {
        await kit.tap('#note-tutor [data-act="close-tutor"]');
        await page.locator("#note-tutor").waitFor({ state: "hidden" });
        const card = page.locator("#card-" + SID);
        if (!(await card.isVisible())) await kit.openHandle('#overlay .handle[aria-controls="card-' + SID + '"]');
        if (!(await card.locator("details.more").evaluate((d) => (d as HTMLDetailsElement).open))) await kit.tap(card.locator("details.more > summary"));
        await kit.tap(card.locator('[data-act="explain"]'));
        await page.waitForURL(/\/paj\.html#make\?/);
      },
    },
    {
      say: "First it says what it is about, and what it costs. Nothing is sent until you tap Make it.",
      do: async (_page, kit) => {
        await kit.see("#make-cost");
        await kit.see("#make-go", "Make it");
      },
    },
    {
      say: "Tap Make it. The explainer plays here, with captions you can read at your own pace.",
      hold: 1500,
      do: async (page, kit) => {
        await kit.tap("#make-go");
        await page.waitForURL(/\/paj\.html#x\//);
        await kit.see(".paj-player svg");
      },
    },
  ],
});
