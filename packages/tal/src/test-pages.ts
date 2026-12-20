/** Sample pages for the terms tests: plain text with LaTeX, as notebook pages hold them. */

export const CALCULUS_PAGE = String.raw`# The Cauchy–Schwarz inequality

For vectors $u, v$ in an inner product space, the Cauchy–Schwarz inequality says
$$|\langle u, v \rangle| \le \|u\| \, \|v\|.$$
Augustin-Louis Cauchy proved the version for sums; Hermann Schwarz proved it for integrals.

Take $\varepsilon > 0$ and a sequence $(x_n)$. By the definition of the limit, $\lim_{n \to \infty} x_n = L$
means that for every $\varepsilon$ there is an $N$ with $|x_n - L| < \varepsilon$ for all $n \ge N$.

The Riemann integral $\int_a^b f(x)\,dx$ is the limit of Riemann sums. A function that is
continuous on $[a, b]$ is integrable. Compare the \emph{Lebesgue} integral.

Exercise 3: show that the derivative of $\sin x$ is $\cos x$, and compute $\sum_{k=1}^{n} k$.`;

export const SWEDISH_PAGE = String.raw`# Egenvärden och egenvektorer

Låt $A$ vara en kvadratisk matris. Ett tal $\lambda$ är ett egenvärde till $A$ om det finns en
vektor $v \neq 0$ med $Av = \lambda v$. Vi beräknar egenvärdena med determinanten
$\det(A - \lambda I) = 0$, den karakteristiska ekvationen.

Spektralsatsen säger att en symmetrisk matris är ortogonalt diagonaliserbar. Gram–Schmidt ger en
ortonormal bas. Se även Jordans normalform i Sparr, kapitel 7.`;

export const CODE_PAGE = String.raw`Notes on the FSRS scheduler

The function next_interval takes a stability S and a retrievability R. In the TypeScript port,
scheduleReview calls computeStability with the user's rating. FSRS-5 uses 19 weights; we keep
w17 and w18 at their defaults. See the Anki forum thread by Jarrett Ye.`;
