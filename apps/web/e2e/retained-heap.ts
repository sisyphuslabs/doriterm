import type { CDPSession } from "@playwright/test";

interface SnapshotJson {
  readonly snapshot: {
    readonly meta: { readonly node_fields: string[]; readonly node_types: [string[], ...unknown[]] };
  };
  readonly nodes: number[];
}

/**
 * The bytes the page's objects hold after a full collection, from a heap snapshot: every node's self size except V8's
 * compiled code. Code grows as hot functions are optimized, whether or not anything is kept, so with it in a count the
 * budget would measure the JIT warming up rather than what a navigation left behind.
 */
export async function retainedHeap(cdp: CDPSession): Promise<number> {
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  const chunks: string[] = [];
  const onChunk = ({ chunk }: { chunk: string }): void => void chunks.push(chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  try {
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  } finally {
    cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  }
  const { snapshot, nodes }: SnapshotJson = JSON.parse(chunks.join(""));
  const fields = snapshot.meta.node_fields;
  const types = snapshot.meta.node_types[0];
  const width = fields.length;
  const typeAt = fields.indexOf("type");
  const sizeAt = fields.indexOf("self_size");
  let bytes = 0;
  for (let node = 0; node < nodes.length; node += width)
    if (types[nodes[node + typeAt] ?? 0] !== "code") bytes += nodes[node + sizeAt] ?? 0;
  return bytes;
}
