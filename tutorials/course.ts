import { tutorial } from "./format.ts";

export default tutorial({
  id: "course",
  title: "The course",
  summary: "Today's next thing, units, ideas from a gist to deep, problems with hints, and proofs checked with Lean.",
  device: "ipad",
  tryIt: { href: "/course.html", label: "Open the course" },
  poster: 3,
  async setup(page, kit) {
    await kit.go("/course.html");
    await page.locator("h1", { hasText: "Today" }).waitFor();
    await page.locator(".next-card").waitFor();
  },
  steps: [
    {
      beats: [
        {
          say: "The course opens on today: the one next thing to learn.",
          do: async (_page, kit) => {
            await kit.see(".next-card");
          },
        },
        {
          say: "One button starts it.",
          do: async (_page, kit) => {
            await kit.see("main .btn.primary");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "A track holds units.",
          do: async (page, kit) => {
            await kit.go("/course.html#/track/calculus-1");
            await page.locator("h1", { hasText: "Calculus 1" }).waitFor();
            await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            await kit.see(".units");
          },
        },
        {
          say: "Each unit starts closed.",
          do: async (page, kit) => {
            await kit.see(page.locator(".units > details > summary").first());
          },
        },
        {
          say: "Open one to see its ideas and problems.",
          hold: 600,
          do: async (page, kit) => {
            await kit.tap(page.locator(".units > details > summary").first());
            await page.locator(".units > details[open]").first().waitFor();
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "An idea starts with its gist, in one line.",
          do: async (page, kit) => {
            await kit.go("/course.html#/concept/c%2Flimit");
            await page.locator("h1", { hasText: "Limit" }).waitFor();
            await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            await kit.see("p.lede", "comes close to");
          },
        },
        {
          say: "Short adds a little more.",
          do: async (_page, kit) => {
            await kit.tap('[data-depth="short"]');
            await kit.see(".depth .short", "As x comes close to 3");
          },
        },
        {
          say: "Deep adds the rest, only when you ask.",
          hold: 600,
          do: async (_page, kit) => {
            await kit.tap('[data-depth="deep"]');
            await kit.see(".depth .deep", "They head for 6");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "A problem checks your answer.",
          do: async (page, kit) => {
            await kit.go("/course.html#/problem/p%2Flimit-1");
            await page.locator(".problem-card", { hasText: "Find the limit of 2x" }).waitFor();
            await kit.type("input[name=answer]", "5");
            await kit.tap(page.locator("button:text-is('Check')"));
            await kit.see(".verdict", "Not yet.");
          },
        },
        {
          say: "When it is not right yet, a hint comes, one at a time.",
          hold: 500,
          do: async (page, kit) => {
            await kit.tap(page.locator("button", { hasText: "A hint" }));
            await kit.see(page.locator(".hint").first(), "2.9");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Still stuck, ask the tutor about the problem.",
          do: async (page, kit) => {
            await kit.tap(page.locator("a", { hasText: "Ask the tutor about it" }));
            await page.waitForURL(/\/tutor\.html#problem=/);
            await kit.type("#q", "How do I start?");
            await kit.tap("#ask");
          },
        },
        {
          say: "It gives a hint first, not the answer.",
          hold: 900,
          do: async (page, kit) => {
            await kit.see(page.locator(".msg.tutor .hint").first(), "2.99");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Back on the problem, try again.",
          do: async (page, kit) => {
            await kit.go("/course.html#/problem/p%2Flimit-1");
            await page.locator(".problem-card", { hasText: "Find the limit of 2x" }).waitFor();
            await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            await page.fill("input[name=answer]", "");
            await kit.type("input[name=answer]", "6");
            await kit.tap(page.locator("button:text-is('Check')"));
          },
        },
        {
          say: "Right.",
          hold: 500,
          do: async (_page, kit) => {
            await kit.see(".verdict", "Right.");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Proof practice: write one claim, and tap Check my claim.",
          do: async (page, kit) => {
            await kit.go("/course.html#/problem/p%2Fproof-1");
            const box = page.getByLabel("Your claim");
            await box.waitFor();
            await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            await kit.type(box, "for every real x, x^2 >= 0");
            await kit.tap('[data-act="check-lean"]');
          },
        },
        {
          say: "Lära says in plain words whether it holds.",
          hold: 900,
          do: async (page, kit) => {
            await kit.until("the result line", async () => ((await page.textContent(".proof-answer .proof-result")) ?? "") !== "");
            await kit.see(".proof-answer .proof-result");
          },
        },
      ],
    },
  ],
});
