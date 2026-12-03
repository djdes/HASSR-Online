export type AdQualityStatus = "good" | "warning" | "bad";

export function metricQualityStatus(value: number, inverse = false): AdQualityStatus {
  if (inverse) return value >= 70 ? "bad" : value >= 40 ? "warning" : "good";
  return value >= 80 ? "good" : value >= 60 ? "warning" : "bad";
}

export function directQualityStatus(ready: boolean, score: number): AdQualityStatus {
  return ready ? metricQualityStatus(score) : "bad";
}

export function checkQualityStatus(ok: boolean, blocking: boolean): AdQualityStatus {
  return ok ? "good" : blocking ? "bad" : "warning";
}

export function qualityStatusColor(status: AdQualityStatus): string {
  return status === "good" ? "var(--app-success-fg)" : status === "bad" ? "var(--app-warn-fg)" : "var(--ad-quality-warning-fg, #a16207)";
}
