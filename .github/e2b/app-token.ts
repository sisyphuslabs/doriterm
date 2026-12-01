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

async function appCall<T>(jwt: string, path: string, method = "GET"): Promise<T> {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

export type TokenSource = () => Promise<string>;

export function appTokens(appId: string, privateKey: string): TokenSource {
  let current: { token: string; expiresAt: number } | undefined;
  return async () => {
    if (current !== undefined && current.expiresAt - Date.now() > REFRESH_MS) return current.token;
    const jwt = appJwt(appId, privateKey);
    const installation = await appCall<{ id: number }>(jwt, `/repos/${REPO}/installation`);
    const minted = await appCall<{ token: string; expires_at: string }>(
      jwt,
      `/app/installations/${installation.id}/access_tokens`,
      "POST",
    );
    current = { token: minted.token, expiresAt: Date.parse(minted.expires_at) };
    return current.token;
  };
}
