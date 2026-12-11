import type { HcConnection } from "@doriface/client";
import type { JsonObject } from "@doriface/protocol";
import { DEVICES_MOD } from "@doriface/protocol/layout";
import { PANEL_MODS } from "@doriface/protocol/panels";
import { Button, IconButton } from "@doriface/ui";
import { ChevronLeft, X } from "lucide-react";
import { type ReactNode, useMemo, useRef } from "react";
import { type PanelActions, paneKindOf } from "./pane-kinds.tsx";
import type { PaneSends } from "./pane-sends.ts";
import type { ListedSpace, Session } from "./model.ts";
import type { PanelPlace, PhoneSection } from "./phone-route.ts";
import { holdTyping } from "./pending-typing.ts";
import type { Layout } from "./use-layout.ts";
import { PushedScreen } from "./pushed-screen.tsx";

/**
 * A pane as a phone screen of its own, whatever it shows: Back to where it was opened from, the kind's icon and title,
 * and its body. `onClose`, where the pane is one of the layout's, takes it out of its tab, as the pane frame's Close does.
 * `footer` sits under the pane: the lists' tab bar under a list's pane (Devices, Sessions).
 */
export function PhonePaneFrame(props: {
  readonly kind: string;
  readonly title: string;
  readonly icon: ReactNode;
  /** Where Back goes; null at a tab bar's tab, which is a root with no Back and no Close (HIG Tab bars, #3704). */
  readonly backTo: string | null;
  readonly arrive: boolean;
  readonly onBack: () => void;
  readonly onClose?: () => void;
  readonly footer?: ReactNode;
  /** Rendered inside a shared tab frame rather than wrapping itself in PushedScreen (#3550). */
  readonly embedded?: boolean;
  readonly children: ReactNode;
}) {
  const section = (
    <section
      data-pane-kind={props.kind}
      data-phone-pane=""
      className={props.embedded ? "flex min-h-0 flex-1 flex-col bg-card" : "flex min-h-0 flex-1 flex-col"}
    >
      <header className="flex min-h-(--control) shrink-0 items-center gap-1 border-b border-border px-2 pt-[max(0.5rem,var(--safe-top))] pb-1">
        {props.backTo === null ? (
          <span aria-hidden className="w-2" />
        ) : (
          <Button
            variant="ghost"
            aria-label={`Back to ${props.backTo}`}
            className="min-h-(--control) gap-1 px-2 text-foreground"
            onClick={props.onBack}
          >
            <ChevronLeft aria-hidden />
            <span className="max-w-24 truncate">{props.backTo}</span>
          </Button>
        )}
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
  );
  if (props.embedded) {
    return (
      <>
        {section}
        {props.footer}
      </>
    );
  }
  return (
    <PushedScreen arrive={props.arrive} onBack={props.onBack} className="bg-card">
      {section}
      {props.footer}
    </PushedScreen>
  );
}

/**
 * A pane that shows no terminal: its kind's body in the phone frame. `place` is its pane in the layout, Close takes it
 * out; null draws the kind with no pane of the layout behind it (a list's Devices), and Close only goes Back.
 */
