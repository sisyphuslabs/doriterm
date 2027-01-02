import { Button, cn } from "@doriface/ui";
import type { HcConnection } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useConnection } from "../connection/store.ts";
import { unprovenLinks } from "../connection/wake.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { answersHeld } from "./held-keys.ts";
import { noticeTop } from "./held-notice-place.ts";
import { checkFirst, titleOf, unknownNotice } from "./held-notice-words.ts";
import type { OutputPacer } from "./output-pacer.ts";
import { type Hold, typingStates, useHold } from "./typing-state.ts";
import { useCutsOff } from "./use-cuts-off.ts";
import { useMachineLine } from "./use-machine-line.ts";

interface HeldNoticeProps {
  readonly address: string;
  readonly connection: HcConnection;
  readonly wt: WTerm;
  readonly pacer: OutputPacer;
  readonly onTypeOn: () => void;
  readonly onInterrupt: () => void;
}

/** What the notice says of Ctrl+C. */
const INTERRUPT = {
  none: "While connected, Ctrl+C is still sent.",
  waiting: "Ctrl+C is waiting to be sent.",
  "not sent": "Ctrl+C was not sent. You can try again.",
} as const;

/**
 * Says that this terminal's input is held, at the cursor's line, until the person answers (#5286). It never takes the
 * keyboard: the terminal keeps the focus, so no Enter or Space can press a button, and Tab goes to the program. F8 is the
 * answer from the keyboard (held-keys.ts). It has no close button, since closing it would answer nothing.
 */
export function HeldNotice(props: HeldNoticeProps) {
  const hold = useHold(props.address);
  const { views } = useMachinesContext();
  const cutsOff = useCutsOff(props.connection, props.address, views, hold !== null);
  return hold === null ? null : <Notice {...props} hold={hold} doubt={unknownNotice(props.address, views, cutsOff)} />;
}

