/**
 * Which step of drawing keeps an ordinary Safari's page from running for seconds (#5362)? Each step stands in a page of its
 * own on this machine: no relay, no Doriterm. A blocked page answers nobody, so each step says itself how long it took.
 */
import { mkdirSync } from "node:fs";
import { PersonDriver } from "./person-driver.ts";
import { askFromOutside, timersOf, watchTimers } from "./stillness.ts";
import { WebDriverPage } from "./webdriver-page.ts";

const DRAW = `
  const vertex = "#version 300 es\\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.0-1.0,0,1);}";
  const fragment = "#version 300 es\\nprecision highp float;out vec4 c;void main(){c=vec4(0.2,0.4,0.6,1);}";
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program); mark("linked"); gl.getProgramParameter(program, gl.LINK_STATUS); mark("link asked");
  gl.useProgram(program);
  for (let i = 0; i < 60; i += 1) { gl.drawArrays(gl.TRIANGLES, 0, 3); await frame(); }
  mark("60 frames"); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); mark("read back");`;
const CANVAS = `const canvas = document.body.appendChild(document.createElement("canvas")); canvas.width = 1200; canvas.height = 700;`;

const STEPS: Readonly<Record<string, string>> = {
  nothing: "for (let i = 0; i < 60; i += 1) await frame(); mark('60 frames');",
  "2d text": `${CANVAS} const pen = canvas.getContext("2d"); mark("context"); pen.font = "15px Menlo"; pen.measureText("M"); mark("measured");
    for (let i = 0; i < 60; i += 1) { pen.fillText("row " + i, 10, 20 + i * 11); await frame(); } mark("60 frames");
    pen.getImageData(0, 0, 100, 100); mark("read back");`,
  "webgl2 asked for, off screen": `const gl = new OffscreenCanvas(1, 1).getContext("webgl2", { failIfMajorPerformanceCaveat: true }); mark("context " + (gl !== null));
    if (gl !== null) { const info = gl.getExtension("WEBGL_debug_renderer_info"); mark("name " + (info === null ? "none" : gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
    gl.getExtension("WEBGL_lose_context")?.loseContext(); mark("lost"); }`,
  "webgl2 drawn": `${CANVAS} const gl = canvas.getContext("webgl2"); mark("context " + (gl !== null)); if (gl !== null) { ${DRAW} }`,
  "webgl2 drawn, page of rows beside it": `for (let i = 0; i < 400; i += 1) document.body.appendChild(document.createElement("div")).textContent = "row " + i;
    ${CANVAS} const gl = canvas.getContext("webgl2"); mark("context " + (gl !== null)); if (gl !== null) { ${DRAW} }`,
};
const names = Object.keys(STEPS);

const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const step = STEPS[names[Number(new URL(request.url).pathname.slice(1))] ?? ""];
    if (step === undefined) return new Response("", { status: 404 });
    return new Response(
      `<!doctype html><title>waits</title><body><script type="module">
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      const marks = []; let last = 0; const mark = (what) => { const now = performance.now(); marks.push(what + " +" + Math.round(now - last)); last = now; };
      while (document.title !== "go") await new Promise((done) => setTimeout(done, 20));
      last = performance.now();
      try { ${step} } catch (error) { mark("failed " + error); }
      globalThis.said = marks.join(", ") + " ms"; document.title = "done";
      </script>`,
      { headers: { "content-type": "text/html" } },
    );
  },
});

mkdirSync("shots", { recursive: true });
const person = new PersonDriver();
console.log(JSON.stringify(await person.start()));
const page = new WebDriverPage(person);
for (const round of [1, 2])
  for (const [at, name] of names.entries()) {
    /* oxlint-disable no-await-in-loop -- one step after the other: they share one window */
    await page.goto(`http://127.0.0.1:${site.port}/${at}`);
    await watchTimers(page.asPage);
    const answers = askFromOutside(page.asPage);
    await page.evaluate(() => void (document.title = "go"));
    const until = Date.now() + 70_000;
    let done = false;
    while (!done && Date.now() < until) {
      done = (await page.evaluate(() => document.title).catch(() => "")) === "done";
      if (!done) await Bun.sleep(200);
    }
    const said = done ? await page.evaluate(() => String(Reflect.get(globalThis, "said"))) : "NOT DONE in 70 s";
    console.log(`GRAPHICS round ${round} | ${name} | ${said}`);
    console.log(`    ${await timersOf(page.asPage)}`);
    console.log(`    ${await answers()}`);
    /* oxlint-enable no-await-in-loop */
  }
await page.screenshot({ path: "shots/graphics.png" });
await person.do("DELETE", "");
await site.stop(true);
process.exit(0);
