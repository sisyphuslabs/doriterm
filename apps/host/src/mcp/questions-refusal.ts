import { isJsonObject } from "@doriface/protocol";
import { ASKS_DOC } from "@doriface/protocol/panels";

/** Why an MCP session is refused the agents' questions to the person; undefined for any other of the owner's documents. */
export const questionsRefusal = (args: unknown): string | undefined =>
  isJsonObject(args) && args["name"] === ASKS_DOC
    ? "an agent's questions to the person are read and answered on the person's own devices, not over MCP; " +
      "the agent that asked waits for the answer on its own machine with dt.ask.wait"
    : undefined;
