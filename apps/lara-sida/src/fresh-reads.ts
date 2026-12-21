/**
 * Fetched answers judged against what this page has written since they were asked for. A read can be answered from
 * before a write and still arrive after that write's own answer (two requests, no order between them); taken as the
 * truth, it would show again what the person has just changed. So a page that both reads and writes one thing sends
 * both through one Reads: an answer asked for before a write was acknowledged is not used, and the read is asked
 * again; an answer older than one already used is not used at all. While a write is still out nothing is lost: the
 * page has not said it is done, and the write's own answer comes after.
 *
 * For lists read whole. A page's sections and portals, which change while a person writes, are judged one by one
 * (canvas-reads.ts), and so is its ink (canvas-device.ts mergePull). Logic only: no network, no clock.
 */
export interface Reads {
  /** A write goes out: its answer, whatever it says, makes every read asked for before it too old. */
  write<T>(answer: Promise<T>): Promise<T>;
  /** The same, said once the write has been answered. */
  wrote(): void;
  /**
   * An answer that may be used, asked for as often as writes make it too old; null when a newer read's answer was used
   * meanwhile. `good` says whether an answer counts as one: a failed one never stands in an older good one's way.
   */
  read<T>(ask: () => Promise<T>, good?: (answer: T) => boolean): Promise<T | null>;
  /** The same for reads of different things (a course's levels): asked again after a write, never dropped for another's. */
  fresh<T>(ask: () => Promise<T>): Promise<T>;
}

export function createReads(): Reads {
  let now = 0;
  let acknowledged = 0;
  let used = 0;
  const wrote = (): void => void (acknowledged = ++now);
  return {
    wrote,
    write: (answer) => answer.finally(wrote),
    async read(ask, good = () => true) {
      for (;;) {
        const asked = ++now;
        const answer = await ask();
        if (asked < used) return null;
        if (asked < acknowledged) continue;
        if (good(answer)) used = asked;
        return answer;
      }
    },
    async fresh(ask) {
      for (;;) {
        const asked = ++now;
        const answer = await ask();
        if (asked > acknowledged) return answer;
      }
    },
  };
}

/** Runs pieces of work one after another, so writes whose answers each say the whole state are answered in order. */
export function inTurn(): <T>(work: () => Promise<T>) => Promise<T> {
  let line: Promise<unknown> = Promise.resolve();
  return (work) => {
    const turn = line.then(work);
    line = turn.catch(() => undefined);
    return turn;
  };
}

/** Writes sent one after another (inTurn), with the ones not answered yet in sight, and none lost as the page goes. */
export interface WriteLine<W, A> {
  /** Sends the write at its turn; null: it was handed over by leave() before its turn came. */
  send(write: W): Promise<A | null>;
  /** The writes not answered, in order: the first is out, the others wait for it. */
  open(): readonly W[];
  /** The page goes away: the writes whose turn has not come, for the caller to send now. They are not sent again. */
  leave(): readonly W[];
}

export function writeLine<W, A>(send: (write: W) => Promise<A>, changed: () => void = () => undefined): WriteLine<W, A> {
  const turn = inTurn();
  let open: { readonly write: W; out: boolean }[] = [];
  return {
    send(write) {
      const mine = { write, out: false };
      open.push(mine);
      changed();
      return turn(async () => {
        if (!open.includes(mine)) return null;
        mine.out = true;
        try {
          return await send(write);
        } finally {
          open = open.filter((x) => x !== mine);
          changed();
        }
      });
    },
    open: () => open.map((x) => x.write),
    leave() {
      const left = open.filter((x) => !x.out);
      open = open.filter((x) => x.out);
      if (left.length > 0) changed();
      return left.map((x) => x.write);
    },
  };
}
