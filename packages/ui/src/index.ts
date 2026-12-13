export { cn } from "./lib/cn.ts";
export { ROW_FEEL } from "./lib/row-feel.ts";
export {
  DURATION,
  type DurationToken,
  EASE,
  type EaseToken,
  applyMotionTokens,
  MOTION,
  type MotionStyle,
  type MotionTiming,
  type MotionTokens,
  motionTiming,
  NATURAL,
  REDUCED_MOTION_QUERY,
  SNAPPY,
  STYLE_TOKENS,
  reducedMotion,
  SPRING,
} from "./lib/motion.ts";
export { type Spring, springAt, springLinear, springSettleMs, springTiming } from "./lib/spring.ts";
export { SPINNER_DELAY_MS, useDelayedTrue } from "./lib/spinner-delay.ts";
export { ShowGate, type ShowTiming } from "./lib/show-gate.ts";
export { INDICATOR_MIN_MS, INDICATOR_TIMING, useShownAfter } from "./lib/use-shown-after.ts";
export { AgentFold, type AgentFoldProps } from "./components/agent-fold.tsx";
export { AgentMark, type AgentMarkProps } from "./components/agent-mark.tsx";
export { AGENT_MARKS, hasAgentMark, type AgentMarkEntry } from "./components/agent-marks.ts";
export { AgentCard, type AgentCardProps } from "./components/agent-card.tsx";
export { AgentRow, type Agent, type AgentRowProps } from "./components/agent-row.tsx";
export { PinnedMark } from "./components/agent-row-parts.tsx";
export {
  AGENT_TREE_DISCLOSURE_PX,
  AGENT_TREE_GUIDE_PX,
  agentRowLead,
  type AgentTreeGuide,
} from "./components/agent-tree-guides.tsx";
export {
  ApprovalBanner,
  approvalAnnouncement,
  choiceLabel,
  type ApprovalBannerProps,
  type ApprovalBannerState,
  type ApprovalChoice,
  type ApprovalOption,
  type ApprovalPrompt,
} from "./components/approval-banner.tsx";
export { Badge, badgeVariants, type BadgeProps } from "./components/badge.tsx";
export { WaitingKeysCard, type WaitingKey, type WaitingKeysCardProps } from "./components/waiting-keys-card.tsx";
export { Button, buttonVariants, type ButtonProps } from "./components/button.tsx";
export { ColorSwatch, type ColorSwatchProps } from "./components/color-swatch.tsx";
export { CommandPalette, type Command, type CommandPaletteProps } from "./components/command-palette.tsx";
export { CopyBlock, type CopyBlockProps } from "./components/copy-block.tsx";
export { Dialog, DialogClose, DialogPanel, type DialogPanelProps, type DialogProps } from "./components/dialog.tsx";
export { EmptyState, type EmptyStateProps } from "./components/empty-state.tsx";
export { DirectionPad, type DirectionPadProps } from "./components/direction-pad.tsx";
export {
  ExtraKeysBar,
  KeyboardButton,
  type ExtraKey,
  type ExtraKeysBarProps,
  type KeyboardButtonProps,
} from "./components/extra-keys-bar.tsx";
export { DEFAULT_EXTRA_KEYS } from "./components/extra-keys-defaults.tsx";
export { FIND_CURRENT_CLASS, FIND_MATCH_CLASS, FindBar, type FindBarProps } from "./components/find-bar.tsx";
export { Fingerprint, type FingerprintProps } from "./components/fingerprint.tsx";
export { FontFamilyList, type FontFamilyListProps } from "./components/font-family-list.tsx";
export { IconButton, type IconButtonProps } from "./components/icon-button.tsx";
export {
  Field,
  fieldLabelClass,
  groupHeadingClass,
  Input,
  inputClass,
  type FieldProps,
  type InputProps,
} from "./components/input.tsx";
export { Kbd, type KbdProps } from "./components/kbd.tsx";
export {
  type ListDrag,
  type ListDragOptions,
  ROW_DRAG_THRESHOLD_PX,
  ROW_TOUCH_HOLD_MS,
  useListDrag,
} from "./components/list-drag.ts";
export { RowDropCaret, RowDropIndicator, rowPlacement } from "./components/list-drop.tsx";
export {
  type ListDragState,
  type ListSettle,
  type RowSlot,
  rowCaretTop,
  rowLandingIndex,
  rowLandingTop,
  rowShiftOf,
} from "./components/list-drop-geometry.ts";
export { skipMenuHandler, skipTouchMenu } from "./components/menu.tsx";
export { menuReturnsFocus } from "./components/menu-focus.ts";
export {
  ContextMenu,
  Menu,
  MenuCaption,
  PointMenu,
  type PointMenuProps,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSubmenu,
  type MenuSubmenuProps,
  type ContextMenuProps,
  type MenuRadioGroupProps,
  type MenuItemProps,
  type MenuProps,
} from "./components/menu.tsx";
export { NeedsYouPill, type NeedsYouPillProps } from "./components/needs-you-pill.tsx";
export { Notice, type NoticeProps } from "./components/notice.tsx";
export { NumberStepper, type NumberStepperProps } from "./components/number-stepper.tsx";
export { PaletteEditor, type PaletteEditorProps } from "./components/palette-editor.tsx";
export { Popover, type PopoverProps } from "./components/popover.tsx";
export { QrCode, type QrCodeProps } from "./components/qr-code.tsx";
export { ScrollArea, type ScrollAreaProps } from "./components/scroll-area.tsx";
export { SegmentedControl, type SegmentOption, type SegmentedControlProps } from "./components/segmented-control.tsx";
export {
  ShortcutList,
  type ShortcutGroup,
  type ShortcutListProps,
  type ShortcutRow,
} from "./components/shortcut-list.tsx";
export { ShortcutField, type ShortcutFieldProps, type ShortcutState } from "./components/shortcut-field.tsx";
export { SettingRow, type SettingReason, type SettingRowProps } from "./components/setting-row.tsx";
export { Sheet, SheetPanel, type SheetProps } from "./components/sheet.tsx";
export { SidebarSection, type SidebarSectionProps } from "./components/sidebar-section.tsx";
export { Skeleton, type SkeletonProps } from "./components/skeleton.tsx";
export { SpaceRow, type Space, type SpaceGit, type SpaceRowProps } from "./components/space-row.tsx";
export { AVATAR_COLORS, SpaceAvatar, type AvatarColor, type SpaceAvatarProps } from "./components/space-avatar.tsx";
export { RowWithActions, type RowWithActionsProps } from "./components/row-actions.tsx";
export { MachineHeader, type MachineHeaderProps } from "./components/machine-header.tsx";
export { McpClientRow, type McpClientRowProps } from "./components/mcp-client-row.tsx";
export { SidebarFooter, SidebarFooterItem, type SidebarFooterItemProps } from "./components/sidebar-footer.tsx";
export { Spinner, DelayedSpinner, type SpinnerProps } from "./components/spinner.tsx";
export {
  STATUS_LABEL,
  STATUS_ORDER,
  statusRank,
  StatusChip,
  StatusIndicator,
  type AgentStatus,
  type StatusChipProps,
  type StatusIndicatorProps,
} from "./components/status.tsx";
export { StatusBar, StatusBarItem, type StatusBarProps } from "./components/status-bar.tsx";
export { Switch, type SwitchProps } from "./components/switch.tsx";
export { TechnicalDetails, type TechnicalDetailsProps } from "./components/technical-details.tsx";
export {
  TabBar,
  type TabBarProps,
  type TabDragOut,
  type TabDropSlot,
  type WorkspaceTab,
} from "./components/tab-bar.tsx";
export { cancelTap } from "./components/tab-drag-helpers.ts";
export { Tab, TabList, TabPanel, Tabs } from "./components/tabs.tsx";
export {
  TelemetryConsentDialog,
  type TelemetryConsentChoice,
  type TelemetryConsentDialogProps,
} from "./components/telemetry-consent-dialog.tsx";
export {
  TerminalPreview,
  type TerminalLine,
  type TerminalPreviewProps,
  type TerminalSpan,
} from "./components/terminal-preview.tsx";
export { ThemeBrowser, type ThemeBrowserProps, type ThemeKind } from "./components/theme-browser.tsx";
export { ThemePicker, type ThemeOption, type ThemePickerProps } from "./components/theme-picker.tsx";
export { ToastProvider, ToastViewport, useToastManager, type ToastViewportProps } from "./components/toast.tsx";
export { Tooltip, TooltipProvider, type TooltipProps } from "./components/tooltip.tsx";
export { VOICE_ERROR_COPY, type VoiceError } from "./components/voice-copy.ts";
export { VoiceServerConsent, type VoiceServerConsentProps } from "./components/voice-server-consent.tsx";
export { VoiceStrip, type VoiceState, type VoiceStripProps } from "./components/voice-strip.tsx";
export * from "./theme/index.ts";
export { scrollsByPixels } from "./lib/wheel-device.ts";
export {
  enclosingSource,
  TransitionOrigin,
  type TransitionOrigins,
  type TransitionSource,
  useSurfaceRef,
} from "./lib/transition-source.ts";
