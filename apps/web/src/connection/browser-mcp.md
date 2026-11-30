# Browser MCP client

Settings > Device > MCP lists the terminals of the host this browser is paired with, over that host's MCP stream, then disconnects. The browser is a consumer of a client operation, not a separate terminal service. Pairing, host identity, the MCP switch, and revocation remain the host's responsibility: a host with MCP off, or one that revoked this browser, refuses the call.

The action exposes only terminal listing: one observable read that does not modify the user's machine. This is a UI omission, not a limit on SDK capabilities, a new security scope, or permission to add browser-only protocol behavior.

For an OmO integration, the typed SDK operation must exist before the UI, CLI, or agent tool exposes it. A missing operation belongs in the SDK; do not fill the gap with a CLI subprocess, a second device resolver, or raw transport in an adapter. Track any new OmO surface and its parity coverage in [omo#14943](https://github.com/code-yeongyu/oh-my-openagent/issues/14943).
