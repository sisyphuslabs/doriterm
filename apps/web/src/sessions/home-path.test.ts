import { expect, test } from "bun:test";
import { homePath } from "./home-path.ts";

test("a folder under a home root reads ~, anything else stays as it is", () => {
  expect(homePath("/home/dev/api")).toBe("~/api");
  expect(homePath("/Users/kim/infra")).toBe("~/infra");
  expect(homePath("/root")).toBe("~");
  expect(homePath("/homework/api")).toBe("/homework/api");
  expect(homePath("/srv/api")).toBe("/srv/api");
});
