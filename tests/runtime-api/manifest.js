// Versioned, machine-readable Runtime API catalog source. The conformance run
// serializes this exact expanded catalog as catalog.snapshot.json and fingerprints
// it; no fixed method count is used as a pass condition.

globalThis.RuntimeAPIObjects = {
  BrowserDOM: {
    docs: 'docs/api/browser-dom.md', types: 'types/BrowserDOM.d.ts',
    source: 'automation/browser_dom.go + automation/browser_core_adapter.mjs',
    status: 'experimental-local', platforms: ['darwin'], authorization: 'explicit-host-origin-tab',
    methods: ['status', 'tabs', 'observe', 'locate', 'read', 'act', 'wait', 'verify', 'close'],
  },
  page: { docs: 'docs/api/page.md', types: 'types/page.d.ts', source: 'automation/page.go + polyfills/000-page.js', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [
    'screenshot', 'captureScreen', 'goto', 'openURL', 'openApp', 'openURLInApp', 'title', 'url',
    'waitFor', 'waitForTimeout', 'waitForNavigation', 'waitForFunction', 'waitForAll',
    'checkPermissions', 'requestPermissions', 'ensurePermissions', 'ensureMacPermissions',
    'checkScreenshotPermissions', 'openMacOSPrivacySettings', 'requestMacPermissions',
    'requestMacAutomationPermission',
  ], compatibilityMethods: ['browser', 'context'] },
  mouse: { docs: 'docs/api/mouse.md', types: 'types/mouse.d.ts', source: 'automation/mouse.go + polyfills/005-geometry.js', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: ['click', 'clickPoint', 'clickForPID', 'move', 'down', 'up', 'getPos', 'wheel'] },
  keyboard: { docs: 'docs/api/input.md', types: 'types/keyboard.d.ts', source: 'automation/keyboard.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: ['type', 'press', 'down', 'up', 'combination'] },
  Recorder: {
    docs: 'docs/api/recorder-runtime.md', types: 'types/recorder.d.ts',
    source: 'automation/recorder*.go + polyfills/008-recorder.js', status: 'experimental-local',
    platforms: ['darwin', 'windows', 'linux'],
    authorization: 'explicit-local-capture',
    methods: ['getCapabilities', 'start', 'buildActions', 'generateScript'],
    sessionMethods: ['status', 'pause', 'resume', 'excludeControlClick', 'stop'],
  },
  Webhook: {
    docs: 'docs/api/webhook.md', types: 'types/Webhook.d.ts',
    source: 'automation/webhook.go + polyfills/009-webhook.js', status: 'local',
    platforms: ['darwin', 'linux', 'windows'], authorization: 'trusted-local-script-app-ai', methods: ['listen'],
    example: 'examples/local-webhook-order-query/main.js',
    handle: { family: 'WebhookHandle', typeName: 'OpenDeskWebhookHandle', methods: ['requestHeaders', 'close'] },
  },
  globalShortcut: { docs: 'docs/api/global-shortcut.md', types: 'types/globalShortcut.d.ts', source: 'automation/global_shortcut.go', status: 'stable', platforms: ['darwin', 'windows'], methods: ['register', 'unregister', 'isRegistered', 'unregisterAll'] },
  Events: { docs: 'docs/api/events.md', types: 'types/Events.d.ts', source: 'automation/desktop_events.go', status: 'experimental', platforms: ['darwin', 'linux', 'windows'], methods: ['on', 'once', 'getCapabilities'] },
  App: { docs: 'docs/api/app.md', types: 'types/App.d.ts', source: 'automation/app.go + automation/app_name.go + automation/app_backend*.go', status: 'experimental', platforms: ['darwin', 'linux', 'windows'], methods: [
    'launch', 'get', 'list', 'isRunning', 'waitForLaunch', 'waitForExit', 'terminate', 'restart', 'getCapabilities',
  ] },
	// automation.app is an App Mode capability handle, not the existing App
	// global that controls external desktop applications.
	automation: {
		docs: 'docs/api/app-shell.md', types: 'types/automation-app.d.ts', source: 'automation/app_shell.go + pkg/appshell',
		status: 'app-mode', platforms: ['darwin', 'windows'], methods: [], properties: ['app'],
		handle: { family: 'automation.app', typeName: 'OpenDeskAutomationApp', methods: ['getCapabilities', 'onAction', 'updateMenuItem', 'updateTray', 'quit'] },
	},
  Accessibility: {
    docs: 'docs/api/accessibility.md', types: 'types/Accessibility.d.ts',
    source: 'automation/accessibility.go + automation/accessibility_runtime.go + automation/accessibility_backend*.go',
    status: 'experimental-local', platforms: ['darwin', 'windows'],
    authorization: 'local',
    roles: ['application', 'window', 'button', 'checkbox', 'radioButton', 'textField', 'staticText', 'menuBar', 'menu', 'menuItem', 'group', 'list', 'listItem', 'table', 'row', 'cell', 'unknown'],
    methods: ['getCapabilities', 'snapshot', 'find', 'read', 'perform', 'release'],
  },
  Notifications: { docs: 'docs/api/notifications.md', types: 'types/Notifications.d.ts', source: 'automation/notifications.go + automation/notifications_backend*.go', status: 'experimental', platforms: ['darwin'], methods: [
    'list', 'waitFor', 'dismiss', 'getCapabilities',
  ] },
  touchscreen: { docs: 'docs/api/input.md', types: 'types/touchscreen.d.ts', source: 'automation/touchscreen.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: ['tap'] },
  window: { docs: 'docs/api/window.md', types: 'types/window.d.ts', source: 'automation/window_manager_core.go + automation/window_manager*.go + automation/window_app_watch*.go + polyfills/003-window.js', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [
    'getCapabilities', 'getActiveWindow', 'getAppWindow', 'watchAppWindow', 'getWindowByTitle', 'getFocusWindow', 'focus', 'setWindowBounds',
    'setWidth', 'setHeight', 'maximize', 'minimize', 'restore', 'restoreByPID',
    'minimizeByPID', 'maximizeByPID', 'closeWindow', 'closeActiveWindow', 'kill',
    'title', 'getTitle', 'content', 'getContent', 'list', 'get', 'wait', 'current', 'activate', 'setAlwaysOnTop',
    'unsetTopMost', 'bringToTop', 'js_beautify',
  ], methodMetadata: {
    list: { status: 'stable-with-experimental-target-query' },
    get: { status: 'experimental' },
    wait: { status: 'experimental' },
    getAppWindow: { status: 'experimental', platforms: ['darwin'] },
    watchAppWindow: { status: 'experimental', platforms: ['darwin'] },
    current: { status: 'experimental', platforms: ['darwin', 'windows'] },
    activate: { status: 'experimental', platforms: ['darwin', 'windows'] },
  } },
  Screen: { docs: 'docs/api/screen.md', types: 'types/Screen.d.ts', source: 'automation/screen.go + automation/screen_capture.go', status: 'stable-with-experimental-capture', platforms: ['darwin', 'linux', 'windows'], methods: [
    'getWidth', 'getHeight', 'getDisplays', 'getPrimaryDisplay', 'getDisplay',
    'getDisplayCapabilities', 'getDisplayMode', 'listDisplayModes', 'setDisplayMode',
    'getVirtualBounds', 'pixel', 'pixels', 'screenshot', 'selectRegion', 'startRecording',
    'getCaptureCapabilities',
  ] },
  System: { docs: 'docs/api/system.md', types: 'types/System.d.ts', source: 'automation/system.go + automation/system_environment.go + polyfills/000-systemBase.js', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [
    'delay', 'getPlatformInfo', 'getEnv', 'hasEnv', 'getSessionCapabilities', 'getSessionState', 'lock', 'logout', 'startScreenSaver',
    'getSystemInfo', 'getProcessList', 'killProcess', 'getNetworkInterfaces',
    'getNetworkConnections', 'getPowerInfo', 'shutdown', 'restart', 'sleep',
    'getDirectoryContents', 'getExecutablePath', 'getWorkingDirectory', 'getUserInfo',
    'isAdministrator', 'getSystemMetrics', 'getFingerprint', 'toJSON',
  ], properties: ['product'] },
  Execution: { docs: 'docs/api/execution.md', types: 'types/Execution.d.ts', source: 'pkg/execution/runner.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [], properties: [
    'id', 'executionId', 'input', 'workdir', 'env', 'stack', 'artifactDir', 'source', 'ext', 'scriptHash', 'scriptPath', 'scriptDir', 'activationSource',
  ] },
  Command: { docs: 'docs/api/command.md', types: 'types/Command.d.ts', source: 'automation/command.go + automation/command_*.go', status: 'local', platforms: ['darwin', 'linux', 'windows'], methods: ['getCapabilities', 'run'] },
  LLM: { docs: 'docs/api/llm.md', types: 'types/LLM.d.ts', source: 'polyfills/008-ai-runtime.js + automation/http.go', status: 'p0', platforms: ['darwin', 'linux', 'windows'], methods: ['getCapabilities', 'generate'] },
  Agent: { docs: 'docs/api/agent.md', types: 'types/Agent.d.ts', source: 'polyfills/008-ai-runtime.js + automation/command.go + automation/command_*.go', status: 'local', platforms: ['darwin', 'linux', 'windows'], methods: ['getCapabilities', 'run'] },
  path: { docs: 'docs/api/path.md', types: 'types/path.d.ts', source: 'automation/path.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [
    'join', 'resolve', 'normalize', 'dirname', 'basename', 'extname', 'relative', 'isAbsolute',
  ], properties: ['sep', 'delimiter'] },
  File: { docs: 'docs/api/file.md', types: 'types/File.d.ts', source: 'automation/file.go + automation/file_stat.go + automation/file_json.go + automation/file_json_io.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [
    'path', 'realPath', 'cwd', 'create', 'createIfNotExists', 'createWithDirs', 'exists', 'stat', 'ensureDir',
    'read', 'readBytes', 'write', 'writeNew', 'append', 'writeBytes', 'appendBytes', 'copy',
    'renameWithoutExtension', 'rename', 'move', 'getExtension', 'getName',
    'getNameWithoutExtension', 'remove', 'removeDir', 'listDir', 'isFile', 'isDir',
    'isEmptyDir', 'getHumanReadableSize', 'getSimplifiedPath', 'join', 'open', 'readJSON', 'writeJSON',
  ] },
  // SQLite itself exposes only open(). The database operations below are
  // methods of the execution-owned handle returned by that Promise, not
  // nonexistent SQLite.query()/exec()/batch()/close() globals.
  SQLite: {
    docs: 'docs/api/sqlite.md', types: 'types/sqlite.d.ts', source: 'automation/sqlite.go',
    status: 'local', platforms: ['darwin', 'linux', 'windows'], methods: ['open'],
    handle: {
      family: 'SQLiteDatabase', typeName: 'OpenDeskSQLiteDatabase',
      methods: ['query', 'exec', 'batch', 'close'],
    },
  },
  AppStorage: { docs: 'docs/api/storage.md', types: 'types/AppStorage.d.ts', source: 'automation/storage.go', status: 'secondary', platforms: ['darwin', 'linux', 'windows'], methods: ['getItem', 'setItem', 'removeItem', 'clear', 'getLength', 'key'] },
  clipboard: { docs: 'docs/api/clipboard.md', types: 'types/clipboard.d.ts', source: 'automation/clipboard.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: ['copy', 'paste', 'clear', 'read', 'write', 'stageText', 'getFormats', 'getCapabilities'] },
  console: { docs: 'docs/api/global-apis.md', types: 'types/console.d.ts', source: 'automation/console.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [
    'log', 'info', 'warn', 'error', 'debug', 'table', 'group', 'groupEnd', 'time',
    'timeEnd', 'clear',
  ] },
  crypto: { docs: 'docs/api/global-apis.md', types: 'types/global.d.ts', source: 'automation/web_crypto.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [
    'getRandomValues', 'randomUUID',
  ] },
  http: { docs: 'docs/api/http.md', types: 'types/http.d.ts', source: 'automation/http.go + automation/http_download.go', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: ['request', 'get', 'post', 'download'] },
  NativeExtensions: {
    docs: 'docs/api/native-extension.md', types: 'types/NativeExtension.d.ts', source: 'automation/native_extensions.go',
    status: 'experimental', platforms: ['darwin', 'linux', 'windows'], optional: true,
    methods: ['list', 'get', 'diagnostics'],
    dynamicMethods: [
      { path: 'goBasic.hello', types: 'examples/native-extensions/go-basic/types/index.d.ts', platforms: ['darwin', 'linux', 'windows'], tiers: ['unit'] },
      { path: 'goBasic.add', types: 'examples/native-extensions/go-basic/types/index.d.ts', platforms: ['darwin', 'linux', 'windows'], tiers: ['unit'] },
      { path: 'macosVision.ocr', types: 'examples/native-extensions/macos-vision/types/index.d.ts', platforms: ['darwin'], tiers: [] },
    ],
  },
  axios: { docs: 'docs/api/http.md', types: 'types/axios.d.ts', source: 'polyfills/004-axios.js', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: ['request', 'get', 'post', 'put', 'delete', 'patch'] },
  Geometry: { docs: 'docs/api/geometry.md', types: 'types/Geometry.d.ts', source: 'polyfills/005-geometry.js + polyfills/007-geometry-layout.js', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: ['rect', 'center', 'pointOffset', 'pointPercent', 'regionOffset', 'regionPercent', 'regionByEdges', 'inset', 'anchorPoint', 'contains', 'intersect'] },
  UI: {
    docs: 'docs/api/desktop-ui.md', types: 'types/UI.d.ts',
    source: 'polyfills/006-ui.js + polyfills/011-ui-targets.js + polyfills/012-ui-scope-locator.js + polyfills/013-ui-perception.js + automation/accessibility.go + automation/accessibility_menu.go',
    status: 'stable-with-experimental-scope-locator', platforms: ['darwin', 'linux', 'windows'],
    methods: ['within', 'getCapabilities', 'getValue', 'setValue', 'findTexts', 'findTextMatches', 'findText', 'hasText', 'readText', 'tapText', 'tapTexts', 'tapTargets', 'waitText', 'waitTextGone', 'findImages', 'findImage', 'tapImage', 'getMenuItems', 'findMenuItem', 'tapMenuItem'],
    methodMetadata: {
      within: {
        source: 'polyfills/012-ui-scope-locator.js + polyfills/003-window.js', docs: 'docs/api/desktop-ui.md', types: 'types/UI.d.ts',
        status: 'experimental-local', platforms: ['darwin', 'linux', 'windows'],
      },
      getValue: { source: 'polyfills/006-ui.js', docs: 'docs/api/desktop-ui.md', types: 'types/UI.d.ts', status: 'experimental-local', platforms: ['darwin', 'windows'] },
      setValue: { source: 'polyfills/006-ui.js', docs: 'docs/api/desktop-ui.md', types: 'types/UI.d.ts', status: 'experimental-local', platforms: ['darwin', 'windows'] },
      readText: {
        source: 'polyfills/013-ui-perception.js + automation/accessibility.go + automation/vision.go', docs: 'docs/api/desktop-ui.md', types: 'types/UI.d.ts',
        status: 'experimental-local', platforms: ['darwin', 'windows'],
      },
      tapTexts: {
        source: 'polyfills/006-ui.js + automation/accessibility.go', docs: 'docs/api/desktop-ui.md', types: 'types/UI.d.ts',
        status: 'stable-with-experimental-sequence-wait-and-runtime-owned-native-resolution',
        platforms: ['darwin', 'linux', 'windows'], nativeResolutionPlatforms: ['darwin', 'windows'],
      },
      tapTargets: {
        source: 'polyfills/006-ui.js + polyfills/011-ui-targets.js', docs: 'docs/api/desktop-ui.md', types: 'types/UI.d.ts',
        status: 'experimental-semantic-with-legacy-native-compatibility', platforms: ['darwin', 'linux', 'windows'], nativeSemanticPlatforms: ['darwin', 'windows'],
      },
      getMenuItems: { docs: 'docs/api/desktop-ui.md', status: 'experimental-local', platforms: ['darwin', 'windows'] },
      findMenuItem: { docs: 'docs/api/desktop-ui.md', status: 'experimental-local', platforms: ['darwin', 'windows'] },
      tapMenuItem: { docs: 'docs/api/desktop-ui.md', status: 'experimental-local', platforms: ['darwin', 'windows'] },
    },
  },
  OCR: { docs: 'docs/api/vision.md', types: 'types/Vision.d.ts', source: 'automation/ocr.go', status: 'secondary', platforms: ['darwin', 'linux', 'windows'], methods: ['extractText'] },
  Vision: { docs: 'docs/api/vision.md', types: 'types/Vision.d.ts', source: 'automation/vision.go', status: 'secondary', platforms: ['darwin', 'linux', 'windows'], methods: ['runOCR', 'detectUI', 'getCapabilities', 'analyzeLayout', 'annotateRegions'] },
  ImageColor: { docs: 'docs/api/image-color.md', types: 'types/ImageColor.d.ts', source: 'automation/imageColor.go', status: 'secondary', platforms: ['darwin', 'linux', 'windows'], methods: [
    'findPos', 'findImage', 'findImages', 'diff', 'loadBase64', 'resize', 'clip', 'pixel', 'findColor', 'findColorBlocks',
    'hasColor', 'isGray', 'getSize', 'save', 'findRedChannel', 'findGreenChannel',
    'findBlueChannel', 'toRGB', 'toRGBA', 'toHSL', 'toHSLA', 'isColorSimilar', 'analyzeLayout',
  ] },
  Sound: { docs: 'docs/api/sound.md', types: 'types/Sound.d.ts', source: 'automation/sound.go', status: 'secondary', platforms: ['darwin', 'linux', 'windows'], methods: ['playSuccess', 'playFail', 'playWarning', 'playError', 'playCaptcha', 'playSound', 'play', 'start', 'playAsync', 'stop', 'stopAll', 'getActive'] },
  Audio: { docs: 'docs/api/audio.md', types: 'types/Audio.d.ts', source: 'automation/audio.go + automation/audio_pattern_runtime.go', status: 'experimental', platforms: ['darwin', 'linux', 'windows'], methods: [
    'getVolume', 'setVolume', 'isMuted', 'mute', 'unmute', 'toggleMute', 'getOutputDevices',
    'getInputDevices', 'getDefaultOutput', 'getDefaultInput', 'watchSound', 'waitForSound', 'getCapabilities',
  ] },
  Dialog: { docs: 'docs/api/dialog.md', types: 'types/dialog.d.ts', source: 'automation/dialog.go', status: 'conditional', platforms: ['darwin', 'linux', 'windows'], methods: ['alert', 'confirm', 'prompt', 'getCapabilities'] },
  ui: {
    docs: 'docs/api/ui.md', types: 'types/CustomUI.d.ts',
    source: 'automation/custom_ui.go + automation/custom_ui_notify.go + polyfills/000-ui.js',
    status: 'conditional', platforms: ['darwin', 'linux', 'windows'],
    methods: ['toast', 'notify', 'getCapabilities', 'createWindow', 'closeAll', 'on'],
    methodMetadata: {
      toast: { source: 'polyfills/000-ui.js + automation/custom_ui_notify.go', docs: 'docs/api/notify.md' },
      notify: { docs: 'docs/api/notify.md', status: 'compatibility' },
    },
  },
  FloatingWindow: { docs: 'docs/api/ui.md', types: 'types/FloatingWindow.d.ts', source: 'automation/floating_window.go + automation/floating_window_controls.go', status: 'conditional', platforms: ['darwin', 'linux', 'windows'], optional: true, methods: ['constructor', 'addButton', 'addLabel', 'addSwitch', 'addCheckbox', 'addInput', 'addSelect', 'addSlider', 'addSegmentedControl', 'addProgress', 'addSeparator', 'addSpacer', 'removeButton', 'replaceButtons', 'removeLabel', 'removeControl', 'updateButton', 'updateLabel', 'updateControl', 'getButtonState', 'getLabelState', 'getControlState', 'getState', 'show', 'hide', 'close', 'setPosition', 'setPlacement', 'onButtonClick', 'onControlChange', 'onError', 'setAlwaysOnTop', 'setDraggable', 'on', 'waitUntilClosed', 'run'], labelOptions: ['width', 'alignment', 'verticalAlignment', 'tone'], labelStateFields: ['id', 'text', 'width', 'alignment', 'verticalAlignment', 'tone', 'revision', 'renderedText', 'truncated', 'accessibilityName', 'accessibilityRole', 'accessibilityValue', 'renderedTextBounds', 'localBounds', 'screenBounds'] },
  global: { docs: 'docs/api/global-apis.md', types: 'types/global.d.ts', source: 'polyfills', status: 'stable', platforms: ['darwin', 'linux', 'windows'], methods: [
    'notify', 'alert', 'confirm', 'prompt', 'copyToClipboard', 'getClipboard', 'AbortController', 'setTimeout', 'clearTimeout',
    'setInterval', 'clearInterval', 'delay', 'sleep', 'sleepSeconds', 'requestAnimationFrame',
    'cancelAnimationFrame', 'queueMicrotask', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder',
    'ReadableStream', 'WritableStream', 'TransformStream',
  ] },
};