function Notice({
  address,
  connection,
  wt,
  pacer,
  onTypeOn,
  onInterrupt,
  hold,
  doubt,
}: HeldNoticeProps & { readonly hold: Hold; readonly doubt: ReturnType<typeof unknownNotice> }) {
  const notice = useRef<HTMLDivElement | null>(null);
  useEffect(() => answersHeld(wt.element, onTypeOn), [wt, onTypeOn]);
  // The doubt can come while the notice stands.
  const clearInDoubt = useSyncExternalStore(
    typingStates.subscribe,
    () => typingStates.of(address)?.clearInDoubt === true,
  );
  const lineBegun = typingStates.of(address)?.lineBegun === true;
  const title = titleOf(hold, doubt.title);
  const check = checkFirst(hold, { lineBegun, clearInDoubt }, doubt.hint);
  usePlace(notice, wt, pacer, `${title} ${check} ${lineBegun}`);
  const link = useConnection();
  const machineDown = useMachineLine(connection, address, true) !== null;
  // After a break nothing is written before the core has answered (resume-wiring.ts), Ctrl+C neither.
  const unproven = useSyncExternalStore(unprovenLinks.watch, () => unprovenLinks.has(connection));
  const connected = link.phase === "open" && link.resuming !== true && !machineDown && !unproven;
  const stillSent = useId();
  /** The press under way began on the live button. One that began while it was grey sends nothing. */
  const pressed = useRef(false);
  return (
    <div
      ref={notice}
      role="status"
      data-held-input={hold.why}
      className={cn(
        // A finger or the wheel on its words scrolls the terminal under it: on a phone it covers half of that.
        "pointer-events-none absolute right-2 left-2 z-10 flex max-w-xl flex-col gap-1.5 rounded-md border border-border bg-popover p-2.5",
        "text-sm text-popover-foreground shadow-overlay",
      )}
    >
      <p className="font-medium">{title}</p>
      <div className="flex flex-col gap-0.5 text-muted-foreground">
        {check === null ? null : <p>{check}</p>}
        {hold.why === "behind signal" ? (
          <p>It would have arrived together with that key, and could have run joined to an older line.</p>
        ) : null}
        <p>
          Nothing you type now is sent or kept. <Seen beat={hold.beat} />{" "}
          <Interrupt id={stillSent} is={lineBegun ? (hold.interrupt ?? "none") : "none"} />
        </p>
      </div>
      <div
        onPointerDownCapture={() => {
          pressed.current = false;
        }}
        className="pointer-events-auto flex flex-wrap gap-2 self-start pointer-coarse:flex-col pointer-coarse:self-stretch"
        // The terminal keeps the keyboard, and a phone's soft keyboard stays as it is.
        onMouseDown={(event) => event.preventDefault()}
      >
        <Button variant="primary" tabIndex={-1} onClick={onTypeOn} className="pointer-coarse:min-h-11">
          Type on
          <kbd aria-hidden className="ml-2 font-mono text-xs opacity-80 pointer-coarse:hidden">
            F8
          </kbd>
        </Button>
        {/* It keeps its place while away: no button may appear under a finger on its way as the connection returns. */}
        {lineBegun ? (
          <Button
            variant="ghost"
            disabled={!connected}
            tabIndex={-1}
            aria-describedby={stillSent}
            onPointerDown={() => {
              pressed.current = connected;
            }}
            onClick={({ detail }) => {
              // A screen reader's press comes without a pointer.
              if (pressed.current || detail === 0) onInterrupt();
              pressed.current = false;
            }}
            className="pointer-coarse:min-h-11"
          >
            Send Ctrl+C, then type on
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Every sentence takes the room of the longest, so none moves the button under a finger. */
function Interrupt({ id, is }: { readonly id: string; readonly is: keyof typeof INTERRUPT }) {
  return (
    <span id={id} data-interrupt={is} className="inline-grid">
      {(["none", "waiting", "not sent"] as const).map((each) => (
        <span
          key={each}
          aria-hidden={each !== is}
          className={cn("col-start-1 row-start-1", each !== is && "invisible")}
        >
          {INTERRUPT[each]}
        </span>
      ))}
    </span>
  );
}

/** Moves with every key that is not sent, the same for every key, so nobody believes that it went. */
function Seen({ beat }: { readonly beat: boolean }) {
  return (
    <span
      aria-hidden
      data-held-beat={beat}
      className="mx-1 inline-block h-1.5 w-5 rounded-full bg-foreground/25 align-middle"
    >
      <span
        className={cn(
          "block size-1.5 rounded-full bg-foreground transition-transform duration-(--duration-micro) motion-reduce:transition-none",
          beat && "translate-x-3.5",
        )}
      />
    </span>
  );
}

/**
 * Keeps the notice at the cursor's line, never over it, or at the pane's end while that line is scrolled out of sight.
 * `words`: what its height depends on. It is placed together with new ones: a frame later it would stand past the pane's end.
 */
function usePlace(notice: RefObject<HTMLDivElement | null>, wt: WTerm, pacer: OutputPacer, words: string): void {
  useLayoutEffect(() => {
    const box = notice.current;
    const { element } = wt;
    const pane = box?.offsetParent;
    if (box === null || pane === null || pane === undefined) return undefined;
    let frame = 0;
    const place = (): void => {
      frame = 0;
      const row = element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect();
      const cursor = wt.bridge?.getCursor();
      const top = pane.getBoundingClientRect().top;
      const line =
        row === undefined || cursor === undefined
          ? null
          : { top: row.top - top + cursor.row * row.height, height: row.height };
      box.style.top = `${noticeTop(line, box.offsetHeight, pane.clientHeight)}px`;
    };
    const book = (): void => {
      if (frame === 0) frame = requestAnimationFrame(place);
    };
    place();
    const unwritten = pacer.onWrite(book);
    const resized = new ResizeObserver(book);
    for (const each of [box, element]) resized.observe(each);
    element.addEventListener("scroll", book, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      unwritten();
      resized.disconnect();
      element.removeEventListener("scroll", book);
    };
  }, [notice, wt, pacer, words]);
}
