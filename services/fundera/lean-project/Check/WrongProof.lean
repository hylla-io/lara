import Mathlib

/-- A wrong proof: the witness k is not right for a + b, so the check must fail. -/
theorem even_add_even_int_wrong (a b : ℤ) (ha : Even a) (hb : Even b) : Even (a + b) := by
  obtain ⟨k, rfl⟩ := ha
  obtain ⟨m, rfl⟩ := hb
  exact ⟨k, by ring⟩
