export const relayWebSocketUrl = (relay: string): string => {
  const url = new URL(relay);
  const scheme = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:";
  return `${scheme}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
};
