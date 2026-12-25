import { Button, Dialog } from "@doriface/ui";
import type { DesktopPairAnswer, PairOfferRequest } from "../desktop/pair-bridge.ts";
import { AgentInvite } from "./agent-invite.tsx";
import { usePairOffer } from "./use-pair-offer.ts";

/**
 * What a client paired here can do. A host that knows the scope `machines` keeps `read` on its own computer; one that
 * does not say, before v0.1.157, lets it reach the connected machines too.
 */
export const clientCan = (mcpScopes: readonly string[] | undefined): string =>
  mcpScopes?.includes("machines") === true
    ? "It can list and read this computer's terminals. To let it do more, run doriface-host pair --mcp act in a terminal here instead, and give it the link that prints. To include connected machines, use --mcp act,machines."
    : "It can list and read the terminals of this computer and of the machines connected to it. To let it do more, run doriface-host pair --mcp act in a terminal here instead, and give it the link that prints.";

export interface McpConnectDialogProps {
  readonly open: boolean;
  /** Called when the dialog closes, with whether a client paired while it was open. */
  readonly onClose: (paired: boolean) => void;
  readonly pair: (request: PairOfferRequest) => Promise<DesktopPairAnswer>;
}

/**
 * Connects an MCP client to this computer in the two steps a person takes: pair the assistant's computer with the
 * host's own pairing offer, then paste the config that names this host. The host pairs
 * the client for MCP only, to list and read terminals.
 */
export function McpConnectDialog({ open, onClose, pair }: McpConnectDialogProps) {
  const offer = usePairOffer(pair, open, "open-agent");
  const { view, again } = offer;
  const close = (): void => {
    onClose(view.kind === "paired");
  };
  const retry = view.kind === "expired" || view.kind === "unavailable";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={view.kind === "paired" ? "The client is paired" : "Connect an MCP client"}
      description={
        view.kind === "paired" ? undefined : clientCan(view.kind === "offer" ? view.offer.mcpScopes : undefined)
      }
      className="w-[min(30rem,calc(100%-2rem))]"
      actions={
        <>
          <Button variant={view.kind === "paired" ? "primary" : "ghost"} onClick={close}>
            {view.kind === "paired" ? "Done" : "Close"}
          </Button>
          {retry ? (
            <Button variant="primary" onClick={again}>
              Open a new invite
            </Button>
          ) : null}
        </>
      }
    >
      <AgentInvite pair={pair} offer={offer} />
    </Dialog>
  );
}
