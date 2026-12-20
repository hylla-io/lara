import { tutorial } from "./format.ts";
import { handwrittenText } from "./handwriting.ts";
import { madePage, seedTextSection } from "./seed.ts";

/** The page this tutorial shows (made in setup). */
let PAGE = "";
const SID = "sec-even";
const EVEN = "x squared is even";
const handle = '#overlay .handle[aria-controls="card-' + SID + '"]';

export default tutorial({
  id: "ask-and-explain",
  title: "Ask and Explain",
  summary: "Ask the tutor about a section, or have it made into a short explainer.",
  device: "ipad",
  tryIt: { href: "/", label: "Open the Library" },
  poster: 4,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Functions");
    await seedTextSection(kit, PAGE, SID, { x: 140, y: 150, w: 360, h: 80 }, EVEN, handwrittenText(EVEN, { x: 164, baseline: 200 }, 20).strokes);
    await kit.go("/?page=" + PAGE);
    await page.locator("#overlay .handle").first().waitFor();
  },
  steps: [
    {
      beats: [
        {
          say: "This section was converted to text.",
          do: async (_page, kit) => {
            await kit.see('#overlay [data-plate="' + SID + '"]');
          },
        },
        {
          say: "Tap the section, and a small handle appears.",
          do: async (_page, kit) => {
            await kit.showHandle(handle);
            await kit.see(handle);
          },
        },
        {
          say: "Tap the handle.",
          do: async (page, kit) => {
            await kit.tap(handle);
            await page.locator("#card-" + SID).waitFor({ state: "visible" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Open More, then tap Ask about this.",
          do: async (page, kit) => {
            const card = page.locator("#card-" + SID);
            await kit.tap(card.locator("details.more > summary"));
            await kit.tap(card.locator('[data-act="ask"]'));
            await page.locator("#note-form").waitFor({ state: "visible" });
          },
        },
        {
          say: "The Agent opens on Explain, about this section.",
          do: async (_page, kit) => {
            await kit.see("#note-tutor");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "The sheet says what is sent: only the text of this section, to the tutor's model.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see("#note-goes", "Sends the text of this section");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Type your question, and press Return.",
          do: async (_page, kit) => {
            await kit.type("#note-q", "Why is x squared even?");
            await kit.key("Enter", "Return");
          },
        },
        {
          say: "The answer comes beside your page.",
          hold: 900,
          do: async (_page, kit) => {
            await kit.see("#note-tutor .msg.tutor .body:not(.thinking)", "Even means");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Explain this, under More, makes a short animated explainer of the same section.",
          do: async (page, kit) => {
            await kit.tap('#note-tutor [data-act="close-tutor"]');
            await page.locator("#note-tutor").waitFor({ state: "hidden" });
            const card = page.locator("#card-" + SID);
            if (!(await card.isVisible())) await kit.openHandle(handle);
            if (!(await card.locator("details.more").evaluate((d) => (d as HTMLDetailsElement).open))) await kit.tap(card.locator("details.more > summary"));
            await kit.tap(card.locator('[data-act="explain"]'));
            await page.waitForURL(/\/paj\.html#make\?/);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "First it says what it is about, and what it costs.",
          do: async (_page, kit) => {
            await kit.see("#make-cost");
          },
        },
        {
          say: "Nothing is sent until you tap Make it.",
          do: async (_page, kit) => {
            await kit.see("#make-go", "Make it");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Make it, and then Play.",
          do: async (page, kit) => {
            await kit.tap("#make-go");
            await page.waitForURL(/\/paj\.html#x\//);
            await page.locator(".paj-player svg").first().waitFor();
            if ((await page.getAttribute(".paj-play", "aria-label")) === "Play") await kit.tap(".paj-play");
            await kit.until("the explainer playing", async () => (await page.getAttribute(".paj-play", "aria-label")) === "Pause");
          },
        },
        {
          say: "The explainer plays here, with captions you can read at your own pace.",
          hold: 1500,
          do: async (page, kit) => {
            await page.locator(".paj-captions [aria-current=true]").waitFor({ state: "attached" });
            await kit.see(".paj-captions p");
          },
        },
      ],
    },
  ],
});
