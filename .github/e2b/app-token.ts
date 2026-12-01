// Installation tokens of the doriterm-ci-e2b App last one hour, and a dispatcher can serve a run for longer (a run waits
// on its macOS jobs), so the dispatcher mints its own and takes a new one ten minutes before the last expires.
import { createPrivateKey, createSign } from "node:crypto";
import { REPO } from "./naming.ts";

const REFRESH_MS = 10 * 60_000;

const base64url = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");

function appJwt(appId: string, privateKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url({ alg: "RS256", typ: "JWT" })}.${base64url({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(createPrivateKey(privateKey)).toString("base64url");
  return `${unsigned}.${signature}`;
}

async function appCall<T>(jwt: string, path: string, body?: unknown): Promise<T> {
  const method = body === undefined ? "GET" : "POST";
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      authorization: `Bearer ${jwt}`,
      accept: "application/vnd.github+json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

export type TokenSource = () => Promise<string>;

export function appTokens(appId: string, privateKey: string): TokenSource {
  let current: { token: string; expiresAt: number } | undefined;
  let minting: Promise<string> | undefined;
  const mint = async (): Promise<string> => {
    const jwt = appJwt(appId, privateKey);
    const installation = await appCall<{ id: number }>(jwt, `/repos/${REPO}/installation`);
    const minted = await appCall<{ token: string; expires_at: string }>(
      jwt,
      `/app/installations/${installation.id}/access_tokens`,
      // Only the two permissions the dispatcher and the sweep use, whatever else the App is ever granted. `actions`
      // is narrowed to this repository; the runner permission is an organization one and stays organization-wide
      // (the runner group is what confines the runners to this repository's workflows).
      {
        repositories: [REPO.split("/")[1]],
        permissions: { actions: "write", organization_self_hosted_runners: "write" },
      },
    );
    current = { token: minted.token, expiresAt: Date.parse(minted.expires_at) };
    return current.token;
  };
  return async () => {
    if (current !== undefined && current.expiresAt - Date.now() > REFRESH_MS) return current.token;
    // Callers that arrive while a token is being minted wait for that one.
    minting ??= mint().finally(() => {
      minting = undefined;
    });
    return minting;
  };
}
