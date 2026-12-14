import { describe, expect, test } from "bun:test";
import { redactor } from "../src/redact.ts";

const SECRET = "TOPSECRETTOPSECRETTOPSECRETTOPSECRET";
const LINK = `doriface://pair#h=hostidhostidhostid&k=PUBLICKEYPUBLICKEY&p=${SECRET}&r=wss%3A%2F%2Frelay.example.dev&m=1`;

describe("masking a join link in a message", () => {
  test("the link, its fragment and its pairing secret are masked in the forms a message echoes", () => {
    const redact = redactor(LINK);

    expect(redact(`got ${LINK}`)).toBe("got <link>");
    expect(redact(`got ${JSON.stringify(LINK)}`)).toBe('got "<link>"');
    expect(redact(`bad secret ${SECRET} in ${encodeURIComponent(LINK)}`)).toBe(
      "bad secret <link> in <link>",
    );
  });

  test("what is public in the link stays readable: the relay and this host's id", () => {
    const said = redactor(LINK)(
      "relay wss://relay.example.dev unreachable; host hostidhostidhostid refused",
    );

    expect(said).toBe("relay wss://relay.example.dev unreachable; host hostidhostidhostid refused");
  });

  test("a link read with quotes or spaces around it still has its secret masked", () => {
    const secretLast = `doriface://pair#h=hostidhostidhostid&p=${SECRET}`;

    expect(redactor(` '${secretLast}' `)(`bad key ${SECRET}`)).toBe("bad key <link>");
  });
});
