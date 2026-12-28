import type { MeshPendingJoin } from "@doriface/protocol";
import { shownName } from "./shown-name.ts";

const WAYS = { relay: "It came over the relay.", lan: "It came over the local network." } as const;

/**
 * What a waiting device or assistant calls itself. The name is free text of its own, so it stands on its own line and in
 * its own element, cut after two lines, apart from our own sentences.
 */
export function OwnName({ join }: { readonly join: Pick<MeshPendingJoin, "name" | "via"> }) {
  return (
    <div className="text-prose">
      <p>It calls itself:</p>
      <bdi
        data-own-name
        className="line-clamp-2 overflow-hidden border-l-2 border-border pl-2 font-mono break-all text-foreground"
      >
        {shownName(join.name)}
      </bdi>
      {join.via === undefined ? null : <p>{WAYS[join.via]}</p>}
    </div>
  );
}
