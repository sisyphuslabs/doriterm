// Two leaks the test gate does not look for (it would have to snapshot a host shared with other
// sessions), so lint refuses the forms a test would use: a process detached outside startGroup, and
// a path under /tmp, /private/tmp or /var/tmp. tests/support/scratch.ts is the one place allowed to
// do either (startGroup, socketDir), because it registers what it makes. Lint reads what is
// written. `detached` may be written in two ways only, the ones that cannot detach: as an object's
// key whose value is the literal false, and as the member a plain `=` sets to the literal false.
// Every other mention (a name, a key, a class member, a string) is refused, whatever is done with
// it. A path is judged by its literal. A path or a key built at run time is not seen.

const TMP_ROOTS = ["/tmp", "/private/tmp", "/var/tmp"];
const startsInTmp = (value) =>
  typeof value === "string" &&
  TMP_ROOTS.some((root) => value === root || value.startsWith(`${root}/`));
const DETACH_MESSAGE =
  "a detached process escapes the test gate: start it with startGroup from tests/support/scratch.ts";
const isFalse = (node) => node?.type === "Literal" && node.value === false;
const setsFalse = (node) => {
  const parent = node.parent;
  if (parent?.type === "Property" && parent.key === node) {
    return parent.parent?.type === "ObjectExpression" && isFalse(parent.value);
  }
  if (parent?.type !== "MemberExpression" || parent.property !== node) return false;
  const assignment = parent.parent;
  return (
    assignment?.type === "AssignmentExpression" &&
    assignment.operator === "=" &&
    assignment.left === parent &&
    isFalse(assignment.right)
  );
};

export const noUnregisteredDetach = {
  meta: {
    type: "problem",
    docs: { description: "A test starts a process group only through startGroup in scratch.ts." },
  },
  create(context) {
    const judge = (node) => {
      if (!setsFalse(node)) context.report({ node, message: DETACH_MESSAGE });
    };
    return {
      Identifier(node) {
        if (node.name === "detached") judge(node);
      },
      Literal(node) {
        if (node.value === "detached") judge(node);
      },
      TemplateLiteral(node) {
        const whole = node.expressions.length === 0 ? node.quasis[0]?.value?.cooked : undefined;
        if (whole === "detached") context.report({ node, message: DETACH_MESSAGE });
      },
    };
  },
};

export const noTmpPath = {
  meta: {
    type: "problem",
    docs: { description: "A test writes only under scratchDir() or socketDir()." },
  },
  create(context) {
    const report = (node) =>
      context.report({
        node,
        message:
          "a path under /tmp, /private/tmp or /var/tmp is outside the test gate's folders: use scratchDir() or socketDir()",
      });
    return {
      Literal(node) {
        if (startsInTmp(node.value)) report(node);
      },
      TemplateLiteral(node) {
        if (startsInTmp(node.quasis[0]?.value?.cooked)) report(node);
      },
    };
  },
};
