import { describe, expect, test } from "bun:test";
import { encodeResumeRequest, type RecordCounters } from "./resume.ts";
import { CodedCloseError, type MemoryEnd, memoryLinkPair } from "./testing/memory-link.ts";
import { established, flush } from "./testing/secure-link-fixture.ts";

function drop(clientEnd: MemoryEnd, hostEnd: MemoryEnd): void {
  clientEnd.end(new CodedCloseError(1006, "dropped"));
  hostEnd.end(new CodedCloseError(1006, "dropped"));
}

async function resumable() {
  const session = await established();
  session.client.allowResume();
  session.server.allowResume();
  return session;
}

/** Resumes the dropped session over a fresh link pair; returns the new ends and the request the client sent. */
async function resumeOnce(session: Awaited<ReturnType<typeof resumable>>, clientEnd: MemoryEnd, hostEnd: MemoryEnd) {
  drop(clientEnd, hostEnd);
  await flush();
  const [newClientEnd, newHostEnd] = memoryLinkPair();
  const served = new Promise<boolean>((resolve) => {
    const unsubscribe = newHostEnd.onData((first) => {
      unsubscribe();
      resolve(session.server.accept(newHostEnd, first));
    });
  });
  await session.client.resume(newClientEnd);
  expect(await served).toBe(true);
  const request = newClientEnd.sent[0];
  if (request === undefined) throw new Error("the client sent no resume request");
  return { newClientEnd, newHostEnd, request };
}

describe("a resume request", () => {
  test("is accepted at most once: the same bytes again are refused and the current link stays bound", async () => {
    const session = await resumable();
    const { newClientEnd, newHostEnd, request } = await resumeOnce(session, session.clientEnd, session.hostEnd);
    const [, replayEnd] = memoryLinkPair();
    expect(session.server.accept(replayEnd, request)).toBe(false);
    expect(session.server.link).toBe(newHostEnd);
    expect(newHostEnd.closeCode).toBeUndefined();
    expect(newClientEnd.closeCode).toBeUndefined();
    expect(replayEnd.sent.length).toBe(0);
  });

  test("refused for its position, an authentic request still uses up its generation", async () => {
    const { server, clientEnd, hostEnd } = await resumable();
    drop(clientEnd, hostEnd);
    await flush();
    const joinable: RecordCounters = { sent: server.counters.received, received: server.counters.sent };
    const request = (generation: number, position: RecordCounters): Uint8Array =>
      encodeResumeRequest(server.resumeKeys, { generation, ...position });
    const [, ahead] = memoryLinkPair();
    expect(server.accept(ahead, request(1, { ...joinable, received: joinable.received + 5 }))).toBe(false);
    const [, sameGeneration] = memoryLinkPair();
    expect(server.accept(sameGeneration, request(1, joinable))).toBe(false);
    expect(sameGeneration.sent.length).toBe(0);
    expect(server.detached).toBe(true);
    const [, next] = memoryLinkPair();
    expect(server.accept(next, request(2, joinable))).toBe(true);
  });

  test("a later resume of the same session still succeeds, under a higher generation", async () => {
    const session = await resumable();
    const first = await resumeOnce(session, session.clientEnd, session.hostEnd);
    const second = await resumeOnce(session, first.newClientEnd, first.newHostEnd);
    expect(second.request).not.toEqual(first.request);
    expect(session.server.link).toBe(second.newHostEnd);
  });
});
