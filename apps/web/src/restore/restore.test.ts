import { expect, test } from "bun:test";

const holder = (n: number) => ({ hostId: String.fromCharCode(97 + n).repeat(26), hostKey: "k".repeat(43) });

test("a holder that answers invite hands the readmit to the next responding holder before the restore falls back", async () => {
  const { readmitAcross } = await import("./restore.ts");
  const [first, second, third] = [holder(0), holder(1), holder(2)];
  const asked: string[] = [];
  const replies = new Map([
    [first.hostId, { t: "invite" }],
    [second.hostId, { t: "waiting" }],
    [third.hostId, { t: "admitted" }],
  ]);
  const ask = async (at: typeof first) => {
    asked.push(at.hostId);
    return replies.get(at.hostId);
  };
  // The second holder can approve: it is asked, and later polls start from it.
  const waiting = await readmitAcross([first, second, third], ask);
  expect(waiting).toEqual({ holder: second, json: { t: "waiting" }, holders: [second, third] });
  expect(asked).toEqual([first.hostId, second.hostId]);
  // Only when every responding holder answers invite does the restore fall back to an invite.
  asked.length = 0;
  replies.set(second.hostId, { t: "invite" });
  replies.set(third.hostId, { t: "invite" });
  expect(await readmitAcross([first, second, third], ask)).toEqual({
    holder: third,
    json: { t: "invite" },
    holders: [third],
  });
  expect(asked).toEqual([first.hostId, second.hostId, third.hostId]);
  // Any other answer ends the walk at that holder: a denial is the approver's decision, not one holder's view.
  asked.length = 0;
  replies.set(first.hostId, { t: "denied" });
  expect(await readmitAcross([first, second], ask)).toEqual({
    holder: first,
    json: { t: "denied" },
    holders: [first, second],
  });
  expect(asked).toEqual([first.hostId]);
});