const unitBehavior = new Set([
  ...RuntimeAPIObjects.page.methods.filter((method) => !['captureScreen', 'openMacOSPrivacySettings', 'requestMacAutomationPermission'].includes(method)).map((method) => 'page.' + method),
  ...RuntimeAPIObjects.mouse.methods.map((method) => 'mouse.' + method),
  ...RuntimeAPIObjects.keyboard.methods.map((method) => 'keyboard.' + method),
  ...RuntimeAPIObjects.Recorder.methods.map((method) => 'Recorder.' + method),
  ...RuntimeAPIObjects.Webhook.methods.map((method) => 'Webhook.' + method),
  ...RuntimeAPIObjects.Webhook.handle.methods.map((method) => 'WebhookHandle.' + method),
  ...RuntimeAPIObjects.Events.methods.map((method) => 'Events.' + method),
  ...RuntimeAPIObjects.App.methods.map((method) => 'App.' + method),
	'automation.app',
	...RuntimeAPIObjects.automation.handle.methods.map((method) => 'automation.app.' + method),
  ...RuntimeAPIObjects.Accessibility.methods.map((method) => 'Accessibility.' + method),
  ...RuntimeAPIObjects.Notifications.methods.map((method) => 'Notifications.' + method),
  'window.getAppWindow', 'window.watchAppWindow', 'window.getCapabilities', 'window.list', 'window.get', 'window.wait', 'window.current', 'window.activate', 'window.setAlwaysOnTop', 'window.unsetTopMost', 'window.js_beautify',
  ...RuntimeAPIObjects.Screen.methods.filter((method) => method !== 'screenshot').map((method) => 'Screen.' + method),
  ...RuntimeAPIObjects.System.methods.filter((method) => !['killProcess', 'shutdown', 'restart', 'sleep'].includes(method)).map((method) => 'System.' + method),
  ...RuntimeAPIObjects.System.properties.map((property) => 'System.' + property),
  ...RuntimeAPIObjects.Execution.properties.map((property) => 'Execution.' + property),
  ...RuntimeAPIObjects.Command.methods.map((method) => 'Command.' + method),
  ...RuntimeAPIObjects.LLM.methods.map((method) => 'LLM.' + method),
  ...RuntimeAPIObjects.Agent.methods.map((method) => 'Agent.' + method),
  ...RuntimeAPIObjects.path.methods.map((method) => 'path.' + method),
  ...RuntimeAPIObjects.path.properties.map((property) => 'path.' + property),
  ...RuntimeAPIObjects.File.methods.filter((method) => !['readJSON', 'writeJSON'].includes(method)).map((method) => 'File.' + method),
  'File.readJSON', 'File.writeJSON',
  'SQLite.open',
  ...RuntimeAPIObjects.SQLite.handle.methods.map((method) => 'SQLiteDatabase.' + method),
  ...RuntimeAPIObjects.AppStorage.methods.filter((method) => method !== 'clear').map((method) => 'AppStorage.' + method),
  ...['read', 'write', 'stageText', 'getFormats', 'getCapabilities'].map((method) => 'clipboard.' + method),
  ...RuntimeAPIObjects.console.methods.map((method) => 'console.' + method),
  ...RuntimeAPIObjects.crypto.methods.map((method) => 'crypto.' + method),
  ...RuntimeAPIObjects.Geometry.methods.map((method) => 'Geometry.' + method),
  ...RuntimeAPIObjects.UI.methods.map((method) => 'UI.' + method),
  'http.request', 'http.download', 'NativeExtensions.list', 'NativeExtensions.get', 'NativeExtensions.diagnostics', 'OCR.extractText', 'Vision.runOCR', 'Vision.detectUI', 'Vision.getCapabilities', 'Vision.analyzeLayout', 'Vision.annotateRegions',
  ...RuntimeAPIObjects.ImageColor.methods.map((method) => 'ImageColor.' + method),
  'Sound.playSound', 'Sound.play', 'Sound.start', 'Sound.playAsync', 'Sound.stop', 'Sound.stopAll', 'Sound.getActive',
  'Audio.setVolume', 'Audio.watchSound', 'Audio.waitForSound', 'Audio.getCapabilities',
  ...RuntimeAPIObjects.Dialog.methods.map((method) => 'Dialog.' + method),
  ...RuntimeAPIObjects.ui.methods.map((method) => 'ui.' + method),
  'global.notify', 'global.alert', 'global.confirm', 'global.prompt',
  ...['AbortController', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'delay', 'sleep', 'sleepSeconds', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'ReadableStream', 'WritableStream', 'TransformStream'].map((method) => 'global.' + method),
]);

