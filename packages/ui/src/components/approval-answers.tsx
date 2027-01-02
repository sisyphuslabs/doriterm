import { Send } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { cn } from "../lib/cn.ts";
import { Button } from "./button.tsx";
import { fieldLabelClass } from "./control-styles.ts";
import { Input } from "./input.tsx";
import { Kbd } from "./kbd.tsx";
import type { ApprovalBannerState, ApprovalChoice, ApprovalOption, ApprovalPrompt } from "./approval-prompt.ts";
import { chip } from "./approval-asked.tsx";

export interface ApprovalBannerProps {
  readonly prompt: ApprovalPrompt;
  readonly state: ApprovalBannerState;
  readonly onAnswer?: (choice: ApprovalChoice) => void;
  readonly onDismiss?: () => void;
  /** Opens a file the dialog names; files it cannot open are shown without a button. */
  readonly onOpenFile?: (path: string) => void;
  readonly canOpenFile?: (path: string) => boolean;
  readonly className?: string;
}

/** The answer rows: one button per row in the agent's words with its key, a typed row opening a text box, or boxes. */
export function Answers({
  prompt,
  unread,
  sending,
  onAnswer,
}: {
  readonly prompt: ApprovalPrompt;
  /** The command or the change is still folded: only a row that declines can be chosen. */
  readonly unread: boolean;
  readonly sending: ApprovalChoice | undefined;
  readonly onAnswer: ((choice: ApprovalChoice) => void) | undefined;
}) {
  const [typing, setTyping] = useState<string | undefined>(undefined);
  const typedId = useId();
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<ReadonlySet<string>>(
    () => new Set(prompt.options.filter((option) => option.checked === true).map((option) => option.id)),
  );
  const busy = sending !== undefined;
  const pressing = (option: ApprovalOption) =>
    sending !== undefined && sending.kind !== "checked" && sending.kind !== "cancel" && sending.option === option.id;

  const submitText = (event: FormEvent, option: ApprovalOption) => {
    event.preventDefault();
    if (text.trim() !== "") onAnswer?.({ kind: "text", option: option.id, text });
  };

  const boxes = prompt.options.filter((option) => option.checked !== undefined);
  const rows = prompt.options.filter((option) => option.checked === undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {boxes.length === 0 ? null : (
        <fieldset className="flex flex-col gap-1" disabled={busy || unread}>
          <legend className="sr-only">{prompt.question}</legend>
          {boxes.map((option) => (
            <label
              key={option.id}
              className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-raised px-2.5 py-1.5 hover:bg-selected"
            >
              <input
                type="checkbox"
                data-option={option.id}
                className="mt-0.5 size-4 accent-primary"
                checked={checked.has(option.id)}
                onChange={(event) => {
                  const next = new Set(checked);
                  if (event.target.checked) next.add(option.id);
                  else next.delete(option.id);
                  setChecked(next);
                }}
              />
              <span className="min-w-0 flex-1">
                <span className="text-foreground">{option.label}</span>
                {option.detail === undefined ? null : (
                  <span className="block text-xs text-muted-foreground">{option.detail}</span>
                )}
              </span>
            </label>
          ))}
          <Button
            variant="primary"
            size="sm"
            loading={sending?.kind === "checked"}
            disabled={busy}
            onClick={() => onAnswer?.({ kind: "checked", options: [...checked] })}
            className="self-end coarse:w-full"
          >
            Submit
          </Button>
        </fieldset>
      )}
      <div className="flex flex-col divide-y divide-border border-t border-border">
        {rows.map((option) =>
          option.typed && typing === option.id ? (
            <form
              key={option.id}
              className="flex flex-wrap gap-x-2 gap-y-1 px-2.5 py-1.5"
              onSubmit={(event) => submitText(event, option)}
            >
              {/* The row's words stay readable while the answer is typed; the placeholder alone went with the first key (#1580). */}
              <label htmlFor={typedId} className={cn("basis-full", fieldLabelClass)}>
                {option.label}
              </label>
              <Input
                id={typedId}
                autoFocus
                value={text}
                disabled={busy}
                onChange={(event) => setText(event.target.value)}
                className="h-(--control-sm) min-w-0 flex-1 basis-0 text-sm"
              />
              <Button type="submit" variant="primary" size="sm" loading={pressing(option)} disabled={busy}>
                <Send aria-hidden />
                Send
              </Button>
            </form>
          ) : (
            <Button
              key={option.id}
              data-option={option.id}
              variant="ghost"
              size="sm"
              loading={pressing(option)}
              disabled={(busy && !pressing(option)) || (unread && !option.declines)}
              onClick={() => (option.typed ? setTyping(option.id) : onAnswer?.({ kind: "option", option: option.id }))}
              className="h-auto min-h-(--control-sm) justify-start gap-2.5 rounded-none px-0 py-1.5 text-left font-normal whitespace-normal coarse:py-2.5"
            >
              <span
                data-option-number
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-xs bg-raised font-mono text-2xs text-muted-foreground"
              >
                {option.id}
              </span>
              <span className="min-w-0 flex-1 text-foreground">
                {option.label}
                {option.detail === undefined ? null : (
                  <span className="block text-xs font-normal opacity-75">{option.detail}</span>
                )}
              </span>
              {/* The agent's own key for the row where it is not the row's number (Codex's y, p), for a keyboard (#895). */}
              {option.keys[0] === undefined || option.keys[0] === option.id ? null : (
                <Kbd keys={[option.keys[0]]} className={chip} />
              )}
            </Button>
          ),
        )}
      </div>
    </div>
  );
}
