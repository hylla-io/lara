/** English words for speech: numbers, operators, symbols, functions and big operators. */

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion", "trillion"];

function belowThousand(n: number): string[] {
  const out: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds > 0) out.push(ONES[hundreds] ?? "", "hundred");
  if (rest >= 20) out.push((TENS[Math.floor(rest / 10)] ?? "") + (rest % 10 > 0 ? "-" + (ONES[rest % 10] ?? "") : ""));
  else if (rest > 0 || hundreds === 0) out.push(ONES[rest] ?? "");
  return out;
}

/** A whole number written without leading zeros and below 10^15, in words. */
function wholeWords(digits: string): string[] {
  let n = Number(digits);
  if (n === 0) return ["zero"];
  const groups: string[][] = [];
  for (let scale = 0; n > 0; scale++, n = Math.floor(n / 1000)) {
    const part = n % 1000;
    if (part > 0) groups.unshift([...belowThousand(part), ...(scale > 0 ? [SCALES[scale] ?? ""] : [])]);
  }
  return groups.flat();
}

const spellDigits = (digits: string): string[] => [...digits].map((d) => ONES[Number(d)] ?? d);

/** A numeral as spoken: "42" is forty-two, "3.14" three point one four; a long or zero-led numeral digit by digit. */
export function numberWords(value: string): string {
  const [whole = "", fraction] = value.split(".");
  const readable = whole !== "" && whole.length <= 15 && (whole === "0" || !whole.startsWith("0"));
  const head = whole === "" ? ["zero"] : readable ? wholeWords(whole) : spellDigits(whole);
  return [...head, ...(fraction !== undefined ? ["point", ...spellDigits(fraction)] : [])].join(" ");
}

const ORDINALS: Readonly<Record<string, string>> = {
  "4": "fourth", "5": "fifth", "6": "sixth", "7": "seventh", "8": "eighth", "9": "ninth", "10": "tenth",
  "11": "eleventh", "12": "twelfth",
};

export function ordinalWord(value: string): string | undefined {
  return ORDINALS[value];
}

/** Operators by canonical LaTeX; a word is spoken between its operands. */
export const OP_WORDS: Readonly<Record<string, string>> = {
  "+": "plus", "-": "minus", "*": "times", "/": "divided by", "\\pm": "plus or minus", "\\mp": "minus or plus",
  "\\cdot": "times", "\\times": "times", "\\div": "divided by", "\\circ": "composed with", "\\cup": "union",
  "\\cap": "intersection", "\\setminus": "minus", "\\wedge": "and", "\\vee": "or", "\\oplus": "direct sum",
  "\\otimes": "tensor", "=": "equals", "<": "is less than", ">": "is greater than", ":": "colon",
  "\\le": "is less than or equal to", "\\ge": "is greater than or equal to", "\\ne": "is not equal to",
  "\\approx": "is approximately equal to", "\\equiv": "is equivalent to", "\\sim": "is similar to",
  "\\simeq": "is asymptotically equal to", "\\cong": "is congruent to", "\\propto": "is proportional to",
  "\\to": "to", "\\gets": "gets", "\\Rightarrow": "implies", "\\Leftarrow": "is implied by",
  "\\Leftrightarrow": "if and only if", "\\leftrightarrow": "corresponds to", "\\implies": "implies",
  "\\iff": "if and only if", "\\mapsto": "maps to", "\\in": "is in", "\\notin": "is not in", "\\ni": "contains",
  "\\subset": "is a subset of", "\\subseteq": "is a subset of or equal to", "\\supset": "is a superset of",
  "\\supseteq": "is a superset of or equal to", "\\ll": "is much less than", "\\gg": "is much greater than",
  "\\perp": "is perpendicular to", "\\parallel": "is parallel to", ",": ",", ";": ";", "!": "factorial",
  ".": ".", "?": "question mark", "\\star": "star", "\\bullet": "bullet", "\\dagger": "dagger", "\\ddagger": "double dagger",
  "\\diamond": "diamond", "\\odot": "circled dot", "\\ominus": "circled minus", "\\oslash": "circled slash",
  "\\uplus": "multiset union", "\\sqcup": "disjoint union", "\\sqcap": "square cap", "\\amalg": "amalgamation",
  "\\rtimes": "semidirect product", "\\ltimes": "semidirect product", "\\wr": "wreath product",
  "\\triangleleft": "triangle left", "\\triangleright": "triangle right", "\\bmod": "mod", "\\mod": "modulo",
  "\\nmid": "does not divide", "\\nparallel": "is not parallel to", "\\subsetneq": "is a proper subset of",
  "\\supsetneq": "is a proper superset of", "\\nsubseteq": "is not a subset of", "\\nsupseteq": "is not a superset of",
  "\\nleq": "is not less than or equal to", "\\ngeq": "is not greater than or equal to", "\\nless": "is not less than",
  "\\ngtr": "is not greater than", "\\nsim": "is not similar to", "\\ncong": "is not congruent to",
  "\\nequiv": "is not equivalent to", "\\lhd": "is a normal subgroup of", "\\rhd": "contains as a normal subgroup",
  "\\unlhd": "is a normal subgroup of", "\\unrhd": "contains as a normal subgroup", "\\vdash": "proves",
  "\\dashv": "is proved by", "\\models": "models", "\\Vdash": "forces", "\\prec": "precedes", "\\succ": "succeeds",
  "\\preceq": "precedes or equals", "\\succeq": "succeeds or equals", "\\asymp": "is asymptotic to",
  "\\doteq": "approaches the limit", "\\triangleq": "is defined as", "\\coloneqq": "is defined as",
  "\\leqslant": "is less than or equal to", "\\geqslant": "is greater than or equal to", "\\lesssim": "is less than or about",
  "\\gtrsim": "is greater than or about", "\\leqq": "is less than or equal to", "\\geqq": "is greater than or equal to",
  "\\approxeq": "is approximately equal to", "\\sqsubseteq": "is below or equal to", "\\sqsupseteq": "is above or equal to",
  "\\bowtie": "joins", "\\longrightarrow": "to", "\\longleftarrow": "gets", "\\Longrightarrow": "implies",
  "\\Longleftarrow": "is implied by", "\\longleftrightarrow": "corresponds to", "\\Longleftrightarrow": "if and only if",
  "\\longmapsto": "maps to", "\\hookrightarrow": "embeds into", "\\hookleftarrow": "is embedded by",
  "\\twoheadrightarrow": "maps onto", "\\rightharpoonup": "converges weakly to", "\\rightleftharpoons": "is in equilibrium with",
  "\\uparrow": "up arrow", "\\downarrow": "down arrow", "\\updownarrow": "up down arrow", "\\Uparrow": "double up arrow",
  "\\Downarrow": "double down arrow", "\\nearrow": "north east arrow", "\\searrow": "south east arrow",
  "\\leadsto": "leads to", "\\impliedby": "is implied by",
};

