import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import type { Hc } from "./hc/client.ts";
import { lastLine } from "./host.ts";
import { borrowed, exec } from "./enroll-machine.ts";
import { awaitMember, joinedHostId, meshNow } from "./enroll-member.ts";
import type { Member, MeshStatus, Offer } from "./mesh.ts";
import { redactor } from "./redact.ts";
import {
  installScript,
  joinScript,
  parseProbe,
  probeScript,
  type Probe,
} from "./remote-scripts.ts";

export type EnrollOptions = {
  readonly dryRun?: boolean;
  readonly allowRoot?: boolean;
  readonly stateDir?: string;
  readonly timeoutSeconds?: number;
  readonly remoteEnv?: Readonly<Record<string, string>>;
};

export type Enrolled = {
  readonly target: string;
  readonly probe: Probe;
  readonly action: "install+join" | "join" | "none";
  readonly dryRun: boolean;
  readonly member: Member | undefined;
  /** Best-effort cleanups that did not finish, each with what to do about it. */
  readonly notes: readonly string[];
};

export type EnrollDeps = {
  readonly hc: Hc;
  readonly status: () => Promise<MeshStatus>;
  /** Opens an offer for `use` and keeps it valid until that settles. */
  readonly offered: <T>(use: (offer: Offer) => Promise<T>) => Promise<T>;
  readonly sleep: (ms: number) => Promise<unknown>;
  readonly now: () => number;
};

// A second host state on the machine that holds a mesh: joining the machine's other host would
// leave it in two meshes, or in this mesh twice.
const strayState = (target: string, probe: Probe, here: string | undefined): DoritermError => {
  const where = `a second host state in ${probe.strayStateDir}`;
  if (probe.strayMeshId !== "" && probe.strayMeshId === here)
    return new DoritermError(
      "host_unreadable",
      `${target} is already in this mesh through ${where}, whose host is not answering`,
      "start that host there; the machine is a member already and needs no second enrollment",
    );
  const named = probe.strayMeshId === "" ? "" : ` (${probe.strayMeshId.slice(0, 8)})`;
  return new DoritermError(
    probe.strayMeshId === "" ? "host_unreadable" : "other_mesh",
    `${target} has ${where} that holds a mesh${named}; joining its other host would leave the machine in two meshes`,
    "start that host and run 'doriface-host mesh leave --state-dir <that dir>' there, or remove that state, then enroll again",
  );
};

const OPTIONS = ["dryRun", "allowRoot", "stateDir", "timeoutSeconds", "remoteEnv"];
const TARGET = /^[A-Za-z0-9][A-Za-z0-9._@:-]*$/;
const INSTALL_SECONDS = 600;
const PROBE_SECONDS = 60;
const DEFAULT_WAIT_SECONDS = 120;