const liveBehavior = new Set([
  ...['screenshot', 'captureScreen', 'openApp', 'openURLInApp', 'title', 'url', 'checkPermissions',
    'requestPermissions', 'ensurePermissions', 'ensureMacPermissions',
    'checkScreenshotPermissions', 'requestMacPermissions'].map((method) => 'page.' + method),
  ...['click', 'move', 'down', 'up', 'getPos', 'wheel'].map((method) => 'mouse.' + method),
  ...RuntimeAPIObjects.keyboard.methods.map((method) => 'keyboard.' + method),
  'touchscreen.tap', 'Screen.screenshot',
  ...RuntimeAPIObjects.clipboard.methods.map((method) => 'clipboard.' + method),
  ...RuntimeAPIObjects.http.methods.map((method) => 'http.' + method),
  ...RuntimeAPIObjects.axios.methods.map((method) => 'axios.' + method),
  ...RuntimeAPIObjects.globalShortcut.methods.map((method) => 'globalShortcut.' + method),
  'global.copyToClipboard', 'global.getClipboard',
]);
const compositionBehavior = new Set([
  // These methods must prove their coordinate relationship in the relocated
  // Safari fixture, not merely return successfully in an isolated live call.
  'window.getActiveWindow', 'window.setWindowBounds',
]);
const customUIBehavior = new Set([
  ...RuntimeAPIObjects.ui.methods.map((method) => 'ui.' + method),
  ...RuntimeAPIObjects.FloatingWindow.methods.map((method) => 'FloatingWindow.' + method),
]);

