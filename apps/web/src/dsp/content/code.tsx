import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { AnsiText } from "../kinds-data.tsx";
import { str } from "../props.ts";

function Boxed({ label, children }: { readonly label: string | undefined; readonly children: ReactNode }): ReactNode {
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-muted/50">
      {label === undefined ? null : (
        <div className="px-3 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      )}
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[12.5px] text-term-fg">
        {children}
      </pre>
    </div>
  );
}

const JSON_STRING = /"(?:[^"\\\p{Cc}]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/gu;

/** A tool call's arguments as JSON, but with a many-line value (a program, a patch) on its own lines, not one of `\n`s. */
export function readableArgs(json: string): string {
  return json.replace(JSON_STRING, (literal) => {
    const text = String(JSON.parse(literal));
    return text.includes("\n") ? `"${text}"` : literal;
  });
}

export function Code({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  const label = str(p["label"]);
  return text === "" ? null : <Boxed label={label}>{label === "Input" ? readableArgs(text) : text}</Boxed>;
}

export function Ansi({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  return text === "" ? null : (
    <Boxed label={str(p["label"])}>
      <AnsiText text={text} />
    </Boxed>
  );
}
