// Run from the repository root with the candidate Runtime and the existing C2 ledger.
// OPENDESK_ESP32_HID_EXPECT_STATUS selects device, no-device, and ledger fixtures.
// The only tap target in this contract cannot match a real process/window.

(() => {
  function check(condition, message) {
    if (!condition) throw new Error('esp32-usb-hid: ' + message);
  }

  function invalidParams(method, call, expectedName, expectedCode, extensionCode) {
    let error;
    try {
      call();
    } catch (caught) {
      error = caught;
    }
    check(error instanceof Error && error.name === expectedName,
      method + ' did not throw ' + expectedName);
    check(error.code === expectedCode && (!extensionCode || error.extensionCode === extensionCode),
      method + ' invalid parameter code');
  }

  function expectNoKey(result, state) {
    check(result && result.state === state,
      'expected ' + state + ', got ' + (result && result.state));
    for (const field of ['cursor', 'usage', 'sequence', 'txMonotonicNs', 'release', 'ack']) {
      check(!(field in result), state + ' unexpectedly returned ' + field);
    }
  }

  function expectReady(result, generic = false) {
    check(result && result.state === 'ready', 'expected ready, got ' + (result && result.state));
    check(typeof result.cursor === 'string' && result.cursor.length > 0, 'missing opaque cursor');
    const deviceId = generic ? result.device?.id : result.deviceId;
    const firmware = generic ? result.device?.firmware : result.firmware;
    check(typeof deviceId === 'string' && /^[0-9a-f]{16}$/.test(deviceId), 'invalid hex device identity');
    check(firmware === '0.2.0-usb-dev', 'unexpected firmware');
    if (generic) {
      check(result.device.family === 'esp32-s3' && result.device.transport === 'usb' && result.device.protocol === 'c2' &&
        !('deviceId' in result) && !('firmware' in result), 'unexpected HardwareKeyboard device fields');
    } else {
      check(!('device' in result), 'compatibility result shape changed');
    }
    const status = result.status;
    check(status && status.connectionFlags === 1 && status.stuckFlags === 0 && status.queueDepth === 0,
      'device status must show a connected, idle keyboard');
    check(Number.isInteger(status.lastExecutedSequence) && status.lastExecutedSequence >= 0 &&
      status.lastExecutedSequence <= 0xffffffff, 'lastExecutedSequence must be uint32');
  }

  const expected = Execution.env.OPENDESK_ESP32_HID_EXPECT_STATUS ?? 'ready';
  check(['ready', 'busy', 'disconnected', 'unsupported', 'unsupported_firmware', 'ledger_unavailable',
    'driver_unavailable', 'unknown', 'discovery', 'permission_denied'].includes(expected),
    'invalid OPENDESK_ESP32_HID_EXPECT_STATUS');
  const hid = HardwareKeyboard;
  const esp32 = ESP32HID;
  const legacy = NativeExtensions.esp32UsbHid;
  const id = 'org.opendesk.esp32-usb-hid';
  for (const namespace of [hid, esp32, legacy]) {
    check(Object.isFrozen(namespace) && Object.getPrototypeOf(namespace) === null, 'immutable native namespace required');
  }
  for (const name of ['HardwareKeyboard', 'ESP32HID']) {
    const global = Object.getOwnPropertyDescriptor(globalThis, name);
    check(!global.writable && !global.configurable, name + ' must be an immutable native global');
  }
  check(NativeExtensions.get(id) === legacy, 'V1 lookup disagrees with namespace');
  const entries = NativeExtensions.list().filter(entry => entry.id === id || entry.namespace === 'esp32UsbHid');
  check(entries.length === 1 && entries[0].version === '0.2.1' &&
    entries[0].rootKind === 'builtin' && entries[0].executableSha256 === '' &&
    entries[0].methods.join(',') === 'status,tap', 'old bundle did not resolve to the built-in binding');
  const capabilities = hid.getCapabilities();
  check(capabilities.enabled === true && typeof capabilities.supported === 'boolean' &&
    ['darwin', 'windows', 'linux'].includes(capabilities.platform), 'unexpected capabilities');
  const esp32Capabilities = esp32.getCapabilities();
  for (const field of ['enabled', 'supported', 'platform', 'reason']) {
    check(capabilities[field] === esp32Capabilities[field], 'compatibility capability differs: ' + field);
  }
  check(!('backends' in esp32Capabilities) && Array.isArray(capabilities.backends) &&
    capabilities.backends.length === Number(capabilities.supported), 'unexpected backend discovery');
  if (capabilities.supported) {
    const [backend] = capabilities.backends;
    check(backend.family === 'esp32-s3' && backend.transport === 'usb' && backend.protocol === 'c2', 'incorrect backend descriptor');
  }

  const invalid = (method, call) => invalidParams(method, call, 'HardwareKeyboardError', 'invalid_params');
  invalid('status(null)', () => hid.status(null));
  invalid('status with unexpected field', () => hid.status({ unexpected: true }));
  invalid('tap with missing fields', () => hid.tap({}));
  invalid('status with invalid timeout', () => hid.status({}, { timeoutMs: 0 }));
  invalidParams('ESP32HID status(null)', () => esp32.status(null), 'ESP32HIDError', 'invalid_params');
  invalidParams('ESP32HID tap with missing fields', () => esp32.tap({}), 'ESP32HIDError', 'invalid_params');
  invalidParams('V1 status(null)', () => legacy.status(null), 'NativeExtensionsError', 'invalid_params');
  invalidParams('V1 tap with missing fields', () => legacy.tap({}),
    'NativeExtensionsError', 'extension_error', 'invalid_params');
  if (expected === 'discovery') {
    console.log(JSON.stringify({ test: 'esp32-usb-hid', status: expected, capabilities, v1: true }));
    return;
  }

  const reconcile = Execution.env.OPENDESK_ESP32_HID_RECONCILE_SEQUENCE;
  if (reconcile !== undefined) {
    check(typeof reconcile === 'string' && /^[1-9][0-9]{0,9}$/.test(reconcile) &&
      Number(reconcile) <= 0xffffffff, 'invalid reconciliation sequence');
    const result = hid.status({});
    if (result.state === 'unknown') {
      expectNoKey(result, 'unknown');
      check(result.pendingSequence === Number(reconcile), 'unexpected pending sequence');
    } else {
      expectReady(result, true);
    }
    check(result.status && result.status.lastExecutedSequence === Number(reconcile), 'last executed sequence did not match');
    console.log(JSON.stringify({ test: 'esp32-usb-hid-reconciliation', state: result.state, deviceId: result.device?.id,
      lastExecutedSequence: result.status.lastExecutedSequence }));
    return;
  }

  // This PID is outside the allocation range of the supported hosts.
  const impossibleTarget = { usage: 0x04, targetPid: 0x7fffffff, targetWindowId: 0xffffffff };
  if (expected === 'permission_denied') {
    expectNoKey(hid.tap({ ...impossibleTarget, cursor: '0000000000000001:0000000001',
      targetFocusIdentifier: 'permission-probe' }), 'permission_denied');
    console.log(JSON.stringify({ test: 'esp32-usb-hid', status: expected }));
    return;
  }
  let pendingAttempt;
  if (expected === 'unknown') {
    const cursor = Execution.env.OPENDESK_ESP32_HID_PREVIOUS_CURSOR;
    const localAppData = Execution.env.LOCALAPPDATA;
    check(typeof cursor === 'string' && cursor.length > 0 && typeof localAppData === 'string' &&
      localAppData.length > 0, 'pending Windows fixture needs its prior ready cursor and LOCALAPPDATA');
    const location = localAppData + '/OpenDesk-ESP32-C2.sequence';
    const before = File.read(location);
    check(/^\d{10}\n\d{10}\n$/.test(before) && Number(before.slice(11, 21)) > 0, 'expected a provisioned pending ledger');
    pendingAttempt = hid.tap({ ...impossibleTarget, cursor });
    expectNoKey(pendingAttempt, 'unknown');
    check(pendingAttempt.pendingSequence === Number(before.slice(11, 21)) && File.read(location) === before,
      'tap with a previous cursor changed the pending record or reserved a packet');
  }
  const baseline = hid.status({});
  if (expected !== 'ready') {
    expectNoKey(baseline, expected);
    if (expected !== 'unknown') {
      expectNoKey(esp32.status({}), expected);
      expectNoKey(legacy.status({}), expected);
    }
    if (expected === 'unknown') {
      check(Number.isInteger(baseline.pendingSequence) && baseline.pendingSequence > 0 &&
        baseline.pendingSequence <= 0xffffffff && baseline.pendingSequence === pendingAttempt.pendingSequence,
        'status changed the pending key sequence');
    }
    console.log(JSON.stringify({ test: 'esp32-usb-hid', status: expected, invalidParams: true,
      previousCursorTap: pendingAttempt ? 'unknown_without_ledger_change' : undefined }));
    return;
  }
  expectReady(baseline, true);

  const invalidTap = { ...impossibleTarget, cursor: baseline.cursor };
  invalid('tap with invalid usage', () => hid.tap({ ...invalidTap, usage: 0 }));
  invalid('tap with invalid PID', () => hid.tap({ ...invalidTap, targetPid: 0 }));
  invalid('tap with invalid window ID', () => hid.tap({ ...invalidTap, targetWindowId: 0 }));
  invalid('tap with invalid focus identifier',
    () => hid.tap({ ...invalidTap, targetFocusIdentifier: '' }));
  invalid('tap with invalid input source',
    () => hid.tap({ ...invalidTap, targetInputSource: false }));

  // The fixture knows the current C2 encoding. Public callers use the cursor as issued.
  const sequence = result => Number(result.cursor.split(':')[1]);
  const [identity, revision] = baseline.cursor.split(':');
  const otherIdentity = identity === '0000000000000001' ? '0000000000000002' : '0000000000000001';
  expectNoKey(hid.tap({ ...impossibleTarget, cursor: otherIdentity + ':' + revision }), 'stale_cursor');
  expectNoKey(esp32.tap({ ...impossibleTarget, cursor: baseline.cursor }), 'target_changed');

  const current = legacy.status({});
  expectReady(current);
  check(current.deviceId === baseline.device.id, 'device changed before guard checks');
  check(sequence(current) > sequence(baseline), 'V1 status must advance the shared sequence');
  expectNoKey(hid.tap({ ...impossibleTarget, cursor: current.cursor }), 'target_changed');
  expectNoKey(legacy.tap({ ...impossibleTarget, cursor: baseline.cursor }), 'stale_cursor');

  const after = esp32.status({});
  expectReady(after);
  check(after.deviceId === baseline.device.id && sequence(after) > sequence(current),
    'ESP32HID must reacquire the idle device and advance the same sequence');
  console.log(JSON.stringify({ test: 'esp32-usb-hid', status: 'ready', invalidParams: true,
    guard: 'target_changed', stale: 'stale_cursor', differentDevice: 'stale_cursor',
    sharedMonotonicSequence: true, idleAfter: true }));
})();
