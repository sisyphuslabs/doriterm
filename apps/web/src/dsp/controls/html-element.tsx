import type { ReactNode } from "react";
import { valueOf } from "../controls.ts";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { str } from "../props.ts";
import type { Drawn } from "../drawn.ts";

function Control({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const type = node.p["type"];
  if (surface === null || (type !== "checkbox" && type !== "radio")) return null;
  return (
    <input
      type={type}
      name={str(node.p["name"])}
      value={valueOf(node)}
      checked={surface.checkedOf(node)}
      disabled={node.p["disabled"] === true}
      onChange={() => surface.flip(node)}
      className="size-4 accent-primary"
    />
  );
}

export function El({ node, view }: Drawn): ReactNode {
  const content = (
    <>
      {str(node.p["text"])}
      {view(node.c)}
    </>
  );
  switch (str(node.p["tag"])) {
    case "form":
      return (
        <form className="flex min-w-0 flex-col gap-2" onSubmit={(event) => event.preventDefault()}>
          {content}
        </form>
      );
    case "label":
      return <label className="flex min-w-0 items-center gap-2">{content}</label>;
    case "input":
      return <Control node={node} />;
    case "button":
      return (
        <button
          type="button"
          disabled={node.p["disabled"] === true}
          className="rounded-md border border-border bg-card px-3 py-1.5 text-[13px] font-medium disabled:opacity-50"
        >
          {content}
        </button>
      );
    case "span":
      return <span className="min-w-0 break-words">{content}</span>;
    case "p":
      return <p className="min-w-0 whitespace-pre-wrap break-words">{content}</p>;
    default:
      return <div className="flex min-w-0 flex-col gap-1">{content}</div>;
  }
}
