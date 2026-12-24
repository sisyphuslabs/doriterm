import { checkOptions } from "../dialect/refusals.ts";
import { DoritermError, fail } from "../errors.ts";
import { list, rawOf, text, type Raw } from "../json.ts";
import type { Rpc } from "../rpc.ts";
import { outliveByDefault } from "./outlive.ts";
import { isResultOf, resultMismatch } from "./result-check.ts";
import {
  bindHc,
  HC_METHODS,
  HC_PARAM_NAMES,
  HC_SCHEMA_VERSION,
  type HcMethods,
} from "./__generated__/api.ts";

export type { HcMethods } from "./__generated__/api.ts";
export { HC_METHODS, HC_SCHEMA_VERSION } from "./__generated__/api.ts";

type Known = (typeof HC_METHODS)[number];

const isKnown = (method: string): method is Known => HC_METHODS.some((known) => known === method);

const checked = <M extends Known>(method: M, reply: unknown): HcMethods[M]["result"] => {
  if (isResultOf(method, reply)) return reply;
  throw new DoritermError(
    "bad_reply",
    `hc ${method}: ${resultMismatch(method, reply) ?? "the reply does not fit the schema"}`,
    "this core's schema differs from the SDK's: call the method through callAny, or regenerate the client",
  );
};

export type Coverage = {
  readonly generatedFor: string;
  readonly running: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
};

export const hcClient = (transport: Rpc) => {
  const rpc = outliveByDefault(transport);
  // A param the schema does not name would be dropped by the core, not refused; callAny is the
  // way to send one a newer core takes.
  const typed = async <M extends Known>(
    method: M,
    params: HcMethods[M]["params"],
    signal?: AbortSignal,
  ): Promise<HcMethods[M]["result"]> => {
    checkOptions(fail, `hc.${method}`, params, HC_PARAM_NAMES[method]);
    return checked(method, await rpc(method, params, signal));
  };
  const live = async (): Promise<{
    readonly version: string;
    readonly methods: readonly string[];
  }> => {
    const schema = rawOf(await rpc("rpc.discover"));
    return {
      version: text(rawOf(schema["info"]), "version") ?? "unknown",
      methods: list(schema, "methods").flatMap((each) => {
        const name = text(rawOf(each), "name");
        return name === undefined ? [] : [name];
      }),
    };
  };
  return {
    ...bindHc(typed),
    call: typed,
    callAny: (method: string, params: Raw = {}, signal?: AbortSignal): Promise<unknown> =>
      rpc(method, params, signal),
    methods: async (): Promise<readonly string[]> => (await live()).methods,
    supports: async (method: string): Promise<boolean> => (await live()).methods.includes(method),
    coverage: async (): Promise<Coverage> => {
      const running = await live();
      return {
        generatedFor: HC_SCHEMA_VERSION,
        running: running.version,
        added: running.methods.filter((method) => !isKnown(method)),
        removed: HC_METHODS.filter((method) => !running.methods.includes(method)),
      };
    },
    require: async (method: string): Promise<void> => {
      if (!(await live()).methods.includes(method)) {
        throw new DoritermError(
          "unsupported",
          `this hc has no ${method}`,
          "update hc on that machine",
        );
      }
    },
  };
};

export type Hc = ReturnType<typeof hcClient>;