const restricted = {
  'page.openMacOSPrivacySettings': 'opens System Settings',
  'page.requestMacAutomationPermission': 'may create an AppleEvents consent prompt',
  'mouse.clickForPID': 'requires a reviewed AXPress-capable native control and Accessibility permission',
  'window.closeWindow': 'closes an operator window',
  'window.closeActiveWindow': 'closes the active operator window',
  'window.kill': 'terminates a process',
  'window.getFocusWindow': 'repeats high-latency macOS focus enumeration; live routing uses getActiveWindow',
  'window.title': 'repeats high-latency macOS title enumeration; page.title is live-verified',
  'window.getTitle': 'repeats high-latency macOS title enumeration; getWindowByTitle is live-verified',
  'window.content': 'compatibility title accessor repeats slow macOS enumeration',
  'window.getContent': 'compatibility content accessor repeats slow macOS enumeration',
  'System.killProcess': 'terminates a process',
  'System.shutdown': 'powers off the host',
  'System.restart': 'restarts the host',
  'System.sleep': 'suspends the host',
  'System.lock': 'locks or requests locking the interactive session and can end the current automation path',
  'System.logout': 'terminates the interactive session and may discard unsaved work when force=true',
  'System.startScreenSaver': 'may immediately require a password under host policy; dedicated disposable-session smoke is required',
  'AppStorage.clear': 'would delete the operator persistent store',
  'NativeExtensions.goBasic.hello': 'starts one manifest-bound repository-owned Go extension process',
  'NativeExtensions.goBasic.add': 'starts one manifest-bound repository-owned Go extension process',
  'NativeExtensions.macosVision.ocr': 'starts one manifest-bound Apple Vision extension process and requires macOS plus a representative fixture',
  'global.notify': 'creates a real operating-system notification',
};
restricted['Command.run'] = 'runs a host command and is available only to a local script execution';
restricted['Agent.run'] = 'runs a configured external Agent CLI through Command and is available only to a trusted local execution';
for (const method of ['playSuccess', 'playFail', 'playWarning', 'playError', 'playCaptcha']) restricted['Sound.' + method] = 'plays audible system output';
for (const method of ['start', 'playAsync', 'stop', 'stopAll']) restricted['Sound.' + method] = 'starts or changes audible system output; use a dedicated playback lifecycle smoke';
for (const method of RuntimeAPIObjects.Audio.methods.filter((method) => !['getCapabilities', 'watchSound', 'waitForSound'].includes(method))) {
  restricted['Audio.' + method] = 'depends on or changes host audio device state; dedicated macOS smoke must restore control state and redact device names and UIDs';
}
for (const method of ['watchSound', 'waitForSound']) {
  restricted['Audio.' + method] = 'captures sensitive system-output content in memory; unit coverage is fail-closed and live validation requires a dedicated synthetic-audio fixture';
}
for (const method of ['snapshot', 'find', 'read', 'perform', 'release']) {
  restricted['Accessibility.' + method] = 'local execution-only native Accessibility access; unit coverage is limited to validation and local authorization/capability behavior until a dedicated native fixture supplies live evidence';
}
restricted['window.watchAppWindow'] = 'unit coverage validates arguments without native subscription; live KVO/AX delivery requires a coordinated exact-process fixture and independent revalidation';
restricted['UI.getMenuItems'] = 'local execution-only native menu observation; no native live tier is claimed without a dedicated application fixture';
restricted['UI.findMenuItem'] = 'local execution-only native menu observation; no native live tier is claimed without a dedicated application fixture';
restricted['UI.tapMenuItem'] = 'submits a native application menu action at most once and requires a dedicated foreground fixture for live evidence';
restricted['UI.getValue'] = 'reads one explicitly scoped native text value in a local execution and requires native Accessibility permission';
restricted['UI.setValue'] = 'submits one explicitly scoped native text mutation at most once and requires native Accessibility permission';
restricted['UI.tapTargets'] = 'submits each semantic step at most once through OCR or exact native Accessibility; resolver fallback is allowed only after deterministic pre-input OCR failures, and native semantic actions require a dedicated foreground fixture for live evidence';
for (const method of ['launch', 'terminate', 'restart']) restricted['App.' + method] = 'starts or terminates a real desktop application; dedicated fixture smoke owns the target lifecycle';
restricted['Notifications.list'] = 'may reveal own-app notification metadata or explicitly requested content; the formal unit gate validates arguments without reading host notifications';
restricted['Notifications.waitFor'] = 'waits on the own-app notification model and may explicitly return content; the formal unit gate validates arguments without changing host notification state';
restricted['Notifications.dismiss'] = 'removes an own-app notification; the formal unit gate validates arguments without changing host notification state';
for (const method of RuntimeAPIObjects.FloatingWindow.methods) restricted['FloatingWindow.' + method] = 'compact native toolbar facade is exposed only when Custom UI is explicitly authorized';
for (const method of RuntimeAPIObjects.window.methods) {
  const id = 'window.' + method;
  const hasSafeBehavior = ['getCapabilities', 'getActiveWindow', 'setWindowBounds', 'list', 'get', 'wait', 'current', 'setAlwaysOnTop', 'unsetTopMost', 'js_beautify'].includes(method);
  if (!hasSafeBehavior && !restricted[id]) {
    restricted[id] = 'generic macOS Accessibility enumeration or third-party window action is high-latency and only the verified foreground fixture route is live-tested';
  }
}


