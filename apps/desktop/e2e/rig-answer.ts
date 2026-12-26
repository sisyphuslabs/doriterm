// A rig sends its startup fields as one JSON line. Reject incomplete replies here, before an empty
// wrapper or relay reaches the launch environment. The reply itself can contain local paths.
function fields(line: string) {
  const reply: unknown = JSON.parse(line);
  if (typeof reply !== "object" || reply === null || Array.isArray(reply)) throw new Error("Expected a rig reply");
  return (key: string): string => {
    const value: unknown = Reflect.get(reply, key);
    if (typeof value !== "string" || value.trim() === "") throw new Error(`Missing or invalid rig field ${key}`);
    return value;
  };
}

export function hostAnswer(line: string) {
  const read = fields(line);
  return { relay: read("relay"), hostCli: read("hostCli"), wrapper: read("wrapper"), records: read("records") };
}

export function pairAnswer(line: string) {
  const read = fields(line);
  return {
    relay: read("relay"),
    hostCli: read("hostCli"),
    bridge: read("bridge"),
    lookup: read("lookup"),
    webUrl: read("webUrl"),
  };
}
