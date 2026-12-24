import { createEndpoint } from "./endpoint.ts";
import { type Dataset, record } from "./record.ts";

export interface McpEnv {
  readonly ORIGIN: string;
  readonly SIGN_IN: string;
  readonly CALLS: Dataset;
}

export default {
  fetch(request: Request, env: McpEnv): Promise<Response> {
    const endpoint = createEndpoint({
      origin: env.ORIGIN,
      signIn: env.SIGN_IN,
      // No grant exists yet, so every call is answered 401 and no machine is reached (#2781, #2782).
      grantOf: async () => undefined,
      reach: () => Promise.reject(new Error("no grant reaches a machine yet")),
      record: (call) => record(env.CALLS, call),
    });
    return endpoint(request);
  },
};
