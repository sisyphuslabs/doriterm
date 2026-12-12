import { expect, test } from "bun:test";
import { browserMcpOffered } from "./browser-mcp-section.tsx";

test("a browser paired with a host is offered the MCP list, on the production site as anywhere", () => {
  expect(browserMcpOffered({ joinedBrowser: false, desktop: false })).toBe(true);
  expect(browserMcpOffered({ joinedBrowser: false, desktop: true })).toBe(false);
  expect(browserMcpOffered({ joinedBrowser: true, desktop: false })).toBe(false);
});
