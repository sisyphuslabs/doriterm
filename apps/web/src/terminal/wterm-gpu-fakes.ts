import { dirname } from "node:path";

/**
 * Stand-ins for the browser objects the installed (patched) @wterm/dom GPU path touches, so its renderer and its shared
 * WebGL context can run under bun test: DOM elements, a WebGL2 context that only records, and an OffscreenCanvas whose
 * context-loss events a test fires itself.
 */

/** The installed @wterm/dom's dist directory. */
export const wtermDist = dirname(Bun.resolveSync("@wterm/dom", import.meta.dir));

export function makeEl() {
  return {
    className: "",
    hidden: false,
    style: {} as Record<string, string>,
    dataset: {} as Record<string, string>,
    classList: {
      classes: new Set<string>(),
      add(c: string) {
        this.classes.add(c);
      },
      remove(c: string) {
        this.classes.delete(c);
      },
      toggle(c: string, on: boolean) {
        if (on) this.classes.add(c);
        else this.classes.delete(c);
        return on;
      },
      contains(c: string) {
        return this.classes.has(c);
      },
    },
    matches: () => true,
    setAttribute() {},
    addEventListener() {},
    appendChild() {},
    remove() {},
  };
}

/** Replaces globals for one test; the returned function puts back what was there (or removes what was not). */
export function swapGlobals(values: Readonly<Record<string, unknown>>): () => void {
  const scope = globalThis as Record<string, unknown>;
  const saved = Object.keys(values).map((key) => [key, scope[key]] as const);
  Object.assign(scope, values);
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) Reflect.deleteProperty(scope, key);
      else scope[key] = value;
    }
  };
}

const noop = () => {};
const object = () => ({});

/**
 * A WebGL2 context that accepts every call the GPU path makes; `lost` is what isContextLost() reports. Texture uploads
 * are recorded in order: `pixelStorei(UNPACK_SKIP_ROWS)` as `skip:<rows>`, `texSubImage2D` as `upload:<y>+<height>`.
 */
export function makeFakeGl() {
  const constants = [
    "VERTEX_SHADER",
    "FRAGMENT_SHADER",
    "COMPILE_STATUS",
    "LINK_STATUS",
    "ARRAY_BUFFER",
    "STATIC_DRAW",
    "DYNAMIC_DRAW",
    "FLOAT",
    "UNSIGNED_INT",
    "TEXTURE_2D",
    "TEXTURE0",
    "RGBA",
    "UNSIGNED_BYTE",
    "TEXTURE_MIN_FILTER",
    "TEXTURE_MAG_FILTER",
    "LINEAR",
    "NEAREST",
    "TEXTURE_WRAP_S",
    "TEXTURE_WRAP_T",
    "CLAMP_TO_EDGE",
    "SCISSOR_TEST",
    "BLEND",
    "SRC_ALPHA",
    "ONE_MINUS_SRC_ALPHA",
    "TRIANGLE_STRIP",
    "UNPACK_SKIP_ROWS",
  ];
  const unpackSkipRows = constants.indexOf("UNPACK_SKIP_ROWS") + 1;
  const gl = {
    ...Object.fromEntries(constants.map((name, i) => [name, i + 1])),
    lost: false,
    /** Textures made on this context: an atlas's texture lives on the context that made it. */
    textures: [] as object[],
    uploads: [] as string[],
    createShader: object,
    shaderSource: noop,
    compileShader: noop,
    getShaderParameter: () => true,
    createProgram: object,
    attachShader: noop,
    linkProgram: noop,
    getProgramParameter: () => true,
    deleteShader: noop,
    getUniformLocation: object,
    createBuffer: object,
    bindBuffer: noop,
    bufferData: noop,
    bufferSubData: noop,
    createVertexArray: object,
    bindVertexArray: noop,
    enableVertexAttribArray: noop,
    vertexAttribPointer: noop,
    vertexAttribIPointer: noop,
    vertexAttribDivisor: noop,
    createTexture() {
      const texture = {};
      this.textures.push(texture);
      return texture;
    },
    bindTexture: noop,
    deleteTexture: noop,
    texParameteri: noop,
    texImage2D: noop,
    texSubImage2D(_target: number, _level: number, _x: number, y: number, _width: number, height: number) {
      this.uploads.push(`upload:${String(y)}+${String(height)}`);
    },
    pixelStorei(pname: number, value: number) {
      if (pname === unpackSkipRows) this.uploads.push(`skip:${String(value)}`);
    },
    activeTexture: noop,
    viewport: noop,
    useProgram: noop,
    uniform1i: noop,
    uniform1f: noop,
    uniform2f: noop,
    uniform4f: noop,
    enable: noop,
    disable: noop,
    scissor: noop,
    blendFunc: noop,
    drawArraysInstanced: noop,
    deleteBuffer: noop,
    deleteVertexArray: noop,
    isContextLost() {
      return this.lost;
    },
  };
  return gl;
}

export type FakeGl = ReturnType<typeof makeFakeGl>;

/** An OffscreenCanvas class whose WebGL2 contexts are pushed onto `made`, each with the canvas that holds it. */
export function fakeOffscreenCanvas(made: { gl: FakeGl; fire(type: string): void }[]) {
  return class {
    width: number;
    height: number;
    readonly listeners = new Map<string, ((event: { preventDefault(): void }) => void)[]>();
    constructor(w: number, h: number) {
      this.width = w;
      this.height = h;
    }
    transferToImageBitmap() {
      return {};
    }
    addEventListener(type: string, listener: (event: { preventDefault(): void }) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }
    getContext(kind: string) {
      if (kind === "webgl2") {
        const gl = makeFakeGl();
        made.push({
          gl,
          fire: (type: string) => {
            for (const listener of this.listeners.get(type) ?? []) listener({ preventDefault() {} });
          },
        });
        return gl;
      }
      return {
        clearRect() {},
        drawImage() {},
        save() {},
        restore() {},
        beginPath() {},
        rect() {},
        clip() {},
        fillText() {},
        measureText: () => ({ width: 7 }),
      };
    }
  };
}
