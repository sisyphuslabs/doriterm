// The reasons are the hub policy's (hub-core capability-policy.ts at ef8b2205) plus a name for each
// executor check it lacks; the messages are the executor's (crates/bunshin-client
// capability_token.rs PepError). The hub sends a denial it decides with the reason as its message.
export type DenyReason =
  | "missing_token"
  | "account_mismatch"
  | "malformed"
  | "machine_mismatch"
  | "not_yet_valid"
  | "expired"
  | "op_not_allowed"
  | "disruptive_not_allowed"
  | "bad_signature"
  | "revoked"
  | "task_mismatch"
  | "path_outside_jail"
  | "invalid_path_jail"
  | "arg_rejected";

export type Denial = { readonly denied: DenyReason; readonly message: string };

export type Decision = "allow" | Denial;

const deny = (denied: DenyReason, message: string): Denial => ({ denied, message });

export const denials = {
  malformed: (reason: string) => deny("malformed", `capability token is malformed: ${reason}`),
  badSignature: () => deny("bad_signature", "capability token signature is invalid"),
  account: (token: string, expected: string) =>
    deny(
      "account_mismatch",
      `capability token accountId \`${token}\` does not match \`${expected}\``,
    ),
  machine: (token: string, expected: string) =>
    deny(
      "machine_mismatch",
      `capability token machineId \`${token}\` does not match \`${expected}\``,
    ),
  task: () => deny("task_mismatch", "capability token taskId does not match the invocation taskId"),
  window: (reason: "not_yet_valid" | "expired") =>
    deny(reason, "capability token is not yet valid or has expired"),
  op: (op: string) =>
    deny("op_not_allowed", `operation \`${op}\` is not in the token's allowedOps`),
  disruptive: () => deny("disruptive_not_allowed", "disruptive grant required"),
  outsideJail: (path: string, jail: string) =>
    deny("path_outside_jail", `path \`${path}\` escapes the token pathJail \`${jail}\``),
  invalidJail: (jail: string) =>
    deny("invalid_path_jail", `capability token pathJail \`${jail}\` does not exist`),
  arg: (arg: string) =>
    deny("arg_rejected", `argument \`${arg}\` violates its capability constraint`),
  revoked: () => deny("revoked", "revoked"),
};