/** An operator with no operand before it. */
export const PREFIX_WORDS: Readonly<Record<string, string>> = { "-": "negative", "+": "positive", "\\pm": "plus or minus", "\\mp": "minus or plus" };

export const BAR_WORDS: Readonly<Record<string, string>> = { set: "such that", given: "given", divides: "divides", at: "evaluated" };

const SYMBOL_WORDS: Readonly<Record<string, string>> = {
  infty: "infinity", partial: "partial", nabla: "nabla", hbar: "h bar", ell: "ell", emptyset: "the empty set",
  varnothing: "the empty set", forall: "for all", exists: "there exists", neg: "not", cdots: "dot dot dot",
  ldots: "dot dot dot", dots: "dot dot dot", vdots: "vertical dots", ddots: "diagonal dots", prime: "prime",
  degree: "degrees", angle: "angle", triangle: "triangle", aleph: "aleph", Re: "the real part of",
  Im: "the imaginary part of", epsilon: "epsilon", imath: "i", jmath: "j", top: "top", bot: "bottom", square: "square",
  Box: "square", blacksquare: "end of proof", therefore: "therefore", because: "because", measuredangle: "the measured angle",
  sphericalangle: "the spherical angle", nexists: "there does not exist", complement: "complement", wp: "Weierstrass p",
  mho: "mho", beth: "beth", gimel: "gimel", flat: "flat", sharp: "sharp", natural: "natural", clubsuit: "club",
  diamondsuit: "diamond", heartsuit: "heart", spadesuit: "spade", frown: "arc", smile: "smile", checkmark: "check mark",
  lozenge: "lozenge", varkappa: "kappa", backprime: "back prime", backslash: "backslash", "#": "the number of",
  "%": "percent", "$": "dollars", "&": "and", "_": "underscore",
};

/** A symbol name such as "alpha", "Gamma" or "infty" in words. */
export function symbolWords(name: string): string {
  const word = SYMBOL_WORDS[name];
  if (word !== undefined) return word;
  const plain = name.startsWith("var") ? name.slice(3) : name;
  const first = plain[0] ?? "";
  return first !== first.toLowerCase() ? "capital " + plain.toLowerCase() : plain;
}

export const FUNC_WORDS: Readonly<Record<string, string>> = {
  sin: "sine", cos: "cosine", tan: "tangent", cot: "cotangent", sec: "secant", csc: "cosecant", arcsin: "arc sine",
  arccos: "arc cosine", arctan: "arc tangent", sinh: "hyperbolic sine", cosh: "hyperbolic cosine",
  tanh: "hyperbolic tangent", coth: "hyperbolic cotangent", ln: "the natural log", log: "the log", lg: "the log base two",
  exp: "the exponential", det: "the determinant", dim: "the dimension", ker: "the kernel", deg: "the degree",
  gcd: "the greatest common divisor", arg: "the argument", max: "the maximum", min: "the minimum", sup: "the supremum",
  inf: "the infimum", Pr: "the probability", hom: "hom",
};

