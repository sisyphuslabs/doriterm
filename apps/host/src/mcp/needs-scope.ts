import { type Scope, SCOPES } from "../state/scopes.ts";

/** Which scopes a refused call needs, and how the owner gives them: by pairing again. */
export function needsScope(missing: readonly Scope[], held: readonly Scope[]): string {
  const wanted = SCOPES.filter((each) => each !== "read" && (missing.includes(each) || held.includes(each)));
  return (
    `This needs the ${missing.join(" and ")} scope${missing.length > 1 ? "s" : ""}, and this session holds only ${held.join(", ")}. To give ${missing.length > 1 ? "them" : "it"}, the owner runs ` +
    `"doriface-host pair --mcp ${wanted.join(",")}" on this machine, and then "doriface-host connect --mcp <link>" with ` +
    "the link it prints on the assistant's computer."
  );
}
