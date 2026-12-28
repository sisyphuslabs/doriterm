import {
  MESH_STATUS_DOC,
  type MeshStatus,
  PAIRED_DEVICES_DOC,
  type PairedDevicesDoc,
  parseMeshStatus,
  parsePairedDevicesDoc,
} from "@doriface/protocol";
import { boundBy, type MeshCalls, type ReadBound, REMOTE_READ_MS } from "../mesh/mesh-reader.ts";

/** The pairings one computer tells of. */
export interface ToldPairings {
  /** The computer as machine.list names it; null for the one this app is connected to. */
  readonly machine: string | null;
  readonly doc: PairedDevicesDoc;
}

export interface Told {
  readonly mesh: MeshStatus | undefined;
  readonly pairings: readonly ToldPairings[];
}

/**
 * What the owner has to see about new pairings: this computer's, and those of every other member of its mesh this app
 * reaches now. A device or an assistant pairs with one computer and stands in no signed record, so each computer's own
 * document is read. A machine that is no member of this mesh may be another owner's and is left out.
 */
export async function toldPairings(
  { doc, machines }: Pick<MeshCalls, "doc" | "machines">,
  bound: ReadBound = boundBy(REMOTE_READ_MS),
): Promise<Told> {
  const [status, own] = await Promise.all([doc(MESH_STATUS_DOC), doc(PAIRED_DEVICES_DOC)]);
  const mesh = parseMeshStatus(status.value);
  const here = parsePairedDevicesDoc(own.value);
  const members = new Set(mesh?.members.map(({ hostId }) => hostId));
  const others = mesh === undefined ? [] : await machines().catch(() => []);
  const told = await Promise.all(
    others.map(async ({ name }): Promise<ToldPairings | undefined> => {
      const answer = await bound(doc(PAIRED_DEVICES_DOC, name)).catch(() => undefined);
      const read = parsePairedDevicesDoc(answer?.value);
      return read !== undefined && read.self !== mesh?.self && members.has(read.self)
        ? { machine: name, doc: read }
        : undefined;
    }),
  );
  return {
    mesh,
    pairings: [
      ...(here === undefined ? [] : [{ machine: null, doc: here }]),
      ...told.filter((each) => each !== undefined),
    ],
  };
}
