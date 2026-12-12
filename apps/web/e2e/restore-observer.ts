import { base64urlEncode, generateHostIdentity } from "@doriface/crypto";
import { hashOf, signCard, signRecord, type Signed } from "@doriface/mesh";
import { cardBodyFor } from "@doriface/mesh/join";
import type { browserMeshFixture } from "./browser-mesh-fixture.ts";

/** A second client member ("observer") admitted by the fixture's holder after the restored browser joined. */
export function admitObserver(old: ReturnType<typeof browserMeshFixture>) {
  const observer = generateHostIdentity();
  const { meshId: mesh, records } = old.membership;
  const parent = records.at(-1);
  if (parent === undefined) throw new Error("missing fixture join");
  const by = base64urlEncode(old.holder.sign.publicKey);
  const card = signCard(
    cardBodyFor(
      { ...observer, noisePub: observer.noise.publicKey },
      { name: "observer", hcId: "", devicePub: base64urlEncode(observer.noise.publicKey) },
      { mesh, inviter: by, kind: "client" },
    ),
    observer.sign.secretKey,
  );
  const join: Signed = signRecord(
    { v: 2, mesh, type: "admit", by, n: records.length + 1, prev: [hashOf(parent)], subject: { card } },
    old.holder.sign.secretKey,
  );
  return { observer, join, records: [...records, join] };
}