export const enroll = async (
  deps: EnrollDeps,
  target: string,
  options: EnrollOptions = {},
): Promise<Enrolled> => {
  checkOptions(fail, "mesh.enroll", options, OPTIONS);
  if (!TARGET.test(target)) {
    throw new DoritermError(
      "usage",
      `'${target}' is not an ssh target (host, user@host or a Host alias)`,
      "pass host, user@host or a Host alias from ~/.ssh/config",
    );
  }
  const waitSeconds = options.timeoutSeconds ?? DEFAULT_WAIT_SECONDS;
  if (!Number.isFinite(waitSeconds) || waitSeconds < 0) {
    throw new DoritermError(
      "usage",
      "timeoutSeconds must be a number of seconds, 0 or more",
      "pass a number of seconds, or leave it out for the default",
    );
  }
  const { value, notes } = await borrowed(
    deps.hc,
    target,
    async (on): Promise<Omit<Enrolled, "notes">> => {
      const env = options.remoteEnv;
      const probed = await exec(deps.hc, on, probeScript(options.stateDir), {
        seconds: PROBE_SECONDS,
        env,
      });
      if (probed.timedOut)
        throw new DoritermError(
          "host_unreadable",
          `the probe on ${target} did not end in ${PROBE_SECONDS} s`,
          "a Doriterm host there that is stuck does this: restart it, then enroll again",
        );
      if (probed.code !== 0)
        throw new DoritermError(
          "unreachable",
          `probe on ${target} exited ${probed.code ?? "by signal"}: ${lastLine(probed.stderr)}`,
          `check that \`ssh ${target}\` logs in from this machine without a prompt`,
        );
      const probe = parseProbe(probed.stdout);
      const mesh = await meshNow(deps);
      const done = { target, probe, dryRun: options.dryRun === true };
      if (probe.meshId !== "" && probe.meshId === mesh?.meshId) {
        return {
          ...done,
          action: "none",
          member: mesh.members.find((each) => each.hostId === probe.self),
        };
      }
      if (probe.strayStateDir !== "") throw strayState(target, probe, mesh?.meshId);
      if (probe.meshId !== "") {
        throw new DoritermError(
          "other_mesh",
          `${target} already belongs to another mesh (${probe.meshId.slice(0, 8)})`,
          "run 'doriface-host mesh leave' there first if it should move to this mesh",
        );
      }
      if (probe.unreadable !== "") {
        throw new DoritermError(
          "host_unreadable",
          `the host on ${target} cannot tell which mesh it is in: ${probe.unreadable}`,
          "repair that file on the machine and enroll it again; removing it takes the machine out of its mesh",
        );
      }
      if (probe.stateDir !== "" && !probe.statusAnswered) {
        throw new DoritermError(
          "host_unreadable",
          `${target} has host keys in ${probe.stateDir}, but no host answered a mesh-status request there`,
          "start the host there (or fix it) so its mesh membership can be read before it is joined",
        );
      }
      if (probe.host !== "" && probe.stateDir === "") {
        throw new DoritermError(
          "host_unreadable",
          `${target} has doriface-host at ${probe.host}, but no state dir with host-keys.json`,
          `start doriface-host there once so it creates its keys${options.stateDir === undefined ? "" : ` in ${options.stateDir}`}, then enroll again`,
        );
      }
      if (probe.root && options.allowRoot !== true) {
        throw new DoritermError(
          "root_target",
          `${target} logs in as root, and a host there hands every mesh member a root shell`,
          "log in as a normal user, or pass allowRoot when the person has decided to accept that",
        );
      }
      const action = probe.stateDir === "" ? "install+join" : "join";
      if (action === "install+join" && !probe.curl)
        throw new DoritermError(
          "enroll_failed",
          `${target} has no curl, which the installer needs`,
          "install curl on it, then enroll it again",
        );
      if (done.dryRun) return { ...done, action, member: undefined };

      const script =
        action === "join" ? joinScript(options.stateDir) : installScript(options.stateDir);
      const joined = await deps.offered(async ({ link }) => {
        // Read in this enrollment's turn: a machine the one before it joined is no newcomer.
        const before = new Set((await meshNow(deps))?.members.map((member) => member.hostId));
        const ran = await exec(deps.hc, on, script, {
          stdin: `${link}\n`,
          seconds: INSTALL_SECONDS,
          env,
        });
        if (ran.code === 0) {
          const deadline = deps.now() + waitSeconds * 1000;
          const hostId = await joinedHostId(deps, before, ran.stdout, deadline);
          return { before, hostId, deadline };
        }
        if (ran.timedOut)
          throw new DoritermError(
            "enroll_failed",
            `${action} on ${target} did not end in ${INSTALL_SECONDS} s`,
            "look at what the installer waits for on that machine, then enroll it again",
          );
        const said = lastLine(redactor(link)(`${ran.stdout}\n${ran.stderr}`));
        throw new DoritermError(
          "enroll_failed",
          `${action} on ${target} exited ${ran.code ?? "by signal"}: ${said}`,
          "fix what the installer's last line in the message says, then enroll it again",
        );
      });
      return { ...done, action, member: await awaitMember(deps, target, joined) };
    },
  );
  return { ...value, notes };
};
