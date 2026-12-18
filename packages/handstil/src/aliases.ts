/** Symbol aliases, apart from the built-in hand so a writer can use them without its glyph tables. */
/** Unicode characters that name a symbol key, so "∫" and "integral" find the same glyph. */
export const SYMBOL_ALIASES: Readonly<Record<string, string>> = {
  "α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "θ": "theta", "λ": "lambda",
  "μ": "mu", "π": "pi", "σ": "sigma", "φ": "phi", "ω": "omega", "Δ": "Delta",
  "Σ": "sum", "∑": "sum", "∫": "integral", "√": "sqrt", "∞": "infinity", "±": "pm",
  "∂": "partial", "−": "-", "·": ".", "⋅": ".", "∗": "*", "’": "'", "‘": "'", "“": '"', "”": '"',
  minus: "-", plus: "+", equals: "=", times: "×", divide: "÷",
  lparen: "(", rparen: ")", lbracket: "[", rbracket: "]", lbrace: "{", rbrace: "}", vert: "|",
};
