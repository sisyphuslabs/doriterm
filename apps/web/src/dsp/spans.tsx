import type { ReactNode } from "react";

export interface Span {
  readonly t: string;
  readonly s?: string | undefined;
}

const OMP_ROLES: ReadonlyMap<string, string> = new Map(
  "accent=accent dim=dim muted=muted error=error success=success warning=warning border=muted borderAccent=accent borderMuted=dim bashMode=warning pythonMode=info btwMode=accent customMessageLabel=accent mdCode=code mdCodeBlock=code mdCodeBlockBorder=muted mdHeading=strong mdHr=muted mdLink=link mdLinkUrl=muted mdListBullet=accent mdQuote=muted mdQuoteBorder=muted statusLineContext=info statusLineCost=success statusLineDirty=warning statusLineGitClean=success statusLineGitDirty=warning statusLineModel=accent statusLineOutput=muted statusLinePath=path statusLineSep=dim statusLineSpend=muted statusLineStaged=success statusLineSubagents=info statusLineUntracked=muted syntaxComment=muted syntaxFunction=accent syntaxKeyword=info syntaxNumber=num syntaxOperator=muted syntaxPunctuation=muted syntaxString=success syntaxType=info thinkingText=muted thinkingOff=dim thinkingMinimal=muted thinkingLow=info thinkingMedium=accent thinkingHigh=warning thinkingXhigh=error thinkingMax=error thinkingPersistent=accent toolDiffAdded=ins toolDiffRemoved=error toolDiffContext=muted toolTitle=strong"
    .split(" ")
    .map((entry) => {
      const at = entry.indexOf("=");
      return [entry.slice(0, at), entry.slice(at + 1)] as const;
    }),
);

export const TOKEN_BG: Readonly<Record<string, string>> = {
  muted: "bg-muted-foreground",
  dim: "bg-dim",
  accent: "bg-primary",
  info: "bg-primary",
  success: "bg-affirmative",
  warning: "bg-brand",
  warn: "bg-brand",
  error: "bg-destructive",
  bad: "bg-destructive",
  ins: "bg-affirmative",
  del: "bg-destructive",
  num: "bg-brand",
  link: "bg-primary",
  path: "bg-foreground",
  key: "bg-muted-foreground",
  code: "bg-foreground",
};

export const TOKEN_TEXT: Readonly<Record<string, string>> = {
  muted: "text-muted-foreground",
  dim: "text-dim",
  accent: "text-primary",
  info: "text-primary",
  success: "text-affirmative",
  warning: "text-brand",
  warn: "text-brand",
  error: "text-destructive",
  bad: "text-destructive",
  ins: "text-affirmative",
  del: "text-destructive",
  num: "text-brand",
  link: "text-primary",
  path: "text-foreground",
  key: "text-muted-foreground",
  code: "text-foreground",
};

const TOKEN_COLORS: Readonly<Record<string, string>> = {
  muted: "var(--muted-foreground)",
  dim: "var(--dim)",
  accent: "var(--primary)",
  info: "var(--primary)",
  success: "var(--avatar-green)",
  warning: "var(--brand)",
  warn: "var(--brand)",
  error: "var(--destructive)",
  bad: "var(--destructive)",
  ins: "var(--avatar-green)",
  del: "var(--destructive)",
  num: "var(--brand)",
  link: "var(--primary)",
  path: "var(--foreground)",
  key: "var(--muted-foreground)",
  code: "var(--foreground)",
};

const SPAN_STYLES: Readonly<Record<string, string>> = {
  strong: "font-semibold",
  bold: "font-semibold",
  em: "italic",
  italic: "italic",
  mono: "font-mono",
  path: "font-mono",
  num: "font-mono tabular-nums",
  mark: "rounded-sm bg-primary/20",
  title: "font-semibold",
  typo: "underline decoration-dotted decoration-destructive",
  hide: "hidden",
};

const SEMANTIC_TOKENS: ReadonlySet<string> = new Set([
  ...Object.keys(TOKEN_TEXT),
  ...Object.keys(SPAN_STYLES),
  "pending",
  "icon",
]);

const semanticRole = (token: string): string | undefined => (SEMANTIC_TOKENS.has(token) ? token : OMP_ROLES.get(token));

export function spanClassNames(style: string | undefined, colors: boolean): string | undefined {
  if (style === undefined) return undefined;
  const classes = new Set<string>();
  for (const token of style.split(/\s+/)) {
    if (token === "") continue;
    const role = semanticRole(token);
    if (role === undefined) continue;
    const look = SPAN_STYLES[role];
    if (look !== undefined) classes.add(look);
    if (colors) {
      const color = TOKEN_TEXT[role];
      if (color !== undefined) classes.add(color);
    }
  }
  return classes.size === 0 ? undefined : [...classes].join(" ");
}

export function firstTokenColor(value: string): string | undefined {
  const token = value.trim().split(/\s+/)[0];
  if (token === undefined || token === "") return undefined;
  const role = semanticRole(token);
  return role === undefined ? undefined : TOKEN_COLORS[role];
}

export function partRole(style: string): string | undefined {
  for (const token of style.split(/\s+/)) {
    if (token === "") continue;
    const role = semanticRole(token);
    if (role !== undefined && TOKEN_BG[role] !== undefined) return role;
  }
  return undefined;
}

export const TONES: Readonly<Record<string, string>> = {
  dim: "text-muted-foreground",
  muted: "text-muted-foreground",
  neutral: "text-muted-foreground",
  pending: "text-muted-foreground",
  info: "text-primary",
  accent: "text-primary",
  user: "text-primary",
  success: "text-affirmative",
  ok: "text-affirmative",
  warn: "text-brand",
  warning: "text-brand",
  bad: "text-destructive",
  error: "text-destructive",
};

export const TONE_FILL: Readonly<Record<string, string>> = {
  neutral: "bg-muted-foreground",
  muted: "bg-muted-foreground",
  pending: "bg-muted-foreground",
  info: "bg-primary",
  accent: "bg-primary",
  user: "bg-primary",
  success: "bg-affirmative",
  warning: "bg-brand",
  error: "bg-destructive",
};

export const isSpan = (value: unknown): value is Span =>
  typeof value === "object" && value !== null && typeof (value as Span).t === "string";

/** Spans: a string, or a list of runs that each carry a style token. */
export function Spans({ value }: { readonly value: unknown }): ReactNode {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return null;
  return value.filter(isSpan).map((span, index) => (
    <span key={index} className={spanClassNames(span.s, true)}>
      {span.t}
    </span>
  ));
}

export const spansText = (value: unknown): string =>
  typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value
          .filter(isSpan)
          .map((span) => span.t)
          .join("")
      : "";

export const records = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    : [];
