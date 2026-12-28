import { type ForgetOutcome, isInstallId, isRecord } from "./types.ts";

export const MAX_OTLP_BODY_BYTES = 256 * 1024;
export const DEFAULT_HTTP_TIMEOUT_MS = 10_000;
export const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 16_000] as const;
export const MAX_RETRY_AFTER_MS = 60_000;

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const NON_RETRYABLE_STATUS = new Set([400, 401, 413]);

export type HttpFetch = (url: string, init: RequestInit) => Promise<Response>;
export type AttemptGate = "send" | "withdrawn";

export interface PartialSuccess {
  readonly rejected: number;
  readonly message: string;
}

export type PostLogsOutcome =
  | { readonly kind: "accepted"; readonly partial: PartialSuccess | undefined }
  | { readonly kind: "rejected"; readonly status: number }
  | { readonly kind: "retry_later" }
  | { readonly kind: "aborted" }
  | { readonly kind: "withdrawn" };

export type RegisterKeyOutcome =
  | { readonly kind: "ok"; readonly key: string }
  | { readonly kind: "rate_limited"; readonly retryAfterMs: number | undefined }
  | { readonly kind: "unavailable"; readonly status?: number | undefined };

export interface PostOtlpLogsInput {
  readonly endpoint: string;
  readonly ingestKey: string;
  readonly body: Uint8Array;
  readonly fetch: HttpFetch;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly random: () => number;
  readonly now: () => number;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly beforeAttempt?: (() => AttemptGate) | undefined;
}

export interface RegisterInstallKeyInput {
  readonly endpoint: string;
  readonly product: string;
  readonly installHash: string;
  readonly fetch: HttpFetch;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface RequestForgetInput {
  readonly endpoint: string;
  readonly installId: string;
  readonly fetch: HttpFetch;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export function parseRetryAfter(value: string | null, nowMs: number): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(value) - nowMs;
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS) : undefined;
}

export async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

interface Reply {
  readonly status: number;
  readonly headers: Headers;
  /** The JSON of a 2xx reply; null for any other status, or when the body is not JSON or did not end in time. */
  readonly body: unknown;
}

/** One request and the whole of its reply inside `timeoutMs`. */
async function requestWithin(
  fetcher: HttpFetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<Reply> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  timer.unref?.();
  const combined = outerSignal === undefined ? timeout.signal : AbortSignal.any([outerSignal, timeout.signal]);
  try {
    const response = await fetcher(url, { ...init, signal: combined });
    const body: unknown = response.ok ? await response.json().catch(() => null) : null;
    return { status: response.status, headers: response.headers, body };
  } finally {
    clearTimeout(timer);
  }
}

function parsePartialSuccess(body: unknown): PartialSuccess | undefined {
  if (!isRecord(body)) return undefined;
  const partial = body["partialSuccess"];
  if (!isRecord(partial)) return undefined;
  const rawRejected = partial["rejectedLogRecords"];
  const rejected = typeof rawRejected === "string" || typeof rawRejected === "number" ? Number(rawRejected) : 0;
  const message = typeof partial["errorMessage"] === "string" ? partial["errorMessage"] : "";
  return { rejected: Number.isFinite(rejected) ? rejected : 0, message };
}

export async function registerInstallKey(input: RegisterInstallKeyInput): Promise<RegisterKeyOutcome> {
  const base = input.endpoint.replace(/\/+$/u, "");
  const timeoutMs = input.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  let response: Reply;
  try {
    response = await requestWithin(
      input.fetch,
      `${base}/v1/register`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ product: input.product, install_hash: input.installHash }),
      },
      timeoutMs,
      input.signal,
    );
  } catch (error) {
    if (error instanceof Error) return { kind: "unavailable" };
    return { kind: "unavailable" };
  }
  if (response.status === 429) {
    return { kind: "rate_limited", retryAfterMs: parseRetryAfter(response.headers.get("retry-after"), Date.now()) };
  }
  if (response.status < 200 || response.status >= 300) return { kind: "unavailable", status: response.status };
  const key = isRecord(response.body) ? response.body["key"] : undefined;
  return typeof key === "string" && key.length > 0 ? { kind: "ok", key } : { kind: "unavailable", status: 502 };
}

async function postAttempt(
  input: PostOtlpLogsInput,
  url: string,
  timeoutMs: number,
  attemptIndex: number,
): Promise<PostLogsOutcome> {
  if (input.signal?.aborted) return { kind: "aborted" };
  if (input.beforeAttempt?.() === "withdrawn") return { kind: "withdrawn" };

  let retryAfterMs: number | undefined;
  try {
    const response = await requestWithin(
      input.fetch,
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-omo-ingest-key": input.ingestKey,
        },
        body: input.body,
      },
      timeoutMs,
      input.signal,
    );
    if (response.status >= 200 && response.status < 300) {
      return { kind: "accepted", partial: parsePartialSuccess(response.body) };
    }
    if (NON_RETRYABLE_STATUS.has(response.status)) {
      return { kind: "rejected", status: response.status };
    }
    if (!RETRYABLE_STATUS.has(response.status)) {
      return { kind: "retry_later" };
    }
    retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), input.now());
  } catch (error) {
    if (input.signal?.aborted) return { kind: "aborted" };
    if (!(error instanceof Error)) return { kind: "retry_later" };
  }

  const backoff = BACKOFF_MS[attemptIndex];
  if (backoff === undefined) return { kind: "retry_later" };
  const delay = retryAfterMs ?? backoff + Math.floor(input.random() * backoff * 0.2);
  await input.sleep(delay, input.signal);
  return postAttempt(input, url, timeoutMs, attemptIndex + 1);
}

export async function postOtlpLogs(input: PostOtlpLogsInput): Promise<PostLogsOutcome> {
  if (input.body.byteLength > MAX_OTLP_BODY_BYTES) return { kind: "rejected", status: 413 };
  const url = `${input.endpoint.replace(/\/+$/u, "")}/v1/logs`;
  return postAttempt(input, url, input.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS, 0);
}

export async function requestForget(input: RequestForgetInput): Promise<ForgetOutcome> {
  if (!isInstallId(input.installId)) return { kind: "invalid_install_id" };
  const base = input.endpoint.replace(/\/+$/u, "");
  const timeoutMs = input.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  let response: Reply;
  try {
    response = await requestWithin(
      input.fetch,
      `${base}/v1/forget`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ install_id: input.installId }),
      },
      timeoutMs,
      input.signal,
    );
  } catch (error) {
    if (error instanceof Error) return { kind: "unavailable" };
    return { kind: "unavailable" };
  }
  if (response.status === 202) {
    const { body } = response;
    const days = isRecord(body) && typeof body["deadline_days"] === "number" ? body["deadline_days"] : 30;
    return { kind: "scheduled", deadlineDays: days };
  }
  if (response.status === 429) {
    return { kind: "rate_limited", retryAfterMs: parseRetryAfter(response.headers.get("retry-after"), Date.now()) };
  }
  return { kind: "unavailable", status: response.status };
}
