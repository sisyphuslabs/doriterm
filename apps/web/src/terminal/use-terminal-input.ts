import type { HcConnection, StreamClose, TerminalStream } from "@doriface/client";
import { LATE_INPUT_REASON, machineOf } from "@doriface/protocol";
import { useCommittedRef, useToastManager } from "@doriface/ui";
import type { TerminalHandle, WTerm } from "@wterm/react";
import { type RefObject, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { hostClocks } from "../connection/host-clock.ts";
import { unprovenLinks } from "../connection/wake.ts";
import { type Dropped, HeldInput, HOLD_MS, type InputSink, streamSink } from "./held-input.ts";
import { inputOrder } from "./input-order.ts";
import { machineLines } from "./machine-lines.ts";
import { MarkedInput } from "./marked-input.ts";
import { pasteInto } from "./terminal-port.ts";
import { quotePaths } from "./paste-files.ts";
import { attachmentLabels } from "./attachment-labels.ts";
import { sendFiles } from "./file-send.ts";
import { desktopHolder } from "../desktop/local-files.ts";
import { scrollTerminal } from "./terminal-scroll-store.ts";
import type { TerminalInput } from "./terminal-view-props.ts";
import { useKeepPlace } from "./keep-place.ts";
import { typingOf, typingStates, useHold } from "./typing-state.ts";
import { MAY_BE_LATE, notSentNote, unsentInput } from "./unsent-notice.ts";
import type { TerminalInputPath } from "./terminal-input-path.ts";
import { isMouseReport, usePasting } from "./use-pasting.ts";

interface InputSources {
  readonly wt: WTerm | null;
  readonly handle: RefObject<TerminalHandle | null>;
  readonly stream: RefObject<TerminalStream | null>;
  readonly connection: HcConnection;
  readonly address: string;
  readonly transformInput: ((data: string) => string) | undefined;
  readonly typesComposition: boolean;
  /** Told of every input before it is sent or queued, in the order it reaches the program: the predictor (#1595). */
  readonly predict?: RefObject<((data: TerminalInput) => void) | null>;
  /** Told before each input is sent or queued: the person is using this view, so its grid may size the host (D1). */
  readonly inputStarts?: () => void;
}

/**
 * Why input that waited was not sent, as the person is told: for an added machine's line, or for this terminal's own
 * link, which may be one that has not opened yet (input typed while the terminal opens waits the same way).
 */
export function notSent(why: Exclude<Dropped, "unconfirmed">, machine: string | undefined): string {
  if (machine === undefined)
    return why === "expired"
      ? `Typed input was not sent because this terminal could not be reached for ${HOLD_MS / 1000} s`
      : "Typed input was not sent because too much was typed while this terminal could not be reached";
  return why === "expired"
    ? `Typed input was not sent because ${machine} did not reconnect within ${HOLD_MS / 1000} s`
    : `Typed input was not sent because too much was typed while ${machine} was reconnecting`;
}

const sinkOf = (stream: TerminalStream, marks: MarkedInput): InputSink =>
  streamSink(stream, (data, typed, between) => marks.write(stream, data, typed, between));

/** What a pane does with what the person types: one ordered path to the program, queued while no stream is open. */
export function useTerminalInput(sources: InputSources): TerminalInputPath {
  const { wt, handle, stream, address, transformInput, typesComposition } = sources;
  const toasts = useToastManager();
  const latest = useCommittedRef(sources);
  // Every human-input write goes through send, so keys pressed during a reconnect or a wake replay in the order pressed.
  const [marks] = useState(
    () =>
      new MarkedInput(
        hostClocks,
        () => latest.current.connection,
        () => machineOf(latest.current.address),
        () => (stream.current?.state === "open" ? stream.current : null),
      ),
  );
  const [held] = useState(
    () =>
      new HeldInput(
        unprovenLinks,
        () => latest.current.connection,
        () => (stream.current?.state === "open" ? sinkOf(stream.current, marks) : null),
        {
          lines: machineLines,
          // Closing the old viewer on the wire can go unanswered. Retire it locally before draining.
          renewViewer: () => stream.current?.retireForReconnect(),
          machine: () => machineOf(latest.current.address),
          dropped: (why, machine) => {
            const { address: at } = latest.current;
            // A held terminal says it itself (held-notice.tsx).
            if (why === "unconfirmed" || typingStates.of(at)?.hold != null) return;
            unsentInput.note(at, notSentNote(notSent(why, machine)));
          },
          cameLate: () => {
            // What was not sent matters more: the person has to type that again.
            const { address: at } = latest.current;
            if (unsentInput.of(at) === null) unsentInput.note(at, MAY_BE_LATE);
          },
          typing: typingOf(() => latest.current.address),
          marks,
        },
      ),
  );
  const [events] = useState(() => ({
    go: () => held.retry(),
    doubt: () => held.ended(),
    renew: () => stream.current?.retireForReconnect(),
    unanswered: () => held.unanswered,
    unansweredKey: () => held.unansweredKey,
  }));
  useEffect(() => {
    const stop = held.watch();
    const unwatch = marks.watch(events);
    return () => {
      stop();
      unwatch();
    };
  }, [held, marks, events]);
  // Another machine's clock, before its terminal is attached: behind the first paint the answer would take as long as that.
  useEffect(() => void marks.ready(), [marks, sources.connection, address]);
  const pending = useRef(held.pending);
  const [order] = useState(() =>
    inputOrder((data, kind, at) => {
      // The terminal's own answers neither size the host nor predict an echo: only the person's input does (D1, #1595).
      if (kind !== "answer") {
        latest.current.inputStarts?.();
        latest.current.predict?.current?.(data);
      }
      held.send(data, kind, at);
    }),
  );
  const send = order.send;
  const linkReady = useCallback((): boolean => held.ready(), [held]);
  const isPasting = usePasting(wt);
  const keepPlace = useKeepPlace(wt, useHold(address) !== null);
  const typedInto = (data: string): void => {
    const input = transformInput?.(data) ?? data;
    if (input === "") return;
    send(input, isPasting() ? "paste" : isMouseReport(input) ? "pointer" : "key");
    // The renderer went to the end before it handed this over.
    if (held.held) keepPlace();
  };
  // Typed input from outside the renderer scrolls to the bottom, as wterm already does for keys typed into it. A
  // syllable still composing in the renderer's field goes first, as typed: the key must not overtake it (#652).
  const typedFirst = useCallback((): void => {
    const instance = handle.current?.instance;
    if (instance === null || instance === undefined) return;
    const preedit = instance.takeComposition();
    if (preedit !== "") send(preedit);
    if (!held.held) scrollTerminal(instance, { to: "bottom" });
  }, [handle, held, send]);
  const typed = useCallback(
    (data: TerminalInput): void => {
      typedFirst();
      send(data);
    },
    [typedFirst, send],
  );
  const pasted = useCallback(
    (text: string): void => {
      typedFirst();
      send(text, "paste");
    },
    [typedFirst, send],
  );
  const typedLate = useCallback(
    (data: TerminalInput): void => {
      const instance = handle.current?.instance;
      if (instance !== null && instance !== undefined && !held.held) scrollTerminal(instance, { to: "bottom" });
      send(data);
    },
    [handle, held, send],
  );
  const typedLater = useCallback(
    (data: Promise<TerminalInput | null>): void => {
      typedFirst();
      order.later(data);
    },
    [typedFirst, order],
  );
  // herdr-app's send_image: files reach the terminal's machine and where they are is pasted there, bracketed when the
  // program asked, so an agent on any machine reads them by path (#701); a file over 8 MB another machine holds is
  // left there and pasted as a reference (#3224).
  const pasteFiles = useCallback<TerminalInputPath["pasteFiles"]>(
    (files, draft): void => {
      if (draft !== undefined) {
        const cleanupFailed = () => toasts.add({ type: "warning", title: attachmentLabels().cleanupFailed });
        void sendFiles(latest.current.connection, address, files, { ...draft, cleanupFailed }).then(draft.staged, () =>
          draft.staged({ texts: [], refused: ["Upload failed"], notes: [] }),
        );
        return;
      }
      const holderOf = desktopHolder();
      void sendFiles(latest.current.connection, address, files, holderOf === null ? {} : { holderOf }).then(
        ({ texts, refused, notes }) => {
          for (const why of refused) toasts.add({ type: "warning", title: why });
          for (const note of notes) toasts.add({ title: note });
          const element = handle.current?.instance?.element;
          if (texts.length > 0 && element !== undefined) pasteInto(element, quotePaths(texts));
          return texts;
        },
      );
    },
    [address, toasts, handle, latest],
  );
  // A composition is typed as it starts (see TerminalViewProps.typesComposition).
  const typeComposition = useEffectEvent(typedInto);
  useEffect(() => {
    if (wt === null || !typesComposition) return undefined;
    const onInput = (event: Event): void => {
      if (!(event instanceof InputEvent) || !event.isComposing) return;
      const preedit = wt.takeComposition();
      if (preedit !== "") typeComposition(preedit);
    };
    wt.element.addEventListener("input", onInput);
    return () => wt.element.removeEventListener("input", onInput);
  }, [wt, typesComposition]);
  const answered = useCallback((data: string): void => send(data, "answer"), [send]);
  const connectionEnded = useCallback((): void => held.ended(), [held]);
  const programLost = useCallback((): void => held.programLost(), [held]);
  const drainTo = useCallback(
    (opened: TerminalStream): void => {
      marks.opened(opened, events);
      held.drainTo(sinkOf(opened, marks));
    },
    [held, marks, events],
  );
  const streamEnded = useCallback(
    (ended: TerminalStream, close: StreamClose): void => {
      const refused = marks.refused(ended, close);
      if (refused !== undefined)
        held.refused(refused, close.reason === LATE_INPUT_REASON ? "not sent" : "behind signal");
      // Let go of because the machine's line had broken: an answer over the new line says nothing of the old one.
      else if (close.by === "viewer" && marks.machine !== undefined) held.ended();
    },
    [held, marks],
  );
  const typeOn = useCallback((): void => {
    held.typeOn();
    unsentInput.dismiss(latest.current.address);
  }, [held, latest]);
  const interruptAndTypeOn = useCallback((): void => {
    held.interruptAndTypeOn();
    if (!held.held) unsentInput.dismiss(latest.current.address);
  }, [held, latest]);
  const lost = useCallback<HeldInput["lost"]>((entries, why) => held.lost(entries, why), [held]);
  return {
    pending,
    lost,
    typeOn,
    interruptAndTypeOn,
    answered,
    typedInto,
    typed,
    pasted,
    typedLater,
    typedLate,
    pasteFiles,
    connectionEnded,
    programLost,
    drainTo,
    streamEnded,
    linkReady,
  };
}
