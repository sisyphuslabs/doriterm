import { messageOf } from "@doriface/protocol";
import { Button, cn, ConfirmDialog, McpClientRow } from "@doriface/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { desktopDevices } from "../desktop/device-bridge.ts";
import { desktopMcp, type DesktopMcpAnswer, type DesktopMcpClient } from "../desktop/mcp-bridge.ts";
import { desktopPairOffer } from "../desktop/pair-bridge.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { McpConnectDialog } from "./mcp-connect-dialog.tsx";
import { clientName, mcpView, turnOffLine, type McpView } from "./mcp-view.ts";
import { listRowClass } from "../appearance/row-classes.ts";
import { SwitchRow } from "./switch-row.tsx";

const DESCRIPTION =
  "Lets a paired device speak MCP to this computer, so an assistant can use its terminals. Off closes every MCP session.";

export interface McpClientsProps {
  readonly view: McpView;
  readonly busy: boolean;
  readonly note: string | null;
  readonly onSwitch: (on: boolean) => void;
  readonly onConnect: (() => void) | null;
  readonly onDisconnect: (client: DesktopMcpClient) => void;
}

/** The host names a device, not a session. Count its sessions independently of other devices arriving or leaving. */
function sessionRows(clients: readonly DesktopMcpClient[]) {
  const sessions = new Map<string, number>();
  return clients.map((client) => {
    const session = sessions.get(client.id) ?? 0;
    sessions.set(client.id, session + 1);
    return { client, key: `${client.id}-${session}` };
  });
}

/** The section as it reads for one state; the state comes from the host, and every act is a callback. */
export function McpClients({ view, busy, note, onSwitch, onConnect, onDisconnect }: McpClientsProps) {
  const connect =
    onConnect === null ? null : (
      <Button variant="primary" onClick={onConnect}>
        Connect an MCP client
      </Button>
    );
  return (
    <>
      <SwitchRow
        title="MCP clients"
        label="MCP clients on this computer"
        description={DESCRIPTION}
        disabledReason={
          view.kind === "asking"
            ? "Asking this computer's host…"
            : view.kind === "unavailable"
              ? view.reason
              : undefined
        }
        checked={view.kind === "on"}
        disabled={busy}
        onCheckedChange={onSwitch}
      />
      {view.kind !== "on" ? null : (
        <>
          <div data-list-row className={cn(listRowClass, "flex-wrap justify-between")}>
            <h3 className="text-base text-foreground">
              {view.clients.length === 0 ? "No MCP client is connected to this computer." : "Connected clients"}
            </h3>
            {connect}
          </div>
          {sessionRows(view.clients).map(({ client, key }) => (
            <McpClientRow
              key={key}
              name={clientName(client)}
              connected="Connected now"
              onDisconnect={() => onDisconnect(client)}
              details={
                <p>
                  Device ID <code className="font-mono text-foreground">{client.id}</code>
                </p>
              }
            />
          ))}
        </>
      )}
      {note === null ? null : (
        <p role="status" className="text-prose text-muted-foreground">
          {note}
        </p>
      )}
    </>
  );
}

/**
 * This computer's MCP switch, the clients connected through it, and the way to connect or disconnect one. It draws
 * nothing unless this app runs on its own host: the shell relays every answer from the running doriface-host.
 */
export function McpSection() {
  const mcp = useMemo(() => desktopMcp(), []);
  const devices = useMemo(() => desktopDevices(), []);
  const pair = useMemo(() => desktopPairOffer(), []);
  const [answer, setAnswer] = useState<DesktopMcpAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [disconnecting, setDisconnecting] = useState<DesktopMcpClient | null>(null);
  const [connecting, setConnecting] = useState(false);
  const view = mcpView(answer);

  const ask = useCallback(
    async (request: "state" | "on" | "off"): Promise<void> => {
      if (mcp === null) return;
      setBusy(true);
      try {
        setAnswer(await mcp(request));
      } catch (error) {
        setAnswer({ state: "unavailable", reason: messageOf(error) });
      } finally {
        setBusy(false);
      }
    },
    [mcp],
  );
  useEffect(() => {
    void ask("state");
  }, [ask]);

  if (mcp === null) return null;

  const disconnect = async (client: DesktopMcpClient): Promise<void> => {
    setDisconnecting(null);
    if (devices === null) return;
    try {
      const revoked = await devices.revoke(client.id);
      setNote(
        revoked.state === "revoked"
          ? `${revoked.device.name} can no longer reach this computer.`
          : revoked.state === "not-found"
            ? "That client is not a device paired here. Remove a mesh member under Mesh."
            : revoked.reason,
      );
    } catch (error) {
      setNote(messageOf(error));
    }
    await ask("state");
  };

  return (
    <>
      <McpClients
        view={view}
        busy={busy}
        note={note}
        onSwitch={(on) => {
          setNote(null);
          if (!on && view.kind === "on" && view.clients.length > 0) return setTurningOff(true);
          void ask(on ? "on" : "off");
        }}
        onConnect={pair === null ? null : () => setConnecting(true)}
        onDisconnect={setDisconnecting}
      />
      <ConfirmDialog
        open={turningOff}
        alert
        title="Turn MCP off on this computer?"
        description={turnOffLine(view.kind === "on" ? view.clients.length : 0)}
        className="w-[min(28rem,calc(100%-2rem))]"
        action="Turn MCP off"
        variant="primary"
        onConfirm={() => {
          setTurningOff(false);
          void ask("off");
        }}
        onCancel={() => setTurningOff(false)}
      />
      <ConfirmDialog
        open={disconnecting !== null}
        alert
        title={`Disconnect ${disconnecting === null ? "this client" : clientName(disconnecting)}?`}
        description="Its sessions close at once and it has to pair again."
        className="w-[min(28rem,calc(100%-2rem))]"
        action="Disconnect"
        onConfirm={() => {
          if (disconnecting !== null) void disconnect(disconnecting);
        }}
        onCancel={() => setDisconnecting(null)}
      />
      {pair === null ? null : (
        <McpConnectDialog
          open={connecting}
          pair={pair}
          onClose={(paired) => {
            if (paired) trackFeatureUsed("mcp_connect");
            setConnecting(false);
            void ask("state");
          }}
        />
      )}
    </>
  );
}
