import Mathlib.Algebra.Group.Even
import Mathlib.Tactic.Ring

/-- The same lemma with a narrow import, which loads much faster than all of Mathlib. -/
theorem even_add_even_int' (a b : ℤ) (ha : Even a) (hb : Even b) : Even (a + b) := by
  obtain ⟨k, rfl⟩ := ha
  obtain ⟨m, rfl⟩ := hb
  exact ⟨k + m, by ring⟩
