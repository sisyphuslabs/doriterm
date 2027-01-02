import { useEffect, useState } from "react";

/**
 * What `read` gave, or null while it is under way; `read` itself is null where there is nothing to read. An answer is
 * kept with the `read` it is of, which a caller keeps the same for as long as it asks for the same thing: another one's
 * is never given out, not even in the one drawing before the effect runs.
 */
export function useLatestRead<T>(read: (() => Promise<T>) | null): T | null {
  const [came, setCame] = useState<{ readonly of: () => Promise<T>; readonly value: T } | null>(null);
  useEffect(() => {
    if (read === null) return;
    let live = true;
    void read().then((value) => live && setCame({ of: read, value }));
    return () => {
      live = false;
    };
  }, [read]);
  return came !== null && came.of === read ? came.value : null;
}
