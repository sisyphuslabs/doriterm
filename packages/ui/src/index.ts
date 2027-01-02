export { cn } from "./lib/cn.ts";
export { ago, formatAge } from "./lib/age.ts";
export { focusInPlace } from "./lib/focus-in-place.ts";
export { samePlain, useSteady } from "./lib/steady.ts";
export { useNow } from "./lib/use-now.ts";
export { useStableCallback } from "./lib/use-stable-callback.ts";
export { LoadingStatus, type LoadingStatusProps } from "./components/loading-status.tsx";
export { RetryButton, type RetryButtonProps } from "./components/retry-button.tsx";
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
export { useCommittedRef } from "./lib/use-committed-ref.ts";
export { type Waiting, waitingProps } from "./lib/waiting.ts";
export { INDICATOR_MIN_MS, INDICATOR_TIMING, useShownAfter } from "./lib/use-shown-after.ts";
export { AgentFold, type AgentFoldProps } from "./components/agent-fold.tsx";
export { AgentMark, type AgentMarkProps } from "./components/agent-mark.tsx";
export { AGENT_MARKS, hasAgentMark, type AgentMarkEntry } from "./components/agent-marks.ts";
export { AgentCard, type AgentCardProps } from "./components/agent-card.tsx";
export { AgentRow, type AgentRowProps } from "./components/agent-row.tsx";
export { type Agent } from "./components/agent.ts";
export { PinnedMark } from "./components/agent-row-parts.tsx";
export {
  AGENT_TREE_DISCLOSURE_PX,
  AGENT_TREE_GUIDE_PX,
  agentRowLead,
  drawnDepth,
  type AgentTreeGuide,
} from "./components/agent-tree-geometry.ts";
export { ApprovalBanner } from "./components/approval-banner.tsx";
export { type ApprovalBannerProps } from "./components/approval-answers.tsx";
export {
  approvalAnnouncement,
  choiceLabel,
  type ApprovalBannerState,
  type ApprovalChoice,
  type ApprovalOption,
  type ApprovalPrompt,
} from "./components/approval-prompt.ts";
export { Badge, type BadgeProps } from "./components/badge.tsx";
export { LEAD_LABEL, LeadBadge } from "./components/lead-badge.tsx";
export { WaitingKeysCard, type WaitingKey, type WaitingKeysCardProps } from "./components/waiting-keys-card.tsx";
export { Button, type ButtonProps } from "./components/button.tsx";
export { ColorSwatch, type ColorSwatchProps } from "./components/color-swatch.tsx";
export { CommandPalette, type Command, type CommandPaletteProps } from "./components/command-palette.tsx";
export { CopyBlock, type CopyBlockProps } from "./components/copy-block.tsx";
export { ConfirmDialog, type ConfirmDialogProps } from "./components/confirm-dialog.tsx";
export { Dialog, DialogClose, DialogPanel, type DialogPanelProps, type DialogProps } from "./components/dialog.tsx";
export { EmptyState, type EmptyStateProps } from "./components/empty-state.tsx";
export { DirectionPad, type DirectionPadProps } from "./components/direction-pad.tsx";
export { clampOffset, NO_OFFSET, type PadOffset } from "./components/pad-position.ts";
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
export { IconButton, type IconButtonProps } from "./components/icon-button.tsx";
export {
  badgeVariants,
  buttonVariants,
  fieldLabelClass,
  groupHeadingClass,
  inputClass,
} from "./components/control-styles.ts";
export { Field, Input, type FieldProps, type InputProps } from "./components/input.tsx";
export { Kbd, type KbdProps } from "./components/kbd.tsx";
export { type ListDrag, type ListDragOptions, useListDrag } from "./components/list-drag.ts";
export { rowPlacement } from "./components/drop-placement.ts";
export { RowDropCaret, RowDropIndicator } from "./components/list-drop.tsx";
export {
  type ListDragState,
  type RowSlot,
  rowCaretTop,
  rowLandingIndex,
  rowLandingTop,
  rowShiftOf,
} from "./components/list-drop-geometry.ts";
export { skipMenuHandler, skipTouchMenu } from "./components/menu-events.ts";
export { menuReturnsFocus } from "./components/menu-focus.ts";
export { ContextMenu, PointMenu, type PointMenuProps, type ContextMenuProps } from "./components/context-menu.tsx";
export { Menu, type MenuProps } from "./components/menu.tsx";
export {
  MenuCaption,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuReason,
  MenuSeparator,
  MenuSubmenu,
  type MenuSubmenuProps,
  type MenuRadioGroupProps,
  type MenuItemProps,
} from "./components/menu-item.tsx";
export { NeedsYouPill, type NeedsYouPillProps } from "./components/needs-you-pill.tsx";
export { Notice, type NoticeProps } from "./components/notice.tsx";
export { NumberStepper, type NumberStepperProps } from "./components/number-stepper.tsx";
export { PaletteEditor, type PaletteEditorProps } from "./components/palette-editor.tsx";
export { Popover, type PopoverProps } from "./components/popover.tsx";
export { QrCode, type QrCodeProps } from "./components/qr-code.tsx";
export { ScrollArea, type ScrollAreaProps } from "./components/scroll-area.tsx";
export { SegmentedControl, type SegmentOption, type SegmentedControlProps } from "./components/segmented-control.tsx";
export { useSegmentHighlight } from "./components/segment-highlight.tsx";
export {
  ShortcutList,
  type ShortcutGroup,
  type ShortcutListProps,
  type ShortcutRow,
} from "./components/shortcut-list.tsx";
export { SettingRow, type SettingReason, type SettingRowProps } from "./components/setting-row.tsx";
export { Sheet, type SheetProps } from "./components/sheet.tsx";
export { SidebarSection, type SidebarSectionProps } from "./components/sidebar-section.tsx";
export { Skeleton, type SkeletonProps } from "./components/skeleton.tsx";
export { AVATAR_COLORS, type AvatarColor, type SpaceGit } from "./components/space-details.ts";
export { SpaceRow, type Space, type SpaceRowProps } from "./components/space-row.tsx";
export { SpaceAvatar, type SpaceAvatarProps } from "./components/space-avatar.tsx";
export { RowWithActions, type RowWithActionsProps } from "./components/row-actions.tsx";
export { MachineHeader, type MachineHeaderProps } from "./components/machine-header.tsx";
export { McpClientRow, type McpClientRowProps } from "./components/mcp-client-row.tsx";
export { SidebarFooter, SidebarFooterItem, type SidebarFooterItemProps } from "./components/sidebar-footer.tsx";
export { Spinner, DelayedSpinner, type SpinnerProps } from "./components/spinner.tsx";
export { STATUS_LABEL, STATUS_ORDER, statusRank, type AgentStatus } from "./components/agent-status.ts";
export { StatusChip, StatusIndicator, type StatusChipProps, type StatusIndicatorProps } from "./components/status.tsx";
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
export { cancelNextTap, followPress } from "./lib/follow-press.ts";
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
export { Tooltip, type TooltipProps } from "./components/tooltip.tsx";
export { TooltipProvider } from "./components/tooltip-provider.ts";
export { VOICE_ERROR_COPY, type VoiceError } from "./components/voice-copy.ts";
export { VoiceServerConsent, type VoiceServerConsentProps } from "./components/voice-server-consent.tsx";
export { VoiceStrip, type VoiceState, type VoiceStripProps } from "./components/voice-strip.tsx";
export * from "./theme/index.ts";
export { preloadable, type Preloadable } from "./lib/preloadable.tsx";
export { scrollsByPixels, touchpadOffMac } from "./lib/wheel-device.ts";
export {
  enclosingSource,
  TransitionOrigin,
  type TransitionOrigins,
  type TransitionSource,
  useSurfaceRef,
} from "./lib/transition-source.ts";
