/**
 * The `pid` of the reply with `id` in hc connect's output (one JSON-RPC reply per line); undefined when it has none.
 * A line that is not JSON (hc's own words on a failed connect) is no reply and is passed over.
 */
export function replyPid(output: string, id: number): number | undefined {
  for (const line of output.split("\n")) {
    if (line.trim() === "") continue;
    let reply: unknown;
    try {
      reply = JSON.parse(line);
    } catch {
      continue;
    }
    if (Reflect.get(Object(reply), "id") !== id) continue;
    const pid: unknown = Reflect.get(Object(Reflect.get(Object(reply), "result")), "pid");
    return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
  }
  return undefined;
}
