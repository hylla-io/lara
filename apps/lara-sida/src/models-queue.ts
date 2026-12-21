/**
 * The changes a person makes in Settings › Models, one after another: each press waits its turn, is worked out from
 * the state the one before it left, and is sent only once that one is answered. So a second press never works from an
 * old row, answers never come back out of order, and this device's own choices are read at the moment they are written.
 * A row is drawn again only when nothing of it waits, so no control changes under a finger. Logic only: the server,
 * the device's store and the row are given (models-view.ts).
 */
import { type Choice, choiceOf, type JobView, savedWords, withLocal } from "./models-data.ts";

/** What stands under a job's row: the last words, and what it offers next, with the choice the other devices go back to. */
export interface Said {
  readonly words: string;
  readonly offer: "only-here" | null;
  readonly before: Choice | null;
}

export interface ModelChangesDeps {
  /** PUT /api/models for one job: every job after it, or why not, in words. */
  send(job: string, choice: Choice | null): Promise<{ readonly ok: true; readonly jobs: readonly JobView[] } | { readonly ok: false; readonly words: string }>;
  /** This device's own choices as they are kept now. */
  local(): Record<string, Choice>;
  keep(all: Record<string, Choice>): Promise<boolean>;
  /** A change of this job waits: its row says so, and stays as it is. */
  saving(job: string): void;
  /** Nothing of this job waits any more: its row is drawn from the state. */
  draw(job: string): void;
}

export interface ModelChanges {
  /** The jobs as the server said them last. */
  jobs(): readonly JobView[];
  setJobs(jobs: readonly JobView[]): void;
  said(job: string): Said | undefined;
  /** Other words under the row; what it offers stays. */
  say(job: string, words: string): void;
  /** A change, worked out from the job as it is at its turn (null: nothing left to change). Resolves once it is done. */
  change(job: string, next: (now: JobView) => Choice | null): Promise<void>;
  /** "Only on this device": the choice stays here, and every other device goes back to the choice before. */
  onlyHere(job: string): Promise<void>;
  /** "Use everywhere": this device's choice is saved for every device, and no longer kept apart. */
  everywhere(job: string): Promise<void>;
}

/**
 * Where a choice can be kept on one device: the jobs the Mac runs for each request (reading, the tutor,
 * explainers, the agent). The device sends its choices with each request: a header in a browser, a query field
 * inside ro, whose bridge drops other headers (transport.ts). Search by meaning keeps one index per model on the Mac.
 */
const canKeepHere = (job: string): boolean => job === "read" || job === "tutor" || job === "explainer" || job === "agent";

const NOT_KEPT_HERE = "This device could not keep it. Try again.";
/** Added when a change failed and more of the same row waited behind it: they were made on a state that never came. */
const REST_DROPPED = " What you chose after it was not kept either.";

export function createModelChanges(deps: ModelChangesDeps): ModelChanges {
  let jobs: readonly JobView[] = [];
  const said = new Map<string, Said>();
  /** One row's presses since it was last drawn: how many wait, whether one failed, and the shared choice before the first. */
  interface Run {
    waiting: number;
    failed: boolean;
    dropped: boolean;
    before: { readonly choice: Choice | null } | null;
  }
  const runs = new Map<string, Run>();
  // One line for every job: a PUT answers with all of them, and this device's choices are one kept value.
  let line: Promise<void> = Promise.resolve();

  const find = (job: string): JobView | undefined => jobs.find((x) => x.job === job);
  const tell = (job: string, words: string, offer: Said["offer"] = null, before: Choice | null = null): void => void said.set(job, { words, offer, before });

  /** Puts one press in the line; work says whether it went well. */
  function press(job: string, work: (run: Run) => Promise<boolean>): Promise<void> {
    const run = runs.get(job) ?? { waiting: 0, failed: false, dropped: false, before: null };
    runs.set(job, run);
    run.waiting += 1;
    deps.saving(job);
    const turn = line.then(async () => {
      try {
        if (!run.failed) run.failed = !(await work(run));
        else if (!run.dropped) {
          run.dropped = true;
          tell(job, (said.get(job)?.words ?? "") + REST_DROPPED);
        }
      } finally {
        run.waiting -= 1;
        if (run.waiting === 0) {
          runs.delete(job);
          deps.draw(job);
        }
      }
    });
    // A press that throws is still reported (its own promise), and the ones behind it go on.
    line = turn.catch(() => undefined);
    return turn;
  }

  async function put(job: string, choice: Choice | null): Promise<boolean> {
    const done = await deps.send(job, choice);
    if (done.ok) jobs = done.jobs;
    else tell(job, done.words);
    return done.ok;
  }

  /** Writes one job's own choice (null: none) into what this device keeps at this moment. */
  function keepHere(job: string, choice: Choice | null): Promise<boolean> {
    const { [job]: _old, ...rest } = deps.local();
    return deps.keep(choice === null ? rest : { ...rest, [job]: choice });
  }

  return {
    jobs: () => jobs,
    setJobs: (next) => void (jobs = next),
    said: (job) => said.get(job),
    say: (job, words) => {
      const last = said.get(job);
      tell(job, words, last?.offer, last?.before);
    },

    change: (job, next) =>
      press(job, async (run) => {
        const shared = find(job);
        if (shared === undefined) return true;
        const mine = deps.local()[job];
        const choice = next(withLocal(shared, mine));
        if (choice === null) return true;
        // Kept on this device when the job is kept here, else saved for every device.
        if (mine !== undefined) {
          const kept = await keepHere(job, choice);
          tell(job, kept ? "Kept on this device only." : NOT_KEPT_HERE);
          return kept;
        }
        const before = run.before ?? { choice: shared.saved ? choiceOf(shared) : null };
        if (!(await put(job, choice))) return false;
        run.before = before;
        tell(job, savedWords(find(job) ?? shared), canKeepHere(job) ? "only-here" : null, before.choice);
        return true;
      }),

    onlyHere: (job) =>
      press(job, async (run) => {
        const last = said.get(job);
        const shared = find(job);
        const mine = shared === undefined ? null : choiceOf(shared);
        // A second press finds nothing more to do: the first took the offer.
        if (last?.offer !== "only-here" || mine === null) return true;
        if (!(await put(job, last.before))) return false;
        run.before = null;
        const kept = await keepHere(job, mine);
        tell(job, kept ? "Kept on this device only. Your other devices use the choice before." : NOT_KEPT_HERE);
        return kept;
      }),

    everywhere: (job) =>
      press(job, async (run) => {
        const mine = deps.local()[job];
        if (mine === undefined) return true;
        // The device's own choice, and so its mark, stays until the server has it.
        if (!(await put(job, mine))) return false;
        run.before = null;
        const kept = await keepHere(job, null);
        tell(job, kept ? "Saved for all your devices." : NOT_KEPT_HERE);
        return kept;
      }),
  };
}
