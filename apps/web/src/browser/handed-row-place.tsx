import { useValue } from "../storage/value-store.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { desktopBrowser, type HandedTurn } from "./browser-bridge.ts";
import { HandedRow } from "./handed-row.tsx";
import { giveBack, handedTurns, isGone, loadTurns } from "./handed-turns.ts";
import styles from "./page-handover.module.css";

/** A strip on its way into view, as on a tab change or at the start, needs no row for that moment. */
const SETTLE_MS = 600;

/**
 * Where the person gives a page back whose strip is not in view (#5510): its tab is behind another, its workspace is not
 * on screen, or its pane is gone. One press for each page, the oldest first. The desktop app says which there are.
 */
export default function HandedRowPlace() {
  const handed = useValue(handedTurns);
  const { turns, inView } = handed;
  const [leaving, setLeaving] = useState<HandedTurn | null>(null);
  const [failed, setFailed] = useState(false);
  const [settled, setSettled] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const out = turns.filter(({ pane }) => !inView.has(pane));
  const waits = out.length > 0;
  useEffect(() => {
    const browser = desktopBrowser();
    if (browser !== null) void loadTurns(browser);
  }, []);
  useEffect(() => {
    if (!waits) return undefined;
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => {
      clearTimeout(timer);
      setSettled(false);
    };
  }, [waits]);
  const turn = leaving ?? (settled ? out[0] : undefined);
  const drawn = turn !== undefined;
  // The screens are as tall as the window, so they are told what the row takes of it.
  useLayoutEffect(() => {
    const [row, page] = [place.current, document.documentElement];
    if (!drawn || row === null) return undefined;
    const sized = new ResizeObserver(() => page.style.setProperty("--handed-row", `${row.offsetHeight}px`));
    page.style.setProperty("--handed-row", `${row.offsetHeight}px`);
    page.classList.add(styles["under-row"] ?? "");
    sized.observe(row);
    return () => {
      sized.disconnect();
      page.classList.remove(styles["under-row"] ?? "");
      page.style.removeProperty("--handed-row");
    };
  }, [drawn]);
  if (turn === undefined) return null;
  const onGiveBack = async (): Promise<void> => {
    const browser = desktopBrowser();
    if (browser === null) return;
    setFailed(false);
    setLeaving(turn);
    try {
      await giveBack(browser, turn);
    } catch {
      setLeaving(null);
      setFailed(true);
    }
  };
  return (
    <div ref={place}>
      <HandedRow
        key={turn.id}
        by={turn.by}
        reason={turn.reason}
        site={turn.site}
        since={turn.since}
        gone={isGone(handed, turn.pane)}
        more={out.filter((each) => each.id !== turn.id).length}
        failed={failed}
        onGiveBack={onGiveBack}
        onLeft={() => setLeaving(null)}
      />
    </div>
  );
}
