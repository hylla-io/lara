import Mathlib

/-- The sum of two even integers is even. -/
theorem even_add_even_int (a b : ℤ) (ha : Even a) (hb : Even b) : Even (a + b) := by
  obtain ⟨k, rfl⟩ := ha
  obtain ⟨m, rfl⟩ := hb
  exact ⟨k + m, by ring⟩