/*
 * BrowserDOM routes through an authorized, installed Core client, not the
 * in-memory legacy browser compatibility shim. The standalone Browser Core
 * and browser_dom.js tests do not yet qualify as a full Runtime catalog unit
 * or native-live tier. Keep each contract-only entry risk-gated until a
 * dedicated execution-scoped CI/live suite is registered.
 */
const browserDOMRisks = {
  status: 'may initialize a trusted local Browser Core client and expose connection/session diagnostics; no real installed Chrome tier is registered in the Runtime catalog',
  tabs: 'enumerates tabs within the authorized origin/session, potentially revealing navigation metadata; live Chrome must independently confirm scope enforcement',
  observe: 'can expose DOM text and page structure from an authorized frame; bounded/redacted live evidence and permission checks are required',
  locate: 'creates an execution-scoped opaque target from exact DOM semantics; uniqueness, frame/document identity and invalidation require live fixture evidence',
  read: 'may return sensitive DOM text or form value from an authorized target; no cross-document/stale reference reuse is permitted',
  act: 'submits a potentially non-idempotent browser fill or click; transport ACK does not prove business success, and uncertain actions must not be retried',
  wait: 'performs bounded observation on a real DOM target; navigation, staleness and timeout need installed Core lifecycle evidence',
  verify: 'reports only the requested DOM predicate; independent business success and sensitive data handling need live evidence',
  close: 'changes the execution-scoped Browser Core client lifecycle; resource release and race behavior need installed Core evidence',
};
for (const method of RuntimeAPIObjects.BrowserDOM.methods) {
  if (!Object.prototype.hasOwnProperty.call(browserDOMRisks, method)) {
    throw new Error('BrowserDOM contract-only risk rationale missing: ' + method);
  }
  restricted['BrowserDOM.' + method] = browserDOMRisks[method];
}

