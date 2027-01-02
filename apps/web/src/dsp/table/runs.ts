import { object, str } from "../props.ts";

export interface SpanRun {
  readonly t: string;
  readonly s?: string | undefined;
}

export const countChars = (text: string): number => Array.from(text).length;

export function spanRuns(value: unknown): readonly SpanRun[] {
  if (typeof value === "string") return [{ t: value }];
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return [{ t: item }];
    const record = object(item);
    const t = str(record?.["t"]);
    if (t === undefined) return [];
    const s = str(record?.["s"]);
    return [s === undefined ? { t } : { t, s }];
  });
}

export const plainValue = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return spanRuns(value)
      .map((run) => run.t)
      .join("");
  return "";
};
