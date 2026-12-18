// Measures exact cosine search on random vectors of 1,024 dimensions. A script, not a test:
// it uses the clock and random numbers. Run: bun packages/karta/bench/vector-search.ts
import { searchVectors, unit, type VectorIndex, type VectorItem } from "../src/vector-index.ts";

const DIMS = 1024;
const QUERIES = 20;

function randomIndex(count: number): VectorIndex {
  const items: VectorItem[] = [];
  for (let n = 0; n < count; n++) {
    const v = new Float32Array(DIMS);
    for (let i = 0; i < DIMS; i++) v[i] = Math.random() - 0.5;
    items.push({ id: `i${n}`, kind: n % 2 === 0 ? "section" : "passage", textHash: "", vector: unit(v) });
  }
  return { model: "random", dimensions: DIMS, items };
}

for (const count of [10_000, 100_000]) {
  const index = randomIndex(count);
  const times: number[] = [];
  for (let q = 0; q < QUERIES + 3; q++) {
    const query = Array.from({ length: DIMS }, () => Math.random() - 0.5);
    const t = performance.now();
    searchVectors(index, query, { k: 10 });
    if (q >= 3) times.push(performance.now() - t); // The first runs warm the JIT.
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)] as number;
  const worst = times.at(-1) as number;
  console.log(`${count} vectors x ${DIMS}: median ${median.toFixed(1)} ms, worst ${worst.toFixed(1)} ms, k=10, ${QUERIES} queries`);
}