globalThis.RuntimeAPIManifest = [];
for (const [family, definition] of Object.entries(RuntimeAPIObjects)) {
  for (const method of definition.methods) {
    const id = family + '.' + method;
    const methodMetadata = definition.methodMetadata && definition.methodMetadata[method] || {};
    const behaviorTiers = [
      ...(unitBehavior.has(id) ? ['unit'] : []),
      ...(liveBehavior.has(id) ? ['live'] : []),
      ...(compositionBehavior.has(id) ? ['composition'] : []),
      ...(customUIBehavior.has(id) ? ['custom-ui'] : []),
    ];
    const contractOnlyReason = behaviorTiers.length === 0 ? restricted[id] || null : null;
    RuntimeAPIManifest.push({
      id,
      family,
      source: {
        runtime: methodMetadata.source || definition.source,
        docs: methodMetadata.docs || definition.docs,
        types: methodMetadata.types || definition.types,
      },
      status: methodMetadata.status || definition.status,
      platforms: methodMetadata.platforms || definition.platforms,
      requiredVerificationTiers: ['contract', ...behaviorTiers],
      riskClassification: restricted[id] ? 'restricted' : 'safe',
      contractOnlyReason,
      evidenceRequirements: behaviorTiers.length > 0 ? ['contract-result', ...behaviorTiers.map((tier) => tier + '-result')] : ['contract-result', 'risk-rationale'],
    });
  }
  for (const property of definition.properties || []) {
    const id = family + '.' + property;
    const behaviorTiers = unitBehavior.has(id) ? ['unit'] : [];
    RuntimeAPIManifest.push({
      id,
      family,
      kind: 'property',
      source: { runtime: definition.source, docs: definition.docs, types: definition.types },
      status: definition.status,
      platforms: definition.platforms,
      requiredVerificationTiers: ['contract', ...behaviorTiers],
      riskClassification: 'safe',
      contractOnlyReason: null,
      evidenceRequirements: ['contract-result', ...behaviorTiers.map((tier) => tier + '-result')],
    });
  }
}

