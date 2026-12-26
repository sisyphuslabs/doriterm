import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyCustody } from "../state/win32/classify.ts";
import {
  closeHandle,
  currentUserSid,
  FILE_FLAG_BACKUP_SEMANTICS,
  OPEN_EXISTING,
  openFile,
  READ_CONTROL,
  readSddl,
  resolveSidAlias,
} from "../state/win32/native.ts";
import { parseSddl } from "../state/win32/sddl.ts";
import { AUDIT_COPY, copyAuditLogOnce } from "./audit-copy.ts";
import { planCall } from "../mcp/one-tool.ts";
import { AUDIT_DIR, AUDIT_FILE, AuditLog } from "./audit-log.ts";

const stateFolder = (): string => mkdtempSync(join(tmpdir(), "dh-copy-"));
const copied = (dir: string): Record<string, string> => {
  const copy = join(dir, AUDIT_DIR, AUDIT_COPY);
  return Object.fromEntries(readdirSync(copy).map((name) => [name, readFileSync(join(copy, name), "utf8")]));
};

test("the copy holds every kept file as it was, for its owner only, while the log goes on and drops its oldest", () => {
  const dir = stateFolder();
  const calls = (n: number) => new AuditLog(dir, { log: () => {}, maxBytes: 20, generations: 1 }).append({ call: n });
  for (const n of [1, 2]) calls(n);
  copyAuditLogOnce(dir, () => {});
  const kept = { "remote-calls.log": '{"call":2}\n', "remote-calls.log.1": '{"call":1}\n' };
  expect(copied(dir)).toEqual(kept);
  for (const n of [3, 4]) calls(n);
  copyAuditLogOnce(dir, () => {});
  expect(copied(dir)).toEqual(kept);
  if (process.platform === "win32") return;
  const copy = join(dir, AUDIT_DIR, AUDIT_COPY);
  expect(statSync(copy).mode & 0o777).toBe(0o700);
  for (const name of readdirSync(copy)) expect(statSync(join(copy, name)).mode & 0o777).toBe(0o600);
});

test.skipIf(process.platform !== "win32")("on Windows only its owner can open the copy", () => {
  const dir = stateFolder();
  new AuditLog(dir, { log: () => {} }).append({ call: 1 });
  copyAuditLogOnce(dir, () => {});
  const copy = join(dir, AUDIT_DIR, AUDIT_COPY);
  for (const path of [copy, join(copy, AUDIT_FILE)]) {
    const flags = path === copy ? FILE_FLAG_BACKUP_SEMANTICS : 0;
    const handle = openFile(path, { access: READ_CONTROL, share: 7, disposition: OPEN_EXISTING, flags });
    try {
      const descriptor = parseSddl(readSddl(handle), resolveSidAlias);
      expect(classifyCustody(descriptor, currentUserSid())).toEqual({ verdict: "private" });
      expect(descriptor.dacl?.map((ace) => [ace.type, ace.sid])).toEqual([["A", currentUserSid()]]);
    } finally {
      closeHandle(handle);
    }
  }
});

test("no file command reads the copy", () => {
  const dir = stateFolder();
  new AuditLog(dir, { log: () => {} }).append({ call: 1 });
  copyAuditLogOnce(dir, () => {});
  const context = { stateDirs: [dir], home: tmpdir(), cwd: tmpdir() };
  for (const verb of ["read", "bytes", "stat"])
    expect(planCall(["file", verb, join(dir, AUDIT_DIR, AUDIT_COPY, AUDIT_FILE)], context).kind).toBe("refused");
});

test("a host with no log yet keeps an empty copy, so later calls are not taken for earlier ones", () => {
  const dir = stateFolder();
  copyAuditLogOnce(dir, () => {});
  new AuditLog(dir, { log: () => {} }).append({ call: 1 });
  copyAuditLogOnce(dir, () => {});
  expect(copied(dir)).toEqual({});
});

test("a copy that fails is told, leaves the host going, and is made at the next start", () => {
  const dir = stateFolder();
  const said: string[] = [];
  writeFileSync(join(dir, AUDIT_DIR), "in the way");
  copyAuditLogOnce(dir, (line) => said.push(line));
  expect(said).toHaveLength(1);
  rmSync(join(dir, AUDIT_DIR));
  new AuditLog(dir, { log: () => {} }).append({ call: 1 });
  copyAuditLogOnce(dir, (line) => said.push(line));
  expect(said).toHaveLength(1);
  expect(Object.keys(copied(dir))).toEqual([AUDIT_FILE]);
});
