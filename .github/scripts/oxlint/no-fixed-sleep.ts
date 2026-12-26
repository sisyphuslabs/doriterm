// Ported from interfere-inc/landmines 0.1.0 (MIT, Copyright (c) 2026 Interfere, Inc.),
// packages/landmines/src/rules/no-fixed-sleep.ts. Fake timers are scoped to their test or hook. The upstream per-file
// allowlist option is dropped because this repo pins per-file counts in the lint ratchet.
export type Node = {
  readonly type: string;
  readonly parent?: Node;
  readonly [key: string]: unknown;
};

type RuleContext = {
  readonly report: (problem: { readonly node: Node; readonly messageId: string }) => void;
};

const testCallees = new Set(["test", "it", "beforeEach", "afterEach", "beforeAll", "afterAll"]);
const timerModules = new Set(["node:timers/promises", "timers/promises"]);

const isMember = (node: Node | undefined, object: string, property: string): boolean =>
  node?.type === "MemberExpression" &&
  child(node, "object")?.type === "Identifier" &&
  child(node, "object")?.["name"] === object &&
  child(node, "property")?.type === "Identifier" &&
  node["computed"] !== true &&
  child(node, "property")?.["name"] === property;

const isSetTimeout = (node: Node | undefined): boolean =>
  (node?.type === "Identifier" && node["name"] === "setTimeout") ||
  isMember(node, "globalThis", "setTimeout") ||
  isMember(node, "window", "setTimeout");

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof Reflect.get(value, "type") === "string";

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const child = (node: Node, key: string): Node | undefined => {
  const value = node[key];
  return isNode(value) ? value : undefined;
};

const calleeRoot = (node: Node | undefined): string | undefined => {
  if (!node) return undefined;
  if (node.type === "CallExpression") return calleeRoot(child(node, "callee"));
  if (node.type === "MemberExpression") return calleeRoot(child(node, "object"));
  if (node.type === "TaggedTemplateExpression") return calleeRoot(child(node, "tag"));
  return node.type === "Identifier" && typeof node["name"] === "string" ? node["name"] : undefined;
};

const testBody = (node: Node): Node | undefined => {
  let current = child(node, "parent");

  while (
    current !== undefined &&
    current.type !== "ArrowFunctionExpression" &&
    current.type !== "FunctionExpression" &&
    current.type !== "FunctionDeclaration"
  ) {
    current = child(current, "parent");
  }

  const call = current === undefined ? undefined : child(current, "parent");

  return call?.type === "CallExpression" && testCallees.has(calleeRoot(child(call, "callee")) ?? "")
    ? current
    : undefined;
};

const scheduled = (body: Node | undefined): Node | null => {
  if (body?.type !== "BlockStatement") return body ?? null;

  const statements = list(body["body"]);
  const [statement, ...rest] = statements;

  return isNode(statement) && statement.type === "ExpressionStatement" && rest.length === 0
    ? (child(statement, "expression") ?? null)
    : null;
};

const resolvesAfterTimeout = (node: Node): boolean => {
  const [executor] = list(node["arguments"]);

  if (!isNode(executor) || (executor.type !== "ArrowFunctionExpression" && executor.type !== "FunctionExpression")) {
    return false;
  }

  const [resolve] = list(executor["params"]);

  if (!isNode(resolve) || resolve.type !== "Identifier") return false;

  const call = scheduled(child(executor, "body"));

  if (call?.type !== "CallExpression" || !isSetTimeout(child(call, "callee"))) return false;

  const [handler] = list(call["arguments"]);

  if (isNode(handler) && handler.type === "Identifier") {
    return handler["name"] === resolve["name"];
  }

  if (!isNode(handler) || handler.type !== "ArrowFunctionExpression") return false;
  const body = child(handler, "body");
  const callee = body?.type === "CallExpression" ? child(body, "callee") : undefined;
  return callee?.type === "Identifier" && callee["name"] === resolve["name"];
};

const noFixedSleep = {
  meta: {
    type: "problem" as const,
    docs: {
      description: "Disallow awaiting a fixed real-time sleep in a test or hook body (landmines no-fixed-sleep).",
    },
    messages: {
      sleep:
        "Replace this fixed sleep with a signal: await the operation itself or a promise its handler resolves. To move time, use fake timers and advance them. A sleep guesses how long real work takes and fails under CPU load.",
    },
  },
  create: (context: RuleContext) => {
    const timers = new Set<string>();
    const fakeTimers = new WeakSet<Node>();

    const isSleep = (node: Node | undefined): boolean => {
      if (!node) return false;
      if (node.type === "NewExpression") {
        return (
          child(node, "callee")?.type === "Identifier" &&
          child(node, "callee")?.["name"] === "Promise" &&
          resolvesAfterTimeout(node)
        );
      }

      if (node.type !== "CallExpression") return false;

      const callee = child(node, "callee");
      return (
        (callee?.type === "Identifier" && typeof callee["name"] === "string" && timers.has(callee["name"])) ||
        isMember(callee, "scheduler", "wait") ||
        isMember(callee, "Bun", "sleep")
      );
    };

    return {
      ImportDeclaration: (node: Node) => {
        const source = child(node, "source");
        if (source === undefined || !timerModules.has(String(source["value"]))) return;

        const specifiers = list(node["specifiers"]);
        for (const specifier of specifiers) {
          if (
            isNode(specifier) &&
            specifier.type === "ImportSpecifier" &&
            child(specifier, "imported")?.type === "Identifier" &&
            child(specifier, "imported")?.["name"] === "setTimeout"
          ) {
            timers.add(String(child(specifier, "local")?.["name"]));
          }
        }
      },
      CallExpression: (node: Node) => {
        const callee = child(node, "callee");
        const fake = isMember(callee, "vi", "useFakeTimers");
        if (!fake && !isMember(callee, "vi", "useRealTimers")) return;
        const body = testBody(node);
        if (body === undefined) return;
        if (fake) fakeTimers.add(body);
        else fakeTimers.delete(body);
      },
      AwaitExpression: (node: Node) => {
        if (!isSleep(child(node, "argument"))) return;
        const body = testBody(node);
        if (body !== undefined && !fakeTimers.has(body)) {
          context.report({ node, messageId: "sleep" });
        }
      },
    };
  },
};

export default noFixedSleep;
