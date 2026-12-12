import { useEffect, useState } from "react";

/**
 * The current time, refreshed each minute so ages like "6m" stay true. While `running` is false no timer runs; the
 * render that starts it reads the time afresh, so what it shows is never older than with a clock that never stopped.
 */
export function useNow(intervalMs = 60_000, running = true): number {
  const [now, setNow] = useState(() => Date.now());
  const [ran, setRan] = useState(running);
  if (running !== ran) {
    setRan(running);
    if (running) setNow(Date.now());
  }
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, running]);
  return now;
}
