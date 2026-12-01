import type { HcConnection } from "@doriface/client";
import type { JsonObject } from "@doriface/protocol";
import { Button, IconButton } from "@doriface/ui";
import { ChevronLeft, X } from "lucide-react";
import type { ReactNode } from "react";
import { type PanelActions, paneKindOf } from "./pane-kinds.tsx";
import type { PaneSends } from "./pane-sends.ts";
import type { PanelPlace } from "./phone-route.ts";
import { holdTyping } from "./pending-typing.ts";
import type { Layout } from "./use-layout.ts";
import { PushedScreen } from "./pushed-screen.tsx";

/**
 * A pane as a phone screen of its own, whatever it shows: Back to where it was opened from, the kind's icon and title,
 * and its body. `onClose`, where the pane is one of the layout's, takes it out of its tab, as the pane frame's Close does.
 */
export function PhonePaneFrame(props: {
  readonly kind: string;
  readonly title: string;
  readonly icon: ReactNode;
  readonly backTo: string;
  readonly arrive: boolean;
  readonly onBack: () => void;
  readonly onClose?: () => void;
  readonly children: ReactNode;
}) {
  return (
    <PushedScreen arrive={props.arrive} onBack={props.onBack} className="bg-card">
      <section data-pane-kind={props.kind} data-phone-pane="" className="flex min-h-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-1 border-b border-border px-2 pt-[max(0.5rem,var(--safe-top))] pb-1">
          <Button
            variant="ghost"
            aria-label={`Back to ${props.backTo}`}
            className="min-h-(--control) gap-1 px-2 text-foreground"
            onClick={props.onBack}
          >
            <ChevronLeft aria-hidden />
            <span className="max-w-24 truncate">{props.backTo}</span>
          </Button>
          {props.icon}
          <h1 title={props.title} className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">
            {props.title}
          </h1>
          {props.onClose === undefined ? null : (
            <IconButton label="Close pane" icon={<X />} size="md" onClick={props.onClose} />
          )}
        </header>
        {props.children}
      </section>
    </PushedScreen>
  );
}

/** A pane of the layout that shows no terminal, opened from a space's tab map: its kind's body in the phone frame. */
export function PhonePaneScreen(props: {
  readonly connection: HcConnection;
  readonly place: PanelPlace;
  readonly mod: string;
  readonly props: JsonObject | null;
  readonly actions: PanelActions;
  readonly sends: Pick<PaneSends, "typeWhenShown">;
  readonly backTo: string;
  readonly arrive: boolean;
  readonly onBack: () => void;
}) {
  const { connection, place, mod, actions, sends } = props;
  const kind = paneKindOf(mod, props.props);
  const Icon = kind.icon;
  const ctx = {
    connection,
    tab: place.tab,
    pane: place.pane,
    mod,
    props: props.props,
    shown: true,
    titled: true,
    actions,
    sends,
    grant: null,
  };
  return (
    <PhonePaneFrame
      kind={kind.id}
      title={kind.title(mod, props.props)}
      icon={<Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      backTo={props.backTo}
      arrive={props.arrive}
      onBack={props.onBack}
      onClose={() => {
        actions.closePanel(place.tab, place.pane);
        props.onBack();
      }}
    >
      {kind.body(ctx)}
    </PhonePaneFrame>
  );
}

/** The screen of the pane the phone's route names, from the layout; null when no pane is named or it is gone. */
export function phonePanelView(view: {
  readonly layout: Layout;
  readonly place: PanelPlace | null;
  readonly connection: HcConnection;
  readonly actions: PanelActions;
  readonly backTo: string;
  readonly arrive: boolean;
  readonly onBack: () => void;
}): ReactNode | null {
  const { place } = view;
  if (place === null) return null;
  const pane = view.layout.tabs.find((tab) => tab.key === place.tab)?.panes.find((each) => each.id === place.pane);
  if (pane?.mod == null) return null;
  return (
    <PhonePaneScreen
      connection={view.connection}
      place={place}
      mod={pane.mod}
      props={pane.props}
      actions={view.actions}
      sends={{ typeWhenShown: holdTyping }}
      backTo={view.backTo}
      arrive={view.arrive}
      onBack={view.onBack}
    />
  );
}
