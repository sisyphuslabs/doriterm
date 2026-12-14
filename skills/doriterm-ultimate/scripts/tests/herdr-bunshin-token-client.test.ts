import { describe, expect, test } from "bun:test";
import { CapabilityTokenMintError } from "../src/bunshin/capability-mint.ts";
import { CapabilityUnavailableError, direct, HubTransportError } from "../src/bunshin/errors.ts";
import { boxWith, caught, fakeEndpoint, invokes, SHELL } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";

const TOKEN = "signed-grant";

describe("withToken on a machine with an executor", () => {
  test("every invoke carries the token; the unscoped machine sends none", async () => {
    const { endpoint, box } = await boxWith({ shell: () => SHELL, echo: (args) => args });
    const scoped = box.withToken(TOKEN);

    await scoped.exec("x");
    await scoped.invoke("echo", { a: 1 });
    await box.exec("y");

    expect(invokes(endpoint.requests).map((request) => request.capabilityToken)).toEqual([
      TOKEN,
      TOKEN,
      undefined,
    ]);
  });

  test("a task-scoped machine keeps the token, whichever is bound first", async () => {
    const { endpoint, box } = await boxWith({ shell: () => SHELL });

    await box.withToken(TOKEN).withTask("t1").exec("a");
    await box.withTask("t2").withToken(TOKEN).exec("b");
    await box.withToken("first").withTask("t3").withToken(TOKEN).exec("c");

    expect(
      invokes(endpoint.requests).map((request) => [
        request.taskId,
        request.taskScoped,
        request.capabilityToken,
      ]),
    ).toEqual([
      ["t1", true, TOKEN],
      ["t2", true, TOKEN],
      ["t3", true, TOKEN],
    ]);
  });

  test("a capability_denied reply is bunshin's HubTransportError with its reason", async () => {
    const endpoint = fakeEndpoint(
      "core-box",
      { shell: () => SHELL },
      {
        refuse: (request) =>
          request.capabilityToken === undefined
            ? undefined
            : {
                code: "capability_denied",
                name: "HubTransportError",
                message: "operation `shell` is not in the token's allowedOps",
                data: { code: "op_not_allowed" },
              },
      },
    );
    const core = localCore(
      [{ name: "box" }],
      {},
      {
        executor: "auto",
        transport: endpoint.factory,
        now: () => endpoint.clock.now,
      },
    );
    const denied = await caught(
      (await core.bunshin.machines.get("box")).withToken(TOKEN).exec("x"),
    );

    expect(denied).toBeInstanceOf(HubTransportError);
    expect(denied).toMatchObject({ code: "capability_denied", detail: { code: "op_not_allowed" } });
  });

  test("composed helpers that run on the caller side are refused and send nothing", async () => {
    const { core, endpoint, box } = await boxWith({});
    const scoped = box.withToken(TOKEN);
    const execsBefore = core.execLines.length;

    const refused = await Promise.all([
      caught(scoped.files.readBytes("/f")),
      caught(scoped.files.read("/f")),
      caught(scoped.files.readHandle("/f")),
      caught(scoped.files.edit("/f", { oldText: "a", newText: "b", replaceAll: true })),
    ]);

    expect(refused.every((error) => error instanceof CapabilityUnavailableError)).toBe(true);
    expect(core.execLines.length).toBe(execsBefore);
    expect(endpoint.requests).toEqual([]);
  });

  test("write goes to the executor with the token, never to the caller side", async () => {
    const { core, endpoint, box } = await boxWith({
      "fs.write": () => ({ path: "/f", bytesWritten: 1 }),
    });
    const execsBefore = core.execLines.length;

    await box.withToken(TOKEN).files.write("/f", "x");
    const [sent] = invokes(endpoint.requests);

    expect([sent?.op, sent?.capabilityToken]).toEqual(["fs.write", TOKEN]);
    expect(core.execLines.length).toBe(execsBefore);
  });
});

describe("withToken where no executor runs", () => {
  test("every call is refused directly instead of running unscoped", async () => {
    const core = localCore();
    const scoped = (await core.bunshin.machines.get("box")).withToken(TOKEN);
    const execsBefore = core.execLines.length;

    const refused = await Promise.all([
      caught(scoped.exec("true")),
      caught(scoped.invoke("fs.read", { path: "/etc/hostname" })),
      caught(scoped.spawn("true")),
      caught(scoped.exec_command({ cmd: "true" })),
      caught(scoped.files.glob("*")),
      caught(scoped.processInfo()),
    ]);

    expect(refused.every((error) => error instanceof CapabilityUnavailableError)).toBe(true);
    expect(refused[0]).toMatchObject({ message: expect.stringContaining("capability token") });
    expect(core.execLines.length).toBe(execsBefore);
  });

  test("a machine the install finds without Bun refuses as well", async () => {
    const noBun = direct(new CapabilityUnavailableError("executor", "box has no Bun"));
    const core = localCore(
      [{ name: "box" }],
      {},
      {
        executor: "auto",
        transport: () => () => Promise.reject(noBun),
      },
    );
    const scoped = (await core.bunshin.machines.get("box")).withToken(TOKEN);

    const refused = await caught(scoped.exec("true"));

    expect(refused).toBeInstanceOf(CapabilityUnavailableError);
    expect(refused).not.toBe(noBun);
  });
});

describe("mintCapabilityToken", () => {
  const input = { machineId: "core-box", allowedOps: ["fs.read"], pathJail: "/srv" };

  test("asks the named machine's endpoint and answers bunshin's result shape", async () => {
    const endpoint = fakeEndpoint(
      "core-box",
      {},
      {
        mint: () => ({ ok: true, kind: "token.mint", token: "minted", expiry: 42 }),
      },
    );
    const core = localCore(
      [{ name: "box" }],
      {},
      {
        executor: "auto",
        transport: endpoint.factory,
      },
    );

    const minted = await core.bunshin.mintCapabilityToken(input);

    expect(minted).toEqual({ token: "minted", expiry: 42 });
    expect(endpoint.requests).toEqual([{ kind: "token.mint", wire: 1, input }]);
  });

  test("a refusal is CapabilityTokenMintError with the hub's status and code", async () => {
    const endpoint = fakeEndpoint(
      "core-box",
      {},
      {
        mint: () => ({
          ok: false,
          error: {
            code: "invalid_request",
            message: "ttlMs must be an integer between 1 and 86400000",
          },
        }),
      },
    );
    const core = localCore(
      [{ name: "box" }],
      {},
      {
        executor: "auto",
        transport: endpoint.factory,
      },
    );

    const refused = await caught(core.bunshin.mintCapabilityToken(input));
    const unknown = await caught(core.bunshin.mintCapabilityToken({ ...input, machineId: "nope" }));

    expect(refused).toBeInstanceOf(CapabilityTokenMintError);
    expect(refused).toMatchObject({ status: 400, code: "invalid_request" });
    expect(unknown).toMatchObject({ status: 404, code: "machine_not_found" });
  });

  test("a machine without the executor cannot mint", async () => {
    const core = localCore();

    const refused = await caught(core.bunshin.mintCapabilityToken(input));

    expect(refused).toBeInstanceOf(CapabilityUnavailableError);
  });
});
