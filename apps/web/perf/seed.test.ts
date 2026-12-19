import { describe, expect, test } from "bun:test";
import { FRAME_BYTES } from "../src/terminal/output-pacer.ts";
import { INITIAL_STREAM_CHUNKS, streamChunkMarker, streamingAgentProgram } from "./seed.ts";

describe("streamingAgentProgram", () => {
  test("writes a fixed working backlog under one OutputPacer frame and emits one chunk per triggered line (#4012)", async () => {
    const program = streamingAgentProgram();
    expect(program).not.toMatch(/\bsleep\b/);

    const backlogOnly = Bun.spawn(["sh", "-c", program], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    await backlogOnly.stdin.end();
    const [backlogCode, backlogOut] = await Promise.all([backlogOnly.exited, new Response(backlogOnly.stdout).text()]);
    expect(backlogCode).toBe(0);
    expect(backlogOut.startsWith("\u001b]7501;state=working\u001b\\")).toBe(true);
    expect(Buffer.byteLength(backlogOut, "utf8")).toBeLessThan(FRAME_BYTES);
    const backlogLines = backlogOut.trimEnd().split("\n");
    expect(backlogLines).toHaveLength(INITIAL_STREAM_CHUNKS * 10);

    const streamed = Bun.spawn(["sh", "-c", program], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    await streamed.stdin.write("chunk-1\nchunk-2\n");
    await streamed.stdin.end();
    const [streamedCode, streamedOut] = await Promise.all([streamed.exited, new Response(streamed.stdout).text()]);
    expect(streamedCode).toBe(0);
    const streamedLines = streamedOut.trimEnd().split("\n");
    expect(streamedLines).toHaveLength((INITIAL_STREAM_CHUNKS + 2) * 10 + 2);
    expect(streamedLines).toContain(streamChunkMarker("chunk-1"));
    expect(streamedLines).toContain(streamChunkMarker("chunk-2"));
  });
});
