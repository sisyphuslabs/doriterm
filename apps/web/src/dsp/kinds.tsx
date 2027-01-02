import { memo, type ReactElement, type ReactNode } from "react";
import type { DspNode } from "./document.ts";
import type { Drawn } from "./drawn.ts";
import { Icon } from "./icons.tsx";
import { Message } from "./chat/message.tsx";
import { Questions } from "./chat/questions.tsx";
import { Buttons } from "./controls/buttons.tsx";
import { Select } from "./controls/select.tsx";
import { Slider } from "./controls/slider.tsx";
import { Switch } from "./controls/switch.tsx";
import { DATA_RENDERERS } from "./kinds-data.tsx";
import { Doc } from "./kinds-doc.tsx";
import { Editor } from "./kinds-editor.tsx";
import { ActivityBadge, GoalBadge } from "./kinds-dock.tsx";
import { Field } from "./input/field.tsx";
import { Input } from "./input/input.tsx";
import { Empty } from "./layout/empty.tsx";
import { Scroll } from "./layout/scroll.tsx";
import { Split } from "./layout/split.tsx";
import { Item, List, Tabs } from "./kinds-lists.tsx";
import { Elapsed } from "./motion/elapsed.tsx";
import { Meter } from "./motion/meter.tsx";
import { Shimmer } from "./motion/shimmer.tsx";
import { Skeleton } from "./motion/skeleton.tsx";
import { Breadcrumb } from "./nav/breadcrumb.tsx";
import { Menu } from "./nav/menu.tsx";
import { Nav } from "./nav/nav-list.tsx";
import { Pager } from "./nav/pager.tsx";
import { Table } from "./table/table.tsx";
import { Checklist } from "./work/checklist.tsx";
import { Rows } from "./work/rows.tsx";
import { Stacktrace } from "./work/stacktrace.tsx";
import { Suggestions } from "./work/suggestions.tsx";
import { Attachments } from "./kinds-attachments.tsx";
import { SlashMenu } from "./kinds-slash-menu.tsx";
import { Spinner } from "./step-glyph.tsx";
import { Turn, Col } from "./turn/turn.tsx";
import { Row } from "./layout/row.tsx";
import { Text } from "./content/text.tsx";
import { Markdown } from "./content/markdown.tsx";
import { Code, Ansi } from "./content/code.tsx";
import { Tool } from "./turn/tool.tsx";
import { Button } from "./controls/button.tsx";
import { El } from "./controls/html-element.tsx";
import { Image } from "./content/image.tsx";
import { Card, Section } from "./layout/card.tsx";
import { Acting } from "./acting.tsx";

export function Children({ nodes }: { readonly nodes: readonly DspNode[] }): ReactNode {
  return nodes.map((node) => <NodeView key={node.id} node={node} />);
}

type Renderer = (props: Drawn) => ReactNode;

const view: Drawn["view"] = (nodes) => <Children nodes={nodes} />;

/** A kind that draws its node's children inside itself. */
const around =
  (Kind: (props: { readonly node: DspNode; readonly children: ReactNode }) => ReactNode): Renderer =>
  ({ node }) => (
    <Kind node={node}>
      <Children nodes={node.c} />
    </Kind>
  );

function DocNode({ node }: { readonly node: DspNode }): ReactNode {
  return <Doc node={node} render={(text) => <Markdown node={{ ...node, p: { ...node.p, text } }} />} />;
}

function SplitNode({ node }: { readonly node: DspNode }): ReactNode {
  return (
    <Split
      node={node}
      panes={node.c.map((pane) => (
        <NodeView key={pane.id} node={pane} />
      ))}
    />
  );
}

function ButtonsNode({ node }: { readonly node: DspNode }): ReactNode {
  return <Buttons node={node}>{Children({ nodes: node.c })}</Buttons>;
}

/** A kind this view does not draw: its children still show, so nothing a program sent inside it is lost. */
function Unknown({ node: { c } }: { readonly node: DspNode }): ReactNode {
  return <Children nodes={c} />;
}

const RENDERERS = {
  col: Col,
  row: Row,
  text: Text,
  md: Markdown,
  doc: DocNode,
  code: Code,
  ansi: Ansi,
  rows: Rows,
  card: Card,
  section: Section,
  ...DATA_RENDERERS,
  table: Table,
  tabs: Tabs,
  list: around(List),
  item: around(Item),
  split: SplitNode,
  scroll: around(Scroll),
  empty: around(Empty),
  shimmer: Shimmer,
  skeleton: Skeleton,
  elapsed: Elapsed,
  meter: Meter,
  icon: Icon,
  editor: Editor,
  input: Input,
  field: around(Field),
  switch: Switch,
  slider: Slider,
  select: Select,
  buttons: ButtonsNode,
  menu: Menu,
  nav: Nav,
  breadcrumb: Breadcrumb,
  pager: Pager,
  checklist: Checklist,
  suggestions: Suggestions,
  stacktrace: Stacktrace,
  message: ({ node }) => <Message node={node} renderChild={(child) => <NodeView key={child.id} node={child} />} />,
  questions: ({ node }) => <Questions node={node} renderChild={(child) => <NodeView key={child.id} node={child} />} />,
  goal: GoalBadge,
  activity: ActivityBadge,
  slashMenu: SlashMenu,
  attachments: Attachments,
  turn: Turn,
  spinner: Spinner,
  tool: Tool,
  button: Button,
  el: El,
  image: Image,
} satisfies Record<string, Renderer>;

/** The kinds this view draws, which is what the hello reply tells a program it may send. */
export const SUPPORTED_KINDS: readonly string[] = Object.keys(RENDERERS);

function isSupported(kind: string): kind is keyof typeof RENDERERS {
  return Object.hasOwn(RENDERERS, kind);
}

export const NodeView = memo(function NodeView({ node }: { readonly node: DspNode }): ReactElement {
  const Draw: Renderer = isSupported(node.k) ? RENDERERS[node.k] : Unknown;
  const actions = node.p["actions"];
  const acting =
    node.k !== "button" &&
    typeof actions === "object" &&
    actions !== null &&
    ("click" in actions || "dblclick" in actions);
  return acting ? (
    <Acting node={node}>
      <Draw node={node} view={view} />
    </Acting>
  ) : (
    <Draw node={node} view={view} />
  );
});
