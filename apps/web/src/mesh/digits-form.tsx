import { Button, Field, Input } from "@doriface/ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { sixDigits } from "./six-digits.ts";
import type { JoinAnswer } from "./use-join-answer.ts";

export interface DigitsFormProps {
  readonly answer: JoinAnswer;
  readonly label: string;
  /** What the last answer got wrong. */
  readonly problem: string | undefined;
  /** The element that says who asks and what it gets. */
  readonly describedBy: string;
  readonly large?: boolean;
}

/**
 * The owner lets a waiting request in by typing the six digits the other side shows. Nothing on this side shows them, so an owner
 * whose own device was not first has nothing to type.
 */
export function DigitsForm({ answer, label, problem, describedBy, large = false }: DigitsFormProps) {
  const [typed, setTyped] = useState("");
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const { busy, send } = answer;
  const digits = sixDigits(typed);
  useEffect(() => {
    if (problem === undefined) return;
    setTyped("");
    // Only for a person who was here: a card never takes the focus from a terminal.
    if (field.current?.form?.contains(document.activeElement) === true) field.current.focus();
  }, [problem]);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (digits !== undefined && busy === undefined) send("approve", digits);
  };
  const size = large ? "lg" : "md";
  return (
    <form className="flex flex-col gap-3" data-mesh-answer="open" onSubmit={submit}>
      <Field label={label} htmlFor={id}>
        <Input
          ref={field}
          id={id}
          mono
          inputMode="numeric"
          autoComplete="off"
          aria-describedby={describedBy}
          invalid={problem !== undefined}
          value={typed}
          // Not disabled while an answer is out: a disabled field loses the focus the next try needs.
          readOnly={busy !== undefined}
          className="text-xl tabular-nums"
          onChange={(event) => setTyped(event.currentTarget.value)}
        />
      </Field>
      <p role="alert" className="text-prose text-status-blocked-text empty:hidden">
        {problem}
      </p>
      <div className={large ? "flex flex-col-reverse gap-2" : "flex justify-end gap-2"}>
        <Button
          size={size}
          data-mesh-verdict="deny"
          loading={busy === "deny"}
          disabled={busy !== undefined}
          onClick={() => send("deny")}
        >
          Say no
        </Button>
        <Button
          type="submit"
          size={size}
          variant="primary"
          data-mesh-verdict="approve"
          loading={busy === "approve"}
          disabled={busy !== undefined || digits === undefined}
        >
          Let it in
        </Button>
      </div>
    </form>
  );
}