export const BIGOP_WORDS: Readonly<Record<string, string>> = {
  sum: "the sum", prod: "the product", coprod: "the coproduct", bigcup: "the union", bigcap: "the intersection",
  bigoplus: "the direct sum", bigotimes: "the tensor product", int: "the integral", iint: "the double integral",
  iiint: "the triple integral", oint: "the contour integral", lim: "the limit", limsup: "the limit superior",
  liminf: "the limit inferior", bigvee: "the join", bigwedge: "the meet", bigsqcup: "the disjoint union",
  biguplus: "the multiset union", bigodot: "the circled dot product", iiiint: "the quadruple integral",
  oiint: "the surface integral", oiiint: "the volume integral",
};

/** \\operatorname names textbooks use, in words. */
export const CUSTOM_FUNC_WORDS: Readonly<Record<string, string>> = {
  tr: "the trace", rank: "the rank", span: "the span", im: "the image", Im: "the imaginary part", Re: "the real part",
  Var: "the variance", Cov: "the covariance", lcm: "the least common multiple", sgn: "the sign", sign: "the sign",
  proj: "the projection", curl: "the curl", div: "the divergence", grad: "the gradient", nullity: "the nullity",
  ord: "the order", Aut: "the automorphism group", Gal: "the Galois group", Hom: "hom", End: "the endomorphisms",
  diag: "the diagonal matrix", adj: "the adjugate", Res: "the residue", "arg max": "the arg max", "arg min": "the arg min",
  argmax: "the arg max", argmin: "the arg min", arcsec: "arc secant", arccsc: "arc cosecant", arccot: "arc cotangent",
  sech: "hyperbolic secant", csch: "hyperbolic cosecant", cis: "cis", erf: "the error function", supp: "the support",
};

/** Words for an accent: said before the body (vector v) or after it (x hat); end closes a long body. */
export const ACCENT_WORDS: Readonly<Record<string, { readonly before?: string; readonly after?: string; readonly end?: string }>> = {
  hat: { after: "hat" }, widehat: { after: "hat" }, check: { after: "check" }, widecheck: { after: "check" },
  tilde: { after: "tilde" }, widetilde: { after: "tilde" }, bar: { after: "bar" }, vec: { before: "vector" },
  dot: { after: "dot" }, ddot: { after: "double dot" }, dddot: { after: "triple dot" }, breve: { after: "breve" },
  acute: { after: "acute" }, grave: { after: "grave" }, mathring: { after: "ring" },
  overline: { after: "bar", end: "bar" }, underline: { before: "underlined", end: "underline" },
  overrightarrow: { before: "vector" }, overleftarrow: { before: "left arrow over" , end: "arrow" },
  overleftrightarrow: { before: "line" }, underrightarrow: { before: "right arrow under", end: "arrow" },
  underleftarrow: { before: "left arrow under", end: "arrow" }, overbrace: { before: "with a brace over it:", end: "brace" },
  underbrace: { before: "with a brace under it:", end: "brace" }, overparen: { before: "arc" }, underparen: { before: "under arc", end: "arc" },
  boxed: { before: "boxed:", end: "box" }, cancel: { before: "cancelled", end: "cancel" }, bcancel: { before: "cancelled", end: "cancel" },
  xcancel: { before: "crossed out", end: "cross out" },
};

/** The x-arrows, in words; their labels follow. */
export const STACK_WORDS: Readonly<Record<string, string>> = {
  xrightarrow: "right arrow", xleftarrow: "left arrow", xRightarrow: "double right arrow", xLeftarrow: "double left arrow",
  xleftrightarrow: "left right arrow", xLeftrightarrow: "double left right arrow", xmapsto: "maps to",
  xhookrightarrow: "embedding arrow", xtwoheadrightarrow: "onto arrow",
};

/** Words said before a body in a math font; italic and upright say nothing. */
export const FONT_WORDS: Readonly<Record<string, string>> = {
  mathbb: "double-struck", mathbf: "bold", boldsymbol: "bold", mathcal: "script", mathscr: "script", mathfrak: "fraktur",
  mathtt: "typewriter",
};

/** Named sets written in blackboard bold. */
export const SET_WORDS: Readonly<Record<string, string>> = {
  R: "the real numbers", Z: "the integers", N: "the natural numbers", Q: "the rational numbers", C: "the complex numbers",
};

/** Words around a fence: [opening, closing]. Bars and the floor and ceiling brackets are read by name instead. */
export const FENCE_WORDS: Readonly<Record<string, string>> = {
  "(": "open paren", ")": "close paren", "[": "open bracket", "]": "close bracket", "\\{": "open brace",
  "\\}": "close brace", "\\langle": "open angle bracket", "\\rangle": "close angle bracket", "/": "slash",
  "|": "bar", "\\|": "double bar", "\\lfloor": "open floor", "\\rfloor": "close floor", "\\lceil": "open ceiling",
  "\\rceil": "close ceiling", "\\uparrow": "up arrow", "\\downarrow": "down arrow", "\\updownarrow": "up down arrow",
  "\\Uparrow": "double up arrow", "\\Downarrow": "double down arrow", "\\Updownarrow": "double up down arrow",
  "\\backslash": "backslash", "\\lgroup": "open group", "\\rgroup": "close group", "\\llbracket": "open double bracket",
  "\\rrbracket": "close double bracket", "\\lmoustache": "upper moustache", "\\rmoustache": "lower moustache",
};
