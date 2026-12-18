/**
 * The coverage table: LaTeX in the style of the textbooks a student reads, grouped by subject, each line marked
 * with what must hold for it. Marks, in order: P parses strictly and survives a LaTeX round trip; L lays out and
 * exports to MathML with no leaked command; S speaks in plain words; Y converts to SymPy, or - when the honest
 * answer is "not convertible" (a set, a vector, a relation SymPy has no form for, an ambiguous reading).
 * "fn=f,g" names functions for SymPy; "=> code" gives the exact SymPy text expected.
 */

export interface CoverageCase {
  readonly subject: string;
  readonly latex: string;
  readonly parse: boolean;
  readonly layout: boolean;
  readonly speech: boolean;
  /** true: converts; false: honestly refuses. */
  readonly sympy: boolean;
  readonly sympyCode?: string;
  readonly functions?: readonly string[];
}

const TABLE = String.raw`
# trigonometry
PLSY | \sin^2\theta + \cos^2\theta = 1
PLSY | 1 + \tan^2 x = \sec^2 x
PLS- | \sin(\alpha \pm \beta) = \sin\alpha\cos\beta \pm \cos\alpha\sin\beta
PLSY | \cos 2\theta = 2\cos^2\theta - 1
PLSY | \tan\left(\frac{\pi}{4}\right) = 1
PLSY | \sin\frac{\pi}{6} = \frac{1}{2}
PLS- | \sin\frac{x}{2} = \pm\sqrt{\frac{1 - \cos x}{2}}
PLS- | \arcsin x + \arccos x = \frac{\pi}{2}, \quad -1 \le x \le 1
PLS- | \sin^{-1}\left(\frac{\sqrt{3}}{2}\right) = \frac{\pi}{3}
PLSY | \cot\theta = \frac{\cos\theta}{\sin\theta}
PLSY | \csc^2\theta - \cot^2\theta = 1
PLS- | \frac{a}{\sin A} = \frac{b}{\sin B} = \frac{c}{\sin C}
PLSY | c^2 = a^2 + b^2 - 2ab\cos C
PLS- | \theta = 30^\circ
PLS- | 180^{\circ} = \pi \text{ rad}
PLSY | \tan(\alpha + \beta) = \frac{\tan\alpha + \tan\beta}{1 - \tan\alpha\tan\beta}
PLSY | \sin 3x = 3\sin x - 4\sin^3 x
PLSY | 2\sin\frac{A + B}{2}\cos\frac{A - B}{2}
PLSY | e^{i\theta} = \cos\theta + i\sin\theta
PLS- | r\,\mathrm{cis}\,\theta
PLS- | \operatorname{arcsec} x = \arccos\frac{1}{x}
PLSY | \cosh^2 x - \sinh^2 x = 1
PLS- | \measuredangle ABC = 90^\circ
PLS- | \overset{\frown}{AB}
PLS- | \triangle ABC \cong \triangle DEF
PLS- | \sin\theta = \frac{\text{opposite}}{\text{hypotenuse}}
PLSY | \tan\theta = \frac{y}{x}
PLS- | \cos(-\theta) = \cos\theta,\ \sin(-\theta) = -\sin\theta
PLSY | \sin\left(\frac{\pi}{2} - \theta\right) = \cos\theta
PLSY | \tan\frac{\theta}{2} = \frac{1 - \cos\theta}{\sin\theta}

# precalculus
PLSY fn=f | f(x) = \frac{2x + 1}{x^2 - 4}
PLS- fn=f,g | (f \circ g)(x) = f(g(x))
PLS- | \{ x \in \mathbb{R} \mid x^2 < 4 \}
PLS- | (-\infty, 2) \cup [5, \infty)
PLSY | \log_b(xy) = \log_b x + \log_b y
PLSY | \log_2 8 = 3
PLSY | \ln e^{x} = x
PLSY | |x - 3| < 5
PLS- | -5 < x - 3 < 5
PLS- | x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
PLSY | \sqrt[3]{x^2} = x^{2/3}
PLSY | a_n = a_1 + (n - 1)d
PLSY | S_n = \frac{a_1(1 - r^n)}{1 - r}
PLSY | \sum_{k=0}^{n} \binom{n}{k} x^k y^{n-k} = (x + y)^n
PLSY | \binom{n}{k} = \frac{n!}{k!\,(n - k)!}
PLS- | f^{-1}(x) = \frac{x - 1}{2}
PLSY | \frac{x^2 - 1}{x - 1} = x + 1
PLSY | \frac{\frac{1}{x} + \frac{1}{y}}{\frac{1}{x} - \frac{1}{y}}
PLSY | \frac{1}{1 + \frac{1}{1 + \frac{1}{x}}}
PLSY | x_0 + \cfrac{1}{x_1 + \cfrac{1}{x_2}}
PLS- | x \in [-2, 3)
PLSY | \lfloor x \rfloor + \lceil x \rceil
PLSY | \left\lfloor \frac{n}{2} \right\rfloor
PLS- | f(x) = \begin{cases} x^2 & x < 0 \\ 2x + 1 & 0 \le x < 3 \\ 7 & \text{otherwise} \end{cases}
PLSY | |x| = \begin{cases} x & \text{if } x \ge 0 \\ -x & \text{if } x < 0 \end{cases}
PLSY | \frac{x^2}{a^2} + \frac{y^2}{b^2} = 1
PLSY | (x - h)^2 + (y - k)^2 = r^2
PLSY | z = r(\cos\theta + i\sin\theta)
PLSY | |z| = \sqrt{a^2 + b^2}
PLS- | \overline{z} = a - bi
PLS- | \det\begin{pmatrix} a & b \\ c & d \end{pmatrix} = ad - bc
PLS- | P(x) = a_n x^n + a_{n-1} x^{n-1} + \cdots + a_1 x + a_0
PLSY | \frac{3}{x - 2} - \frac{2}{x + 1} = \frac{x + 7}{(x - 2)(x + 1)}
PLSY | y = \frac{1}{2}\sqrt[4]{16x}

# calculus 1
PLSY fn=f | \lim_{x \to a} f(x) = L
PLSY fn=f | \lim_{h \to 0} \frac{f(x + h) - f(x)}{h}
PLSY | \lim_{x \to 0^{+}} \frac{1}{x} = \infty
PLSY | \lim_{x \to \infty} \left(1 + \frac{1}{x}\right)^{x} = e
PLS- | \forall \varepsilon > 0\ \exists \delta > 0 : 0 < |x - a| < \delta \implies |f(x) - L| < \varepsilon
PLSY | \frac{d}{dx} x^n = n x^{n-1}
PLSY | \frac{dy}{dx} = 3x^2 - 2
PLS- fn=f,g | (fg)' = f'g + fg'
PLSY fn=f | f'(x) = \lim_{h \to 0} \frac{f(x + h) - f(x)}{h}
PLSY fn=f,g | \frac{d}{dx}\left[\frac{f(x)}{g(x)}\right] = \frac{f'(x)g(x) - f(x)g'(x)}{[g(x)]^2}
PLSY | \frac{d}{dx}\sin x = \cos x
PLSY | \frac{d^2 y}{dx^2} + y = 0
PLS- | \left. \frac{dy}{dx} \right|_{x = 1}
PLSY | \int x^n \, dx = \frac{x^{n+1}}{n + 1} + C
PLSY | \int_{0}^{\pi} \sin x \, dx = 2
PLSY fn=f,F | \int_a^b f(x)\,dx = F(b) - F(a)
PLS- | \left[ \frac{x^3}{3} \right]_0^1 = \frac{1}{3}
PLS- | \frac{x^3}{3} \Big|_0^1
PLSY | \int \frac{1}{x} \, dx = \ln|x| + C
PLSY | \int e^{x}\, dx = e^{x} + C
PLSY fn=f | f(c) = \frac{f(b) - f(a)}{b - a}
PLS- | \text{if } f'(c) = 0 \text{ and } f''(c) > 0, \text{ then } f \text{ has a local minimum at } c
PLSY fn=f | \frac{d}{dx}\int_a^x f(t)\,dt = f(x)
PLSY | \Delta x = \frac{b - a}{n}
PLS- | \sum_{i=1}^{n} f(x_i^*)\,\Delta x
PLSY | \lim_{x \to 2} \frac{x^2 - 4}{x - 2} = 4
PLSY | y - y_0 = m(x - x_0)
PLS- | x_{n+1} = x_n - \frac{f(x_n)}{f'(x_n)}
PLSY | \frac{d}{dx}\left(\sqrt{x}\right) = \frac{1}{2\sqrt{x}}
PLSY | \lim_{x \to 1^-} \frac{|x - 1|}{x - 1} = -1

# calculus 2
PLSY | \int u \, dv = uv - \int v \, du
PLSY | \int_0^{\infty} e^{-x}\,dx = 1
PLSY | \sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}
PLSY | \sum_{n=0}^{\infty} \frac{x^n}{n!} = e^{x}
PLS- | \sum_{n=0}^{\infty} \frac{f^{(n)}(a)}{n!}(x - a)^n
PLSY | \sum_{n=1}^{\infty} \frac{(-1)^{n+1}}{n} = \ln 2
PLSY | \lim_{n \to \infty} \left| \frac{a_{n+1}}{a_n} \right| < 1
PLSY | \int \sin^2 x \, dx = \frac{x}{2} - \frac{\sin 2x}{4} + C
PLS- | \int \frac{dx}{\sqrt{a^2 - x^2}} = \arcsin\frac{x}{a} + C
PLSY | \int_1^{\infty} \frac{1}{x^p}\,dx
PLSY | \frac{1}{(x - 1)(x + 2)} = \frac{A}{x - 1} + \frac{B}{x + 2}
PLSY | L = \int_a^b \sqrt{1 + \left(\frac{dy}{dx}\right)^2}\,dx
PLSY fn=f | V = \pi \int_a^b [f(x)]^2 \, dx
PLSY | A = \int_{\alpha}^{\beta} \frac{1}{2} r^2 \, d\theta
PLS- | \frac{dx}{dt} = -\sin t,\quad \frac{dy}{dt} = \cos t
PLSY | \prod_{k=1}^{n} \left(1 + \frac{1}{k}\right) = n + 1
PLS- | \sum_{n=1}^{\infty} a_n \text{ converges}
PLSY | \int_0^1 \int_0^{x} xy \, dy \, dx => Integral(Integral(x*y, (y, 0, x)), (x, 0, 1))
PLS- | s_n = \sum_{k=1}^{n} k = \frac{n(n + 1)}{2}
PLSY | \int x e^{x} \, dx = x e^{x} - e^{x} + C
PLS- | r = 1 + \cos\theta, \quad 0 \le \theta \le 2\pi
PLSY | \lim_{n \to \infty} \left(1 + \frac{r}{n}\right)^{nt} = e^{rt}
PLSY | \int \frac{2x}{x^2 + 1}\, dx = \ln(x^2 + 1) + C
PLSY | \arctan x = \sum_{n=0}^{\infty} \frac{(-1)^n x^{2n+1}}{2n + 1}
PLSY | \sum_{n=1}^{\infty} a_n r^n => Sum(Indexed(IndexedBase('a'), n)*r**n, (n, 1, oo))
PLSY | \int_{-1}^{1} \sqrt{1 - x^2}\,dx = \frac{\pi}{2}

# calculus 3
PLS- | \mathbf{r}(t) = \langle \cos t, \sin t, t \rangle
PLS- | \vec{v} = 3\hat{\imath} - 2\hat{\jmath} + \hat{k}
PLS- | \|\mathbf{v}\| = \sqrt{v_1^2 + v_2^2 + v_3^2}
PLS- | \mathbf{u} \cdot \mathbf{v} = \|\mathbf{u}\|\,\|\mathbf{v}\|\cos\theta
PLS- | \mathbf{u} \times \mathbf{v} = \begin{vmatrix} \mathbf{i} & \mathbf{j} & \mathbf{k} \\ u_1 & u_2 & u_3 \\ v_1 & v_2 & v_3 \end{vmatrix}
PLSY | \frac{\partial f}{\partial x} = 2xy
PLSY | \frac{\partial^2 f}{\partial x \, \partial y} = \frac{\partial^2 f}{\partial y \, \partial x}
PLS- | \nabla f = \left\langle \frac{\partial f}{\partial x}, \frac{\partial f}{\partial y} \right\rangle
PLS- | \nabla \cdot \mathbf{F} = \frac{\partial P}{\partial x} + \frac{\partial Q}{\partial y} + \frac{\partial R}{\partial z}
PLS- | \nabla \times \mathbf{F} = \mathbf{0}
PLS- | \nabla^2 u = u_{xx} + u_{yy}
PLS- | D_{\mathbf{u}} f = \nabla f \cdot \mathbf{u}
PLS- | \iint_R f(x, y)\, dA
PLS- | \iiint_E \rho \, dV
PLS- | \oint_C \mathbf{F} \cdot d\mathbf{r} = \iint_D \left( \frac{\partial Q}{\partial x} - \frac{\partial P}{\partial y} \right) dA
PLS- | \iint_S \mathbf{F} \cdot \hat{\mathbf{n}} \, dS = \iiint_E \nabla \cdot \mathbf{F} \, dV
PLSY | \int_0^{2\pi} \int_0^{1} r \, dr \, d\theta = \pi
PLS- | \frac{\partial(x, y)}{\partial(u, v)} = \begin{vmatrix} x_u & x_v \\ y_u & y_v \end{vmatrix}
PLS- | dz = f_x\,dx + f_y\,dy
PLS- | \mathbf{F}(x, y, z) = P\,\mathbf{i} + Q\,\mathbf{j} + R\,\mathbf{k}
PLSY | x = \rho\sin\phi\cos\theta
PLS- | \int_C f\,ds = \int_a^b f(\mathbf{r}(t))\,\|\mathbf{r}'(t)\|\,dt
PLS- | \lim_{(x, y) \to (0, 0)} \frac{xy}{x^2 + y^2}
PLS- | \mathbf{T}(t) = \frac{\mathbf{r}'(t)}{\|\mathbf{r}'(t)\|}
PLS- | \kappa = \frac{\|\mathbf{r}' \times \mathbf{r}''\|}{\|\mathbf{r}'\|^3}
PLSY | f_{xy} = f_{yx}
PLSY | \int_0^1 \int_0^1 \int_0^1 (x + y + z) \, dz \, dy \, dx
PLS- | \operatorname{curl} \mathbf{F} = \nabla \times \mathbf{F}

# differential equations
PLS- | y'' + 4y' + 4y = 0
PLSY fn=y | y''(x) + 4y'(x) + 4y(x) = 0
PLSY fn=P,Q | \frac{dy}{dx} + P(x)\,y = Q(x)
PLSY | \frac{dy}{dt} = ky
PLSY | y = C_1 e^{r_1 x} + C_2 e^{r_2 x}
PLSY | ar^2 + br + c = 0
PLSY fn=mu,P | \mu(x) = e^{\int P(x)\,dx}
PLS- | M(x, y)\,dx + N(x, y)\,dy = 0
PLSY | \frac{\partial M}{\partial y} = \frac{\partial N}{\partial x}
PLS- | \mathcal{L}\{f(t)\} = \int_0^{\infty} e^{-st} f(t)\,dt
PLS- | \mathcal{L}\{y''\} = s^2 Y(s) - s\,y(0) - y'(0)
PLS- | \mathbf{x}' = A\mathbf{x}
PLS- | \begin{pmatrix} x_1' \\ x_2' \end{pmatrix} = \begin{pmatrix} 0 & 1 \\ -k & -c \end{pmatrix} \begin{pmatrix} x_1 \\ x_2 \end{pmatrix}
PLS- | W(y_1, y_2) = \begin{vmatrix} y_1 & y_2 \\ y_1' & y_2' \end{vmatrix}
PLS- | m\ddot{x} + c\dot{x} + kx = F_0 \cos\omega t
PLSY | \frac{d^2\theta}{dt^2} + \frac{g}{L}\sin\theta = 0
PLS- | y(0) = 1,\ y'(0) = 0
PLSY | y = \sum_{n=0}^{\infty} a_n x^n
PLSY | u_t = \alpha^2 u_{xx}
PLSY | \frac{\partial u}{\partial t} = k \frac{\partial^2 u}{\partial x^2}
PLSY | y_p = A\cos 2t + B\sin 2t
PLSY | \frac{dP}{dt} = rP\left(1 - \frac{P}{K}\right)
PLSY | \frac{dy}{dx} = \frac{x^2}{1 - y^2}
PLS- | \det(A - \lambda I) = 0
PLSY | \Phi = e^{At}
PLSY fn=y,g,f | y(t) = \int_0^t g(t - \tau) f(\tau)\,d\tau
PLS- | \dot{\mathbf{x}} = f(\mathbf{x}), \quad \mathbf{x}(0) = \mathbf{x}_0
PLSY | \frac{d^3 y}{dx^3} = 0

# proof writing
PLS- | \forall x \in \mathbb{R},\ x^2 \ge 0
PLS- | \exists n \in \mathbb{N} \text{ such that } n > 5
PLS- | \neg(P \land Q) \iff \neg P \lor \neg Q
PLS- | (P \implies Q) \equiv (\neg Q \implies \neg P)
PLS- | A \cup B = \{ x : x \in A \lor x \in B \}
PLS- | A \cap (B \cup C) = (A \cap B) \cup (A \cap C)
PLS- | \overline{A \cup B} = \overline{A} \cap \overline{B}
PLS- | A^c = U \setminus A
PLS- | \mathcal{P}(A) = \{ B : B \subseteq A \}
PLS- | |\mathcal{P}(A)| = 2^{|A|}
PLS- | \bigcup_{i=1}^{\infty} A_i
PLS- | \bigcap_{\alpha \in I} U_\alpha
PLS- | a \mid b \text{ and } b \mid c \implies a \mid c
PLS- | n \nmid m
PLS- | a \equiv b \pmod{n}
PLS- | \sqrt{2} \notin \mathbb{Q}
PLSY | \sum_{i=1}^{n} i^2 = \frac{n(n + 1)(2n + 1)}{6}
PLS- | \therefore\ n^2 \text{ is even}
PLS- | \lfloor x \rfloor \le x < \lfloor x \rfloor + 1
PLS- | f\colon A \to B
PLS- | f \text{ is injective} \iff \forall a_1, a_2 \in A,\ f(a_1) = f(a_2) \implies a_1 = a_2
PLS- | x \mapsto x^2
PLS- | \mathbb{Z} \subsetneq \mathbb{Q} \subsetneq \mathbb{R} \subsetneq \mathbb{C}
PLS- | \nexists\, x \in \mathbb{Q} : x^2 = 2
PLS- | \emptyset \subseteq A
PLS- | \{1, 2, 3\} \cap \{2, 3, 4\} = \{2, 3\}
PLS- | \Gamma \vdash \varphi \quad\text{and}\quad \Gamma \models \varphi
PLS- | \square
PLS- | (a, b) \sim (c, d) \iff ad = bc
PLS- | [a]_{\sim} = \{ x \in X : x \sim a \}
PLSY | \gcd(a, b) = \gcd(b, a \bmod b) => Eq(gcd(a, b), gcd(b, Mod(a, b)))
PLS- | \operatorname{lcm}(a, b) \cdot \gcd(a, b) = ab
PLSY | n! = \prod_{k=1}^{n} k
PLSY | \binom{n}{k} = \binom{n - 1}{k - 1} + \binom{n - 1}{k}
PLS- | \text{Suppose } \sqrt{2} = \frac{p}{q} \text{ with } \gcd(p, q) = 1.
PLS- | \forall \epsilon > 0 \; \exists N \in \mathbb{N} \; \forall n \ge N : |a_n - L| < \epsilon
PLS- | P(n) \Rightarrow P(n + 1)
PLS- | \neg\forall x\, P(x) \Leftrightarrow \exists x\, \neg P(x)
PLS- | A \times B = \{ (a, b) \mid a \in A,\ b \in B \}
PLS- | x \notin A \setminus B \iff x \notin A \lor x \in B
PLS- | \blacksquare

# linear algebra
PLSY | A = \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}
PLSY | \begin{bmatrix} a & b \\ c & d \end{bmatrix}^{-1} = \frac{1}{ad - bc} \begin{bmatrix} d & -b \\ -c & a \end{bmatrix}
PLS- | \begin{vmatrix} a & b \\ c & d \end{vmatrix} = ad - bc
PLS- | \det(AB) = \det(A)\det(B)
PLS- | \left[\begin{array}{ccc|c} 1 & 2 & -1 & 3 \\ 0 & 1 & 4 & -2 \\ 0 & 0 & 1 & 5 \end{array}\right]
PLS- | \left[\begin{array}{cc|cc} 1 & 0 & 1 & 0 \\ 0 & 1 & 0 & 1 \end{array}\right]
PLS- | \begin{bmatrix} a_{11} & a_{12} & \cdots & a_{1n} \\ a_{21} & a_{22} & \cdots & a_{2n} \\ \vdots & \vdots & \ddots & \vdots \\ a_{m1} & a_{m2} & \cdots & a_{mn} \end{bmatrix}
PLS- | A\mathbf{x} = \mathbf{b}
PLS- | A\vec{x} = \lambda\vec{x}
PLS- | \operatorname{rank}(A) + \operatorname{nullity}(A) = n
PLS- | \ker T = \{ \mathbf{v} \in V : T(\mathbf{v}) = \mathbf{0} \}
PLS- | \operatorname{span}\{\mathbf{v}_1, \mathbf{v}_2, \ldots, \mathbf{v}_k\}
PLS- | \langle \mathbf{u}, \mathbf{v} \rangle = \mathbf{u}^{\mathsf{T}} \mathbf{v}
PLS- | (AB)^{\top} = B^{\top} A^{\top}
PLS- | \dim V = \dim \ker T + \dim \operatorname{im} T
PLS- | \operatorname{proj}_{\mathbf{u}} \mathbf{v} = \frac{\mathbf{v} \cdot \mathbf{u}}{\|\mathbf{u}\|^2}\,\mathbf{u}
PLS- | \begin{cases} 2x + 3y = 7 \\ x - y = 1 \end{cases}
PLS- | \left\{ \begin{array}{rcl} x + y + z & = & 6 \\ 2y + 5z & = & -4 \\ 2x + 5y - z & = & 27 \end{array} \right.
PLS- | \begin{aligned} x + 2y &= 4 \\ 3x - y &= 5 \end{aligned}
PLSY | \begin{pmatrix} 2 & 0 \\ 0 & 3 \end{pmatrix} \begin{pmatrix} x \\ y \end{pmatrix} = \begin{pmatrix} 2x \\ 3y \end{pmatrix}
PLS- | \det\begin{pmatrix} 1 - \lambda & 2 \\ 2 & 1 - \lambda \end{pmatrix} = 0
PLSY | A = PDP^{-1}
PLS- | \mathbf{e}_1, \mathbf{e}_2, \dots, \mathbf{e}_n
PLS- | T\colon \mathbb{R}^n \to \mathbb{R}^m
PLS- | \|\mathbf{x}\|_2 = \left( \sum_{i=1}^{n} x_i^2 \right)^{1/2}
PLSY | \begin{smallmatrix} 1 & 0 \\ 0 & 1 \end{smallmatrix}
PLS- | R_2 \to R_2 - 3R_1
PLS- | \operatorname{tr}(A) = \sum_{i=1}^{n} a_{ii}
PLS- | \sigma_1 \ge \sigma_2 \ge \cdots \ge \sigma_r > 0
PLS- | V = U \oplus W
PLS- | \mathbf{v} = c_1\mathbf{v}_1 + \cdots + c_n\mathbf{v}_n
PLS- | \begin{Vmatrix} 1 & 2 \\ 3 & 4 \end{Vmatrix}
PLSY | \begin{Bmatrix} x \\ y \end{Bmatrix}
PLS- | \left[\begin{array}{c|c} A & I \end{array}\right] \sim \left[\begin{array}{c|c} I & A^{-1} \end{array}\right]
PLS- | \begin{array}{c|cc} & x & y \\ \hline x & 1 & 0 \\ y & 0 & 1 \end{array}
PLS- | \begin{pmatrix} \lambda_1 & & 0 \\ & \ddots & \\ 0 & & \lambda_n \end{pmatrix}

# abstract algebra
PLS- | N \trianglelefteq G
PLS- | N \lhd G
PLS- | G/N = \{ gN : g \in G \}
PLS- | gH = \{ gh : h \in H \}
PLS- | |G| = [G : H]\,|H|
PLS- | \varphi\colon G \to H
PLSY fn=varphi | \varphi(ab) = \varphi(a)\varphi(b)
PLS- | G/\ker\varphi \cong \operatorname{im}\varphi
PLS- | \mathbb{Z}/n\mathbb{Z}
PLS- | (\mathbb{Z}/n\mathbb{Z})^{\times}
PLS- | \operatorname{Aut}(G) \cong \mathbb{Z}_2
PLS- | S_3 = \langle (1\,2), (1\,2\,3) \rangle
PLSY | \sigma = \begin{pmatrix} 1 & 2 & 3 & 4 \\ 2 & 4 & 1 & 3 \end{pmatrix}
PLS- | D_n = \langle r, s \mid r^n = s^2 = e,\ srs^{-1} = r^{-1} \rangle
PLS- | \mathfrak{g} = \mathfrak{sl}_2(\mathbb{C})
PLS- | \mathbb{F}_{p^n}
PLS- | R[x]/(x^2 + 1) \cong \mathbb{C}
PLS- | \mathbb{Q}(\sqrt{2}) = \{ a + b\sqrt{2} : a, b \in \mathbb{Q} \}
PLS- | [\mathbb{Q}(\sqrt[3]{2}) : \mathbb{Q}] = 3
PLS- | a^{p} \equiv a \pmod{p}
PLS- | a^{\varphi(n)} \equiv 1 \pmod{n}
PLS- | x \equiv 2 \ (\mathrm{mod}\ 5)
PLS- | 0 \to A \xrightarrow{f} B \xrightarrow{g} C \to 0
PLS- | G \xrightarrow[\text{onto}]{\varphi} H
PLS- | \operatorname{Gal}(\mathbb{Q}(\zeta_n)/\mathbb{Q}) \cong (\mathbb{Z}/n\mathbb{Z})^{\times}
PLS- | \bigoplus_{i \in I} M_i
PLS- | M \otimes_R N
PLS- | Z(G) = \{ z \in G : zg = gz \ \forall g \in G \}
PLS- | \operatorname{ord}(g) \mid |G|
PLS- | |G : H| = \frac{|G|}{|H|}
PLS- | \mathbb{Z}_2 \times \mathbb{Z}_3 \cong \mathbb{Z}_6
PLS- | H \rtimes K
PLS- | \overline{a} + \overline{b} = \overline{a + b}
PLS- | \mathfrak{p} \subset \mathfrak{m}
PLS- | \mathcal{O}_K
PLS- | a \equiv b \mod n
PLS- | \phi\colon R \twoheadrightarrow R/I
PLS- | H \hookrightarrow G
PLS- | \operatorname{Hom}_R(M, N)
PLS- | x^{-1} y x \in H \quad \forall x \in G

# applied mathematics
PLSY | F = ma
PLSY | E = mc^2
PLSY | \frac{\partial^2 u}{\partial t^2} = c^2 \frac{\partial^2 u}{\partial x^2}
PLS- | \hat{f}(\xi) = \int_{-\infty}^{\infty} f(x) e^{-2\pi i x \xi}\,dx
PLSY | \sigma = \sqrt{\frac{1}{N}\sum_{i=1}^{N} (x_i - \mu)^2}
PLS- | P(A \mid B) = \frac{P(A \cap B)}{P(B)}
PLS- | \mathbb{E}[X] = \sum_{x} x\,p(x)
PLS- | \operatorname{Var}(X) = \mathbb{E}[X^2] - (\mathbb{E}[X])^2
PLSY fn=f | f(x) = \frac{1}{\sigma\sqrt{2\pi}} e^{-\frac{(x - \mu)^2}{2\sigma^2}}
PLS- | X \sim \mathcal{N}(\mu, \sigma^2)
PLS- | \nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}
PLS- | \rho\left(\frac{\partial \mathbf{u}}{\partial t} + (\mathbf{u} \cdot \nabla)\mathbf{u}\right) = -\nabla p + \mu\nabla^2\mathbf{u}
PLSY | \frac{dN}{dt} = -\lambda N
PLSY fn=N | N(t) = N_0 e^{-\lambda t}
PLSY fn=x | x(t) = A\cos(\omega t + \phi)
PLSY | T = 2\pi\sqrt{\frac{L}{g}}
PLS- | \min_{x \in \mathbb{R}^n} \; \frac{1}{2}\|Ax - b\|_2^2
PLS- | \text{minimize } c^{\top} x \text{ subject to } Ax \le b,\ x \ge 0
PLS- | \mathcal{L}(x, \lambda) = f(x) + \lambda g(x)
PLS- | x_{k+1} = x_k - \alpha \nabla f(x_k)
PLS- | \hat{y} = \beta_0 + \beta_1 x
PLS- | \frac{\partial \mathcal{L}}{\partial x} = 0
PLS- | \mathbf{F} = -k\mathbf{x}
PLS- | I = \int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
PLSY fn=Gamma | \Gamma(n) = (n - 1)!
PLS- | \begin{aligned} \dot{x} &= \sigma(y - x) \\ \dot{y} &= x(\rho - z) - y \\ \dot{z} &= xy - \beta z \end{aligned}
PLS- | \|\mathbf{v}\|_1 = \sum_i |v_i|
PLS- | \mathbf{J} = \begin{bmatrix} \frac{\partial f_1}{\partial x_1} & \cdots & \frac{\partial f_1}{\partial x_n} \\ \vdots & \ddots & \vdots \\ \frac{\partial f_m}{\partial x_1} & \cdots & \frac{\partial f_m}{\partial x_n} \end{bmatrix}
PLSY | \color{blue}{F = ma}
PLSY | \textcolor{red}{x^2} + 1
PLS- | \operatorname*{arg\,min}_{\theta} J(\theta)
PLS- | \bar{x} = \frac{1}{n}\sum_{i=1}^{n} x_i
PLSY | v = v_0 + at
PLS- | \Pr(X = k) = \binom{n}{k} p^k (1 - p)^{n - k}
PLSY fn=u | u(x, t) = \sum_{n=1}^{\infty} b_n \sin\frac{n\pi x}{L} e^{-k n^2 \pi^2 t / L^2}

# olympiad
PLSY | \frac{a}{b + c} + \frac{b}{c + a} + \frac{c}{a + b} \ge \frac{3}{2}
PLS- | \sum_{\text{cyc}} \frac{a^2}{b} \ge a + b + c
PLSY | \frac{a + b}{2} \ge \sqrt{ab}
PLSY | \left( \sum_{i=1}^{n} a_i b_i \right)^2 \le \left( \sum_{i=1}^{n} a_i^2 \right)\left( \sum_{i=1}^{n} b_i^2 \right)
PLS- | \sqrt[n]{a_1 a_2 \cdots a_n} \le \frac{a_1 + a_2 + \cdots + a_n}{n}
PLSY | 2^{2^n} + 1
PLS- | p \mid \binom{p}{k} \text{ for } 0 < k < p
PLS- | n^2 \equiv 0 \text{ or } 1 \pmod{4}
PLS- | \left\lfloor \frac{n}{p} \right\rfloor + \left\lfloor \frac{n}{p^2} \right\rfloor + \cdots
PLS- | \nu_p(n!) = \sum_{k \ge 1} \left\lfloor \frac{n}{p^k} \right\rfloor
PLS- | f(x + y) = f(x) + f(y) \quad \forall x, y \in \mathbb{R}
PLSY fn=f | f(f(x)) = x
PLS- | \angle BAC = \angle BDC
PLS- | \overline{AB} \parallel \overline{CD}
PLS- | \triangle ABC \sim \triangle A'B'C'
PLSY | \prod_{k=1}^{n-1} \sin\frac{k\pi}{n} = \frac{n}{2^{n-1}}
PLSY | x^3 + y^3 + z^3 - 3xyz = (x + y + z)(x^2 + y^2 + z^2 - xy - yz - zx)
PLS- | \sum_{d \mid n} \varphi(d) = n
PLS- | a_{n+2} = a_{n+1} + a_n,\quad a_0 = 0,\ a_1 = 1
PLS- | \underbrace{11\ldots1}_{n \text{ ones}}
PLS- | \overbrace{a + a + \cdots + a}^{k \text{ times}} = ka
PLS- | \max_{1 \le i \le n} |x_i|
PLS- | \sum_{1 \le i < j \le n} a_i a_j
PLS- | \sum_{\substack{0 \le k \le n \\ k \text{ even}}} \binom{n}{k} = 2^{n-1}
PLS- | \#\{(x, y) \in \mathbb{Z}^2 : x^2 + y^2 \le n\}
PLS- | \sqrt{2 + \sqrt{2 + \sqrt{2 + \cdots}}}
PLS- | a^2 + b^2 \overset{?}{=} c^2
PLS- | x \stackrel{\text{def}}{=} y
PLS- | \frac{1}{2} \cdot \frac{3}{4} \cdots \frac{2n - 1}{2n} < \frac{1}{\sqrt{2n + 1}}
PLSY | \lim_{n \to \infty} \sqrt[n]{n} = 1
PLS- | \underset{x \in S}{\max} f(x)
PLS- | x^2 \geqslant 0 \leqslant y^2
PLSY | \binom{2n}{n} \ge \frac{4^n}{2n + 1}

# derivations
PLS- | \begin{align} (a + b)^2 &= (a + b)(a + b) \\ &= a^2 + 2ab + b^2 \tag{1} \end{align}
PLS- | \begin{align*} f(x) &= x^2 - 6x + 9 \\ &= (x - 3)^2 \end{align*}
PLS- | \begin{split} \int_0^1 x e^{x}\,dx &= \left[ x e^{x} \right]_0^1 - \int_0^1 e^{x}\,dx \\ &= e - (e - 1) \\ &= 1 \end{split}
PLS- | \begin{gather} x + y = 1 \\ x - y = 3 \end{gather}
PLS- | \begin{equation} E = mc^2 \label{eq:energy} \end{equation}
PLS- | \begin{alignat}{2} x &= 1 &\quad& \text{(given)} \\ y &= 2 && \text{(by step 1)} \end{alignat}
PLS- | \begin{multline} a + b + c + d \\ + e + f + g \end{multline}
PLS- | \begin{align} x &= 1 \nonumber \\ y &= 2 \notag \end{align}
PLSY | \begin{dcases} \frac{1}{x} & x \ne 0 \\ 0 & x = 0 \end{dcases}
PLS- | \begin{rcases} a & \text{if } p \\ b & \text{if } q \end{rcases} \text{ two cases}
PLS- | \begin{aligned} \frac{d}{dx}\left[x^2 \sin x\right] &= 2x\sin x + x^2\cos x \end{aligned}
PLS- | \text{Step 1: } \quad 2x + 3 = 7 \implies x = 2
PLSY | \boxed{x = 2}
PLS- | \begin{aligned} \sum_{k=1}^{n+1} k &= \sum_{k=1}^{n} k + (n + 1) \\ &= \frac{n(n + 1)}{2} + (n + 1) && \text{by hypothesis} \\ &= \frac{(n + 1)(n + 2)}{2} \end{aligned}
PLS- | \begin{align} \nabla \times \mathbf{E} &= -\frac{\partial \mathbf{B}}{\partial t} \tag{Faraday} \\ \nabla \cdot \mathbf{B} &= 0 \tag*{(G)} \end{align}
PLS- | \begin{gather*} a = b \\ b = c \end{gather*}

# delimiters
PLSY | \left( \frac{a}{b} \right)
PLSY | \left[ x + 1 \right]
PLS- | \left\{ x \right\}
PLSY | \left| x \right|
PLS- | \left\| x \right\|
PLS- | \left\langle x, y \right\rangle
PLSY | \left\lfloor x \right\rfloor
PLSY | \left\lceil x \right\rceil
PLS- | \left. \frac{df}{dx} \right|_{x=0}
PLS- | \left( x \right.
PLSY | \left\lvert x \right\rvert
PLS- | \left\uparrow x \right\downarrow
PLS- | \left< x \right>
PLSY | \bigl( x \bigr)
PLSY | \Bigl[ \bigl( a + b \bigr) c \Bigr]
PLS- | \biggl\{ x \biggr\}
PLSY | \Biggl| x \Biggr|
PLSY | \left( \begin{matrix} a & b \\ c & d \end{matrix} \right)
PLS- | \left\{ x \,\middle|\, x > 0 \right\}
PLS- | \left\lVert \mathbf{v} \right\rVert
PLS- | \left[ 0, 1 \right)
PLS- | \left\lgroup x \right\rgroup
PLS- | \left\Uparrow x \right\Downarrow
PLS- | \left\updownarrow x \right\Updownarrow
PLS- | \left\backslash x \right/
PLS- | \left. x^2 \right\rvert_{0}^{2}
PLS- | \left\lbrace a \right\rbrace
PLSY | \left\lbrack a \right\rbrack

# notation
PLS- | \mathbb{R}, \mathbb{C}, \mathbb{Q}, \mathbb{Z}, \mathbb{N}
PLS- | \mathcal{A}, \mathcal{B}, \mathfrak{A}, \mathscr{F}
PLS- | \boldsymbol{\alpha} + \bm{x}
PLS- | \mathtt{x}, \mathsf{G}
PLS- | \hat{x}, \bar{x}, \tilde{x}, \vec{x}, \dot{x}, \ddot{x}, \check{x}, \breve{x}, \acute{x}, \grave{x}, \mathring{x}
PLS- | \widehat{ABC}, \widetilde{xyz}
PLS- | \overrightarrow{AB} + \overleftarrow{CD} + \overleftrightarrow{EF}
PLS- | \underline{x + y}
PLS- | a\,b\:c\;d\!e\quad f\qquad g\ h~i
PLS- | x \hspace{1em} y
PLSY | a \enspace b \thinspace c \medspace g \thickspace h
PLSY | \textcolor{blue}{a} + {\color{red} b}
PLS- | \text{for all } x \text{ in } S
PLS- | \textbf{Theorem.}\ x = x
PLS- | \mathrm{d}x
PLS- | x_1, x_2, \ldots, x_n
PLS- | 1 + 2 + \dots + n
PLS- | a_1 \cdot a_2 \cdots a_n
PLS- | \vdots \quad \ddots
PLS- | \infty, \partial, \nabla, \hbar, \ell, \aleph_0
PLS- | A \leftarrow B \Leftarrow C \longrightarrow D \Longrightarrow E
PLS- | A \longleftrightarrow B \Longleftrightarrow C \iff D
PLS- | x \longmapsto y
PLS- | \Re(z) + \Im(z)
PLS- | \frac{n!}{k!} \quad 3! \quad (2n)!!
PLSY | \sqrt[\leftroot{2}n]{x}
PLSY | \tfrac{1}{2} + \dfrac{3}{4}
PLSY | \dbinom{n}{2} + \tbinom{n}{3}
PLS- | \cancel{x}
PLS- | A^{\complement}
PLS- | \top \land \bot
PLS- | \star \bullet \dagger \ddagger
PLS- | a \prec b \preceq c \succ d \succeq e
PLS- | f \in \mathcal{O}(n \log n)
PLS- | 5\% \text{ of } \$20
PLS- | \phantom{x} y
PLS- | x \approx 3.14 \ne \pi
PLS- | A \asymp B, \quad x \propto y
`;

function read(table: string): CoverageCase[] {
  const out: CoverageCase[] = [];
  let subject = "";
  for (const line of table.split("\n")) {
    if (line.startsWith("# ")) subject = line.slice(2).trim();
    const m = /^([P-])([L-])([S-])([Y-])(?: fn=([\w,]+))? \| (.*)$/.exec(line);
    if (!m) continue;
    const [latex = "", code] = (m[6] ?? "").split(" => ");
    out.push({
      subject, latex: latex.trim(), parse: m[1] === "P", layout: m[2] === "L", speech: m[3] === "S", sympy: m[4] === "Y",
      ...(code !== undefined ? { sympyCode: code.trim() } : {}),
      ...(m[5] !== undefined ? { functions: m[5].split(",") } : {}),
    });
  }
  return out;
}

export const COVERAGE: readonly CoverageCase[] = read(TABLE);
