// The unified box dialect (issue #24, section 6): one list of error kinds for every SDK here.
// Callers branch on `kind`; `code` keeps the SDK's own precise name.

export const KINDS = [
  "usage",
  "not_found",
  "name_taken",
  "not_ours",
  "protected",
  "auth",
  "quota",
  "busy",
  "wrong_state",
  "timeout",
  "unreachable",
  "outcome_unknown",
  "unsupported",
  "too_large",
  "failed",
  "bug",
] as const;

export type Kind = (typeof KINDS)[number];

const CANONICAL: ReadonlySet<string> = new Set(KINDS);

export const isCanonicalKind = (name: string): name is Kind => CANONICAL.has(name);

/** The next step for each kind (sdk.md, Errors): the hint of an error no site says more about. */
export const NEXT_STEP: Readonly<Record<Kind, string>> = {
  usage: "fix the call; references/sdk.md lists what it takes",
  not_found: "list what exists first and use a name or path from that list",
  name_taken: "pick another name",
  not_ours: "leave it alone: this SDK did not create it",
  protected: "leave it alone: a person opened it",
  auth: "check the credential the call uses",
  quota: "reuse or free something, or wait for the limit to reset",
  busy: "wait for the other operation to finish, then retry",
  wrong_state: "read the current state and change it first",
  timeout: "check whether the work is still running before you retry",
  unreachable: "check that the machine, core or host is up, then retry",
  outcome_unknown: "read the state before you repeat the request",
  unsupported: "use a call this machine serves; listTools names them",
  too_large: "split the input or read it in parts",
  failed: "the message says what the other side refused; fix that and retry",
  bug: "report it with the message: an SDK invariant broke",
};

/** The kinds worth one more try as they are, after a wait. */
export const isRetryable = (kind: Kind): boolean =>
  kind === "busy" || kind === "timeout" || kind === "unreachable";

/** The kind of a precise code: the code itself when it is a kind, else its row, else `failed`. */
export const kindFor = (code: string, rows: Readonly<Record<string, Kind>>): Kind =>
  isCanonicalKind(code) ? code : (rows[code] ?? "failed");

/** The fields every error of the dialect carries. */
export type DialectError = Error & {
  readonly kind: Kind;
  readonly code: string;
  readonly hint: string;
  readonly retryable: boolean;
};

/** How a dialect helper makes an error of the SDK it serves. */
export type Fail = (kind: Kind, code: string, message: string, hint: string) => DialectError;
