import { createServer } from "node:http";

// Temporary, never merged (#707): hands page scripts to the app, which fetches them, runs them and posts the answer.
const waiting = [];
const asked = new Map();
let idle = null;
let ids = 0;
const hand = () => {
  if (idle === null || waiting.length === 0) return;
  idle.end(JSON.stringify(waiting.shift()));
  idle = null;
};
export const server = createServer((request, response) => {
  response.setHeader("cache-control", "no-store");
  if (request.url === "/next") {
    idle?.end("{}");
    idle = response;
    setTimeout(() => {
      if (idle !== response) return;
      idle = null;
      response.end("{}");
    }, 20_000).unref();
    hand();
    return;
  }
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const { id, value, error } = JSON.parse(Buffer.concat(chunks).toString());
    asked.get(id)?.(value, error);
    response.end("{}");
  });
});
await new Promise((ready) => server.listen(7799, "127.0.0.1", ready));

/** Runs a function body in the page, with `arguments` as given. A page that reloads meanwhile answers nothing: 15 s. */
export const js = (body, ...args) =>
  new Promise((resolve, reject) => {
    const id = ++ids;
    const limit = setTimeout(() => asked.get(id)?.(undefined, "no answer from the page in 15 s"), 15_000);
    asked.set(id, (value, error) => {
      clearTimeout(limit);
      asked.delete(id);
      if (value === undefined) reject(new Error(`page: ${error ?? "no value"}`));
      else resolve(JSON.parse(value)[0]);
    });
    waiting.push({
      id,
      args,
      body: `const value = await (async function () { ${body}\n}).apply(null, qaArgs); return JSON.stringify([value ?? null]);`,
    });
    hand();
  });
