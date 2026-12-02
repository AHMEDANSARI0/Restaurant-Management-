/**
 * Phase 21 — load test ke numbers (pure functions, test ke liye alag file).
 */

export function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

/** Raw samples -> summary jo load test print karta hai. */
export function summarize(samples, { windowMs = 0 } = {}) {
  const ok = samples.filter((sample) => sample.ok);
  const durations = samples.map((sample) => sample.ms).sort((a, b) => a - b);
  const seconds = windowMs > 0 ? windowMs / 1000 : 1;
  return {
    total: samples.length,
    ok: ok.length,
    failed: samples.length - ok.length,
    errorRate: samples.length === 0 ? 0 : (samples.length - ok.length) / samples.length,
    rps: samples.length / seconds,
    p50: percentile(durations, 50),
    p95: percentile(durations, 95),
    p99: percentile(durations, 99),
    max: durations.length === 0 ? 0 : durations[durations.length - 1],
  };
}

/** Pass/fail thresholds — CI ya owner ke run mein saaf jawab. */
export const THRESHOLDS = { p95Ms: 800, errorRate: 0.01 };

export function judge(summary, thresholds = THRESHOLDS) {
  const problems = [];
  if (summary.p95 > thresholds.p95Ms) problems.push(`p95 ${Math.round(summary.p95)}ms > ${thresholds.p95Ms}ms`);
  if (summary.errorRate > thresholds.errorRate) {
    problems.push(`error rate ${(summary.errorRate * 100).toFixed(1)}% > ${(thresholds.errorRate * 100).toFixed(0)}%`);
  }
  return { pass: problems.length === 0, problems };
}
