import { expect, test } from "bun:test";
import { routeApart } from "./route-words.ts";

test("a line says the model; its route waits for Where it goes", () => {
  expect(routeApart("A picture of this section, and nothing else on the page, goes to Qwen 3.8 27B through OpenRouter, on Wafer, Sail Research and Together. Your ink stays.")).toEqual({
    head: "A picture of this section, and nothing else on the page, goes to Qwen 3.8 27B. Your ink stays.",
    route: "Through OpenRouter, on Wafer, Sail Research and Together.",
  });
  expect(routeApart("Read by Qwen 3.8 27B through OpenRouter, on Wafer.")).toEqual({ head: "Read by Qwen 3.8 27B.", route: "Through OpenRouter, on Wafer." });
  expect(routeApart("Sends the text of this section to Claude Opus, through Claude Code.")).toEqual({ head: "Sends the text of this section to Claude Opus.", route: "Through Claude Code." });
  expect(routeApart("Sends a short description of this page (no picture), its recent changes and your words to M, through your connection.")).toEqual({
    head: "Sends a short description of this page (no picture), its recent changes and your words to M.",
    route: "Through your connection.",
  });
  // A reader with no kind names only its companies.
  expect(routeApart("Read by M, on Wafer and Together.")).toEqual({ head: "Read by M.", route: "On Wafer and Together." });
  // No sentence end: the route runs to the end.
  expect(routeApart("goes to M through OpenRouter")).toEqual({ head: "goes to M.", route: "Through OpenRouter." });
});

test("a line with no route is kept whole", () => {
  expect(routeApart("A picture of this section is kept on your Mac. No model reads it.")).toEqual({ head: "A picture of this section is kept on your Mac. No model reads it.", route: null });
  expect(routeApart("Sends the text of this page to the tutor's model.")).toEqual({ head: "Sends the text of this page to the tutor's model.", route: null });
  expect(routeApart("Tidy, Line these up and Make this a section work by rule, on the page: nothing is sent.")).toEqual({ head: "Tidy, Line these up and Make this a section work by rule, on the page: nothing is sent.", route: null });
});
