import type { HcConnection } from "@doriface/client";
import { type RosterOptions, Roster } from "./roster.ts";

const rosters = new Map<string, Roster>();

/** The roster of the core a connection reaches, shared by every surface; a reconnect attaches to the same one. */
export function rosterFor(connection: HcConnection, options?: RosterOptions): Roster {
  const id = connection.hello.core.id;
  const known = rosters.get(id);
  if (known !== undefined) {
    known.attach(connection);
    return known;
  }
  const roster = new Roster(connection, options);
  rosters.set(id, roster);
  return roster;
}
