import { fromBase64 } from "typevault/core";
import type { VaultContext } from "./context.ts";
import type { VaultDoc } from "./doc.ts";
import { memberWraps, type ResolvedTier } from "./resolve.ts";

/**
 * Drops this device's own version 1 wraps of the current tier, only once it has opened a version 2 wrap of the same key
 * (#3404): while they stay, breaking X25519 alone still yields the tier key. Another holder's are left to that holder,
 * the only one that can tell whether its version 2 wrap opens.
 */
export async function retireClassicalWraps(doc: VaultDoc, ctx: VaultContext, tier: ResolvedTier): Promise<VaultDoc> {
  const self = ctx.self.signPub;
  const own = memberWraps(doc, ctx, tier.id).get(self) ?? [];
  if (own.every((item) => item.body.hybrid !== undefined)) return doc;
  const opened = await Promise.all(
    own.map(
      async ({ body, wrap }) =>
        body.hybrid !== undefined && (await ctx.key.unwrap(fromBase64(wrap), tier.gen, tier.publicKey)) !== undefined,
    ),
  );
  if (!opened.includes(true)) return doc;
  const classical = new Set(own.flatMap(({ body }) => (body.hybrid === undefined ? [body.by] : [])));
  const holders = doc.wraps[tier.id] ?? {};
  const kept = Object.fromEntries(Object.entries(holders[self] ?? {}).filter(([by]) => !classical.has(by)));
  return { ...doc, wraps: { ...doc.wraps, [tier.id]: { ...holders, [self]: kept } } };
}
