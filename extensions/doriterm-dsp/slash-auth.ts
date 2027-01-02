import { isId, type CommandAction, type SlashHost, type SlashModule } from "./slash.ts";

type Stored = { readonly providerId: string; readonly type: "oauth" | "api_key" };
type Choice = Stored & { readonly name: string };
type LogoutCard =
  | { readonly id: string; readonly rows: ReadonlyMap<string, Choice> }
  | { readonly id: string; readonly choice: Choice; readonly confirmed: boolean };

const timeout = () => ({ signal: AbortSignal.timeout(15_000) });

export function createAuthSlash(host: SlashHost): SlashModule {
  let open: LogoutCard | undefined;

  async function showLogout(): Promise<void> {
    const runtime = host.session()?.modelRegistry.modelRuntime;
    if (!runtime) return;
    if (open) host.remove(open.id);
    const id = `main/${host.nextId("logout")}`;
    const rows = new Map<string, Choice>();
    open = { id, rows };
    try {
      const credentials: readonly Stored[] = await runtime.listCredentials(timeout());
      if (open?.id !== id) return;
      if (!credentials.length) {
        open = undefined;
        host.notice("No stored credentials. Environment variables and models.json are unchanged.");
        return;
      }
      const choices = credentials.map(({ providerId, type }) => ({
        providerId,
        type,
        name: runtime.getProvider(providerId)?.name ?? providerId,
      }));
      choices.sort((a, b) => a.name.localeCompare(b.name));
      const items = choices.map((choice, index) => {
        const item = `${id}/list/${index}`;
        rows.set(item, choice);
        return {
          id: item,
          k: "item",
          p: { label: choice.name, detail: choice.providerId, value: choice.type === "oauth" ? "OAuth" : "API key" },
        };
      });
      host.addCard({
        id,
        k: "card",
        p: { head: "Log out" },
        c: [
          { id: `${id}/title`, k: "text", p: { text: "Select a provider to log out", tone: "muted" } },
          { id: `${id}/list`, k: "list", p: { max: { lines: 8 } }, c: items },
        ],
      });
    } catch {
      if (open?.id !== id) return;
      open = undefined;
      host.notice("Could not read saved sign-ins.", "warn");
    }
  }

  function event(input: Record<string, unknown>): boolean {
    if (!open || !host.exists(open.id)) return false;
    const { ev, id, item, act, value } = input;
    if ("rows" in open) {
      if (ev !== "select" || id !== `${open.id}/list` || !isId(item)) return false;
      const choice = open.rows.get(item);
      if (!choice) return false;
      host.remove(open.id);
      const confirm = `main/${host.nextId("confirm")}`;
      open = { id: confirm, choice, confirmed: false };
      const text = `Remove all stored sign-ins for ${choice.name} (${choice.providerId})?`;
      host.addCard({
        id: confirm,
        k: "card",
        p: { head: "Log out" },
        c: [
          { id: `${confirm}/title`, k: "text", p: { text, tone: "warn" } },
          {
            id: `${confirm}/choices`,
            k: "row",
            p: { wrap: true },
            c: [
              {
                id: `${confirm}/submit`,
                k: "button",
                p: { text: "Log out", actions: { click: `logout=${choice.providerId}` } },
              },
              { id: `${confirm}/cancel`, k: "button", p: { text: "Cancel", actions: { click: "cancel" } } },
            ],
          },
        ],
      });
      return true;
    }

    if (ev !== "action" || open.confirmed) return false;
    if (id === `${open.id}/cancel` && act === "cancel") {
      host.remove(open.id);
      open = undefined;
      return true;
    }
    const { choice } = open;
    if (id !== `${open.id}/submit` || act !== "logout" || value !== choice.providerId) return false;
    host.remove(open.id);
    open = { id: host.notice(`Logging out of ${choice.name}…`), choice, confirmed: true };
    try {
      host.runCommand("logout", choice.providerId);
    } catch {
      host.remove(open.id);
      open = undefined;
      host.notice("Could not start the command. Try again when idle.", "warn");
    }
    return true;
  }

  const logout: CommandAction = async (ctx, arg) => {
    if (!open || !("choice" in open) || !open.confirmed || open.choice.providerId !== arg || !host.exists(open.id)) {
      return;
    }
    const { id, choice } = open;
    open = undefined;
    const runtime = ctx.modelRegistry.modelRuntime;
    try {
      const credentials: readonly Stored[] = await runtime.listCredentials(timeout());
      if (!credentials.some(({ providerId, type }) => providerId === arg && type === choice.type)) {
        host.notice("Saved sign-ins changed. Run /logout again.", "warn");
        return;
      }
      const { revocation, notices } = await runtime.logoutProvider(arg, timeout());
      const messages = [
        choice.type === "oauth"
          ? `Logged out of ${choice.name}.`
          : `Removed the stored API key for ${choice.name}. Environment variables and models.json are unchanged.`,
      ];
      const unconfirmed = revocation?.status === "remote_revocation_unconfirmed";
      if (unconfirmed) messages.push("Remote revocation unconfirmed. Disconnect the app in ChatGPT Settings.");
      if (revocation?.status === "revoked") messages.push("Remote access revoked.");
      // Provider notices and thrown errors may contain account data.
      if (notices.length) messages.push("Some Claude CLI accounts may still be signed in.");
      host.notice(messages.join(" "), unconfirmed || notices.length ? "warn" : "muted");
    } catch (error) {
      const syncError = host.pi.engine?.CredentialSynchronizationError;
      host.notice(
        syncError && error instanceof syncError
          ? `Credentials removed for ${choice.name}, but local model synchronization failed.`
          : `Logout failed for ${choice.name}.`,
        "warn",
      );
    } finally {
      host.remove(id);
    }
  };

  return {
    redirects: new Map([["/logout", () => void showLogout()]]),
    actions: new Map([["logout", logout]]),
    event,
  };
}
