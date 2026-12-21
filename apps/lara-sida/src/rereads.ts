/**
 * When a read is asked again because its answer was overtaken: by a change made here meanwhile (canvas-reads.ts,
 * canvas-device.ts pull), or by a change the Mac refused. While a person writes, every answer can be overtaken by the
 * next stroke, and a read asked again at once each time would ask back to back for as long as they write. So one such
 * read goes at once, and any other is owed: it goes when the page rests (Rest), and what shows is then the server's word.
 * A read that got no answer is owed too, and goes at the next sign that the Mac is back (wake).
 *
 * Logic only: the read, the clock and whether the page is busy are given.
 */

/** What one read came to: its answer is what shows; it was overtaken; or there was none. */
export type ReadCame = "taken" | "overtaken" | "unanswered";

export interface RereadsDeps {
  read(): Promise<ReadCame>;
  /** A read is owed, or one went at once: rested() is to be called when the page next rests. */
  wait(): void;
}

export class Rereads {
  readonly #deps: RereadsDeps;
  #out = 0;
  #owed = false;
  /** One went at once since the page last rested: the next one waits. */
  #spent = false;

  constructor(deps: RereadsDeps) {
    this.#deps = deps;
  }

  /** Reads now, and once more if its answer was overtaken and none went at once since the last rest. */
  async read(): Promise<void> {
    const owed = this.#owed;
    this.#owed = false;
    this.#out += 1;
    let came: ReadCame = "unanswered";
    try {
      came = await this.#deps.read();
    } finally {
      this.#out -= 1;
      if (came === "overtaken" || (came === "unanswered" && owed)) this.#owed = true;
    }
    if (came !== "unanswered") await this.#next();
  }

  /** What shows may not be the server's word any more: it is read at once, or when the page rests. */
  async again(): Promise<void> {
    this.#owed = true;
    await this.#next();
  }

  /** The same with the Mac away: read at the next sign of it. */
  owe(): void {
    this.#owed = true;
  }

  /** The page rests: what is owed is read. */
  rested(): void {
    this.#spent = false;
    if (this.#owed && this.#out === 0) void this.read();
  }

  /** A sign of the Mac, an acknowledged change too, so perhaps one for every stroke: what is owed is read, at once if none went so. */
  wake(): void {
    void this.#next();
  }

  async #next(): Promise<void> {
    if (!this.#owed) return;
    // A read still out is waited for: it may bring what is owed, and says so when it ends.
    if (this.#spent || this.#out > 0) return this.#deps.wait();
    this.#spent = true;
    const read = this.read();
    // After the read has begun: a page at rest already says so at once.
    this.#deps.wait();
    await read;
  }
}

export interface RestDeps {
  now(): number;
  later(fn: () => void, ms: number): unknown;
  /** How long after the last edit the page counts as settled. */
  readonly settleMs: number;
  /** A pointer is on the page, or a change has not been acknowledged. */
  busy(): boolean;
  rested(): void;
}

/**
 * The page at rest: its edits have settled (as for the Library's preview, library-thumbs.ts SETTLE_MS), no pointer is on
 * it and nothing it changed waits for the Mac. Between two strokes the pen is up and the outbox often empty, several times
 * a second, so those two alone do not say that the person has stopped writing. An edit costs one noted time; a timer
 * runs only while a rest is waited for.
 */
export class Rest {
  readonly #deps: RestDeps;
  #edited = -Infinity;
  #waiting = false;
  #timed = false;

  constructor(deps: RestDeps) {
    this.#deps = deps;
  }

  /** The page was touched or changed. */
  edited(): void {
    this.#edited = this.#deps.now();
  }

  /** Says rested(), once, when the page next rests. */
  wait(): void {
    this.#waiting = true;
    this.look();
  }

  /** Something the page waited for may have ended: a pointer lifted, a change acknowledged. */
  look(): void {
    if (!this.#waiting || this.#timed) return;
    const left = this.#edited + this.#deps.settleMs - this.#deps.now();
    if (left > 0) {
      this.#timed = true;
      this.#deps.later(() => {
        this.#timed = false;
        this.look();
      }, left);
      return;
    }
    // Looked at again once it ends.
    if (this.#deps.busy()) return;
    this.#waiting = false;
    this.#deps.rested();
  }
}
