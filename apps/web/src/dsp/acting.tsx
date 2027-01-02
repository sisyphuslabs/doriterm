import type { MouseEvent, ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { useSurface, type SurfaceAccess } from "./interaction.tsx";
import { isDisabled, object, str } from "./props.ts";

const copyText = (node: DspNode): string => str(node.p["text"]) ?? node.c.map(copyText).join("\n");

function modifiers(event: MouseEvent): { mods?: string[] } {
  const held = [
    event.shiftKey && "shift",
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.metaKey && "meta",
  ].filter((name): name is string => typeof name === "string");
  return held.length === 0 ? {} : { mods: held };
}

/** A node with a click or double-click action: `copy` stays here, a fold is the node's own, the rest go to the program. */
export function Acting({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const surface = useSurface();
  const actions = object(node.p["actions"]);
  const disabled = isDisabled(node.p);
  const run = (act: unknown, event: MouseEvent): void => {
    const name = str(act);
    if (name === undefined || surface === null) return;
    if (name === "copy") {
      sendAction(surface, node, name, event);
      return;
    }
    if (disabled) return;
    sendAction(surface, node, name, event);
  };
  return (
    <div
      className="contents [&>*]:cursor-pointer"
      onClick={(event) => run(actions?.["click"], event)}
      onDoubleClick={(event) => run(actions?.["dblclick"], event)}
    >
      {children}
    </div>
  );
}

export function sendAction(surface: SurfaceAccess, node: DspNode, act: string, event: MouseEvent): void {
  if (act === "toggle") return;
  if (act === "copy") {
    void navigator.clipboard?.writeText(copyText(node));
    return;
  }
  const at = act.indexOf("=");
  surface.send({
    ev: "action",
    id: node.id,
    act: at < 0 ? act : act.slice(0, at),
    ...(at < 0 ? {} : { value: act.slice(at + 1) }),
    ...modifiers(event),
    ...surface.valuesAt(node.id),
  });
}