export function PhonePaneScreen(props: {
  readonly connection: HcConnection;
  /** The machine whose layout document holds the pane, as this core names it; null for this core's own. */
  readonly machine: string | null;
  readonly place: PanelPlace | null;
  readonly mod: string;
  readonly props: JsonObject | null;
  readonly actions: PanelActions;
  readonly sends: Pick<PaneSends, "typeWhenShown">;
  readonly backTo: string | null;
  readonly arrive: boolean;
  readonly onBack: () => void;
  readonly footer?: ReactNode;
  readonly embedded?: boolean;
}) {
  const { connection, place, mod, actions, sends } = props;
  const kind = paneKindOf(mod, props.props);
  const Icon = kind.icon;
  const ctx = {
    connection,
    machine: props.machine,
    tab: place?.tab ?? "",
    pane: place?.pane ?? "",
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
      {...(props.backTo === null
        ? {}
        : {
            onClose: () => {
              if (place !== null) actions.closePanel(place.tab, place.pane);
              props.onBack();
            },
          })}
      footer={props.footer}
      {...(props.embedded === undefined ? {} : { embedded: props.embedded })}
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
  const tab = view.layout.tabs.find((each) => each.key === place.tab);
  const pane = tab?.panes.find((each) => each.id === place.pane);
  if (tab === undefined || pane?.mod == null) return null;
  return (
    <PhonePaneScreen
      connection={view.connection}
      machine={tab.machine}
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

const SECTION_MODS: Partial<Record<PhoneSection, string>> = { devices: DEVICES_MOD, sessions: PANEL_MODS.sessions };

/**
 * The lists' Devices or Sessions as the pane it is: the layout's pane of that kind when a tab has one (its Close takes it
 * out), else the kind drawn with no pane behind it. Null for the lists that are not a pane (Agents, Spaces). Devices is a
 * tab of the lists' bar, a root with no Back or Close; Sessions is reached from elsewhere and goes Back to Agents.
 */
export function phoneSectionView(view: {
  readonly layout: Layout;
  readonly section: PhoneSection;
  readonly connection: HcConnection;
  readonly actions: PanelActions;
  readonly onBack: () => void;
  readonly footer?: ReactNode;
  readonly embedded?: boolean;
}): ReactNode | null {
  const mod = SECTION_MODS[view.section];
  if (mod === undefined) return null;
  const tab = view.layout.tabs.find((each) => each.panes.some((pane) => pane.mod === mod));
  const pane = tab?.panes.find((each) => each.mod === mod);
  return (
    <PhonePaneScreen
      connection={view.connection}
      machine={tab?.machine ?? null}
      place={tab === undefined || pane === undefined ? null : { tab: tab.key, pane: pane.id }}
      mod={mod}
      props={pane?.props ?? null}
      actions={view.actions}
      sends={{ typeWhenShown: holdTyping }}
      backTo={view.section === "devices" ? null : "Agents"}
      arrive={false}
      onBack={view.onBack}
      footer={view.footer}
      {...(view.embedded === undefined ? {} : { embedded: view.embedded })}
    />
  );
}

/**
 * The phone's panes that show no terminal: the one opened over a space from its tab map, and Devices or Sessions when the
 * lists' tab bar picks them (each over that bar). Null where none is open.
 */
export function usePhonePaneViews(shell: {
  readonly connection: HcConnection;
  readonly layout: Layout;
  readonly panelActions: PanelActions;
  readonly onOpen: (address: string) => void;
  readonly terminals: readonly Session[];
  readonly section: PhoneSection;
  readonly onSection: (section: PhoneSection) => void;
  readonly panel: PanelPlace | null;
  readonly space: ListedSpace | "loading" | null;
  readonly pushed: boolean;
  readonly onBack: () => void;
}): { readonly sectionView: ReactNode | null; readonly panelView: ReactNode | null } {
  const { connection, layout, section, onSection, space } = shell;
  const actions = usePhonePanelActions(shell.panelActions, shell.onOpen);
  const sectionView = phoneSectionView({
    layout,
    section,
    connection,
    actions,
    onBack: () => onSection("agents"),
    embedded: true,
  });
  const panelView = phonePanelView({
    layout,
    place: shell.panel,
    connection,
    actions,
    backTo: space === null || space === "loading" ? "" : space.name,
    arrive: shell.pushed,
    onBack: shell.onBack,
  });
  return { sectionView, panelView };
}

/**
 * The layout's panel actions as a phone takes them: a terminal a pane opens shows as the phone's terminal screen, and a
 * restore opens its terminal there too instead of writing a pane into the layout. The same object for the screen's life.
 */
function usePhonePanelActions(actions: PanelActions, show: (address: string) => void): PanelActions {
  const latest = useRef(show);
  latest.current = show;
  return useMemo(
    () => ({
      ...actions,
      show: (address: string) => latest.current(address),
      showBeside: (address: string) => latest.current(address),
      spaceOf: () => undefined,
      placeOf: () => undefined,
      editLayout: () => Promise.resolve(false),
    }),
    [actions],
  );
}
