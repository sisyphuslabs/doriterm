/** Reject malformed hc run --bg replies before a test waits for a terminal that cannot exist. */
export function runAddress(output: string): string {
  const reply: unknown = JSON.parse(output);
  if (
    typeof reply !== "object" ||
    reply === null ||
    !("address" in reply) ||
    typeof reply.address !== "string" ||
    reply.address.trim() === ""
  ) {
    throw new Error("hc run --bg returned no terminal address");
  }
  return reply.address;
}
