// Stands in for TLA-ts (tla@0.0.22 exports compile, check and formatValue) in tests/ci/review-evidence.test.ts. A spec
// file holds one word that says what its check does, so the runner's child protocol meets a hang, a crash, a stray
// protocol line or a child that outlives its last model without the real model checker. Every child appends what it
// did to FAKE_TLA_LOG and holds a connection to the FAKE_TLA_OBSERVER socket, which closes the moment the child is gone;
// "connected" is logged once the connection stands, so the test knows how many closes to wait for. A child, and a pipe
// holder it starts (connected to FAKE_TLA_HOLDERS), exits when the test closes its socket, so none outlives the test.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { connect } from "node:net";
import { basename, join } from "node:path";

const record = (line) => appendFileSync(process.env.FAKE_TLA_LOG ?? "", `${line}\n`);
record(`import ${process.pid}`);
const observer = connect(process.env.FAKE_TLA_OBSERVER ?? "", () => record(`connected ${process.pid}`));
observer.on("close", () => process.exit(0));
// Unreferenced, so the connection never keeps the child alive on its own.
observer.unref();

const PASS = { status: "success", generatedStates: 3, distinctStates: 2, depth: 1 };
const VIOLATION = {
  status: "invariant",
  generatedStates: 4,
  distinctStates: 3,
  depth: 1,
  violation: {
    name: "neverTwo",
    trace: [
      { action: "Init", state: { n: 1 } },
      { action: "bump", state: { n: 2 } },
    ],
  },
};

const keepAlive = () => setInterval(() => {}, 1000);
const forever = () => new Promise(() => {});
/** Starts a process that inherits this child's stdout and stderr, so both stay open after the child is gone. */
const holdPipes = () => {
  const holder = spawn(process.execPath, [join(import.meta.dirname, "hold-pipes.mjs")], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  record(`holder ${holder.pid}`);
};

export const formatValue = (value) => JSON.stringify(value);
export const parseConfig = () => ({ checkDeadlock: false });

export async function compile({ source, fileName }) {
  return { behavior: source.trim(), spec: basename(fileName, ".tla.ts"), config: "CHECK_DEADLOCK FALSE\n" };
}

export async function check({ behavior, spec, config }) {
  record(`check ${process.pid} ${spec}`);
  switch (behavior) {
    case "pass":
      return PASS;
    case "vacuous":
      return { status: "success", generatedStates: 0, distinctStates: 0, depth: 0 };
    case "terminal":
      if (config?.checkDeadlock === true) {
        return {
          status: "deadlock",
          generatedStates: 2,
          distinctStates: 2,
          depth: 1,
          violation: {
            name: "deadlock",
            trace: [
              { action: "Init", state: { done: false } },
              { action: "stop", state: { done: true } },
            ],
          },
        };
      }
      return PASS;
    case "violation":
      return VIOLATION;
    case "throw":
      throw new Error("the fake checker gave up");
    case "hang":
      keepAlive();
      return forever();
    case "crash":
      return process.exit(3);
    case "linger":
      keepAlive();
      return PASS;
    case "garbled":
      process.stdout.write("@@tla {not json\n");
      keepAlive();
      return forever();
    case "null":
      process.stdout.write("@@tla null\n");
      keepAlive();
      return forever();
    case "hold-and-exit":
      holdPipes();
      return process.exit(4);
    case "hold-and-hang":
      holdPipes();
      keepAlive();
      return forever();
    default:
      throw new Error(`Unknown fake behavior: ${behavior}`);
  }
}
