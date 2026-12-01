import { describe, expect, spyOn, test } from "bun:test";
import { generateKeyPair } from "./generate-key-pair.ts";

const refused = (name: string): DOMException => new DOMException("The operation failed", name);

describe("generateKeyPair", () => {
  test("a key the engine refuses with OperationError is generated again (#3163)", async () => {
    const generate = spyOn(crypto.subtle, "generateKey")
      .mockRejectedValueOnce(refused("OperationError"))
      .mockRejectedValueOnce(refused("OperationError"));
    try {
      const pair = await generateKeyPair(crypto.subtle, { name: "Ed25519" }, ["sign", "verify"]);
      expect(generate).toHaveBeenCalledTimes(3);
      expect(pair.privateKey.extractable).toBe(false);
      expect(pair.privateKey.algorithm.name).toBe("Ed25519");
    } finally {
      generate.mockRestore();
    }
  });

  test("an OperationError on every attempt stands after three", async () => {
    const generate = spyOn(crypto.subtle, "generateKey").mockRejectedValue(refused("OperationError"));
    try {
      await expect(generateKeyPair(crypto.subtle, { name: "X25519" }, ["deriveBits"])).rejects.toThrow(
        "The operation failed",
      );
      expect(generate).toHaveBeenCalledTimes(3);
    } finally {
      generate.mockRestore();
    }
  });

  test("an engine without the algorithm answers at once", async () => {
    const generate = spyOn(crypto.subtle, "generateKey").mockRejectedValue(refused("NotSupportedError"));
    try {
      await expect(generateKeyPair(crypto.subtle, { name: "X25519" }, ["deriveBits"])).rejects.toMatchObject({
        name: "NotSupportedError",
      });
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      generate.mockRestore();
    }
  });
});
