import { formatAge } from "../workspace/model.ts";

export function restartedAgo(sinceMs: number, nowMs: number): string {
  const age = formatAge(sinceMs, nowMs);
  return age === "<1m" ? "just now" : `${age} ago`;
}
