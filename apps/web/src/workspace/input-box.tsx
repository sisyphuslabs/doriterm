import type { HcConnection } from "@doriface/client";
import { attachmentLabels } from "../terminal/attachment-labels.ts";
import { CornerDownLeft, Plus } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  type RefObject,
  useSyncExternalStore,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, cn } from "@doriface/ui";
import { draftAfterSend } from "./send-draft.ts";
import type { TerminalPort } from "../terminal/terminal-port.ts";
import { draftFiles, uploadTo } from "./draft-files.ts";
import { DraftChips } from "./draft-chips.tsx";

export interface InputBoxProps {
  readonly connection?: HcConnection;
  readonly port?: RefObject<TerminalPort | null>;
  /** Writes the draft and presses Return: one prompt for the program, its lines together as the field shows them. */
  readonly onSend: (text: string, sent: () => void, cancel?: () => void) => void;
  /** Whose draft the field shows: an unsent line is kept per terminal while the keyboard is down. */
  readonly draftKey: string;
  /**
   * The field itself, for the card's toggle to focus inside its own tap: iOS raises the keyboard only for a focus made
   * while the tap is handled, never for one made as the card mounts after it.
   */
  readonly fieldRef?: Ref<HTMLTextAreaElement>;
  /** Drawn just before Enter, as the Herdr app's card holds its mic there. */
  readonly accessory?: ReactNode;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/** Unsent lines by terminal, kept for this page's life: closing the keyboard unmounts the field, not the draft. */
const drafts = new Map<string, string>();

/** The tallest the field grows as it wraps: five 22 px lines and its 11 px padding above and below; past that it scrolls. */
const MAX_HEIGHT_PX = 5 * 22 + 22;

/**
 * The phone's line into the terminal (#666): a text field takes what is typed, so the phone's own keyboard does the
 * input method, autocorrect and Hangul composition in a real field, and Send writes the draft and presses Return. The
 * field sends nothing before Send, which is the difference from typing in the terminal itself; Enter only starts a new
 * line (#2766). It wraps and grows, so the whole draft is in view while it is written (#949). On the phone it lives in
 * the input card over the keys row, which its toggle opens (#2778): one slim line with the mic and Send inline.
 */
export function InputBox({ connection, port, onSend, draftKey, fieldRef, accessory, className, style }: InputBoxProps) {
  const [text, setTextState] = useState(() => drafts.get(draftKey) ?? "");
  const files = draftFiles(draftKey);
  const chips = useSyncExternalStore(files.subscribe, files.read, files.read);
  useLayoutEffect(() => {
    files.resume();
    const off = connection?.onClose(() => files.suspend());
    return () => {
      off?.();
      files.suspend();
    };
  }, [files, connection]);
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const [waiting, setWaiting] = useState(false);
  useLayoutEffect(() => {
    const input = picker.current;
    const focus = () => field.current?.focus();
    input?.addEventListener("cancel", focus);
    return () => input?.removeEventListener("cancel", focus);
  }, []);
  const [focused, setFocused] = useState(false);
  const composing = useRef(false);
  const setText = (next: string): void => {
    if (next === "") drafts.delete(draftKey);
    else drafts.set(draftKey, next);
    setTextState(next);
  };
  const active = focused || text !== "";
  // The field in use is as tall as its wrapped text, up to MAX_HEIGHT_PX; an idle field keeps its one-line height.
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    if (!active) {
      element.style.height = "";
      return;
    }
    element.style.height = "auto";
    element.style.height = `${Math.min(MAX_HEIGHT_PX, element.scrollHeight + element.offsetHeight - element.clientHeight)}px`;
  }, [text, active]);
  const send = (): void => {
    const element = field.current;
    // A syllable still composing is part of the line as shown; ending the composition first keeps the input method
    // from putting it back into the emptied field. The field keeps the focus, so the keyboard stays up.
    if (element !== null && composing.current && document.activeElement === element) {
      element.blur();
      element.focus();
    }
    // Send ends the line once: line breaks left at the end of the field are not sent as Returns of their own, which would
    // answer the next prompt (#2870).
    const draft = text;
    const line = (element?.value ?? text).replace(/[\r\n]+$/, "");
    // With nothing written Enter is still Enter: it presses Return alone, as the Herdr app's card does. A line of spaces is
    // sent as written; a pager or a prompt reads them.
    const deliver = (message: string) =>
      onSend(
        message,
        () => {
          if (chips.length) files.delivered(chips);
          // A protected paste may be waiting while the person changes the draft. Clear only the text that was sent.
          setText(draftAfterSend(field.current?.value ?? draft, draft));
        },
        chips.length ? () => files.cancel() : undefined,
      );
    if (!chips.length) return deliver(line);
    if (!port?.current || waiting) return;
    const target = port.current;
    setWaiting(true);
    void files.line(line, uploadTo(target)).then((message) => {
      setWaiting(false);
      // Closing the card or changing terminals cancels a queued Send, never the draft.
      if (message !== null && element && field.current === element && port.current === target) return deliver(message);
      if (message !== null) files.cancel();
      return undefined;
    });
  };
  // One slim line, as a phone's message field: the pill holds the field, then the mic and Send inline at its end, so the
  // card is one 44 px row over the keys until the text wraps. The icons sit on the last line as the field grows.
  return (
    <div className={cn("px-1.5 py-1", className)} style={style}>
      <div
        className={cn(
          // A ring, not a border, draws the pill's edge, so the 44 pt field and buttons make the whole row 44 pt tall.
          "flex min-h-11 flex-col bg-chrome/95 shadow-lg ring-1 ring-input backdrop-blur-md",
          "focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-solid focus-within:outline-ring",
          active || chips.length ? "rounded-[1.375rem]" : "rounded-full",
        )}
      >
        {port && (
          <DraftChips
            chips={chips}
            waiting={waiting}
            retry={(chip) => files.retry(chip)}
            remove={(chip) => {
              files.remove(chip);
              setWaiting(false);
            }}
          />
        )}
        <div className="flex w-full items-end">
          {port && (
            <>
              <button
                type="button"
                className="grid size-11 shrink-0 place-items-center rounded-full text-foreground active:bg-selected"
                aria-label={attachmentLabels().add}
                disabled={waiting}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => picker.current?.click()}
              >
                <span className="grid size-8 place-items-center rounded-full bg-selected">
                  <Plus size={21} aria-hidden />
                </span>
              </button>
              <input
                hidden
                ref={picker}
                type="file"
                multiple
                onChange={(event) => {
                  for (const file of Array.from(event.currentTarget.files ?? [])) files.add(file);
                  event.currentTarget.value = "";
                  field.current?.focus();
                }}
              />
            </>
          )}
          <textarea
            readOnly={waiting}
            ref={(node) => {
              field.current = node;
              if (typeof fieldRef === "function") return fieldRef(node);
              if (fieldRef !== null && fieldRef !== undefined) fieldRef.current = node;
              return undefined;
            }}
            rows={1}
            // Enter starts a new line, on the phone's keyboard and a hardware one; only Send sends (#2766).
            enterKeyHint="enter"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={text}
            aria-label="Type into the terminal"
            onChange={(event) => setText(event.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            // 11 px above and below the 22 px line make the idle field exactly 44 pt and one line, so no scrollbar shows (#2670).
            className="h-11 min-w-0 flex-1 resize-none bg-transparent py-[11px] pl-1 font-mono text-base leading-[1.375rem] wrap-break-word whitespace-pre-wrap text-foreground outline-none placeholder:text-muted-foreground"
            placeholder="Type"
          />
          {/* As Send: a press here keeps the field's focus, so the keyboard stays up and the card does not move under the
            finger before the press ends (the mic's tap was lost to that move). Inline, the mic takes the small size. */}
          <span
            data-slot="input-actions"
            className="flex shrink-0 items-center gap-2 [&_button]:size-11 [&_button]:min-w-11"
            onMouseDown={(event) => event.preventDefault()}
          >
            {accessory}
            <Button
              type="button"
              variant="primary"
              aria-label="Send"
              disabled={waiting || chips.some((chip) => chip.error !== undefined)}
              // A press that moved focus to this button would put the phone's keyboard down mid-sentence.
              onMouseDown={(event) => event.preventDefault()}
              onClick={send}
              className="shrink-0 rounded-full p-0 [&_svg:not([data-slot=spinner])]:size-5"
            >
              <CornerDownLeft aria-hidden />
            </Button>
          </span>
        </div>
      </div>
    </div>
  );
}