// A handle is not a second global object. Keep its methods in the same
// catalog, with an explicit owner/type relationship, so contract, TypeScript
// and coverage checks can validate them without claiming SQLite.query exists.
for (const [ownerFamily, definition] of Object.entries(RuntimeAPIObjects)) {
  if (!definition.handle) continue;
  const handle = definition.handle;
  for (const method of handle.methods) {
    const id = handle.family + '.' + method;
    const behaviorTiers = unitBehavior.has(id) ? ['unit'] : [];
    RuntimeAPIManifest.push({
      id,
      family: handle.family,
      kind: 'handle-method',
      ownerFamily,
      handleType: handle.typeName,
      source: { runtime: definition.source, docs: definition.docs, types: definition.types },
      status: definition.status,
      platforms: definition.platforms,
      requiredVerificationTiers: ['contract', ...behaviorTiers],
      riskClassification: 'safe',
      contractOnlyReason: null,
      evidenceRequirements: ['contract-result', ...behaviorTiers.map((tier) => tier + '-result')],
    });
  }
}

for (const entry of RuntimeAPIObjects.NativeExtensions.dynamicMethods) {
  RuntimeAPIManifest.push({
    id: 'NativeExtensions.' + entry.path,
    family: 'NativeExtensions',
    source: { runtime: 'automation/native_extensions.go', docs: 'docs/api/native-extension.md', types: entry.types },
    status: 'experimental',
    platforms: entry.platforms,
    requiredVerificationTiers: ['contract', ...entry.tiers],
    riskClassification: 'restricted',
    contractOnlyReason: entry.tiers.length === 0 ? restricted['NativeExtensions.' + entry.path] : null,
    evidenceRequirements: entry.tiers.length > 0 ? ['contract-result', ...entry.tiers.map((tier) => tier + '-result')] : ['contract-result', 'risk-rationale'],
  });
}

