/**
 * A study plan from POST /api/plan, as plain data: the request (goal concepts, minutes per day,
 * days) and karta's plan read back as days of sessions, in words a person can follow.
 */

export const API_PLAN = "/api/plan";
export const PLAN_MAX_DAYS = 366;
export const PLAN_MAX_MINUTES = 24 * 60;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export interface PlanRequest {
  readonly goal: readonly string[];
  readonly minutesPerDay: number;
  readonly days: number;
}

/** The request, or a sentence that says what to fix first. */
export function planRequest(options: { readonly goal: readonly string[]; readonly minutes: string; readonly days: string }): PlanRequest | { readonly problem: string } {
  if (options.goal.length === 0) return { problem: "Pick at least one concept to reach." };
  const minutes = Number(options.minutes);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > PLAN_MAX_MINUTES) return { problem: "Minutes per day must be a number from 1 to " + PLAN_MAX_MINUTES + "." };
  const days = Number(options.days);
  if (!Number.isSafeInteger(days) || days < 1 || days > PLAN_MAX_DAYS) return { problem: "Days must be a whole number from 1 to " + PLAN_MAX_DAYS + "." };
  return { goal: [...options.goal], minutesPerDay: minutes, days };
}

export function planBody(request: PlanRequest): string {
  return JSON.stringify({ goal: request.goal, minutesPerDay: request.minutesPerDay, days: request.days });
}

export interface PlanItem {
  readonly kind: "new" | "review";
  readonly conceptId: string;
  readonly problems: number;
  readonly minutes: number;
}

export interface PlanDay {
  readonly day: number;
  readonly at: number;
  readonly minutes: number;
  readonly items: readonly PlanItem[];
}

export interface StudyPlan {
  readonly days: readonly PlanDay[];
  readonly notReached: readonly string[];
}

/** POST /api/plan: { plan: { days: [{ day, at, items, minutes }], notReached } }. */
export function parsePlan(value: unknown): StudyPlan | undefined {
  const p = isObj(value) ? value.plan : undefined;
  if (!isObj(p) || !Array.isArray(p.days)) return undefined;
  const days = p.days.flatMap((d): PlanDay[] => {
    if (!isObj(d) || !finite(d.day) || !Array.isArray(d.items)) return [];
    const items = d.items.flatMap((i): PlanItem[] =>
      isObj(i) && (i.kind === "new" || i.kind === "review") && typeof i.conceptId === "string"
        ? [{ kind: i.kind, conceptId: i.conceptId, problems: Array.isArray(i.problems) ? i.problems.length : 0, minutes: finite(i.minutes) ? i.minutes : 0 }]
        : [],
    );
    return [{ day: d.day, at: finite(d.at) ? d.at : 0, minutes: finite(d.minutes) ? d.minutes : items.reduce((s, i) => s + i.minutes, 0), items }];
  });
  const notReached = Array.isArray(p.notReached) ? p.notReached.filter((x): x is string => typeof x === "string") : [];
  return { days, notReached };
}

/** "Day 1: 36 minutes" for a day's heading. */
export function planDayTitle(day: PlanDay): string {
  return "Day " + (day.day + 1) + ": " + Math.round(day.minutes) + (Math.round(day.minutes) === 1 ? " minute" : " minutes");
}

/** One session item in words: "Learn Limits, 2 problems, 24 minutes". */
export function planItemText(item: PlanItem, title: (id: string) => string): string {
  const verb = item.kind === "new" ? "Learn " : "Review ";
  const problems = item.problems === 0 ? "" : ", " + item.problems + (item.problems === 1 ? " problem" : " problems");
  return verb + title(item.conceptId) + problems + ", " + Math.round(item.minutes) + (Math.round(item.minutes) === 1 ? " minute" : " minutes");
}

/** What the plan does not reach, in words; "" when it reaches all. */
export function notReachedText(plan: StudyPlan, title: (id: string) => string): string {
  if (plan.notReached.length === 0) return "";
  return "Not reached in these days: " + plan.notReached.map(title).join(", ") + ". Add days or minutes to reach them.";
}
