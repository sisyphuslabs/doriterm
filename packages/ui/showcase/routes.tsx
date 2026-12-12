import type { ComponentType } from "react";
import { ApprovalScreen } from "./screens/approval.tsx";
import { WaitingKeysScreen } from "./screens/waiting-keys.tsx";
import { ConceptKeyboardScreen } from "./screens/concept-keyboard.tsx";
import { McpAgentsScreen } from "./screens/mcp-agents.tsx";
import { McpAttachScreen } from "./screens/mcp-attach.tsx";
import { MobileAgentsScreen, MobileScreen } from "./screens/mobile.tsx";
import { PairScreen } from "./screens/pair.tsx";
import { PaletteScreen } from "./screens/palette.tsx";
import { PrimitivesScreen } from "./screens/primitives.tsx";
import {
  SettingsAppearanceScreen,
  SettingsDeviceScreen,
  SettingsKeyboardScreen,
  SettingsScreen,
  SettingsTerminalScreen,
} from "./screens/settings.tsx";
import { ShellScreen } from "./screens/shell.tsx";
import { ShortcutsScreen } from "./screens/shortcuts.tsx";
import { SidebarRecomposeScreen } from "./screens/sidebar-recompose.tsx";
import { StatesScreen } from "./screens/states.tsx";
import { TerminalFindScreen } from "./screens/terminal-find.tsx";
import { VoiceScreen } from "./screens/voice.tsx";

export const ROUTES = [
  { id: "primitives", title: "Primitives", render: PrimitivesScreen },
  { id: "shell", title: "Workspace shell", render: ShellScreen },
  { id: "pair", title: "Connect and pair", render: PairScreen },
  { id: "palette", title: "Command palette", render: PaletteScreen },
  { id: "shortcuts", title: "Keyboard shortcuts", render: ShortcutsScreen },
  { id: "settings", title: "Settings", render: SettingsScreen },
  { id: "settings-appearance", title: "Settings: appearance", render: SettingsAppearanceScreen },
  { id: "settings-device", title: "Settings: device", render: SettingsDeviceScreen },
  { id: "settings-terminal", title: "Settings: terminal", render: SettingsTerminalScreen },
  { id: "settings-keyboard", title: "Settings: keyboard", render: SettingsKeyboardScreen },
  { id: "mobile", title: "Phone", render: MobileScreen },
  { id: "mobile-agents", title: "Phone agents list", render: MobileAgentsScreen },
  { id: "sidebar-recompose", title: "Sidebar recompose (#206)", render: SidebarRecomposeScreen },
  { id: "states", title: "Empty, offline and error states", render: StatesScreen },
  { id: "approval", title: "Permission banner", render: ApprovalScreen },
  { id: "waiting-keys", title: "Waiting for input", render: WaitingKeysScreen },
  { id: "mcp-agents", title: "MCP clients: Settings", render: McpAgentsScreen },
  { id: "mcp-attach", title: "MCP clients: connect", render: McpAttachScreen },
  { id: "voice", title: "Voice input", render: VoiceScreen },
  { id: "terminal-find", title: "Find in terminal", render: TerminalFindScreen },
  { id: "concept-keyboard", title: "Concept: Settings keyboard", render: ConceptKeyboardScreen },
] as const satisfies readonly { id: string; title: string; render: ComponentType }[];

export type RouteId = (typeof ROUTES)[number]["id"];
