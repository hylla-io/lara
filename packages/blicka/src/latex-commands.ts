/**
 * LaTeX command names a handwriting reading commonly holds. The tolerant extractor uses them to
 * tell a LaTeX backslash that JSON swallowed (a single "\frac" read as a form feed and "rac")
 * from a real JSON escape: only a name on this list is repaired, so the rule stays unambiguous.
 */
const NAMES = `
alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho
sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
frac dfrac tfrac binom sqrt sum prod int iint iiint oint lim limsup liminf log ln lg exp sin cos tan sec csc cot
arcsin arccos arctan sinh cosh tanh det dim ker max min sup inf arg deg gcd mod bmod pmod
cdot cdots ldots dots vdots ddots times div pm mp ast star circ bullet oplus otimes
le leq ge geq ne neq lt gt approx equiv sim simeq cong propto ll gg nless ngtr nleq ngeq
infty partial nabla prime hbar ell Re Im aleph emptyset varnothing
to rightarrow Rightarrow leftarrow Leftarrow leftrightarrow Leftrightarrow longrightarrow Longrightarrow
implies iff mapsto uparrow downarrow
in notin ni subset subseteq supset supseteq cup cap setminus bigcup bigcap
forall exists nexists neg lnot land lor wedge vee therefore because top bot perp parallel angle triangle
mid nmid vert Vert langle rangle lfloor rfloor lceil rceil
left right big Big bigg Bigg
overline underline overrightarrow hat widehat bar vec dot ddot tilde widetilde
text textbf textit textrm mathrm mathbf mathit mathbb mathcal mathfrak operatorname boxed displaystyle
quad qquad not newline begin end over choose
`;

export const LATEX_COMMANDS: ReadonlySet<string> = new Set(NAMES.split(/\s+/).filter((n) => n.length > 0));

/** The longest run of ASCII letters at the start of s. */
export function letterRun(s: string, from = 0): string {
  let end = from;
  while (end < s.length && /[A-Za-z]/.test(s[end]!)) end++;
  return s.slice(from, end);
}
