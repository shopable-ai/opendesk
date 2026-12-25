// High-level desktop UI helpers. Visual operations capture a fresh screen
// scope, map image pixels back to desktop logical coordinates, and reuse the
// existing mouse primitive. Native value and target-sequence composition
// delegates platform resources and action lifecycle to Accessibility; this
// file does not create another native runtime or provider abstraction.
(function (global) {
  'use strict';

  const DEFAULT_TIMEOUT = 10000;
  const DEFAULT_POLLING = 200;
  const VALUE_DEFAULT_TIMEOUT = 3000;
  const VALUE_MAX_TIMEOUT = 30000;
  const DISPLAY_SCALE_EPSILON = 0.01;
  const MAX_TEXT_QUERIES = 32;
  const MAX_REGEXP_SOURCE_LENGTH = 1024;
  const MAX_ACCESSIBILITY_TARGET_SEQUENCE = 256;
  const ACCESSIBILITY_SELECTOR_MAX_LENGTH = 1024;
  const ACCESSIBILITY_ROLES = Object.freeze({
    application: true,
    window: true,
    button: true,
    checkbox: true,
    radioButton: true,
    textField: true,
    staticText: true,
    menuBar: true,
    menu: true,
    menuItem: true,
    group: true,
    list: true,
    listItem: true,
    table: true,
    row: true,
    cell: true,
    unknown: true,
  });

  function fail(code, operation, message, details) {
    const error = new Error(message);
    error.code = code;
    error.operation = operation;
    if (details && typeof details === 'object') {
      for (const key of Object.keys(details)) error[key] = details[key];
    }
    throw error;
  }

  function errorSummary(error) {
    if (!error) return null;
    return {
      code: error.code || 'ERROR',
      operation: error.operation || undefined,
      message: String(error.message || error),
    };
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function requireFinite(value, name, operation) {
    if (!isFiniteNumber(value)) fail('INVALID_ARGUMENT', operation, name + ' must be a finite number');
    return value;
  }

  function requirePositive(value, name, operation) {
    requireFinite(value, name, operation);
    if (value <= 0) fail('INVALID_ARGUMENT', operation, name + ' must be greater than 0');
    return value;
  }

  function requireObject(value, name, operation) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      fail('INVALID_ARGUMENT', operation, name + ' must be an object');
    }
    return value;
  }

  function hasOwn(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  }

  function rejectUnknownFields(value, allowed, name, operation) {
    const unknown = Object.keys(value).filter(function (key) { return allowed.indexOf(key) < 0; });
    if (unknown.length > 0) {
      fail('INVALID_ARGUMENT', operation, name + ' contains unknown field' + (unknown.length === 1 ? '' : 's') + ': ' + unknown.join(', '));
    }
  }

  function requireBoundedInteger(value, name, minimum, maximum, operation) {
    if (!Number.isInteger(value) || value < minimum || value > maximum) {
      fail('INVALID_ARGUMENT', operation, name + ' must be an integer from ' + minimum + ' to ' + maximum);
    }
    return value;
  }

  function valueOptions(rawOptions, operation) {
    const raw = rawOptions === undefined ? {} : requireObject(rawOptions, 'options', operation);
    rejectUnknownFields(raw, ['within', 'timeout', 'maxDepth', 'maxNodes'], 'options', operation);
    if (Object.getOwnPropertySymbols(raw).length > 0) {
      fail('INVALID_ARGUMENT', operation, 'options must not contain symbol fields');
    }
    if (!hasOwn(raw, 'within') || raw.within === undefined || raw.within === null) {
      fail('INVALID_ARGUMENT', operation, 'options.within is required');
    }
    const options = {
      within: raw.within,
      timeout: raw.timeout === undefined
        ? VALUE_DEFAULT_TIMEOUT
        : requireBoundedInteger(raw.timeout, 'options.timeout', 1, VALUE_MAX_TIMEOUT, operation),
    };
    if (raw.maxDepth !== undefined) {
      options.maxDepth = requireBoundedInteger(raw.maxDepth, 'options.maxDepth', 1, 32, operation);
    }
    if (raw.maxNodes !== undefined) {
      options.maxNodes = requireBoundedInteger(raw.maxNodes, 'options.maxNodes', 1, 5000, operation);
    }
    return options;
  }

  function valueFindOptions(options, timeout) {
    const result = { within: options.within, timeout: timeout };
    if (options.maxDepth !== undefined) result.maxDepth = options.maxDepth;
    if (options.maxNodes !== undefined) result.maxNodes = options.maxNodes;
    return result;
  }

  function validAccessibilityActionState(value) {
    return value === 'not_started' || value === 'not_needed' ||
      value === 'acknowledged' || value === 'unknown';
  }

  function validValuePhase(value) {
    return value === 'arguments' || value === 'capability' || value === 'locate' ||
      value === 'read' || value === 'precondition' || value === 'action' ||
      value === 'verification' || value === 'cleanup';
  }

  function makeValueError(code, operation, message, phase, actionState, details) {
    const error = new Error(message);
    error.code = code;
    error.operation = operation;
    error.phase = phase;
    error.actionState = actionState;
    if (details && typeof details === 'object') {
      for (const key of Object.keys(details)) error[key] = details[key];
    }
    return error;
  }

  function wrapValueError(error, operation, phase, fallbackActionState, forceActionState) {
    if (error && error.operation === operation && validValuePhase(error.phase) &&
        validAccessibilityActionState(error.actionState)) return error;
    const actionState = forceActionState
      ? fallbackActionState
      : (error && validAccessibilityActionState(error.actionState)
        ? error.actionState
        : fallbackActionState);
    const wrapped = makeValueError(
      error && typeof error.code === 'string' ? error.code : 'BACKEND_FAILED',
      operation,
      phase === 'cleanup'
        ? 'native text value reference cleanup failed'
        : 'native text value operation failed',
      phase,
      actionState,
      { cause: error },
    );
    if (error && typeof error.phase === 'string') wrapped.nativePhase = error.phase;
    if (error && typeof error.backend === 'string') wrapped.backend = error.backend;
    if (error && typeof error.requestId === 'string') wrapped.requestId = error.requestId;
    return wrapped;
  }

  function remainingValueTimeout(deadline, operation, phase, actionState, result) {
    const remaining = Math.ceil(deadline - Date.now());
    if (remaining <= 0) {
      throw makeValueError('TIMEOUT', operation, 'native text value deadline expired', phase, actionState, valueResultDetails(result));
    }
    return Math.min(VALUE_MAX_TIMEOUT, remaining);
  }

  function assertValueDeadline(deadline, operation, phase, actionState, result) {
    if (Date.now() >= deadline) {
      throw makeValueError('TIMEOUT', operation, 'native text value deadline expired', phase, actionState, valueResultDetails(result));
    }
  }

  function valueCleanupSummary(error) {
    const summary = {
      code: error && error.code ? error.code : 'BACKEND_FAILED',
      operation: error && error.operation ? error.operation : 'UI.getValue',
      phase: 'cleanup',
      actionState: error && validAccessibilityActionState(error.actionState)
        ? error.actionState
        : 'not_started',
      message: error && error.message ? String(error.message) : 'native reference cleanup failed',
    };
    if (error && typeof error.nativePhase === 'string') summary.nativePhase = error.nativePhase;
    if (error && typeof error.backend === 'string') summary.backend = error.backend;
    if (error && typeof error.requestId === 'string') summary.requestId = error.requestId;
    return summary;
  }

  async function releaseValueRef(ref, operation, primaryError, actionState, verified) {
    try {
      const released = await global.Accessibility.release(ref);
      if (released !== true) {
        throw makeValueError('BACKEND_FAILED', operation, 'native text value reference was not released', 'cleanup', actionState);
      }
    } catch (error) {
      const cleanup = wrapValueError(error, operation, 'cleanup', actionState, true);
      if (verified !== undefined) cleanup.verified = verified;
      if (primaryError) {
        primaryError.cleanupError = valueCleanupSummary(cleanup);
        return;
      }
      throw cleanup;
    }
  }

  function valueResultDetails(result, details) {
    const combined = details && typeof details === 'object' ? details : {};
    if (result && typeof result.backend === 'string') combined.backend = result.backend;
    if (result && typeof result.requestId === 'string') combined.requestId = result.requestId;
    return combined;
  }

  function nativeTextProperties(read, operation, phase, actionState) {
    if (!read || !read.properties || typeof read.properties !== 'object') {
      throw makeValueError('BACKEND_FAILED', operation, 'native text read returned no properties', phase, actionState, valueResultDetails(read));
    }
    const properties = read.properties;
    if (properties.role !== 'textField') {
      throw makeValueError('NOT_SUPPORTED', operation, 'target is not a supported native text field', phase, actionState, valueResultDetails(read));
    }
    if (typeof properties.value !== 'string') {
      throw makeValueError('NOT_SUPPORTED', operation, 'target does not expose a native string value', phase, actionState, valueResultDetails(read));
    }
    return properties;
  }

  function requireAccessibilityValueRuntime(operation, requiresWrite) {
    if (!global.Accessibility || typeof global.Accessibility.find !== 'function' ||
        typeof global.Accessibility.read !== 'function' ||
        typeof global.Accessibility.release !== 'function' ||
        (requiresWrite && typeof global.Accessibility.perform !== 'function')) {
      throw makeValueError('NOT_SUPPORTED', operation, 'native Accessibility value runtime is unavailable', 'capability', 'not_started');
    }
  }

  function makeTargetSequenceError(code, operation, message, phase, actionState, details) {
    const error = new Error(message);
    error.code = code;
    error.operation = operation;
    error.phase = phase;
    error.actionState = actionState;
    if (details && typeof details === 'object') {
      for (const key of Object.keys(details)) error[key] = details[key];
    }
    return error;
  }

  function wrapTargetSequenceError(error, operation, phase, fallbackActionState) {
    if (error && error.operation === operation && typeof error.phase === 'string' &&
        validAccessibilityActionState(error.actionState)) return error;
    const actionState = error && validAccessibilityActionState(error.actionState)
      ? error.actionState
      : fallbackActionState;
    const wrapped = makeTargetSequenceError(
      error && typeof error.code === 'string' ? error.code : 'BACKEND_FAILED',
      operation,
      'native Accessibility target sequence failed',
      phase,
      actionState,
      { cause: error },
    );
    if (error && typeof error.phase === 'string') wrapped.nativePhase = error.phase;
    if (error && typeof error.backend === 'string') wrapped.backend = error.backend;
    if (error && typeof error.requestId === 'string') wrapped.requestId = error.requestId;
    return wrapped;
  }

  function requireSelectorString(value, name, operation) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, name + ' must be a non-empty string', 'arguments', 'not_started');
    }
    if (Array.from(value).length > ACCESSIBILITY_SELECTOR_MAX_LENGTH) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, name + ' exceeds the length limit', 'arguments', 'not_started');
    }
    return value;
  }

  function cloneTargetLocator(value, name, operation) {
    requireObject(value, name, operation);
    rejectUnknownFields(value, ['role', 'name', 'identifier'], name, operation);
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, name + ' must not contain symbol fields', 'arguments', 'not_started');
    }
    const locator = {};
    if (hasOwn(value, 'role')) {
      const role = requireSelectorString(value.role, name + '.role', operation);
      if (!ACCESSIBILITY_ROLES[role]) {
        throw makeTargetSequenceError('INVALID_ARGUMENT', operation, name + '.role is not a normalized Accessibility role', 'arguments', 'not_started');
      }
      locator.role = role;
    }
    if (hasOwn(value, 'name')) locator.name = requireSelectorString(value.name, name + '.name', operation);
    if (hasOwn(value, 'identifier')) {
      locator.identifier = requireSelectorString(value.identifier, name + '.identifier', operation);
    }
    if (Object.keys(locator).length === 0) {
      throw makeTargetSequenceError(
        'INVALID_ARGUMENT', operation, name + ' must contain at least one of role, name, or identifier', 'arguments', 'not_started',
      );
    }
    return Object.freeze(locator);
  }

  function cloneTargetSequence(targets, operation) {
    const values = Array.isArray(targets) ? Array.from(targets) : null;
    if (!values || values.length === 0 || values.length > MAX_ACCESSIBILITY_TARGET_SEQUENCE) {
      throw makeTargetSequenceError(
        'INVALID_ARGUMENT', operation,
        'targets must be a non-empty array with at most ' + MAX_ACCESSIBILITY_TARGET_SEQUENCE + ' items',
        'arguments', 'not_started',
      );
    }
    return Object.freeze(values.map(function (value, index) {
      const name = 'targets[' + index + ']';
      requireObject(value, name, operation);
      rejectUnknownFields(value, ['locator'], name, operation);
      if (Object.getOwnPropertySymbols(value).length > 0) {
        throw makeTargetSequenceError('INVALID_ARGUMENT', operation, name + ' must not contain symbol fields', 'arguments', 'not_started');
      }
      if (!hasOwn(value, 'locator')) {
        throw makeTargetSequenceError('INVALID_ARGUMENT', operation, name + '.locator is required', 'arguments', 'not_started');
      }
      return Object.freeze({ locator: cloneTargetLocator(value.locator, name + '.locator', operation) });
    }));
  }

  function targetLocatorKey(locator) {
    return JSON.stringify([
      hasOwn(locator, 'role') ? locator.role : null,
      hasOwn(locator, 'name') ? locator.name : null,
      hasOwn(locator, 'identifier') ? locator.identifier : null,
    ]);
  }

  function requireTargetSequenceWindow(value, operation) {
    if (!hasReliableWindowIdentity(value)) {
      throw makeTargetSequenceError(
        'INVALID_ARGUMENT', operation, 'options.within must be an explicitly resolved WindowInfo', 'arguments', 'not_started',
      );
    }
    const identity = identitySnapshot(value);
    if (!Number.isInteger(identity.pid) || identity.pid <= 0 || identity.handle === null) {
      throw makeTargetSequenceError(
        'INVALID_ARGUMENT', operation, 'options.within must include a positive PID and non-zero native handle', 'arguments', 'not_started',
      );
    }
    return {
      within: frozenWindowCopy(value),
      identity: Object.freeze({
        id: identity.id,
        pid: identity.pid,
        title: identity.title,
        handle: identity.handle,
        bounds: Object.freeze({ ...identity.bounds }),
      }),
    };
  }

  function targetSequenceOptions(rawOptions, operation) {
    const raw = rawOptions === undefined ? null : requireObject(rawOptions, 'options', operation);
    if (!raw) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, 'options.within is required', 'arguments', 'not_started');
    }
    rejectUnknownFields(
      raw,
      ['within', 'timeout', 'maxDepth', 'maxNodes', 'signal', 'refocus', 'refocusTimeout'],
      'options',
      operation,
    );
    if (Object.getOwnPropertySymbols(raw).length > 0) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, 'options must not contain symbol fields', 'arguments', 'not_started');
    }
    if (!hasOwn(raw, 'within') || raw.within === undefined || raw.within === null) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, 'options.within is required', 'arguments', 'not_started');
    }
    const window = requireTargetSequenceWindow(raw.within, operation);
    const signal = raw.signal == null ? undefined : raw.signal;
    if (signal !== undefined && (typeof signal.aborted !== 'boolean' ||
        typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, 'options.signal must be an AbortSignal', 'arguments', 'not_started');
    }
    const refocus = raw.refocus === undefined ? undefined : raw.refocus;
    if (refocus !== undefined && refocus !== 'if-needed') {
      throw makeTargetSequenceError(
        'INVALID_ARGUMENT', operation, 'options.refocus must be "if-needed"', 'arguments', 'not_started',
      );
    }
    if (raw.refocusTimeout !== undefined && refocus === undefined) {
      throw makeTargetSequenceError(
        'INVALID_ARGUMENT', operation, 'options.refocusTimeout requires options.refocus', 'arguments', 'not_started',
      );
    }
    return {
      within: window.within,
      identity: window.identity,
      timeout: raw.timeout === undefined
        ? VALUE_DEFAULT_TIMEOUT
        : requireBoundedInteger(raw.timeout, 'options.timeout', 1, VALUE_MAX_TIMEOUT, operation),
      maxDepth: raw.maxDepth === undefined
        ? 8
        : requireBoundedInteger(raw.maxDepth, 'options.maxDepth', 1, 32, operation),
      maxNodes: raw.maxNodes === undefined
        ? 1000
        : requireBoundedInteger(raw.maxNodes, 'options.maxNodes', 1, 5000, operation),
      signal: signal,
      refocus: refocus,
      refocusTimeout: raw.refocusTimeout === undefined
        ? 1000
        : requireBoundedInteger(raw.refocusTimeout, 'options.refocusTimeout', 1, 10000, operation),
    };
  }

  function targetSequenceFindOptions(options) {
    return {
      within: options.within,
      timeout: options.timeout,
      maxDepth: options.maxDepth,
      maxNodes: options.maxNodes,
    };
  }

  function checkTargetSequenceCanceled(options, operation, phase, actionState) {
    if (options.signal && options.signal.aborted) {
      throw makeTargetSequenceError('CANCELED', operation, 'target sequence was canceled', phase, actionState);
    }
  }

  async function revalidateTargetSequenceWindow(options, operation, phase, actionState) {
    let current;
    try {
      current = await global.window.current(options.within);
    } catch (error) {
      const code = error && typeof error.code === 'string'
        ? (error.code === 'NOT_FOUND' ? 'STALE_TARGET' : error.code)
        : 'BACKEND_FAILED';
      throw makeTargetSequenceError(
        code, operation, 'the fixed target window could not be refreshed', phase, actionState,
        { cause: error },
      );
    }
    const actual = hasReliableWindowIdentity(current) ? identitySnapshot(current) : null;
    if (!actual || actual.handle === null ||
        actual.id !== options.identity.id || actual.pid !== options.identity.pid ||
        actual.title !== options.identity.title || actual.handle !== options.identity.handle ||
        !sameBounds(actual.bounds, options.identity.bounds)) {
      throw makeTargetSequenceError(
        'STALE_TARGET', operation, 'the fixed target window identity or bounds changed', phase, actionState,
        { expectedWindow: options.identity, actualWindow: actual },
      );
    }
    return current;
  }

  async function refocusTargetSequenceWindow(options, operation, phase, actionState) {
    if (options.refocus !== 'if-needed') return;
    let current;
    try {
      current = await global.window.activate(options.within, { timeout: options.refocusTimeout });
    } catch (error) {
      throw makeTargetSequenceError(
        error && typeof error.code === 'string' ? error.code : 'BACKEND_FAILED',
        operation,
        'the fixed target window could not be exactly refocused before input',
        phase,
        actionState,
        { cause: error },
      );
    }
    const actual = hasReliableWindowIdentity(current) ? identitySnapshot(current) : null;
    if (!actual || actual.handle === null ||
        actual.id !== options.identity.id || actual.pid !== options.identity.pid ||
        actual.title !== options.identity.title || actual.handle !== options.identity.handle ||
        !sameBounds(actual.bounds, options.identity.bounds) ||
        current.isForeground !== true || current.hasFocus !== true) {
      throw makeTargetSequenceError(
        'STALE_TARGET', operation, 'the exact refocus did not preserve the fixed active window', phase, actionState,
        { expectedWindow: options.identity, actualWindow: actual },
      );
    }
  }

  function requireInvokableTarget(read, locator, operation, phase, actionState) {
    if (!read || !read.properties || typeof read.properties !== 'object') {
      throw makeTargetSequenceError(
        'BACKEND_FAILED', operation, 'Accessibility.read returned no target properties', phase, actionState,
        valueResultDetails(read),
      );
    }
    const properties = read.properties;
    for (const field of ['role', 'name', 'identifier']) {
      if (hasOwn(locator, field) && properties[field] !== locator[field]) {
        throw makeTargetSequenceError(
          'STALE_TARGET', operation, 'the Accessibility target no longer matches its locator', phase, actionState,
          valueResultDetails(read),
        );
      }
    }
    if (properties.enabled === false) {
      throw makeTargetSequenceError(
        'ELEMENT_DISABLED', operation, 'the Accessibility target is disabled', phase, actionState,
        valueResultDetails(read),
      );
    }
    if (properties.enabled !== true) {
      throw makeTargetSequenceError(
        'STATE_UNKNOWN', operation, 'the Accessibility target enabled state is unknown', phase, actionState,
        valueResultDetails(read),
      );
    }
    if (!Array.isArray(properties.actions) || properties.actions.indexOf('invoke') < 0) {
      throw makeTargetSequenceError(
        'ACTION_NOT_SUPPORTED', operation, 'the Accessibility target does not support invoke', phase, actionState,
        valueResultDetails(read),
      );
    }
    return properties;
  }

  function requireTargetSequenceRuntime(operation) {
    if (!global.Accessibility || typeof global.Accessibility.getCapabilities !== 'function' ||
        typeof global.Accessibility.find !== 'function' || typeof global.Accessibility.read !== 'function' ||
        typeof global.Accessibility.perform !== 'function' || typeof global.Accessibility.release !== 'function' ||
        !global.window || typeof global.window.current !== 'function') {
      throw makeTargetSequenceError(
        'NOT_SUPPORTED', operation, 'native Accessibility target sequence runtime is unavailable', 'capability', 'not_started',
      );
    }
    let capabilities;
    try {
      capabilities = global.Accessibility.getCapabilities();
    } catch (error) {
      throw wrapTargetSequenceError(error, operation, 'capability', 'not_started');
    }
    if (!capabilities || !capabilities.hostAuthorization || capabilities.hostAuthorization.enabled !== true ||
        capabilities.hostAuthorization.readOnly === true) {
      throw makeTargetSequenceError(
        'CAPABILITY_DISABLED', operation, 'native Accessibility input is disabled for this execution', 'capability', 'not_started',
      );
    }
    if (!capabilities.implementation || capabilities.implementation.available !== true) {
      throw makeTargetSequenceError(
        'NOT_SUPPORTED', operation, 'native Accessibility is not implemented on this platform', 'capability', 'not_started',
      );
    }
    if (!capabilities.permission || capabilities.permission.granted !== true) {
      throw makeTargetSequenceError(
        'PERMISSION_DENIED', operation, 'native Accessibility permission is not granted', 'capability', 'not_started',
      );
    }
    if (!capabilities.implementation.actions || capabilities.implementation.actions.invoke !== true) {
      throw makeTargetSequenceError(
        'ACTION_NOT_SUPPORTED', operation, 'native Accessibility invoke is unavailable', 'capability', 'not_started',
      );
    }
  }

  async function releaseTargetSequenceRefs(refs, operation, primaryError, actionState) {
    const cleanupErrors = [];
    for (let index = refs.length - 1; index >= 0; index -= 1) {
      try {
        const released = await global.Accessibility.release(refs[index]);
        if (released !== true) {
          throw makeTargetSequenceError(
            'BACKEND_FAILED', operation, 'native Accessibility target ref was not released', 'cleanup', actionState,
          );
        }
      } catch (error) {
        const cleanup = wrapTargetSequenceError(error, operation, 'cleanup', actionState);
        cleanupErrors.push({
          code: cleanup.code,
          operation: cleanup.operation,
          phase: cleanup.phase,
          nativePhase: cleanup.nativePhase,
          actionState: cleanup.actionState,
          backend: cleanup.backend,
          requestId: cleanup.requestId,
        });
      }
    }
    refs.length = 0;
    if (cleanupErrors.length > 0) {
      if (primaryError) {
        primaryError.cleanupErrors = cleanupErrors;
        return;
      }
      throw makeTargetSequenceError(
        cleanupErrors[0].code || 'BACKEND_FAILED', operation,
        'native Accessibility target ref cleanup failed', 'cleanup', actionState,
        { cleanupErrors: cleanupErrors },
      );
    }
  }

  function screenRegion(raw, operation) {
    requireObject(raw, 'region', operation);
    const region = {
      x: requireFinite(raw.x, 'region.x', operation),
      y: requireFinite(raw.y, 'region.y', operation),
      width: requirePositive(raw.width, 'region.width', operation),
      height: requirePositive(raw.height, 'region.height', operation),
      coordinateSpace: 'screen',
    };
    return region;
  }

  function taggedScreenRegion(raw, name, operation) {
    requireObject(raw, name, operation);
    rejectUnknownFields(raw, ['x', 'y', 'width', 'height', 'coordinateSpace'], name, operation);
    if (raw.coordinateSpace !== 'screen') {
      fail('INVALID_ARGUMENT', operation, name + '.coordinateSpace must be "screen"');
    }
    const x = requireFinite(raw.x, name + '.x', operation);
    const y = requireFinite(raw.y, name + '.y', operation);
    const width = requirePositive(raw.width, name + '.width', operation);
    const height = requirePositive(raw.height, name + '.height', operation);
    if (!isFiniteNumber(x + width) || !isFiniteNumber(y + height)) {
      fail('INVALID_ARGUMENT', operation, name + ' boundaries must be finite');
    }
    return {
      x: x,
      y: y,
      width: width,
      height: height,
      coordinateSpace: 'screen',
    };
  }

  function isWindowInfo(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
      typeof value.id === 'string' && typeof value.title === 'string' &&
      (isFiniteNumber(value.pid) || isFiniteNumber(value.processId) || isFiniteNumber(value.processID)) &&
      isFiniteNumber(value.x) && isFiniteNumber(value.y) &&
      isFiniteNumber(value.width) && value.width > 0 &&
      isFiniteNumber(value.height) && value.height > 0;
  }

  function normalizeWhitespace(value) {
    return String(value).trim().replace(/\s+/g, ' ');
  }

  function normalizeText(value, options) {
    let normalized = String(value == null ? '' : value);
    if (options.normalizeWhitespace) normalized = normalizeWhitespace(normalized);
    if (!options.caseSensitive) normalized = normalized.toLowerCase();
    return normalized;
  }

  function isRegExp(value) {
    return Object.prototype.toString.call(value) === '[object RegExp]';
  }

  function validateTextQuery(query, operation) {
    if (typeof query === 'string') {
      if (query.length === 0) fail('INVALID_ARGUMENT', operation, 'query must be a non-empty string or RegExp');
      return query;
    }
    if (!isRegExp(query)) {
      fail('INVALID_ARGUMENT', operation, 'query must be a non-empty string or RegExp');
    }
    return query;
  }

  function validateTextQueries(rawQueries, operation) {
    if (!Array.isArray(rawQueries) || rawQueries.length === 0) {
      fail('INVALID_ARGUMENT', operation, 'queries must be a non-empty array');
    }
    if (rawQueries.length > MAX_TEXT_QUERIES) {
      fail('INVALID_ARGUMENT', operation, 'queries must contain at most ' + MAX_TEXT_QUERIES + ' entries');
    }
    const queries = Array.from(rawQueries);
    for (let index = 0; index < queries.length; index += 1) {
      try {
        validateTextQuery(queries[index], operation);
      } catch (error) {
        if (error && error.code === 'INVALID_ARGUMENT') error.queryIndex = index;
        throw error;
      }
    }
    return queries;
  }

  function validateIndex(value, operation) {
    if (value === undefined) return undefined;
    if (!Number.isInteger(value) || value < 0) {
      fail('INVALID_ARGUMENT', operation, 'index must be a non-negative integer');
    }
    return value;
  }

  function validateOptionalBoolean(value, name, operation) {
    if (value !== undefined && typeof value !== 'boolean') {
      fail('INVALID_ARGUMENT', operation, name + ' must be a boolean');
    }
  }

  function validateRelativeTo(raw, operation) {
    const relative = requireObject(raw, 'relativeTo', operation);
    rejectUnknownFields(relative, ['text', 'direction', 'maxGap', 'minOverlap', 'region'], 'relativeTo', operation);
    if (typeof relative.text !== 'string' || normalizeWhitespace(relative.text).length === 0) {
      fail('INVALID_ARGUMENT', operation, 'relativeTo.text must be a non-empty string');
    }

    const hasDirection = hasOwn(relative, 'direction');
    const hasRegion = hasOwn(relative, 'region');
    if (hasDirection === hasRegion) {
      fail('INVALID_ARGUMENT', operation, 'relativeTo must provide exactly one of direction or region');
    }

    if (hasDirection) {
      if (['right', 'left', 'above', 'below'].indexOf(relative.direction) < 0) {
        fail('INVALID_ARGUMENT', operation, 'relativeTo.direction must be "right", "left", "above", or "below"');
      }
      if (!hasOwn(relative, 'maxGap')) {
        fail('INVALID_ARGUMENT', operation, 'relativeTo.maxGap is required in direction mode');
      }
      const maxGap = requireFinite(relative.maxGap, 'relativeTo.maxGap', operation);
      if (maxGap < 0) {
        fail('INVALID_ARGUMENT', operation, 'relativeTo.maxGap must be greater than or equal to 0');
      }
      const minOverlap = relative.minOverlap === undefined
        ? 0.5
        : requireFinite(relative.minOverlap, 'relativeTo.minOverlap', operation);
      if (minOverlap <= 0 || minOverlap > 1) {
        fail('INVALID_ARGUMENT', operation, 'relativeTo.minOverlap must be greater than 0 and at most 1');
      }
      return {
        text: relative.text,
        mode: 'direction',
        direction: relative.direction,
        maxGap: maxGap,
        minOverlap: minOverlap,
      };
    }

    if (hasOwn(relative, 'maxGap') || hasOwn(relative, 'minOverlap')) {
      fail('INVALID_ARGUMENT', operation, 'relativeTo.maxGap and relativeTo.minOverlap are not allowed in region mode');
    }
    if (typeof relative.region !== 'function') {
      fail('INVALID_ARGUMENT', operation, 'relativeTo.region must be a synchronous function');
    }
    return { text: relative.text, mode: 'region', region: relative.region };
  }

  function hasReliableWindowIdentity(win) {
    return isWindowInfo(win) && win.id.length > 0 && !/:unresolved$/.test(win.id);
  }

  function validatePositioningOptions(raw, options, operation, supported) {
    const hasRegion = hasOwn(raw, 'region');
    const hasRelativeTo = hasOwn(raw, 'relativeTo');
    if (!hasRegion && !hasRelativeTo) return;
    if (!supported) {
      fail('INVALID_ARGUMENT', operation, operation + ' does not support region or relativeTo');
    }
    if (!isWindowInfo(raw.within)) {
      fail('INVALID_ARGUMENT', operation, 'region and relativeTo require an explicit within WindowInfo');
    }
    if (!hasReliableWindowIdentity(raw.within)) {
      fail('STALE_TARGET', operation, 'within must have a resolved window identity for region or relativeTo');
    }

    let region = null;
    let regionMode = 'window';
    if (hasRegion) {
      if (typeof raw.region === 'function') {
        region = raw.region;
        regionMode = 'dynamic';
      } else {
        region = taggedScreenRegion(raw.region, 'region', operation);
        regionMode = 'static';
      }
    }

    options.positioning = {
      expectedWindow: identitySnapshot(raw.within),
      region: region,
      regionMode: regionMode,
      relativeTo: hasRelativeTo ? validateRelativeTo(raw.relativeTo, operation) : null,
    };
  }

  function validateOptions(rawOptions, operation, kind, positioningSupported) {
    const raw = rawOptions === undefined ? {} : requireObject(rawOptions, 'options', operation);
    if ((hasOwn(raw, 'region') || hasOwn(raw, 'relativeTo')) && positioningSupported !== true) {
      fail('INVALID_ARGUMENT', operation, operation + ' does not support region or relativeTo');
    }
    const options = {
      within: raw.within,
      index: validateIndex(raw.index, operation),
      timeout: raw.timeout === undefined ? DEFAULT_TIMEOUT : requirePositive(raw.timeout, 'timeout', operation),
      polling: raw.polling === undefined ? DEFAULT_POLLING : requirePositive(raw.polling, 'polling', operation),
      click: raw.click,
      intervalMs: raw.intervalMs === undefined ? 0 : requireFinite(raw.intervalMs, 'intervalMs', operation),
    };
    if (options.intervalMs < 0) fail('INVALID_ARGUMENT', operation, 'intervalMs must be greater than or equal to 0');

    if (kind === 'text') {
      options.match = raw.match === undefined ? 'exact' : raw.match;
      if (options.match !== 'exact' && options.match !== 'contains' &&
          options.match !== 'startsWith' && options.match !== 'endsWith') {
        fail('INVALID_ARGUMENT', operation, 'match must be "exact", "contains", "startsWith", or "endsWith"');
      }
      options.caseSensitive = raw.caseSensitive === undefined ? false : raw.caseSensitive;
      options.normalizeWhitespace = raw.normalizeWhitespace === undefined ? true : raw.normalizeWhitespace;
      validateOptionalBoolean(options.caseSensitive, 'caseSensitive', operation);
      validateOptionalBoolean(options.normalizeWhitespace, 'normalizeWhitespace', operation);
      options.minConfidence = raw.minConfidence;
      if (options.minConfidence !== undefined) requireFinite(options.minConfidence, 'minConfidence', operation);
      options.provider = raw.provider;
      if (options.provider !== undefined && typeof options.provider !== 'string') {
        fail('INVALID_ARGUMENT', operation, 'provider must be a string');
      }
      options.providerChain = raw.providerChain;
      if (options.providerChain !== undefined && (!Array.isArray(options.providerChain) || options.providerChain.some(function (item) { return typeof item !== 'string'; }))) {
        fail('INVALID_ARGUMENT', operation, 'providerChain must be a string array');
      }
      options.lang = raw.lang;
      if (options.lang !== undefined && typeof options.lang !== 'string') {
        fail('INVALID_ARGUMENT', operation, 'lang must be a string');
      }
    } else {
      options.threshold = raw.threshold;
      if (options.threshold !== undefined) {
        requireFinite(options.threshold, 'threshold', operation);
        if (options.threshold < 0 || options.threshold > 1) {
          fail('INVALID_ARGUMENT', operation, 'threshold must be between 0 and 1');
        }
      }
      options.scales = raw.scales;
      if (options.scales !== undefined && (!Array.isArray(options.scales) || options.scales.length === 0)) {
        fail('INVALID_ARGUMENT', operation, 'scales must be a non-empty number array');
      }
      if (options.scales) {
        for (const scale of options.scales) requirePositive(scale, 'scales[]', operation);
      }
      options.maxResults = raw.maxResults;
      if (options.maxResults !== undefined && (!Number.isInteger(options.maxResults) || options.maxResults <= 0)) {
        fail('INVALID_ARGUMENT', operation, 'maxResults must be a positive integer');
      }
    }
    validatePositioningOptions(raw, options, operation, positioningSupported === true);
    return options;
  }

  function validateTextBatchOptions(rawOptions, operation) {
    const raw = rawOptions === undefined ? {} : requireObject(rawOptions, 'options', operation);
    rejectUnknownFields(raw, [
      'within', 'match', 'caseSensitive', 'normalizeWhitespace',
      'minConfidence', 'provider', 'providerChain', 'lang', 'region',
    ], 'options', operation);
    if (Object.getOwnPropertySymbols(raw).length > 0) {
      fail('INVALID_ARGUMENT', operation, 'options must not contain symbol fields');
    }
    return validateOptions(raw, operation, 'text', true);
  }

  function identitySnapshot(win) {
    const pid = isFiniteNumber(win.pid) ? win.pid : (isFiniteNumber(win.processId) ? win.processId : win.processID);
    return {
      id: win.id,
      pid: pid,
      handle: isFiniteNumber(win.handle) && win.handle !== 0 ? win.handle : null,
      title: win.title,
      bounds: { x: win.x, y: win.y, width: win.width, height: win.height },
    };
  }

  function sameIdentity(before, after) {
    if (!before || !after) return false;
    if (before.id !== after.id || before.pid !== after.pid || before.title !== after.title) return false;
    return before.handle === null || after.handle === null || before.handle === after.handle;
  }

  function sameBounds(before, after) {
    return before.x === after.x && before.y === after.y && before.width === after.width && before.height === after.height;
  }

  function frozenWindowCopy(win) {
    const copy = {};
    for (const key of Object.keys(win)) {
      const value = win[key];
      if (value === null || (typeof value !== 'object' && typeof value !== 'function')) copy[key] = value;
    }
    return Object.freeze(copy);
  }

  function frozenTextTargetCopy(target) {
    return Object.freeze({
      source: target.source,
      text: target.text,
      confidence: target.confidence,
      provider: target.provider,
      imageBounds: Object.freeze(Object.assign({}, target.imageBounds)),
      bounds: Object.freeze(Object.assign({}, target.bounds)),
      center: Object.freeze(Object.assign({}, target.center)),
    });
  }

  function callbackScreenRegion(callback, argument, name, operation) {
    let result;
    try {
      result = callback(argument);
    } catch (error) {
      fail('INVALID_ARGUMENT', operation, name + ' callback failed', { cause: errorSummary(error) });
    }
    if (result && (typeof result === 'object' || typeof result === 'function') && typeof result.then === 'function') {
      fail('INVALID_ARGUMENT', operation, name + ' callback must return synchronously, not a Promise');
    }
    return taggedScreenRegion(result, name + ' result', operation);
  }

  async function currentActiveWindow(operation) {
    try {
      const win = await global.window.getActiveWindow();
      if (!isWindowInfo(win)) {
        fail('STALE_TARGET', operation, 'active window is unavailable or has invalid bounds');
      }
      return win;
    } catch (error) {
      if (error && error.code) throw error;
      fail('STALE_TARGET', operation, 'could not read the active window', { cause: errorSummary(error) });
    }
  }

  async function currentPositionedWindow(operation) {
    try {
      return await currentActiveWindow(operation);
    } catch (error) {
      if (error && error.code === 'STALE_TARGET' && error.operation === operation) throw error;
      fail('STALE_TARGET', operation, 'could not confirm the current target window', {
        cause: errorSummary(error),
      });
    }
  }

  function displaysForScope(scope, operation) {
    let displays;
    try {
      displays = global.Screen.getDisplays();
    } catch (error) {
      fail('UNSUPPORTED_COORDINATE_MAPPING', operation, 'could not read display metadata', { cause: errorSummary(error) });
    }
    if (!Array.isArray(displays) || displays.length === 0) {
      fail('UNSUPPORTED_COORDINATE_MAPPING', operation, 'display metadata is unavailable');
    }
    const intersecting = [];
    for (const display of displays) {
      let displayRect;
      try {
        displayRect = global.Geometry.rect(display);
      } catch (_) {
        fail('UNSUPPORTED_COORDINATE_MAPPING', operation, 'display metadata has invalid logical bounds');
      }
      if (global.Geometry.intersect(scope, displayRect)) {
        const scale = display.scale;
        if (!isFiniteNumber(scale) || scale <= 0) {
          fail('UNSUPPORTED_COORDINATE_MAPPING', operation, 'display metadata has invalid scale');
        }
        intersecting.push(display);
      }
    }
    if (intersecting.length === 0) {
      fail('TARGET_SCOPE_NOT_VISIBLE', operation, 'target scope does not intersect a visible display');
    }
    const baseScale = intersecting[0].scale;
    if (intersecting.some(function (display) { return Math.abs(display.scale - baseScale) > DISPLAY_SCALE_EPSILON; })) {
      fail('UNSUPPORTED_MIXED_DPI_SCOPE', operation, 'scope spans displays with different effective DPI scales', {
        displayIds: intersecting.map(function (display) { return display.id; }),
      });
    }
    return intersecting;
  }

  async function resolveScope(options, operation, targetOverride, requestedOverride) {
    let target = targetOverride;
    if (target === undefined) {
      target = options.within === undefined ? await currentActiveWindow(operation) : options.within;
    }
    let requested;
    try {
      requested = global.Geometry.rect(requestedOverride === undefined ? target : requestedOverride);
    } catch (error) {
      fail('INVALID_ARGUMENT', operation, 'within must be a window, display, or Geometry screen region', { cause: errorSummary(error) });
    }
    let virtual;
    try {
      virtual = screenRegion(global.Screen.getVirtualBounds(), operation);
    } catch (error) {
      if (error && error.code) throw error;
      fail('UNSUPPORTED_COORDINATE_MAPPING', operation, 'could not read virtual desktop bounds', { cause: errorSummary(error) });
    }
    const searchScope = global.Geometry.intersect(requested, virtual);
    if (!searchScope) {
      fail('TARGET_SCOPE_NOT_VISIBLE', operation, 'target scope is outside the visible virtual desktop');
    }
    let logicalScope = searchScope;
    if (requestedOverride !== undefined) {
      // Native screenshot clips are integer rectangles. Positioned searches keep
      // the exact requested range separately, capture an outward-rounded clip,
      // and project OCR with the actual clip dimensions.
      const left = Math.floor(searchScope.x);
      const top = Math.floor(searchScope.y);
      const right = Math.ceil(searchScope.x + searchScope.width);
      const bottom = Math.ceil(searchScope.y + searchScope.height);
      logicalScope = global.Geometry.intersect({
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
        coordinateSpace: 'screen',
      }, virtual);
      if (!logicalScope) {
        fail('TARGET_SCOPE_NOT_VISIBLE', operation, 'target scope cannot be mapped to a visible screenshot clip');
      }
    }
    const displays = displaysForScope(logicalScope, operation);
    return {
      target: target,
      requestedScope: requested,
      searchScope: searchScope,
      logicalScope: logicalScope,
      displays: displays,
      windowSnapshot: isWindowInfo(target) ? identitySnapshot(target) : null,
    };
  }

  async function captureScope(options, operation, targetOverride, requestedOverride) {
    if (options.sequenceGuard) options.sequenceGuard();
    const scope = await resolveScope(options, operation, targetOverride, requestedOverride);
    if (options.sequenceGuard) options.sequenceGuard();
    let image;
    try {
      image = await global.page.screenshot({
        target: 'screen',
        clip: {
          x: scope.logicalScope.x,
          y: scope.logicalScope.y,
          width: scope.logicalScope.width,
          height: scope.logicalScope.height,
        },
        returnType: 'base64',
      });
    } catch (error) {
      fail('SCREENSHOT_FAILED', operation, 'failed to capture the target scope', { cause: errorSummary(error) });
    }
    if (options.sequenceGuard) options.sequenceGuard();
    if (typeof image !== 'string' || image.length === 0) {
      fail('SCREENSHOT_FAILED', operation, 'screenshot did not return base64 image data');
    }
    let size;
    try {
      size = global.ImageColor.getSize(image);
    } catch (error) {
      fail('SCREENSHOT_FAILED', operation, 'failed to inspect screenshot dimensions', { cause: errorSummary(error) });
    }
    if (!Array.isArray(size) || size.length < 2) {
      fail('SCREENSHOT_FAILED', operation, 'screenshot dimensions are unavailable');
    }
    if (!isFiniteNumber(size[0]) || size[0] <= 0 || !isFiniteNumber(size[1]) || size[1] <= 0) {
      fail('UNSUPPORTED_COORDINATE_MAPPING', operation, 'screenshot image dimensions must be finite positive values');
    }
    const imageWidth = size[0];
    const imageHeight = size[1];
    const scaleX = imageWidth / scope.logicalScope.width;
    const scaleY = imageHeight / scope.logicalScope.height;
    if (!isFiniteNumber(scaleX) || scaleX <= 0 || !isFiniteNumber(scaleY) || scaleY <= 0) {
      fail('UNSUPPORTED_COORDINATE_MAPPING', operation, 'capture scale is not a finite positive value');
    }
    return {
      scope: scope,
      image: image,
      imageWidth: imageWidth,
      imageHeight: imageHeight,
      scaleX: scaleX,
      scaleY: scaleY,
    };
  }

  function projectImageBounds(bbox, capture, operation) {
    requireObject(bbox, 'bbox', operation);
    const x = requireFinite(bbox.x, 'bbox.x', operation);
    const y = requireFinite(bbox.y, 'bbox.y', operation);
    const width = requirePositive(bbox.width, 'bbox.width', operation);
    const height = requirePositive(bbox.height, 'bbox.height', operation);
    const logical = capture.scope.logicalScope;
    const left = Math.floor(logical.x + x / capture.scaleX);
    const top = Math.floor(logical.y + y / capture.scaleY);
    const right = Math.max(left + 1, Math.ceil(logical.x + (x + width) / capture.scaleX));
    const bottom = Math.max(top + 1, Math.ceil(logical.y + (y + height) / capture.scaleY));
    return {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      coordinateSpace: 'screen',
    };
  }

  function projectSpatialEdges(imageBoundsValue, capture) {
    const logical = capture.scope.logicalScope;
    return {
      left: logical.x + imageBoundsValue.x / capture.scaleX,
      top: logical.y + imageBoundsValue.y / capture.scaleY,
      right: logical.x + (imageBoundsValue.x + imageBoundsValue.width) / capture.scaleX,
      bottom: logical.y + (imageBoundsValue.y + imageBoundsValue.height) / capture.scaleY,
    };
  }

  function imageEdges(imageBoundsValue) {
    return {
      left: imageBoundsValue.x,
      top: imageBoundsValue.y,
      right: imageBoundsValue.x + imageBoundsValue.width,
      bottom: imageBoundsValue.y + imageBoundsValue.height,
    };
  }

  function centerOf(bounds) {
    const minX = bounds.x;
    const minY = bounds.y;
    const maxX = bounds.x + bounds.width - 1;
    const maxY = bounds.y + bounds.height - 1;
    return {
      x: Math.max(minX, Math.min(maxX, Math.floor(bounds.x + bounds.width / 2))),
      y: Math.max(minY, Math.min(maxY, Math.floor(bounds.y + bounds.height / 2))),
      coordinateSpace: 'screen',
    };
  }

  function imageBounds(bbox, capture, operation) {
    requireObject(bbox, 'bbox', operation);
    const image = {
      x: requireFinite(bbox.x, 'bbox.x', operation),
      y: requireFinite(bbox.y, 'bbox.y', operation),
      width: requirePositive(bbox.width, 'bbox.width', operation),
      height: requirePositive(bbox.height, 'bbox.height', operation),
      coordinateSpace: 'image',
    };
    if (image.x < 0 || image.y < 0 || image.x + image.width > capture.imageWidth || image.y + image.height > capture.imageHeight) {
      fail('UNSUPPORTED_COORDINATE_MAPPING', operation, 'image bounding box is outside the captured screenshot');
    }
    return image;
  }

  function compileStringMatcher(query, options, matchOverride) {
    const wanted = normalizeText(query, options);
    const match = matchOverride || options.match;
    return {
      kind: 'string',
      matches: function (lineText) {
        const actual = normalizeText(lineText, options);
        if (match === 'exact') return actual === wanted;
        if (match === 'contains') return actual.indexOf(wanted) >= 0;
        if (match === 'startsWith') return actual.startsWith(wanted);
        return actual.endsWith(wanted);
      },
    };
  }

  function compileRegExpMatcher(query, rawOptions, operation) {
    const raw = rawOptions === undefined ? {} : rawOptions;
    const stringOnlyFields = ['match', 'caseSensitive', 'normalizeWhitespace'].filter(function (key) {
      return hasOwn(raw, key);
    });
    if (stringOnlyFields.length > 0) {
      fail('INVALID_ARGUMENT', operation, 'RegExp queries do not accept string matcher option' +
        (stringOnlyFields.length === 1 ? '' : 's') + ': ' + stringOnlyFields.join(', '));
    }

    let source;
    let flags;
    try {
      source = query.source;
      flags = query.flags;
    } catch (error) {
      fail('INVALID_ARGUMENT', operation, 'could not read RegExp source and flags', { cause: errorSummary(error) });
    }
    if (typeof source !== 'string' || source.length > MAX_REGEXP_SOURCE_LENGTH) {
      fail('INVALID_ARGUMENT', operation, 'RegExp source must contain at most ' + MAX_REGEXP_SOURCE_LENGTH + ' characters');
    }
    if (flags.indexOf('g') >= 0 || flags.indexOf('y') >= 0) {
      fail('INVALID_ARGUMENT', operation, 'RegExp flags g and y are stateful and are not supported');
    }
    if (/[^imsu]/.test(flags)) {
      fail('INVALID_ARGUMENT', operation, 'RegExp flags are limited to i, m, s, and u');
    }

    let pattern;
    try {
      pattern = new RegExp(source, flags);
    } catch (error) {
      fail('INVALID_ARGUMENT', operation, 'RegExp is not supported by this Runtime', { cause: errorSummary(error) });
    }
    return {
      kind: 'regexp',
      matches: function (lineText) {
        pattern.lastIndex = 0;
        return pattern.test(lineText);
      },
    };
  }

  function compileTextMatcher(query, options, rawOptions, operation) {
    validateTextQuery(query, operation);
    return typeof query === 'string'
      ? compileStringMatcher(query, options)
      : compileRegExpMatcher(query, rawOptions, operation);
  }

  function sortReadingOrder(candidates) {
    return candidates.sort(function (a, b) {
      if (a.bounds.y !== b.bounds.y) return a.bounds.y - b.bounds.y;
      return a.bounds.x - b.bounds.x;
    });
  }

  function sortCandidateRows(rows) {
    return rows.sort(function (a, b) {
      if (a.candidate.bounds.y !== b.candidate.bounds.y) return a.candidate.bounds.y - b.candidate.bounds.y;
      return a.candidate.bounds.x - b.candidate.bounds.x;
    });
  }

  async function runTextObservation(options, operation, targetOverride, requestedOverride) {
    const capture = await captureScope(options, operation, targetOverride, requestedOverride);
    if (options.sequenceGuard) options.sequenceGuard();
    let result;
    try {
      const request = { image: capture.image };
      if (options.provider !== undefined) request.provider = options.provider;
      if (options.providerChain !== undefined) request.providerChain = options.providerChain;
      if (options.lang !== undefined) request.lang = options.lang;
      result = await global.Vision.runOCR(request);
    } catch (error) {
      fail('OCR_FAILED', operation, 'OCR failed while searching the target scope', { cause: errorSummary(error) });
    }
    if (options.sequenceGuard) options.sequenceGuard();
    if (!result || !Array.isArray(result.lines)) {
      fail('OCR_FAILED', operation, 'OCR result did not contain line candidates');
    }
    return { capture: capture, result: result };
  }

  function collectTextMatchGroups(observation, matchers, options, operation) {
    const targetRowGroups = matchers.map(function () { return []; });
    const anchorRows = [];
    const relative = options.positioning && options.positioning.relativeTo;
    const anchorMatcher = relative ? compileStringMatcher(relative.text, options, 'exact') : null;
    for (let lineIndex = 0; lineIndex < observation.result.lines.length; lineIndex += 1) {
      const line = observation.result.lines[lineIndex];
      if (!line || typeof line.text !== 'string' || !line.bbox) continue;
      const confidence = isFiniteNumber(line.confidence) ? line.confidence : 0;
      if (options.minConfidence !== undefined && confidence < options.minConfidence) continue;
      const targetMatches = matchers.map(function (matcher) { return matcher.matches(line.text); });
      const anchorMatch = !!anchorMatcher && anchorMatcher.matches(line.text);
      if (!anchorMatch && !targetMatches.some(function (matched) { return matched; })) continue;
      let rawBounds;
      let bounds;
      let spatialEdges;
      try {
        rawBounds = imageBounds(line.bbox, observation.capture, operation);
        bounds = projectImageBounds(line.bbox, observation.capture, operation);
        spatialEdges = projectSpatialEdges(rawBounds, observation.capture);
      } catch (error) {
        fail('OCR_FAILED', operation, 'OCR returned an invalid image bounding box', { cause: errorSummary(error) });
      }
      const candidate = {
        source: 'ocr',
        text: line.text,
        confidence: confidence,
        provider: typeof observation.result.provider === 'string' ? observation.result.provider : (options.provider || ''),
        imageBounds: rawBounds,
        bounds: bounds,
        center: centerOf(bounds),
      };
      if (options.positioning && !fullyContainedSpatial(spatialEdges, observation.capture.scope.searchScope)) {
        continue;
      }
      const row = {
        lineIndex: lineIndex,
        candidate: candidate,
        imageEdges: imageEdges(rawBounds),
        spatialEdges: spatialEdges,
      };
      for (let matcherIndex = 0; matcherIndex < targetMatches.length; matcherIndex += 1) {
        if (targetMatches[matcherIndex]) targetRowGroups[matcherIndex].push(row);
      }
      if (anchorMatch) anchorRows.push(row);
    }
    return {
      targetRowGroups: targetRowGroups.map(sortCandidateRows),
      anchorRows: sortCandidateRows(anchorRows),
    };
  }

  function collectTextMatches(observation, matcher, options, operation) {
    const matches = collectTextMatchGroups(observation, [matcher], options, operation);
    return {
      targetRows: matches.targetRowGroups[0],
      anchorRows: matches.anchorRows,
    };
  }

  async function discoverTexts(matcher, options, operation, targetOverride, requestedOverride) {
    const observation = await runTextObservation(options, operation, targetOverride, requestedOverride);
    const matches = collectTextMatches(observation, matcher, options, operation);
    return {
      capture: observation.capture,
      candidates: matches.targetRows.map(function (row) { return row.candidate; }),
    };
  }

  function normalizeImageTemplates(template, operation) {
    if (typeof template === 'string' && template.length > 0) return [template];
    if (!Array.isArray(template) || template.length === 0 || template.some(function (item) {
      return typeof item !== 'string' || item.length === 0;
    })) {
      fail('INVALID_ARGUMENT', operation, 'template must be a non-empty string or string array');
    }
    return template.slice();
  }

  function imageCandidateIoU(first, second) {
    const left = Math.max(first.bounds.x, second.bounds.x);
    const top = Math.max(first.bounds.y, second.bounds.y);
    const right = Math.min(first.bounds.x + first.bounds.width, second.bounds.x + second.bounds.width);
    const bottom = Math.min(first.bounds.y + first.bounds.height, second.bounds.y + second.bounds.height);
    if (right <= left || bottom <= top) return 0;
    const intersection = (right - left) * (bottom - top);
    const union = first.bounds.width * first.bounds.height + second.bounds.width * second.bounds.height - intersection;
    return union > 0 ? intersection / union : 0;
  }

  function selectDistinctImageCandidates(rows, maxResults) {
    const ranked = rows.slice().sort(function (left, right) {
      if (left.candidate.confidence !== right.candidate.confidence) {
        return right.candidate.confidence - left.candidate.confidence;
      }
      if (left.templateIndex !== right.templateIndex) return left.templateIndex - right.templateIndex;
      if (left.candidate.bounds.y !== right.candidate.bounds.y) return left.candidate.bounds.y - right.candidate.bounds.y;
      return left.candidate.bounds.x - right.candidate.bounds.x;
    });
    const selected = [];
    for (const row of ranked) {
      if (selected.some(function (existing) { return imageCandidateIoU(existing, row.candidate) > 0.30; })) continue;
      selected.push(row.candidate);
    }
    return sortReadingOrder(selected).slice(0, maxResults);
  }

  async function discoverImages(template, options, operation, targetOverride) {
    const templates = normalizeImageTemplates(template, operation);
    const capture = await captureScope(options, operation, targetOverride);
    const rows = [];
    const maxResults = options.maxResults === undefined ? 20 : options.maxResults;
    for (let templateIndex = 0; templateIndex < templates.length; templateIndex += 1) {
      const currentTemplate = templates[templateIndex];
      let matches;
      try {
        const request = { maxResults: maxResults };
        if (options.threshold !== undefined) request.threshold = options.threshold;
        if (options.scales !== undefined) request.scales = options.scales;
        matches = await global.ImageColor.findImages(capture.image, currentTemplate, request);
      } catch (error) {
        fail('IMAGE_MATCH_FAILED', operation, 'image template matching failed', { cause: errorSummary(error) });
      }
      if (!Array.isArray(matches)) {
        fail('IMAGE_MATCH_FAILED', operation, 'image template matching did not return candidates');
      }
      for (const match of matches) {
        if (!match || match.found === false) continue;
        let rawBounds;
        let bounds;
        try {
          rawBounds = imageBounds(match, capture, operation);
          bounds = projectImageBounds(match, capture, operation);
        } catch (error) {
          fail('IMAGE_MATCH_FAILED', operation, 'image template matching returned an invalid bounding box', { cause: errorSummary(error) });
        }
        rows.push({
          templateIndex: templateIndex,
          candidate: {
            source: 'image',
            template: currentTemplate,
            confidence: isFiniteNumber(match.confidence) ? match.confidence : 0,
            scale: isFiniteNumber(match.scale) ? match.scale : undefined,
            imageBounds: rawBounds,
            bounds: bounds,
            center: centerOf(bounds),
          },
        });
      }
    }
    return { capture: capture, candidates: selectDistinctImageCandidates(rows, maxResults) };
  }

  function chooseCandidate(candidates, options, operation) {
    if (candidates.length === 0) {
      if (options.index !== undefined) {
        fail('TARGET_NOT_FOUND', operation, 'index is outside the matching candidate list', {
          index: options.index,
          candidateCount: 0,
        });
      }
      return null;
    }
    if (options.index !== undefined) {
      if (options.index >= candidates.length) {
        fail('TARGET_NOT_FOUND', operation, 'index is outside the matching candidate list', {
          index: options.index,
          candidateCount: candidates.length,
        });
      }
      return candidates[options.index];
    }
    if (candidates.length > 1) {
      fail('AMBIGUOUS_TARGET', operation, 'multiple visible targets match; narrow within or provide index', {
        candidateCount: candidates.length,
        candidates: candidates,
      });
    }
    return candidates[0];
  }

  async function delay(milliseconds) {
    if (global.page && typeof global.page.waitFor === 'function') {
      await global.page.waitFor(milliseconds);
      return;
    }
    await new Promise(function (resolve) { setTimeout(resolve, milliseconds); });
  }

  async function checkWindowScope(capture, operation, phase, positioned) {
    if (!capture.scope.windowSnapshot) return { retry: false };
    const current = positioned ? await currentPositionedWindow(operation) : await currentActiveWindow(operation);
    const currentSnapshot = identitySnapshot(current);
    if (!sameIdentity(capture.scope.windowSnapshot, currentSnapshot)) {
      fail('STALE_TARGET', operation, 'active window identity changed ' + phase, {
        expected: capture.scope.windowSnapshot,
        actual: currentSnapshot,
      });
    }
    return { retry: !sameBounds(capture.scope.windowSnapshot.bounds, currentSnapshot.bounds), current: current };
  }

  async function checkActionScope(capture, operation) {
    return checkWindowScope(capture, operation, 'before the input action');
  }

  function assertExpectedWindow(expected, current, operation) {
    const actual = identitySnapshot(current);
    if (!hasReliableWindowIdentity(current) || !sameIdentity(expected, actual)) {
      fail('STALE_TARGET', operation, 'within no longer identifies the active window', {
        expected: expected,
        actual: actual,
      });
    }
    return actual;
  }

  function positionedOuterScope(options, current, currentSnapshot, operation) {
    const positioning = options.positioning;
    if (positioning.regionMode === 'static' && !sameBounds(positioning.expectedWindow.bounds, currentSnapshot.bounds)) {
      fail('STALE_TARGET', operation, 'window bounds changed after the static region snapshot was supplied', {
        expected: positioning.expectedWindow,
        actual: currentSnapshot,
      });
    }

    const windowRegion = global.Geometry.rect(current);
    let requested = windowRegion;
    if (positioning.regionMode === 'static') {
      requested = positioning.region;
    } else if (positioning.regionMode === 'dynamic') {
      requested = callbackScreenRegion(positioning.region, frozenWindowCopy(current), 'region', operation);
    }
    const effective = global.Geometry.intersect(windowRegion, requested);
    if (!effective) {
      fail('TARGET_SCOPE_NOT_VISIBLE', operation, 'region does not intersect the current target window');
    }
    return effective;
  }

  function overlapLength(firstStart, firstEnd, secondStart, secondEnd) {
    return Math.max(0, Math.min(firstEnd, secondEnd) - Math.max(firstStart, secondStart));
  }

  function comparisonTolerance() {
    let scale = 1;
    for (let index = 0; index < arguments.length; index += 1) {
      scale = Math.max(scale, Math.abs(arguments[index]));
    }
    return 16 * 2.220446049250313e-16 * scale;
  }

  function atLeast(actual, minimum) {
    return actual + comparisonTolerance.apply(null, arguments) >= minimum;
  }

  function atMost(actual, maximum) {
    return actual <= maximum + comparisonTolerance.apply(null, arguments);
  }

  function matchesDirection(targetEdges, anchorEdges, relative, capture) {
    if (relative.direction === 'right' || relative.direction === 'left') {
      const overlap = overlapLength(targetEdges.top, targetEdges.bottom, anchorEdges.top, anchorEdges.bottom);
      const minimumOverlap = Math.min(
        targetEdges.bottom - targetEdges.top,
        anchorEdges.bottom - anchorEdges.top,
      ) * relative.minOverlap;
      if (!atLeast(
        overlap,
        minimumOverlap,
        targetEdges.top,
        targetEdges.bottom,
        anchorEdges.top,
        anchorEdges.bottom,
      )) return false;
      const maximumGap = relative.maxGap * capture.scaleX;
      if (relative.direction === 'right') {
        const gap = targetEdges.left - anchorEdges.right;
        return atLeast(gap, 0, targetEdges.left, anchorEdges.right) &&
          atMost(gap, maximumGap, targetEdges.left, anchorEdges.right);
      }
      const gap = anchorEdges.left - targetEdges.right;
      return atLeast(gap, 0, anchorEdges.left, targetEdges.right) &&
        atMost(gap, maximumGap, anchorEdges.left, targetEdges.right);
    }

    const overlap = overlapLength(targetEdges.left, targetEdges.right, anchorEdges.left, anchorEdges.right);
    const minimumOverlap = Math.min(
      targetEdges.right - targetEdges.left,
      anchorEdges.right - anchorEdges.left,
    ) * relative.minOverlap;
    if (!atLeast(
      overlap,
      minimumOverlap,
      targetEdges.left,
      targetEdges.right,
      anchorEdges.left,
      anchorEdges.right,
    )) return false;
    const maximumGap = relative.maxGap * capture.scaleY;
    if (relative.direction === 'below') {
      const gap = targetEdges.top - anchorEdges.bottom;
      return atLeast(gap, 0, targetEdges.top, anchorEdges.bottom) &&
        atMost(gap, maximumGap, targetEdges.top, anchorEdges.bottom);
    }
    const gap = anchorEdges.top - targetEdges.bottom;
    return atLeast(gap, 0, anchorEdges.top, targetEdges.bottom) &&
      atMost(gap, maximumGap, anchorEdges.top, targetEdges.bottom);
  }

  function fullyContainedSpatial(edges, region) {
    return atLeast(edges.left, region.x) && atLeast(edges.top, region.y) &&
      atMost(edges.right, region.x + region.width) &&
      atMost(edges.bottom, region.y + region.height);
  }

  function relativeTextCandidates(matches, observation, options, operation) {
    const relative = options.positioning.relativeTo;
    if (!relative || matches.anchorRows.length !== 1) {
      return [];
    }
    const anchorRow = matches.anchorRows[0];
    const targetRows = matches.targetRows.filter(function (row) { return row.lineIndex !== anchorRow.lineIndex; });
    if (relative.mode === 'direction') {
      return targetRows.filter(function (row) {
        return matchesDirection(row.imageEdges, anchorRow.imageEdges, relative, observation.capture);
      }).map(function (row) { return row.candidate; });
    }

    const relativeRegion = callbackScreenRegion(
      relative.region,
      frozenTextTargetCopy(anchorRow.candidate),
      'relativeTo.region',
      operation,
    );
    const effectiveRegion = global.Geometry.intersect(observation.capture.scope.searchScope, relativeRegion);
    if (!effectiveRegion) return [];
    return targetRows.filter(function (row) {
      return fullyContainedSpatial(row.spatialEdges, effectiveRegion);
    }).map(function (row) { return row.candidate; });
  }

  async function discoverPositionedTexts(matcher, options, operation, missingAnchorIsError) {
    const positioning = options.positioning;
    let retryWindow;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (options.sequenceGuard) options.sequenceGuard();
      const current = retryWindow === undefined ? await currentPositionedWindow(operation) : retryWindow;
      if (options.sequenceGuard) options.sequenceGuard();
      retryWindow = undefined;
      const currentSnapshot = assertExpectedWindow(positioning.expectedWindow, current, operation);
      const requestedScope = positionedOuterScope(options, current, currentSnapshot, operation);
      const observation = await runTextObservation(options, operation, current, requestedScope);
      const matches = collectTextMatches(observation, matcher, options, operation);
      const candidates = positioning.relativeTo
        ? relativeTextCandidates(matches, observation, options, operation)
        : matches.targetRows.map(function (row) { return row.candidate; });

      const check = await checkWindowScope(observation.capture, operation, 'before returning or sending input', true);
      if (check.retry) {
        if (positioning.regionMode === 'static') {
          fail('STALE_TARGET', operation, 'window bounds changed while using a static region snapshot', {
            expected: observation.capture.scope.windowSnapshot,
            actual: identitySnapshot(check.current),
          });
        }
        if (attempt === 0) {
          retryWindow = check.current;
          continue;
        }
        fail('STALE_TARGET', operation, 'window bounds changed repeatedly while resolving the target');
      }

      if (positioning.relativeTo) {
        if (matches.anchorRows.length === 0) {
          if (missingAnchorIsError) {
            fail('TARGET_NOT_FOUND', operation, 'relative text anchor was not found in the visible scope', {
              stage: 'anchor',
            });
          }
          return { capture: observation.capture, candidates: [] };
        }
        if (matches.anchorRows.length > 1) {
          fail('AMBIGUOUS_TARGET', operation, 'multiple visible text anchors match relativeTo.text', {
            stage: 'anchor',
            candidateCount: matches.anchorRows.length,
            candidates: matches.anchorRows.map(function (row) { return row.candidate; }),
          });
        }
      }
      return { capture: observation.capture, candidates: candidates };
    }
    fail('STALE_TARGET', operation, 'window bounds changed while resolving the target');
  }

  function textMatchGroupsFromObservation(observation, matchers, options, operation) {
    const matches = collectTextMatchGroups(observation, matchers, options, operation);
    return matches.targetRowGroups.map(function (rows, queryIndex) {
      return {
        queryIndex: queryIndex,
        matches: rows.map(function (row) { return row.candidate; }),
      };
    });
  }

  async function discoverTextMatchGroups(matchers, options, operation) {
    let observation;
    if (options.positioning) {
      const current = await currentPositionedWindow(operation);
      const currentSnapshot = assertExpectedWindow(options.positioning.expectedWindow, current, operation);
      const requestedScope = positionedOuterScope(options, current, currentSnapshot, operation);
      observation = await runTextObservation(options, operation, current, requestedScope);
      const check = await checkWindowScope(observation.capture, operation, 'before returning batch matches', true);
      if (check.retry) {
        fail('STALE_TARGET', operation, 'window bounds changed during the batch observation', {
          expected: observation.capture.scope.windowSnapshot,
          actual: identitySnapshot(check.current),
        });
      }
    } else {
      observation = await runTextObservation(options, operation);
      // An omitted scope is resolved from the active window. Revalidate that
      // same observation owner once; unlike click discovery, a batch never
      // retries with a second frame.
      if (options.within === undefined && observation.capture.scope.windowSnapshot) {
        const check = await checkWindowScope(observation.capture, operation, 'before returning batch matches');
        if (check.retry) {
          fail('STALE_TARGET', operation, 'active window bounds changed during the batch observation', {
            expected: observation.capture.scope.windowSnapshot,
            actual: identitySnapshot(check.current),
          });
        }
      }
    }
    return textMatchGroupsFromObservation(observation, matchers, options, operation);
  }

  async function tapWithDiscovery(discover, value, options, operation, action, beforeInput) {
    let override;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const found = await discover(value, options, operation, override);
      if (found.nativeLocator && typeof options.nativeActivate === 'function') {
        return options.nativeActivate(found.nativeLocator, found.nativeWindow);
      }
      const target = chooseCandidate(found.candidates, options, operation);
      if (!target) {
        fail('TARGET_NOT_FOUND', operation, 'target was not found in the visible scope');
      }
      const check = await checkActionScope(found.capture, operation);
      if (check.retry) {
        if (attempt === 0) {
          override = check.current;
          continue;
        }
        fail('STALE_TARGET', operation, 'window bounds changed repeatedly while resolving the target');
      }
      if (beforeInput) beforeInput();
      try {
        await global.mouse.clickPoint(target.center, options.click);
      } catch (error) {
        if (error && error.code) throw error;
        fail('STALE_TARGET', operation, 'mouse click could not be sent to the resolved screen point', { cause: errorSummary(error) });
      }
      return { ok: true, action: action, target: target, point: target.center };
    }
    fail('STALE_TARGET', operation, 'window bounds changed while resolving the target');
  }

  async function tapPositionedText(text, options, operation, beforeInput, discover) {
    const found = await (discover || discoverPositionedTexts)(text, options, operation, true);
    const target = chooseCandidate(found.candidates, options, operation);
    if (!target) {
      fail('TARGET_NOT_FOUND', operation, 'target was not found in the visible scope');
    }
    if (beforeInput) beforeInput();
    try {
      await global.mouse.clickPoint(target.center, options.click);
    } catch (error) {
      if (error && error.code) throw error;
      fail('STALE_TARGET', operation, 'mouse click could not be sent to the resolved screen point', { cause: errorSummary(error) });
    }
    return { ok: true, action: 'tapText', target: target, point: target.center };
  }

  function accessibilityCapabilitySummary() {
    if (!global.Accessibility || typeof global.Accessibility.getCapabilities !== 'function') {
      return {
        available: false,
        implemented: false,
        status: 'notImplemented',
        enabled: false,
        backend: 'unsupported',
        permission: 'unknown',
        menus: false,
        actions: {},
        coordinateMapping: false,
        notes: '',
      };
    }
    const capabilities = global.Accessibility.getCapabilities();
    return {
      available: capabilities.available === true,
      implemented: capabilities.implementation.available === true,
      status: String(capabilities.implementation.status),
      enabled: capabilities.hostAuthorization.enabled === true,
      backend: String(capabilities.backend),
      permission: String(capabilities.permission.state),
      menus: capabilities.implementation.menus === true,
      actions: capabilities.implementation.actions,
      coordinateMapping: capabilities.implementation.coordinateMapping === true,
      notes: String(capabilities.implementation.notes),
    };
  }

  // Runtime-owned automatic resolution. Recording evidence and caller fields
  // are never executable policies. Only an exact, unpositioned, ordinary text
  // activation may consult native evidence after an unsuccessful OCR match.
  function nativeTextResolutionAvailable(operation) {
    try {
      requireTargetSequenceRuntime(operation);
      return typeof global.Accessibility.snapshot === 'function';
    } catch (error) {
      if (error && ['NOT_SUPPORTED', 'CAPABILITY_DISABLED', 'PERMISSION_DENIED', 'ACTION_NOT_SUPPORTED'].indexOf(error.code) >= 0) return false;
      throw error;
    }
  }

  function checkSemanticDeadline(deadline, signal, operation, phase, actionState) {
    if (signal && signal.aborted) {
      throw makeTargetSequenceError('CANCELED', operation, 'target sequence was canceled', phase, actionState);
    }
    return remainingValueTimeout(deadline, operation, phase, actionState);
  }

  async function requireSemanticWindow(expected, operation) {
    const current = await currentActiveWindow(operation);
    assertExpectedWindow(identitySnapshot(expected), current, operation);
    if (expected.handle && current.handle !== expected.handle) {
      fail('STALE_TARGET', operation, 'the active window lost its native identity');
    }
    return frozenWindowCopy(current);
  }

  async function findNativeTextLocator(matcher, win, deadline, signal, operation) {
    const timeout = checkSemanticDeadline(deadline, signal, operation, 'locate', 'not_started');
    const snapshot = await global.Accessibility.snapshot({
      within: win, timeout: timeout, maxDepth: 32, maxNodes: 5000,
      properties: ['role', 'name', 'identifier', 'enabled', 'actions'],
    });
    checkSemanticDeadline(deadline, signal, operation, 'locate', 'not_started');
    if (!snapshot || snapshot.complete !== true || snapshot.truncated !== false) {
      throw makeTargetSequenceError('SEARCH_INCOMPLETE', operation,
        'native text search did not prove uniqueness', 'locate', 'not_started', valueResultDetails(snapshot));
    }
    const matches = [];
    if (!snapshot.root || typeof snapshot.root !== 'object') {
      throw makeTargetSequenceError('BACKEND_FAILED', operation, 'native observation has no root', 'locate', 'not_started');
    }
    const pending = [snapshot.root];
    let visited = 0;
    while (pending.length) {
      const node = pending.pop();
      if (!node || typeof node !== 'object' || ++visited > 5000 || !Array.isArray(node.children)) {
        throw makeTargetSequenceError('BACKEND_FAILED', operation, 'invalid native text observation', 'locate', 'not_started');
      }
      if (typeof node.name === 'string' && matcher.matches(node.name) &&
          Array.isArray(node.actions) && node.actions.indexOf('invoke') >= 0) matches.push(node);
      for (const child of node.children) pending.push(child);
    }
    if (matches.length === 0) return null;
    if (matches.length !== 1) {
      throw makeTargetSequenceError('AMBIGUOUS_TARGET', operation,
        'more than one invokable native control matches the requested text', 'locate', 'not_started',
        { candidateCount: matches.length });
    }
    const node = matches[0];
    // Never infer an accessible name from a symbol, native role or identifier.
    const locator = { role: node.role, name: node.name };
    if (typeof node.identifier === 'string' && node.identifier.length > 0) locator.identifier = node.identifier;
    return cloneTargetLocator(locator, 'resolved target', operation);
  }

  async function activateNativeTarget(locator, win, deadline, signal, operation, beforeInput, polling) {
    requireTargetSequenceRuntime(operation);
    let ref = null;
    let failure = null;
    let result = null;
    let phase = 'locate';
    let actionState = 'not_started';
    try {
      // Retry only a successful, complete no-match find. Every action uses a
      // fresh ref; a submitted invoke, stale ref, ambiguity or unknown result
      // is terminal and never switches back to OCR.
      while (!ref) {
        const timeout = checkSemanticDeadline(deadline, signal, operation, phase, actionState);
        win = await requireSemanticWindow(win, operation);
        checkSemanticDeadline(deadline, signal, operation, phase, actionState);
        ref = await global.Accessibility.find(locator, {
          within: win, timeout: Math.min(timeout, checkSemanticDeadline(deadline, signal, operation, phase, actionState)),
          maxDepth: 32, maxNodes: 5000,
        });
        checkSemanticDeadline(deadline, signal, operation, phase, actionState);
        if (!ref) {
          if (polling === undefined) return null;
          await global.page.waitForTimeout(Math.min(polling,
            checkSemanticDeadline(deadline, signal, operation, phase, actionState)), { signal: signal });
        }
      }
      phase = 'precondition';
      const read = await global.Accessibility.read(ref, {
        properties: ['role', 'name', 'identifier', 'enabled', 'actions'],
        timeout: checkSemanticDeadline(deadline, signal, operation, phase, actionState),
      });
      checkSemanticDeadline(deadline, signal, operation, phase, actionState);
      if (read && read.ref !== undefined && read.ref !== ref) {
        throw makeTargetSequenceError('STALE_TARGET', operation, 'read returned a different reference', phase, actionState);
      }
      requireInvokableTarget(read, locator, operation, phase, actionState);
      await requireSemanticWindow(win, operation);
      checkSemanticDeadline(deadline, signal, operation, phase, actionState);
      if (beforeInput) beforeInput();
      phase = 'input';
      const timeout = checkSemanticDeadline(deadline, signal, operation, phase, actionState);
      actionState = 'unknown';
      const performed = await global.Accessibility.perform(ref, { action: 'invoke' }, { timeout: timeout });
      actionState = performed && performed.actionState;
      if (actionState !== 'acknowledged' && actionState !== 'not_needed') {
        actionState = validAccessibilityActionState(actionState) ? actionState : 'unknown';
        throw makeTargetSequenceError(actionState === 'not_started' ? 'BACKEND_FAILED' : 'STATE_UNKNOWN',
          operation, 'native activation was not confirmed', phase, actionState, valueResultDetails(performed));
      }
      result = {
        ok: true, action: 'invoke', actionState: actionState,
        backend: typeof performed.backend === 'string' ? performed.backend : 'unknown',
        requestId: typeof performed.requestId === 'string' ? performed.requestId : '',
        target: { source: 'accessibility', text: locator.name, locator: locator },
      };
      return result;
    } catch (error) {
      failure = wrapTargetSequenceError(error, operation, phase, actionState);
      throw failure;
    } finally {
      if (ref) {
        try { await releaseValueRef(ref, operation, failure, actionState); }
        catch (error) {
          // Cleanup cannot erase an acknowledged input from the prefix.
          if (result) error.completedAction = result;
          throw error;
        }
      }
    }
  }

  async function tapSemanticTargets(targets, rawOptions) {
    const operation = 'UI.tapTargets';
    const input = Array.isArray(targets) ? Array.from(targets) : null;
    if (!input || !input.length || input.length > MAX_ACCESSIBILITY_TARGET_SEQUENCE) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, 'targets must contain 1..256 steps', 'arguments', 'not_started');
    }
    const sequence = input.map(function (target, index) {
      return typeof target === 'string'
        ? requireSelectorString(target, 'targets[' + index + ']', operation)
        : cloneTargetLocator(target, 'targets[' + index + ']', operation);
    });
    const raw = rawOptions === undefined ? {} : requireObject(rawOptions, 'options', operation);
    rejectUnknownFields(raw, ['within', 'timeout', 'polling', 'intervalMs', 'signal', 'strategy'], 'options', operation);
    if (Object.getOwnPropertySymbols(raw).length || (raw.strategy !== undefined && raw.strategy !== 'auto')) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, 'semantic targets use the default auto strategy', 'arguments', 'not_started');
    }
    let within = raw.within === undefined ? null : requireTargetSequenceWindow(raw.within, operation).within;
    const timeout = raw.timeout === undefined ? DEFAULT_TIMEOUT : requireBoundedInteger(raw.timeout, 'timeout', 1, 30000, operation);
    const polling = raw.polling === undefined ? DEFAULT_POLLING : requireBoundedInteger(raw.polling, 'polling', 1, 10000, operation);
    const intervalMs = raw.intervalMs === undefined ? 300 : requireBoundedInteger(raw.intervalMs, 'intervalMs', 0, 86400000, operation);
    const signal = raw.signal == null ? undefined : raw.signal;
    if (signal !== undefined && (typeof signal.aborted !== 'boolean' ||
        typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
      throw makeTargetSequenceError('INVALID_ARGUMENT', operation, 'signal must be an AbortSignal', 'arguments', 'not_started');
    }
    // Native-specific target constraints may not be weakened to OCR, including
    // when Accessibility is disabled for this execution.
    if (sequence.some(function (target) { return typeof target !== 'string'; })) requireTargetSequenceRuntime(operation);
    checkTargetSequenceCanceled({ signal: signal }, operation, 'arguments', 'not_started');
    if (within === null) within = requireTargetSequenceWindow(await currentActiveWindow(operation), operation).within;
    const completed = [];
    for (let index = 0; index < sequence.length; index += 1) {
      let phase = 'interval';
      let actionState = 'not_started';
      try {
        checkTargetSequenceCanceled({ signal: signal }, operation, phase, actionState);
        if (index > 0 && intervalMs > 0) await global.page.waitForTimeout(intervalMs, { signal: signal });
        checkTargetSequenceCanceled({ signal: signal }, operation, phase, actionState);
        phase = 'locate';
        const deadline = Date.now() + timeout;
        const current = await requireSemanticWindow(within, operation);
        checkSemanticDeadline(deadline, signal, operation, phase, actionState);
        let result;
        if (typeof sequence[index] === 'string') {
          const output = await UI.tapTexts([sequence[index]], {
            within: current, timeout: checkSemanticDeadline(deadline, signal, operation, phase, actionState),
            polling: polling, intervalMs: 0, signal: signal,
          });
          result = output.completed[0];
        } else {
          result = await activateNativeTarget(sequence[index], current, deadline, signal, operation,
            function () { phase = 'input'; actionState = 'unknown'; }, polling);
        }
        completed.push(result);
        actionState = result.actionState || 'acknowledged';
        checkSemanticDeadline(deadline, signal, operation, 'input', actionState);
      } catch (error) {
        if (error && error.completedAction) completed.push(error.completedAction);
        else if (error && error.operation === 'UI.tapTexts' && Array.isArray(error.completed)) {
          for (const done of error.completed) completed.push(done);
        }
        const failure = wrapTargetSequenceError(error, operation, phase, actionState);
        failure.failedIndex = index;
        failure.failedPhase = error && error.failedPhase
          ? error.failedPhase
          : (error && typeof error.phase === 'string' ? error.phase : phase);
        failure.completed = completed.slice();
        throw failure;
      }
    }
    return { ok: true, action: 'tapTargets', completed: completed };
  }

  // Compatibility owner for the former explicit { locator } native sequence.
  async function legacyNativeTargetSequence(targets, rawOptions) {
      const operation = 'UI.tapTargets';
      let sequence;
      let options;
      try {
        // Both the sequence and every locator are copied before the first
        // await. Sparse slots become undefined and fail here without any
        // window observation or native Accessibility request.
        sequence = cloneTargetSequence(targets, operation);
        options = targetSequenceOptions(rawOptions, operation);
      } catch (error) {
        throw wrapTargetSequenceError(error, operation, 'arguments', 'not_started');
      }
      requireTargetSequenceRuntime(operation);
      if (options.refocus === 'if-needed' && typeof global.window.activate !== 'function') {
        throw makeTargetSequenceError(
          'NOT_SUPPORTED', operation, 'exact window refocus is unavailable', 'capability', 'not_started',
        );
      }

      const refs = [];
      const resolved = new Map();
      const completed = [];
      let failure = null;
      let phase = 'preflight';
      let failedIndex = 0;
      let actionState = 'not_started';
      try {
        checkTargetSequenceCanceled(options, operation, phase, actionState);
        await revalidateTargetSequenceWindow(options, operation, phase, actionState);
        checkTargetSequenceCanceled(options, operation, phase, actionState);

        // Preflight every distinct selector before the first input. Repeated
        // steps intentionally reuse the exact managed ref proved here.
        for (let index = 0; index < sequence.length; index += 1) {
          failedIndex = index;
          const locator = sequence[index].locator;
          const key = targetLocatorKey(locator);
          if (resolved.has(key)) continue;
          checkTargetSequenceCanceled(options, operation, phase, actionState);
          await revalidateTargetSequenceWindow(options, operation, phase, actionState);
          checkTargetSequenceCanceled(options, operation, phase, actionState);

          let ref;
          try {
            ref = await global.Accessibility.find(locator, targetSequenceFindOptions(options));
          } catch (error) {
            throw wrapTargetSequenceError(error, operation, phase, actionState);
          }
          if (!ref) {
            throw makeTargetSequenceError(
              'TARGET_NOT_FOUND', operation, 'the Accessibility target was not found', phase, actionState,
            );
          }
          refs.push(ref);
          resolved.set(key, { ref: ref, locator: locator });
          checkTargetSequenceCanceled(options, operation, phase, actionState);

          let read;
          try {
            read = await global.Accessibility.read(ref, {
              properties: ['role', 'name', 'identifier', 'enabled', 'actions'],
              timeout: options.timeout,
            });
          } catch (error) {
            throw wrapTargetSequenceError(error, operation, phase, actionState);
          }
          checkTargetSequenceCanceled(options, operation, phase, actionState);
          requireInvokableTarget(read, locator, operation, phase, actionState);
        }

        failedIndex = 0;
        await revalidateTargetSequenceWindow(options, operation, phase, actionState);
        checkTargetSequenceCanceled(options, operation, phase, actionState);

        for (let index = 0; index < sequence.length; index += 1) {
          failedIndex = index;
          phase = 'action';
          actionState = 'not_started';
          checkTargetSequenceCanceled(options, operation, phase, actionState);
          await revalidateTargetSequenceWindow(options, operation, phase, actionState);
          checkTargetSequenceCanceled(options, operation, phase, actionState);

          const item = resolved.get(targetLocatorKey(sequence[index].locator));
          if (!item || !item.ref) {
            throw makeTargetSequenceError(
              'BACKEND_FAILED', operation, 'preflight target ref is unavailable', phase, actionState,
            );
          }
          let read;
          try {
            read = await global.Accessibility.read(item.ref, {
              properties: ['role', 'name', 'identifier', 'enabled', 'actions'],
              timeout: options.timeout,
            });
          } catch (error) {
            throw wrapTargetSequenceError(error, operation, phase, actionState);
          }
          checkTargetSequenceCanceled(options, operation, phase, actionState);
          requireInvokableTarget(read, item.locator, operation, phase, actionState);
          checkTargetSequenceCanceled(options, operation, phase, actionState);
          await refocusTargetSequenceWindow(options, operation, phase, actionState);
          checkTargetSequenceCanceled(options, operation, phase, actionState);

          let performed;
          try {
            // Until the native owner returns a reliable state, submission may
            // have happened. No catch path retries or falls back to vision.
            actionState = 'unknown';
            performed = await global.Accessibility.perform(
              item.ref,
              { action: 'invoke' },
              { timeout: options.timeout },
            );
          } catch (error) {
            throw wrapTargetSequenceError(error, operation, phase, actionState);
          }
          actionState = performed && performed.actionState;
          if (!validAccessibilityActionState(actionState)) {
            actionState = 'unknown';
            throw makeTargetSequenceError(
              'BACKEND_FAILED', operation, 'native invoke returned no completion state', phase, actionState,
              valueResultDetails(performed),
            );
          }
          if (actionState === 'unknown') {
            throw makeTargetSequenceError(
              'STATE_UNKNOWN', operation, 'native invoke completion is unknown', phase, actionState,
              valueResultDetails(performed),
            );
          }
          if (actionState === 'not_started') {
            throw makeTargetSequenceError(
              'BACKEND_FAILED', operation, 'native invoke did not start', phase, actionState,
              valueResultDetails(performed),
            );
          }
          completed.push({
            index: index,
            action: 'invoke',
            backend: performed && typeof performed.backend === 'string' ? performed.backend : 'unknown',
            requestId: performed && typeof performed.requestId === 'string' ? performed.requestId : '',
            actionState: actionState,
          });
          // A cancellation observed while the synchronous native action was in
          // flight cannot retract it. Preserve that completed prefix and stop
          // before the next target instead of reporting a misleading success.
          checkTargetSequenceCanceled(options, operation, phase, actionState);
        }
        return {
          ok: true,
          action: 'tapTargets',
          backend: 'accessibility',
          completed: completed,
        };
      } catch (error) {
        failure = error && error.operation === operation
          ? error
          : wrapTargetSequenceError(error, operation, phase, actionState);
        failure.failedIndex = failedIndex;
        failure.failedPhase = phase;
        failure.completed = completed.slice();
        throw failure;
      } finally {
        await releaseTargetSequenceRefs(refs, operation, failure, actionState);
      }
  }

  const UI = {
    getCapabilities: function () {
      return {
        text: { find: true, tap: true, wait: true, backend: 'Vision.runOCR', sequenceStrategy: 'auto' },
        targets: { semantic: true, legacyLocatorSequence: true },
        image: { find: true, tap: true, backend: 'ImageColor.findImages' },
        accessibility: accessibilityCapabilitySummary(),
        coordinateMapping: { actualCaptureScale: true, mixedDPIScope: false },
      };
    },

    getValue: async function (target, rawOptions) {
      const operation = 'UI.getValue';
      let options;
      try {
        options = valueOptions(rawOptions, operation);
      } catch (error) {
        throw wrapValueError(error, operation, 'arguments', 'not_started', true);
      }
      requireAccessibilityValueRuntime(operation, false);
      const deadline = Date.now() + options.timeout;
      let ref = null;
      let failure = null;
      try {
        try {
          ref = await global.Accessibility.find(
            target,
            valueFindOptions(options, remainingValueTimeout(deadline, operation, 'locate', 'not_started')),
          );
        } catch (error) {
          throw wrapValueError(error, operation, 'locate', 'not_started', false);
        }
        assertValueDeadline(deadline, operation, 'locate', 'not_started');
        if (!ref) {
          throw makeValueError('TARGET_NOT_FOUND', operation, 'native text target was not found', 'locate', 'not_started');
        }
        let read;
        try {
          read = await global.Accessibility.read(ref, {
            properties: ['role', 'value'],
            timeout: remainingValueTimeout(deadline, operation, 'read', 'not_started'),
          });
        } catch (error) {
          throw wrapValueError(error, operation, 'read', 'not_started', false);
        }
        assertValueDeadline(deadline, operation, 'read', 'not_started', read);
        return nativeTextProperties(read, operation, 'read', 'not_started').value;
      } catch (error) {
        failure = error && error.operation === operation
          ? error
          : wrapValueError(error, operation, 'read', 'not_started', false);
        throw failure;
      } finally {
        if (ref) await releaseValueRef(ref, operation, failure, 'not_started');
      }
    },

    setValue: async function (target, value, rawOptions) {
      const operation = 'UI.setValue';
      if (typeof value !== 'string') {
        throw makeValueError('INVALID_ARGUMENT', operation, 'value must be a string', 'arguments', 'not_started');
      }
      let options;
      try {
        options = valueOptions(rawOptions, operation);
      } catch (error) {
        throw wrapValueError(error, operation, 'arguments', 'not_started', true);
      }
      requireAccessibilityValueRuntime(operation, true);
      const deadline = Date.now() + options.timeout;
      let ref = null;
      let failure = null;
      let actionState = 'not_started';
      let verified = false;
      try {
        try {
          ref = await global.Accessibility.find(
            target,
            valueFindOptions(options, remainingValueTimeout(deadline, operation, 'locate', actionState)),
          );
        } catch (error) {
          throw wrapValueError(error, operation, 'locate', actionState, false);
        }
        assertValueDeadline(deadline, operation, 'locate', actionState);
        if (!ref) {
          throw makeValueError('TARGET_NOT_FOUND', operation, 'native text target was not found', 'locate', actionState);
        }

        let before;
        try {
          before = await global.Accessibility.read(ref, {
            properties: ['role', 'enabled', 'actions', 'value'],
            timeout: remainingValueTimeout(deadline, operation, 'precondition', actionState),
          });
        } catch (error) {
          throw wrapValueError(error, operation, 'precondition', actionState, false);
        }
        assertValueDeadline(deadline, operation, 'precondition', actionState, before);
        const properties = nativeTextProperties(before, operation, 'precondition', actionState);
        if (properties.enabled === false) {
          throw makeValueError('ELEMENT_DISABLED', operation, 'native text target is disabled', 'precondition', actionState, valueResultDetails(before));
        }
        if (!Array.isArray(properties.actions) || properties.actions.indexOf('setValue') < 0) {
          throw makeValueError('ACTION_NOT_SUPPORTED', operation, 'native text target is not editable', 'precondition', actionState, valueResultDetails(before));
        }

        let performed;
        const performTimeout = remainingValueTimeout(deadline, operation, 'action', 'not_started', before);
        try {
          actionState = 'unknown';
          performed = await global.Accessibility.perform(
            ref,
            { action: 'setValue', value: value },
            { timeout: performTimeout },
          );
        } catch (error) {
          const wrapped = wrapValueError(error, operation, 'action', actionState, false);
          actionState = wrapped.actionState;
          throw wrapped;
        }
        actionState = performed && performed.actionState;
        if (!validAccessibilityActionState(actionState)) {
          actionState = 'unknown';
          throw makeValueError('BACKEND_FAILED', operation, 'native setValue returned no completion state', 'action', actionState);
        }
        if (actionState === 'not_started') {
          throw makeValueError('BACKEND_FAILED', operation, 'native setValue did not start', 'action', actionState);
        }
        assertValueDeadline(deadline, operation, 'action', actionState, performed);

        let after;
        try {
          after = await global.Accessibility.read(ref, {
            properties: ['role', 'value'],
            timeout: remainingValueTimeout(deadline, operation, 'verification', actionState, performed),
          });
        } catch (error) {
          throw wrapValueError(error, operation, 'verification', actionState, true);
        }
        assertValueDeadline(deadline, operation, 'verification', actionState, after);
        const actual = nativeTextProperties(after, operation, 'verification', actionState).value;
        if (actual !== value) {
          throw makeValueError('STATE_UNKNOWN', operation, 'native text value readback did not match', 'verification', actionState, valueResultDetails(after, { verified: false }));
        }
        verified = true;
        return {
          requestId: performed.requestId,
          operation: operation,
          backend: performed.backend,
          action: 'setValue',
          actionState: actionState,
          verified: true,
        };
      } catch (error) {
        failure = error && error.operation === operation
          ? error
          : wrapValueError(error, operation, actionState === 'not_started' ? 'precondition' : 'verification', actionState, actionState !== 'not_started');
        if (actionState !== 'not_started' && failure.verified === undefined) failure.verified = false;
        throw failure;
      } finally {
        if (ref) await releaseValueRef(ref, operation, failure, actionState, verified);
      }
    },

    findTexts: async function (query, rawOptions) {
      const operation = 'UI.findTexts';
      validateTextQuery(query, operation);
      const options = validateOptions(rawOptions, operation, 'text', true);
      const matcher = compileTextMatcher(query, options, rawOptions, operation);
      return (await (options.positioning
        ? discoverPositionedTexts(matcher, options, operation, false)
        : discoverTexts(matcher, options, operation))).candidates;
    },

    findTextMatches: async function (rawQueries, rawOptions) {
      const operation = 'UI.findTextMatches';
      const queries = validateTextQueries(rawQueries, operation);
      const options = validateTextBatchOptions(rawOptions, operation);
      const matchers = queries.map(function (query) {
        return compileTextMatcher(query, options, rawOptions, operation);
      });
      return discoverTextMatchGroups(matchers, options, operation);
    },

    findText: async function (query, rawOptions) {
      const operation = 'UI.findText';
      validateTextQuery(query, operation);
      const options = validateOptions(rawOptions, operation, 'text', true);
      const matcher = compileTextMatcher(query, options, rawOptions, operation);
      const found = options.positioning
        ? await discoverPositionedTexts(matcher, options, operation, false)
        : await discoverTexts(matcher, options, operation);
      return chooseCandidate(found.candidates, options, operation);
    },

    hasText: async function (query, rawOptions) {
      const operation = 'UI.hasText';
      validateTextQuery(query, operation);
      const options = validateOptions(rawOptions, operation, 'text', true);
      const matcher = compileTextMatcher(query, options, rawOptions, operation);
      return (await (options.positioning
        ? discoverPositionedTexts(matcher, options, operation, false)
        : discoverTexts(matcher, options, operation))).candidates.length > 0;
    },

    tapText: async function (query, rawOptions) {
      const operation = 'UI.tapText';
      validateTextQuery(query, operation);
      const raw = rawOptions === undefined ? {} : requireObject(rawOptions, 'options', operation);
      rejectUnknownFields(raw, [
        'within', 'index', 'timeout', 'polling', 'click', 'intervalMs',
        'match', 'caseSensitive', 'normalizeWhitespace', 'minConfidence',
        'provider', 'providerChain', 'lang', 'region', 'relativeTo',
      ], 'options', operation);
      if (Object.getOwnPropertySymbols(raw).length) fail('INVALID_ARGUMENT', operation, 'options must not contain symbol fields');
      const options = validateOptions(rawOptions, operation, 'text', true);
      const matcher = compileTextMatcher(query, options, rawOptions, operation);
      return options.positioning
        ? tapPositionedText(matcher, options, operation)
        : tapWithDiscovery(discoverTexts, matcher, options, operation, 'tapText');
    },

    tapTexts: async function (texts, rawOptions) {
      const operation = 'UI.tapTexts';
      // Capture the requested sequence before the first await. Array.from also
      // turns sparse slots into undefined so they fail before any input.
      const sequence = Array.isArray(texts) ? Array.from(texts) : null;
      if (!sequence || sequence.length === 0 || sequence.some(function (text) { return typeof text !== 'string' || text.length === 0; })) {
        fail('INVALID_ARGUMENT', operation, 'texts must be a non-empty string array');
      }
      const options = validateOptions(rawOptions, operation, 'text', true);
      const raw = rawOptions === undefined ? {} : rawOptions;
      rejectUnknownFields(raw, [
        'within', 'index', 'timeout', 'polling', 'click', 'intervalMs',
        'match', 'caseSensitive', 'normalizeWhitespace', 'minConfidence',
        'provider', 'providerChain', 'lang', 'region', 'relativeTo',
        'waitForEach', 'signal',
      ], 'options', operation);
      if (Object.getOwnPropertySymbols(raw).length) fail('INVALID_ARGUMENT', operation, 'options must not contain symbol fields');
      validateOptionalBoolean(raw.waitForEach, 'waitForEach', operation);
      const waitForEach = raw.waitForEach === undefined ? true : raw.waitForEach;
      if (raw.intervalMs === undefined) options.intervalMs = 300;
      // Validate the existing timer owner's limit before the first input,
      // rather than discovering a bad interval after a partial sequence.
      if (options.intervalMs > 86400000) fail('INVALID_ARGUMENT', operation, 'intervalMs must be at most 86400000 milliseconds');
      if (waitForEach && (options.timeout > 300000 || options.polling > 10000)) {
        fail('INVALID_ARGUMENT', operation, 'waitForEach timeout must be at most 300000 and polling at most 10000 milliseconds');
      }
      const signal = raw.signal == null ? undefined : raw.signal;
      if (signal !== undefined && (typeof signal.aborted !== 'boolean' ||
          typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
        fail('INVALID_ARGUMENT', operation, 'signal must be an AbortSignal');
      }
      // Waiting is the default for a sequence and pins the first window.
      // Explicit waitForEach:false retains the legacy scope behavior.
      // A fixed display/region cannot provide a window identity for waiting.
      if (waitForEach && options.within !== undefined && !hasReliableWindowIdentity(options.within)) {
        fail('INVALID_ARGUMENT', operation, 'waitForEach requires a resolved WindowInfo or an omitted within');
      }
      const sequenceMatchers = sequence.map(function (text) {
        return compileTextMatcher(text, options, rawOptions, operation);
      });
      let expectedWindow = waitForEach && options.within !== undefined ? identitySnapshot(options.within) : null;
      if (options.providerChain) options.providerChain = options.providerChain.slice();
      if (options.click && typeof options.click === 'object') options.click = Object.assign({}, options.click);
      const canResolveNativeText = waitForEach && !options.positioning &&
        options.index === undefined && options.match === 'exact' && raw.click === undefined;
      const completed = [];
      for (let index = 0; index < sequence.length; index += 1) {
        let phase = 'interval';
        let deadline = null;
        let resolution = null;
        function check() {
          if (signal && signal.aborted) fail('CANCELED', operation, 'text sequence was canceled');
          if (deadline !== null && Date.now() >= deadline) {
            fail('TIMEOUT', operation, 'timed out waiting for the next text target', { timeout: options.timeout });
          }
        }
        function beforeInput() {
          check();
          phase = 'input';
        }
        // This guard is private to normalized options, never taken from a
        // caller field. Capture/OCR check it between awaited native reads.
        options.sequenceGuard = check;
        options.nativeActivate = async function (locator, win) {
          const result = await activateNativeTarget(locator, win, deadline, signal, operation, beforeInput);
          if (!result) fail('STALE_TARGET', operation, 'the native target disappeared after observation');
          return result;
        };
        async function discoverForStep(value, settings, currentOperation, override) {
          while (true) {
            check();
            if (waitForEach) {
              const current = await currentActiveWindow(currentOperation);
              check();
              if (expectedWindow === null) {
                if (!hasReliableWindowIdentity(current)) fail('STALE_TARGET', currentOperation, 'the initial sequence window has no resolved identity');
                expectedWindow = identitySnapshot(current);
              }
              assertExpectedWindow(expectedWindow, current, currentOperation);
              settings.within = frozenWindowCopy(current);
              override = current;
            }
            const found = settings.positioning
              ? await discoverPositionedTexts(value, settings, currentOperation, !waitForEach)
              : await discoverTexts(value, settings, currentOperation, override);
            check();
            if (canResolveNativeText && found.candidates.length !== 1) {
              resolution = { ocr: found.candidates.length === 0 ? 'missing' : 'ambiguous',
                ocrCandidateCount: found.candidates.length, accessibility: 'unavailable' };
              if (nativeTextResolutionAvailable(currentOperation)) {
                const locator = await findNativeTextLocator(value, settings.within, deadline, signal, currentOperation);
                check();
                resolution.accessibility = locator ? 'unique' : 'missing';
                if (locator) return { nativeLocator: locator, nativeWindow: settings.within };
              }
            }
            if (!waitForEach || found.candidates.length > 0 || settings.index !== undefined) return found;
            // Only a successful zero-candidate observation is retried. Errors,
            // ambiguous matches and invalid explicit indices are never caught
            // here; in particular this loop cannot retry mouse input.
            const remaining = deadline - Date.now();
            if (remaining <= 0) fail('TIMEOUT', operation, 'timed out waiting for the next text target', { timeout: settings.timeout });
            await global.page.waitForTimeout(Math.min(settings.polling, remaining), { signal: signal });
          }
        }
        try {
          check();
          if (index > 0 && options.intervalMs > 0) {
            if (signal) await global.page.waitForTimeout(options.intervalMs, { signal: signal });
            else await delay(options.intervalMs);
          }
          check();
          phase = 'locate';
          if (waitForEach) deadline = Date.now() + options.timeout;
          const result = await (options.positioning
            ? tapPositionedText(sequenceMatchers[index], options, operation, beforeInput, discoverForStep)
            : tapWithDiscovery(discoverForStep, sequenceMatchers[index], options, operation, 'tapText', beforeInput));
          completed.push(result);
          check();
          // Never drop a completed input when cancellation arrives during that
          // input. Report the prefix and stop instead of submitting another.
          if (signal && signal.aborted) fail('CANCELED', operation, 'text sequence was canceled after input');
        } catch (error) {
          if (error && error.completedAction) completed.push(error.completedAction);
          const message = error && error.message ? error.message : 'text activation failed';
          const wrapped = new Error(message);
          wrapped.code = error && error.code ? error.code : 'BACKEND_FAILED';
          wrapped.operation = operation;
          wrapped.failedIndex = index;
          wrapped.failedText = sequence[index];
          wrapped.failedPhase = phase;
          wrapped.completed = completed;
          wrapped.cause = error;
          wrapped.actionState = error && validAccessibilityActionState(error.actionState)
            ? error.actionState : (completed.length > index
              ? (completed[index].actionState || 'acknowledged')
              : (phase === 'input' ? 'unknown' : 'not_started'));
          if (resolution) wrapped.resolution = resolution;
          if (error && error.cleanupError) wrapped.cleanupError = error.cleanupError;
          if (error && error.stage) wrapped.stage = error.stage;
          if (error && Number.isInteger(error.candidateCount)) wrapped.candidateCount = error.candidateCount;
          if (error && Array.isArray(error.candidates)) wrapped.candidates = error.candidates;
          throw wrapped;
        }
      }
      return { ok: true, action: 'tapTexts', completed: completed };
    },

    tapTargets: async function (targets, rawOptions) {
      // The legacy shape keeps its all-preflight/fixed-ref contract. New
      // source uses strings or flat semantic selectors, with fresh per-step
      // resolution so controls created by an earlier action need not exist yet.
      if (Array.isArray(targets) && targets.length > 0 && targets.every(function (item) {
        return item && typeof item === 'object' && hasOwn(item, 'locator');
      })) return legacyNativeTargetSequence(targets, rawOptions);
      return tapSemanticTargets(targets, rawOptions);
    },

    waitText: async function (query, rawOptions) {
      const operation = 'UI.waitText';
      validateTextQuery(query, operation);
      const options = validateOptions(rawOptions, operation, 'text');
      const matcher = compileTextMatcher(query, options, rawOptions, operation);
      const deadline = Date.now() + options.timeout;
      let lastObservation = null;
      let lastError = null;
      while (Date.now() < deadline) {
        try {
          const found = await discoverTexts(matcher, options, operation);
          if (Date.now() >= deadline) break;
          lastObservation = { candidateCount: found.candidates.length, candidates: found.candidates };
          const candidate = chooseCandidate(found.candidates, options, operation);
          if (candidate) return candidate;
        } catch (error) {
          if (error && error.code === 'AMBIGUOUS_TARGET') throw error;
          lastError = errorSummary(error);
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await delay(Math.min(options.polling, remaining));
      }
      fail('TIMEOUT', operation, 'timed out waiting for text to appear', {
        timeout: options.timeout,
        text: query,
        lastObservation: lastObservation,
        lastError: lastError,
      });
    },

    waitTextGone: async function (query, rawOptions) {
      const operation = 'UI.waitTextGone';
      validateTextQuery(query, operation);
      const options = validateOptions(rawOptions, operation, 'text');
      const matcher = compileTextMatcher(query, options, rawOptions, operation);
      const deadline = Date.now() + options.timeout;
      let lastObservation = null;
      let lastError = null;
      while (Date.now() < deadline) {
        try {
          const found = await discoverTexts(matcher, options, operation);
          if (Date.now() >= deadline) break;
          lastObservation = { candidateCount: found.candidates.length, candidates: found.candidates };
          if (found.candidates.length === 0) return true;
        } catch (error) {
          lastError = errorSummary(error);
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await delay(Math.min(options.polling, remaining));
      }
      fail('TIMEOUT', operation, 'timed out waiting for text to disappear', {
        timeout: options.timeout,
        text: query,
        lastObservation: lastObservation,
        lastError: lastError,
      });
    },

    findImages: async function (template, rawOptions) {
      const operation = 'UI.findImages';
      const options = validateOptions(rawOptions, operation, 'image');
      return (await discoverImages(template, options, operation)).candidates;
    },

    findImage: async function (template, rawOptions) {
      const operation = 'UI.findImage';
      const options = validateOptions(rawOptions, operation, 'image');
      const found = await discoverImages(template, options, operation);
      return chooseCandidate(found.candidates, options, operation);
    },

    tapImage: async function (template, rawOptions) {
      const operation = 'UI.tapImage';
      const options = validateOptions(rawOptions, operation, 'image');
      return tapWithDiscovery(discoverImages, template, options, operation, 'tapImage');
    },
  };

  // Private installation handoff. 013 replaces this function, so neither a
  // public UI method nor a caller-selectable retry option is introduced.
  Object.defineProperty(UI.tapTexts, 'activateExactButton', {
    value: function (name, win, deadline, signal, operation, beforeInput) {
      const locator = cloneTargetLocator({role: 'button', name: name}, 'resolved target', operation);
      return activateNativeTarget(locator, requireTargetSequenceWindow(win, operation).within,
        deadline, signal, operation, beforeInput);
    },
  });
  global.UI = UI;
})(globalThis);
