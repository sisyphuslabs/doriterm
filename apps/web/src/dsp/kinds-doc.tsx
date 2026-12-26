import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { useSurface } from "./interaction.tsx";
import { num, object, str } from "./props.ts";

export const DOC_PAUSE_MS = 300;

/** The text a doc should show when the program sends `sent`: the echo of its own change is no change. */
export function acceptedText(sent: string, shown: string, lastSent: string | null): string | null {
  return sent === shown || sent === lastSent ? null : sent;
}

/** Where in the source a double click on rendered text lands: the clicked run found in the source, else the end. */
export function caretIn(source: string, clicked: string, offset: number): number {
  const at = clicked.trim() === "" ? -1 : source.indexOf(clicked);
  return at < 0 ? source.length : at + Math.min(Math.max(offset, 0), clicked.length);
}

function clickedText(event: MouseEvent): { readonly text: string; readonly offset: number } | null {
  const range = document.caretRangeFromPoint?.(event.clientX, event.clientY) ?? null;
  const node = range?.startContainer;
  return range !== null && node instanceof Text ? { text: node.data, offset: range.startOffset } : null;
}

export function Doc({
  node,
  render,
}: {
  readonly node: DspNode;
  readonly render: (text: string) => ReactNode;
}): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const label = str(p["label"]) ?? "Document";
  const text = str(p["text"]) ?? "";
  const edit = p["edit"] === true;
  const [draft, setDraft] = useState(text);
  const [seen, setSeen] = useState(text);
  const [editing, setEditing] = useState(false);
  const live = useRef(false);
  const lastSent = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const caret = useRef(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const section = useRef<HTMLElement>(null);

  if (seen !== text) {
    setSeen(text);
    const next = acceptedText(text, draft, lastSent.current);
    if (next !== null) setDraft(next);
  }
  if (editing && !edit) {
    setEditing(false);
  }
  useLayoutEffect(() => {
    if (!edit) live.current = false;
  }, [edit]);

  const emit = (value: string): void => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (value === (lastSent.current ?? text)) return;
    lastSent.current = value;
    surface?.send({ ev: "change", id: node.id, text: value });
  };
  const change = (value: string): void => {
    setDraft(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => emit(value), DOC_PAUSE_MS);
  };
  const start = (event: MouseEvent): void => {
    if (!edit || live.current) return;
    const hit = clickedText(event);
    caret.current = hit === null ? draft.length : caretIn(draft, hit.text, hit.offset);
    window.getSelection()?.removeAllRanges();
    live.current = true;
    setEditing(true);
    surface?.send({ ev: "editing", id: node.id, on: true });
  };
  const stop = (): void => {
    if (!live.current) return;
    live.current = false;
    emit(draft);
    setEditing(false);
    surface?.send({ ev: "editing", id: node.id, on: false });
  };

  useEffect(() => {
    if (!editing) return;
    area.current?.focus();
    area.current?.setSelectionRange(caret.current, caret.current);
  }, [editing]);

  const jump = object(p["jump"]);
  const heading = num(jump?.["heading"]);
  const n = num(jump?.["n"]);
  const lastJump = useRef<number | undefined>(n);
  useEffect(() => {
    if (n === lastJump.current) return;
    lastJump.current = n;
    if (n === undefined || heading === undefined) return;
    const headings = section.current?.querySelectorAll("h1,h2,h3,h4,h5,h6");
    headings?.[heading]?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [heading, n]);

  return (
    <section ref={section} aria-label={label} onDoubleClick={start} className="sf-doc min-h-0 min-w-0 overflow-y-auto">
      {editing ? (
        <textarea
          ref={area}
          aria-label={label}
          value={draft}
          spellCheck={false}
          rows={Math.max(6, draft.split("\n").length + 1)}
          onChange={(event) => change(event.target.value)}
          onBlur={stop}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            stop();
          }}
          className="sf-doc-source block w-full resize-y rounded-lg border border-primary/40 bg-card px-3 py-2 font-mono text-[13px] leading-relaxed outline-none focus:ring-2 focus:ring-primary/30"
        />
      ) : (
        render(draft)
      )}
    </section>
  );
}
