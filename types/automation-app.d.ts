export {};

declare global {
  interface OpenDeskAppShellCapabilities {
    enabled: boolean;
    available: boolean;
    reason?: string;
    packageId?: string;
    mainWindowId?: string;
    closeBehavior?: "hide" | "quit";
    guardQuit?: boolean;
    /** True only for the managed macOS Prompt Shortcuts Dock helper. */
    dockReopen?: boolean;
  }

  interface OpenDeskAppActionEvent {
    id: string;
    source: "tray-primary" | "tray-menu" | "second-instance" | "app-activation" | string;
    /** Optional host observation timestamp for diagnostic correlation. */
    observedAtMs?: number;
    /** Optional managed macOS host generation for diagnostic correlation. */
    nativeGeneration?: number;
  }

  interface OpenDeskAppMenuItemPatch {
    label?: string;
    enabled?: boolean;
    visible?: boolean;
  }

  type OpenDeskAppTrayPatch = { icon: string; tooltip?: string } | { icon?: string; tooltip: string };

  type OpenDeskAppAutomationScope = "metadata.read" | "content.read" | "config.write";

  interface OpenDeskAppAutomationAnnotations {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  }

  interface OpenDeskAppAutomationExample {
    name?: string;
    description?: string;
    input: Record<string, unknown>;
    output?: unknown;
  }

  interface OpenDeskAppAutomationJSONSchema {
    type?: string;
    description?: string;
    properties?: Record<string, unknown>;
    required?: string[];
    items?: unknown;
    enum?: unknown[];
    const?: unknown;
    anyOf?: unknown[];
    oneOf?: unknown[];
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    minimum?: number;
    maximum?: number;
    minItems?: number;
    maxItems?: number;
    minProperties?: number;
    additionalProperties?: boolean | Record<string, unknown>;
    default?: unknown;
    [key: string]: unknown;
  }

  interface OpenDeskAppAutomationIdentity {
    packageId: string;
    packagePath: string;
    libraryPath: string;
    packageFingerprint?: string;
    pid?: number;
    generation: number;
  }

  interface OpenDeskAppAutomationInvocation {
    readonly identity: OpenDeskAppAutomationIdentity;
    readonly clientId: string;
    readonly grantId: string;
    readonly scopes: OpenDeskAppAutomationScope[];
    newID(): string;
    fence<T>(fn: () => T): T;
    commit<T>(fn: () => T): T;
    replace<T>(fn: () => T): T;
  }

  interface OpenDeskAppAutomationOperation<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
    name: string;
    version: number;
    scopes: OpenDeskAppAutomationScope[];
    description?: string;
    annotations?: OpenDeskAppAutomationAnnotations;
    examples?: OpenDeskAppAutomationExample[];
    inputSchema: OpenDeskAppAutomationJSONSchema;
    outputSchema: OpenDeskAppAutomationJSONSchema;
    handler: (input: TInput, invocation: OpenDeskAppAutomationInvocation) => TOutput | Promise<TOutput>;
  }

  interface OpenDeskAppAutomationRegistration {
    libraryPath: string;
    operations: OpenDeskAppAutomationOperation[];
  }

  interface OpenDeskAppAutomationHandle {
    readonly ref: string;
    readonly identity: OpenDeskAppAutomationIdentity;
  }

  interface OpenDeskAppAutomationSchemaOptions {
    required?: string[];
    optional?: string[];
    additionalProperties?: boolean | Record<string, unknown>;
    description?: string;
  }

  interface OpenDeskAppAutomationSchemaBuilder {
    (properties?: Record<string, OpenDeskAppAutomationJSONSchema>, requiredOrOptions?: string[] | OpenDeskAppAutomationSchemaOptions): OpenDeskAppAutomationJSONSchema;
    empty(): OpenDeskAppAutomationJSONSchema;
    string(maxLengthOrOptions?: number | { minLength?: number; maxLength?: number; pattern?: string; enum?: string[]; description?: string }): OpenDeskAppAutomationJSONSchema;
    id(options?: { minLength?: number; maxLength?: number; pattern?: string; description?: string }): OpenDeskAppAutomationJSONSchema;
    integer(options?: { minimum?: number; maximum?: number; description?: string }): OpenDeskAppAutomationJSONSchema;
    number(options?: { minimum?: number; maximum?: number; description?: string }): OpenDeskAppAutomationJSONSchema;
    boolean(options?: { description?: string }): OpenDeskAppAutomationJSONSchema;
    array(items: OpenDeskAppAutomationJSONSchema, maxItemsOrOptions?: number | { minItems?: number; maxItems?: number; description?: string }): OpenDeskAppAutomationJSONSchema;
    nullable(schema: OpenDeskAppAutomationJSONSchema): OpenDeskAppAutomationJSONSchema;
    enumOf<T extends string | number>(values: readonly T[], options?: { description?: string }): OpenDeskAppAutomationJSONSchema;
    okOrError(successProperties?: Record<string, OpenDeskAppAutomationJSONSchema>, required?: string[]): OpenDeskAppAutomationJSONSchema;
  }

  interface OpenDeskAppAutomationReadOperationSpec<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
    name: string;
    version?: number;
    scopes?: Array<"metadata.read" | "content.read">;
    description?: string;
    annotations?: OpenDeskAppAutomationAnnotations;
    examples?: OpenDeskAppAutomationExample[];
    inputSchema?: OpenDeskAppAutomationJSONSchema;
    outputSchema: OpenDeskAppAutomationJSONSchema;
    fence?: boolean;
    handler: (input: TInput, invocation: OpenDeskAppAutomationInvocation) => TOutput | Promise<TOutput>;
  }

  interface OpenDeskAppAutomationWriteOperationSpec<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
    name: string;
    version?: number;
    scopes?: OpenDeskAppAutomationScope[];
    description?: string;
    annotations?: OpenDeskAppAutomationAnnotations;
    examples?: OpenDeskAppAutomationExample[];
    inputSchema: OpenDeskAppAutomationJSONSchema;
    outputSchema: OpenDeskAppAutomationJSONSchema;
    handler: (input: TInput, invocation: OpenDeskAppAutomationInvocation) => TOutput | Promise<TOutput>;
  }

  interface OpenDeskAppAutomationTransactionContext {
    readonly principal: string;
    readonly revision: number;
    readonly input: Record<string, unknown>;
    readonly invocation: OpenDeskAppAutomationInvocation;
  }

  interface OpenDeskAppAutomationTransactionPlan<TState = unknown> {
    unchanged?: boolean;
    changes: Array<Record<string, unknown>>;
    nextState: TState;
    inversePlan?: (currentState: TState) => { changes: Array<Record<string, unknown>>; nextState: TState; metadata?: Record<string, unknown> };
    metadata?: Record<string, unknown>;
  }

  interface OpenDeskAppAutomationTransactionConfig<TState = unknown> {
    prefix: string;
    version?: number;
    getRevision: () => number;
    getState: () => TState;
    planPreview: (operations: Array<Record<string, unknown>>, context: OpenDeskAppAutomationTransactionContext) => OpenDeskAppAutomationTransactionPlan<TState>;
    commitState: (nextState: TState, nextRevision: number, meta: Record<string, unknown>) => void;
    afterCommit?: (receipt: Record<string, unknown>) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;
    patchSchema: OpenDeskAppAutomationJSONSchema;
    changeSchema?: OpenDeskAppAutomationJSONSchema;
    uiSchema?: OpenDeskAppAutomationJSONSchema;
    maxOperationsPerPreview?: number;
    previewTtlMs?: number;
    maxPendingPreviews?: number;
    maxReceipts?: number;
    enableUndo?: boolean;
    descriptions?: { preview?: string; apply?: string; status?: string; undo?: string };
    examples?: { preview?: OpenDeskAppAutomationExample[]; apply?: OpenDeskAppAutomationExample[]; status?: OpenDeskAppAutomationExample[]; undo?: OpenDeskAppAutomationExample[] };
  }

  interface OpenDeskAppAutomation {
    readonly available: boolean;
    monotonicMs(): number;
    register(registration: OpenDeskAppAutomationRegistration): OpenDeskAppAutomationHandle;
    readonly schema: OpenDeskAppAutomationSchemaBuilder;
    readOperation<TInput = Record<string, unknown>, TOutput = Record<string, unknown>>(spec: OpenDeskAppAutomationReadOperationSpec<TInput, TOutput>): OpenDeskAppAutomationOperation<TInput, TOutput>;
    writeOperation<TInput = Record<string, unknown>, TOutput = Record<string, unknown>>(spec: OpenDeskAppAutomationWriteOperationSpec<TInput, TOutput>): OpenDeskAppAutomationOperation<TInput, TOutput>;
    createTransactionOperations<TState = unknown>(config: OpenDeskAppAutomationTransactionConfig<TState>): OpenDeskAppAutomationOperation[];
  }

  interface OpenDeskAutomationApp {
    getCapabilities(): OpenDeskAppShellCapabilities;
    onAction(handler: (event: OpenDeskAppActionEvent) => void | Promise<void>, options?: { guardQuit?: boolean }): () => void;
    updateMenuItem(id: string, patch: OpenDeskAppMenuItemPatch): Promise<void>;
    updateTray(patch: OpenDeskAppTrayPatch): Promise<void>;
    quit(): Promise<void>;
    readonly automation: OpenDeskAppAutomation;
  }

  var automation: {
    readonly app: OpenDeskAutomationApp;
  };
}
