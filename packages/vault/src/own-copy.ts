import type { VaultContext } from "./context.ts";
import { mergeVaults, type VaultDoc } from "./doc.ts";
import { chooseTier, currentTier, memberWraps, unlockTier } from "./resolve.ts";
import { entryMark, named, openAll, withEntry } from "./vault.ts";

/** The generation this device's own copy was kept under: the copy never came from a machine that could roll it back. */
const ownTier = (own: VaultDoc, ctx: VaultContext) => chooseTier(own, ctx, () => true).tier;

/**
 * What a round starts from: the machines' merged copies, with this device's own copy (ciphertext, as a machine holds it)
 * merged in unless the machines are on another generation that is as high or higher. Machines that lost the vault get it
 * back, instead of a new first generation; machines that moved on are never handed a superseded generation, whose key a
 * removed device may hold, and never lose a tie to it.
 */
export function withOwnCopy(machines: VaultDoc, own: VaultDoc, ctx: VaultContext): VaultDoc {
  const [theirs, mine] = [currentTier(machines, ctx).tier, ownTier(own, ctx)];
  const movedOn = theirs !== undefined && mine !== undefined && theirs.id !== mine.id && theirs.gen >= mine.gen;
  return movedOn ? machines : mergeVaults(own, machines, ctx.mesh);
}

/**
 * The entries of this device's own copy that a generation started without them lacks, or holds an earlier version of,
 * sealed again under the current one. An entry the current generation carried over keeps its id and is left alone. Marked
 * for replacement when a device that is no longer a member could open the copy, as a rotation marks what it carries.
 */
export async function keepOwnEntries(doc: VaultDoc, own: VaultDoc, ctx: VaultContext): Promise<VaultDoc> {
  const [tier, mine] = [currentTier(doc, ctx).tier, ownTier(own, ctx)];
  if (tier === undefined || mine === undefined || tier.id === mine.id) return doc;
  const [handle, ownHandle] = [await unlockTier(doc, ctx, tier), await unlockTier(own, ctx, mine)];
  if (handle === undefined || ownHandle === undefined) return doc;
  const [held, kept] = [await openAll(doc, tier, handle), await openAll(own, mine, ownHandle)];
  const holders = [...memberWraps(own, ctx, mine.id).keys(), ...ctx.memory.holders(mine.id)];
  const exposed = holders.some((holder) => !ctx.members.has(holder));
  let next = doc;
  for (const name of new Set(kept.map((item) => item.payload.name))) {
    const ours = named(kept, name).winner;
    const current = named(held, name).winner;
    if (ours === undefined || current?.envelope.id === ours.envelope.id) continue;
    if (current !== undefined && current.payload.rotated >= ours.payload.rotated) continue;
    const { id } = (current ?? ours).envelope;
    const rev = Math.max(ours.envelope.rev, current?.envelope.rev ?? 0) + 1;
    const flagged = exposed && Object.values(ours.payload.fields).some((field) => field.type === "secret");
    const payload = {
      ...ours.payload,
      created: (current ?? ours).payload.created,
      ...(flagged ? { needsRotation: true } : {}),
    };
    // oxlint-disable-next-line no-await-in-loop -- each entry is folded into the document in turn
    next = withEntry(next, tier.id, await handle.seal({ id, rev, at: ctx.now(), payload }));
    ctx.ledger.accept(entryMark(id), rev);
  }
  return next;
}

/** Whether this device opens the current generation: only then does the document replace its own copy. */
export async function opensVault(doc: VaultDoc, ctx: VaultContext): Promise<boolean> {
  const { tier } = currentTier(doc, ctx);
  return tier !== undefined && (await unlockTier(doc, ctx, tier)) !== undefined;
}
