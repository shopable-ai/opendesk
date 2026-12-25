export {};

declare global {
  type ClawdeskUIActivationSource = "disabled" | "cli" | "projectConfig" | "httpRequest";
  type ClawdeskUIWindowStatus = "creating" | "hidden" | "visible" | "closing" | "closed" | "failed";
  type ClawdeskUIEventType = "message" | "click" | "change" | "input" | "move" | "resize" | "key" | "interactionOutside" | "close";
  type ClawdeskUIEventSelector = ClawdeskUIEventType | "*";
  type ClawdeskUIUnsubscribe = () => void;

  interface ClawdeskUIBounds {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  interface ClawdeskUISize {
    width: number;
    height: number;
  }

  type ClawdeskUIHorizontalPlacement = "left" | "center" | "right";
  type ClawdeskUIVerticalPlacement = "top" | "center" | "bottom";
  type ClawdeskUIInitialPlacementDisplay = "active" | "primary";

  interface ClawdeskUIError extends Error {
    code: string;
    operation: string;
    windowId: string;
    targetId: string;
    capability: string;
  }

  interface ClawdeskUIWindowPlacement {
    horizontal: string;
    vertical: string;
    margin?: number;
    display?: string;
  }

  interface ClawdeskUIRelativePlacement {
    preferredSides: string[];
    align?: string;
    gap?: number;
  }

  interface ClawdeskUIContentSpec {
    file?: string;
    html?: string;
    cssFile?: string;
    css?: string;
    basePath?: string;
  }

  interface ClawdeskUIAbsolutePosition {
    mode: "absolute";
    bounds: ClawdeskUIBounds;
  }

  interface ClawdeskUIAnchorPosition {
    mode: "anchor";
    size: ClawdeskUISize;
    horizontal: string;
    vertical: string;
    margin?: number;
    display?: string;
  }

  type ClawdeskUIInitialPosition = ClawdeskUIAbsolutePosition | ClawdeskUIAnchorPosition;

  interface ClawdeskUIWindowSpec {
    id: string;
    kind?: "normal" | "floating";
    title?: string;
    position?: ClawdeskUIInitialPosition;
    /** Compatibility spelling for an absolute initial position. Do not combine with position. */
    bounds?: ClawdeskUIBounds;
    alwaysOnTop?: boolean;
    draggable?: boolean;
    keyEvents?: boolean;
    interactionGroup?: string;
    theme?: "system" | "dark";
    content: ClawdeskUIContentSpec;
  }

  type ClawdeskUITrustedJSON = null | boolean | number | string | ClawdeskUITrustedJSON[] | { [key: string]: ClawdeskUITrustedJSON };
  interface OpenDeskTrustedMenuItem {
    id: string;
    title: string;
    enabled?: boolean;
    checked?: boolean;
  }
  interface OpenDeskTrustedPageBridge {
    postMessage(value: ClawdeskUITrustedJSON): void;
    onMessage(handler: (value: ClawdeskUITrustedJSON) => void): () => void;
    /** macOS only. */
    showMenu?(items: readonly (OpenDeskTrustedMenuItem | null)[]): Promise<string | null>;
    /** macOS only. */
    linkFocusOwner?(ownerId: string): Promise<boolean>;
  }
  interface Window {
    /** Injected only in trusted Custom UI HTML pages. */
    readonly OpenDeskApp?: OpenDeskTrustedPageBridge;
  }

  interface ClawdeskUITrustedWindowSpec {
    /** Native window theme. The page supplies its own CSS. */
    theme?: "system" | "dark";
    id: string;
    kind?: "normal" | "floating";
    title?: string;
    /** Defaults to system. None requires kind floating. */
    chrome?: "system" | "none";
    /** Enables data-opendesk-drag regions. Requires chrome none when true. */
    draggable?: boolean;
    /** Enables native width-only resizing for floating windows with chrome none. Defaults to false. */
    resizableWidth?: boolean;
    /** Native corner radius in points, from 0 to 32. Positive values require a floating window with chrome none. */
    cornerRadius?: number;
    position: ClawdeskUIInitialPosition;
    content: { file: string; basePath?: string; sha256: string };
  }
  interface ClawdeskUITrustedWindowHandle extends ClawdeskUIWindowHandle {
    /** Focus is opt-in and requires a macOS trusted floating window with chrome none. */
    show(options?: { focus?: boolean }): Promise<ClawdeskUIWindowState>;
    /** Data only: UTF-8 JSON <=64 KiB, depth <=32, <=4096 values. */
    postMessage(value: ClawdeskUITrustedJSON): Promise<void>;
  }

  interface ClawdeskUIControlDescriptor {
    id: string;
    type: string;
    order: number;
  }

  interface ClawdeskUICapabilities {
    protocolVersion: string;
    enabled: boolean;
    available: boolean;
    activationSource: ClawdeskUIActivationSource;
    platform: string;
    driver: string;
    maxSessions: number;
    /** dynamicChrome indicates negotiated Windows host support, independent of any per-window grant. */
    window: Record<string, boolean>;
    controls: string[];
    reason?: string;
  }

  interface ClawdeskUIToastProgressRange {
    min?: number;
    max?: number;
    value?: number;
    indeterminate?: false;
  }

  interface ClawdeskUIToastProgressIndeterminate {
    indeterminate: true;
    min?: never;
    max?: never;
    value?: never;
  }

  type ClawdeskUIToastProgress = ClawdeskUIToastProgressRange | ClawdeskUIToastProgressIndeterminate;

  type ClawdeskUIToastPosition =
    | { mode: "auto" }
    | { mode: "absolute"; x: number; y: number }
    | {
        mode: "anchor";
        horizontal: string;
        vertical: string;
        margin?: number;
        display?: string;
      }
    | {
        mode: "relative";
        target: string | ClawdeskFloatingWindow;
        side?: string;
        align?: string;
        gap?: number;
        follow?: boolean;
      };

  interface ClawdeskUIToastOptions {
    /** Local PNG/JPEG under the execution script directory; null clears on update. */
    image?: { path: string } | null;
    message: string;
    caption?: string;
    level?: "info" | "success" | "warning" | "error";
    timeoutMs?: number;
    timeoutProgress?: boolean;
    closable?: boolean;
    progress?: ClawdeskUIToastProgress | null;
    position?: ClawdeskUIToastPosition;
  }

  interface ClawdeskUIToastState extends ClawdeskUIToastOptions {
    remainingMs?: number;
    positionAdjustment?: string;
    closeReason?: string;
  }

  interface ClawdeskUIWindowState {
    id: string;
    sessionId: string;
    status: ClawdeskUIWindowStatus;
    visible: boolean;
    bounds: ClawdeskUIBounds;
    /** Confirmed by compatible Windows trusted windows. */
    chrome?: "system" | "none";
    /** Optional native toolbar work area, in the same desktop logical coordinates as bounds.
     * A query-time snapshot; omission does not mean the whole display is usable. */
    workArea?: ClawdeskUIBounds;
    alwaysOnTop: boolean;
    draggable: boolean;
    hostPid?: number;
    nativeWindowId?: number;
    onScreen: boolean;
    layer: number;
    alpha: number;
    revision: number;
    lastSequence: number;
    /** Preferred toast state alias added by the Runtime facade. */
    toast?: ClawdeskUIToastState;
    /** Compatibility state name retained by the native protocol. */
    notification?: ClawdeskUIToastState;
  }

  interface ClawdeskUIControlState {
    id: string;
    type: string;
    source?: string;
    imageComplete?: boolean;
    imageNaturalWidth?: number;
    imageNaturalHeight?: number;
    text: string;
    icon?: string;
    accessibilityName?: string;
    value?: unknown;
    checked?: boolean;
    active: boolean;
    disabled: boolean;
    busy: boolean;
    error?: string;
    visible: boolean;
    classes?: string[];
    localBounds: ClawdeskUIBounds;
    screenBounds: ClawdeskUIBounds;
    extra?: Record<string, unknown>;
  }

  interface ClawdeskUIControlPatch {
    text?: string;
    icon?: string;
    value?: unknown;
    checked?: boolean;
    active?: boolean;
    disabled?: boolean;
    busy?: boolean;
    error?: string;
    visible?: boolean;
    classes?: string[];
    source?: string;
    options?: Array<{ value: string; label: string }>;
  }

  interface ClawdeskUIEvent {
    sessionId: string;
    windowId: string;
    targetId?: string;
    type: ClawdeskUIEventType;
    sequence: number;
    timestamp: string;
    value?: unknown;
    checked?: boolean;
    bounds?: ClawdeskUIBounds;
    reason?: string;
    fields?: Record<string, unknown>;
  }

  type ClawdeskUIEventListener = (event: ClawdeskUIEvent) => void | Promise<void>;

  interface ClawdeskUIControlHandle {
    readonly id: string;
    getState(): Promise<ClawdeskUIControlState>;
    update(patch: ClawdeskUIControlPatch): Promise<ClawdeskUIControlState>;
    on(type: ClawdeskUIEventSelector, listener: ClawdeskUIEventListener): ClawdeskUIUnsubscribe;
  }

  interface ClawdeskUIWindowHandle {
    readonly id: string;
    controls(): ClawdeskUIControlDescriptor[];
    show(): Promise<ClawdeskUIWindowState>;
    hide(): Promise<ClawdeskUIWindowState>;
    close(): Promise<ClawdeskUIWindowState>;
    getState(): Promise<ClawdeskUIWindowState>;
    /** Logical outer bounds. Only approved Windows trusted main windows may change chrome. Omission preserves it. */
    setBounds(bounds: ClawdeskUIBounds & { chrome?: "system" | "none" }): Promise<ClawdeskUIWindowState>;
    setPosition(x: number, y: number): Promise<ClawdeskUIWindowState>;
    setPlacement(placement: ClawdeskUIWindowPlacement): Promise<ClawdeskUIWindowState>;
    setRelativeTo(anchor: ClawdeskUIBounds, options: ClawdeskUIRelativePlacement): Promise<ClawdeskUIWindowState>;
    setSize(width: number, height: number): Promise<ClawdeskUIWindowState>;
    setAlwaysOnTop(alwaysOnTop: boolean): Promise<ClawdeskUIWindowState>;
    setDraggable(enabled: boolean): Promise<ClawdeskUIWindowState>;
    waitUntilClosed(): Promise<ClawdeskUIWindowState>;
    control(id: string): ClawdeskUIControlHandle;
    on(type: ClawdeskUIEventSelector, listener: ClawdeskUIEventListener): ClawdeskUIUnsubscribe;
  }

  interface ClawdeskUIToastHandle {
    readonly id: string;
    update(patch: Partial<ClawdeskUIToastOptions>): Promise<{
      applied: boolean;
      reason?: "closed";
      state: ClawdeskUIWindowState;
    }>;
    close(): Promise<ClawdeskUIWindowState>;
    getState(): Promise<ClawdeskUIWindowState>;
    waitUntilClosed(): Promise<ClawdeskUIWindowState>;
  }

  interface ClawdeskUI {
    /** Preferred OpenDesk-owned transient feedback API. */
    toast(messageOrOptions: string | ClawdeskUIToastOptions): Promise<ClawdeskUIToastHandle>;
    /** @deprecated Use toast(). */
    notify(messageOrOptions: string | ClawdeskUIToastOptions): Promise<ClawdeskUIToastHandle>;
    getCapabilities(): ClawdeskUICapabilities;
    probeCapabilities(): Promise<ClawdeskUICapabilities>;
    createWindow(spec: ClawdeskUIWindowSpec): Promise<ClawdeskUIWindowHandle>;
    /** SHA-256-pinned local HTML, on macOS 11+ or Windows x64 with WebView2. */
    createTrustedWindow(spec: ClawdeskUITrustedWindowSpec): Promise<ClawdeskUITrustedWindowHandle>;
    closeAll(): Promise<void>;
    on(type: ClawdeskUIEventSelector, listener: ClawdeskUIEventListener): ClawdeskUIUnsubscribe;
  }

  /** Lowercase ui owns OpenDesk Custom UI. It is distinct from uppercase UI desktop automation. */
  var ui: ClawdeskUI;

  // Canonical documentation uses these concise public names.
  type TrustedJSON = ClawdeskUITrustedJSON;
  type TrustedWindowSpec = ClawdeskUITrustedWindowSpec;
  type TrustedWindowHandle = ClawdeskUITrustedWindowHandle;
  type ToastOptions = ClawdeskUIToastOptions;
  type ToastHandle = ClawdeskUIToastHandle;
  type NotificationOptions = ClawdeskUIToastOptions;
  type NotificationHandle = ClawdeskUIToastHandle;
  type WindowSpec = ClawdeskUIWindowSpec;
  type WindowHandle = ClawdeskUIWindowHandle;
  type ControlHandle = ClawdeskUIControlHandle;
  type Capabilities = ClawdeskUICapabilities;
  type EventType = ClawdeskUIEventType;
  type UIEvent = ClawdeskUIEvent;
}
