import { tutorial } from "./format.ts";

export default tutorial({
  id: "course",
  title: "The course",
  summary: "Today's next thing, units, ideas from a gist to deep, problems with hints, and proofs checked with Lean.",
  device: "ipad",
  tryIt: { href: "/course.html", label: "Open the course" },
  poster: 4,
  async setup(page, kit) {
    await kit.go("/course.html");
    await page.locator("h1", { hasText: "Today" }).waitFor();
  },
  steps: [
    {
      say: "The course opens on today: the one next thing to learn, and one button to start it.",
      do: async (_page, kit) => {
        await kit.see(".next-card");
        await kit.see("main .btn.primary");
      },
    },
    {
      say: "A track holds units. Each unit starts closed. Open one to see its ideas and problems.",
      hold: 600,
      do: async (page, kit) => {
        await kit.go("/course.html#/track/calculus-1");
        await page.locator("h1", { hasText: "Calculus 1" }).waitFor();
        await kit.tap(page.locator(".units > details > summary").first());
        await page.locator(".units > details[open]").first().waitFor();
      },
    },
    {
      say: "An idea starts with its gist, in one line. Short and Deep add more, only when you ask.",
      hold: 600,
      do: async (page, kit) => {
        await kit.go("/course.html#/concept/c%2Flimit");
        await page.locator("h1", { hasText: "Limit" }).waitFor();
        await kit.tap('[data-depth="short"]');
        await kit.tap('[data-depth="deep"]');
        await kit.see(".depth .deep", "The deep part of Limit.");
      },
    },
    {
      say: "A problem checks your answer. Not yet? A hint comes, one at a time.",
      hold: 500,
      do: async (page, kit) => {
        await kit.go("/course.html#/problem/p%2Flimit-1");
        await page.locator(".problem-card", { hasText: "Find the limit of 2x" }).waitFor();
        await kit.type("input[name=answer]", "5");
        await kit.tap(page.locator("button:text-is('Check')"));
        await kit.see(".verdict", "Not yet.");
        await kit.tap(page.locator("button", { hasText: "A hint" }));
        await kit.see(page.locator(".hint").first());
      },
    },
    {
      say: "Try again. Right.",
      hold: 500,
      do: async (page, kit) => {
        await page.fill("input[name=answer]", "");
        await kit.type("input[name=answer]", "6");
        await kit.tap(page.locator("button:text-is('Check')"));
        await kit.see(".verdict", "Right.");
      },
    },
    {
      say: "Stuck? Ask the tutor about the problem. It gives a hint first, not the answer.",
      hold: 900,
      do: async (page, kit) => {
        await kit.tap(page.locator("a", { hasText: "Ask the tutor about it" }));
        await page.waitForURL(/\/tutor\.html#problem=/);
        await kit.type("#q", "How do I start?");
        await kit.tap("#ask");
        await kit.see(page.locator(".msg.tutor .hint").first());
      },
    },
    {
      say: "Proof practice: write your claim, and tap Check with Lean. Lean says whether it holds, in its own words.",
      hold: 900,
      do: async (page, kit) => {
        await kit.go("/course.html#/problem/p%2Fproof-1");
        const box = page.getByLabel("Your claim");
        await box.waitFor();
        await kit.type(box, "for every real x, x^2 >= 0");
        await kit.tap('[data-act="check-lean"]');
        await kit.until("Lean's line", async () => ((await page.textContent(".proof-answer .verdict")) ?? "") !== "");
        await kit.see(".proof-answer .verdict");
      },
    },
  ],
});