globalThis.RuntimeAPITestFiles = {
	// One direct, fixed-scope native readback scenario. It opens one toolbar,
	// never injects pointer/keyboard input, and closes it in finally.
	floatingWindowControls: [
		'tests/runtime-api/floating-window-controls.js',
	],
  // Supplemental native acceptance is deliberately excluded from unit/live.
  // It must be run explicitly against the repository-owned macOS fixture.
  accessibilityNativeMacOS: [
    'tests/runtime-api/accessibility-native-macos.js',
  ],
  // Explicit native Scope/Locator smoke. It builds and removes only its own
  // AppKit fixture process and writes screenshots plus structured evidence.
  uiScopeLocatorNativeMacOS: [
    'tests/runtime-api/ui-scope-locator-native-macos.js',
  ],
  // Explicit opt-in real Calculator input for the unified local perception
  // path. It performs no cloud VLM call and stores operational evidence only
  // under .runtime/tests/ui-perception/.
  uiPerceptionResolverNativeMacOS: [
    'tests/runtime-api/ui-perception-resolver-calculator-macos.js',
  ],
  // Explicit opt-in because these start the native hook. The lifecycle case
  // opens a real toolbar, sends an otherwise unused F18 key and clicks only
  // its own stop control; the Calculator case sends real fixture input.
  recorderNativeMacOS: [
    'tests/runtime-api/recorder-native-stop-macos.js',
    'tests/runtime-api/recorder-native-calculator-macos.js',
  ],
  async: [
    'tests/runtime-api/async-lifecycle.js',
  ],
  dialog: [
    'tests/runtime-api/dialog-no-ui.js',
    'tests/runtime-api/dialog-validation.js',
    'tests/runtime-api/dialog-lifecycle.js',
    'tests/runtime-api/dialog-unobserved.js',
    'tests/runtime-api/dialog-layout-probe.js',
    'tests/runtime-api/dialog-adaptive-layout-probe.js',
    'tests/runtime-api/dialog-ax-controller.js',
  ],
  unit: [
    'tests/runtime-api/window-app-watch.js',
    'tests/runtime-api/unit/page.test.js',
    'tests/runtime-api/unit/mouse.test.js',
    'tests/runtime-api/unit/keyboard.test.js',
    'tests/runtime-api/unit/recorder.test.js',
    'tests/runtime-api/unit/webhook.test.js',
    'tests/runtime-api/unit/global-shortcut.test.js',
    'tests/runtime-api/unit/events.test.js',
	'tests/runtime-api/unit/app.test.js',
	'tests/runtime-api/unit/automation-app.test.js',
    'tests/runtime-api/unit/notifications.test.js',
    'tests/runtime-api/unit/touchscreen.test.js',
    'tests/runtime-api/unit/window.test.js',
    'tests/runtime-api/unit/window-target.test.js',
    'tests/runtime-api/unit/ui-sequence.test.js',
    'tests/runtime-api/unit/ui-target-sequence.test.js',
    'tests/runtime-api/unit/ui-semantic-targets.test.js',
    'tests/runtime-api/unit/ui-semantic-targets-cancel.test.js',
    'tests/runtime-api/unit/ui-value.test.js',
    'tests/runtime-api/unit/ui-scope-locator.test.js',
    'tests/runtime-api/unit/screen.test.js',
    'tests/runtime-api/unit/system.test.js',
    'tests/runtime-api/unit/execution.test.js',
    'tests/runtime-api/unit/command.test.js',
    'tests/runtime-api/unit/llm.test.js',
    'tests/runtime-api/unit/agent.test.js',
    'tests/runtime-api/unit/path.test.js',
    'tests/runtime-api/unit/file.test.js',
    'tests/runtime-api/unit/file-json.test.js',
    'tests/runtime-api/unit/sqlite.test.js',
    'tests/runtime-api/unit/storage.test.js',
    'tests/runtime-api/unit/clipboard.test.js',
    'tests/runtime-api/unit/console.test.js',
    'tests/runtime-api/unit/http.test.js',
    'tests/runtime-api/unit/http-download.test.js',
    'tests/runtime-api/unit/notify.test.js',
    'tests/runtime-api/unit/native-extension.test.js',
    'tests/runtime-api/unit/axios.test.js',
    'tests/runtime-api/unit/http-axios.test.js',
    'tests/runtime-api/unit/ocr.test.js',
    'tests/runtime-api/unit/vision.test.js',
    'tests/runtime-api/unit/vision-layout.test.js',
    'tests/runtime-api/unit/image-color.test.js',
    'tests/runtime-api/unit/sound.test.js',
    'tests/runtime-api/unit/audio.test.js',
    'tests/runtime-api/unit/dialog.test.js',
    'tests/runtime-api/unit/custom-ui.test.js',
    'tests/runtime-api/unit/floating-window.test.js',
    'tests/runtime-api/unit/window-library.test.js',
    'tests/runtime-api/unit/globals.test.js',
    'tests/runtime-api/geometry.js',
    'tests/runtime-api/geometry-layout.js',
    'tests/runtime-api/ui.js',
    'tests/runtime-api/accessibility.js',
    'tests/runtime-api/accessibility-menu.js',
    'tests/runtime-api/accessibility-lifecycle.js',
  ],
  live: [
    'tests/runtime-api/live/page.test.js',
    'tests/runtime-api/live/permissions-session.test.js',
    'tests/runtime-api/live/capture-screen.test.js',
    'tests/runtime-api/live/mouse.test.js',
    'tests/runtime-api/live/wheel.test.js',
    'tests/runtime-api/live/keyboard.test.js',
    'tests/runtime-api/live/touchscreen.test.js',
    'tests/runtime-api/live/screen.test.js',
    'tests/runtime-api/live/image-template-active-window.test.js',
    'tests/runtime-api/live/window.test.js',
    'tests/runtime-api/live/clipboard.test.js',
    'tests/runtime-api/live/http-axios.test.js',
    'tests/runtime-api/live/composition.test.js',
    'tests/runtime-api/live/composition-replay.test.js',
  ],
};

globalThis.RuntimeAPICatalog = {
  schemaVersion: '1.0.0',
  catalogVersion: '2026-09-11',
  entries: RuntimeAPIManifest,
};
