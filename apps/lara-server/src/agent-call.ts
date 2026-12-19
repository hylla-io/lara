/**
 * The two agent calls of the hand trainer, through the reader's model and limits: tracing
 * photographed or drawn characters into pen paths, and proposing adjustments to a hand from what
 * the person asks. Nothing here is learnt: the model reads, the reply is checked here, and the
 * page decides what to keep. One repair round names the problems of a malformed reply; that
 * round is shared with the page (lara-delat reading.ts).
 */
export { AgentReplyError, askChecked, type Checked } from "lara-delat";

export const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
