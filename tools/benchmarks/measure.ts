export function timed<T>(run: () => T) {
  const start = performance.now();
  const result = run();

  return { result, ms: performance.now() - start };
}

export function median(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return ((sorted[Math.floor((sorted.length - 1) / 2)] ?? NaN) + (sorted[middle] ?? NaN)) / 2;
}
