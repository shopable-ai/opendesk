(function installAppAutomationSDK(global) {
  if (!global || !global.automation || !global.automation.app || !global.automation.app.automation) {
    return;
  }

  const target = global.automation.app.automation;
  if (
    typeof target.schema === 'function' &&
    typeof target.readOperation === 'function' &&
    typeof target.writeOperation === 'function' &&
    typeof target.createTransactionOperations === 'function'
  ) {
    return;
  }

  let fallbackSeq = 0;

  function attachMember(obj, key, value) {
    try {
      Object.defineProperty(obj, key, {
        value: value,
        configurable: true,
        enumerable: true,
        writable: false,
      });
      return;
    } catch (_) {}
    obj[key] = value;
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function cloneJSON(value) {
    if (Array.isArray(value)) {
      return value.map(cloneJSON);
    }
    if (isPlainObject(value)) {
      const copy = {};
      const keys = Object.keys(value);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        if (value[key] !== undefined) {
          copy[key] = cloneJSON(value[key]);
        }
      }
      return copy;
    }
    return value;
  }

  function assertPlainObject(value, label) {
    if (!isPlainObject(value)) {
      throw new TypeError(label + ' must be a plain object');
    }
    return value;
  }

  function assertNonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new TypeError(label + ' must be a non-empty string');
    }
    return value;
  }

  function normalizeScopes(scopes, defaultScopes, rejectConfigWrite) {
    const resolved = scopes === undefined ? defaultScopes.slice() : scopes;
    if (!Array.isArray(resolved) || resolved.length === 0) {
      throw new TypeError('operation scopes must be a non-empty array');
    }
    const out = [];
    for (let i = 0; i < resolved.length; i += 1) {
      const scope = resolved[i];
      if (typeof scope !== 'string' || scope.trim().length === 0) {
        throw new TypeError('operation scope entries must be non-empty strings');
      }
      if (rejectConfigWrite && scope === 'config.write') {
        throw new TypeError('readOperation cannot declare config.write scope');
      }
      out.push(scope);
    }
    return out;
  }

  function pickMetadata(spec, defaultAnnotations) {
    const metadata = {};
    if (spec.description !== undefined) {
      metadata.description = assertNonEmptyString(spec.description, 'operation.description');
    }
    if (spec.annotations !== undefined) {
      assertPlainObject(spec.annotations, 'operation.annotations');
      metadata.annotations = Object.assign({}, defaultAnnotations, spec.annotations);
    } else if (defaultAnnotations) {
      metadata.annotations = Object.assign({}, defaultAnnotations);
    }
    if (spec.examples !== undefined) {
      if (!Array.isArray(spec.examples)) {
        throw new TypeError('operation.examples must be an array');
      }
      metadata.examples = spec.examples.map(cloneJSON);
    }
    return metadata;
  }

  function assignNumberConstraints(out, opts, keys) {
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (opts[key] !== undefined) {
        if (typeof opts[key] !== 'number' || !Number.isFinite(opts[key])) {
          throw new TypeError(key + ' must be a finite number');
        }
        out[key] = opts[key];
      }
    }
  }

  function schema(properties, requiredOrOptions) {
    const props = properties === undefined ? {} : assertPlainObject(properties, 'schema properties');
    const propKeys = Object.keys(props);
    const clonedProps = {};
    for (let i = 0; i < propKeys.length; i += 1) {
      const key = propKeys[i];
      clonedProps[key] = cloneJSON(assertPlainObject(props[key], 'schema.properties.' + key));
    }

    let required;
    let additionalProperties = false;
    let description;

    if (requiredOrOptions === undefined) {
      required = propKeys.slice();
    } else if (Array.isArray(requiredOrOptions)) {
      required = requiredOrOptions.slice();
    } else if (isPlainObject(requiredOrOptions)) {
      if (requiredOrOptions.additionalProperties !== undefined) {
        additionalProperties = cloneJSON(requiredOrOptions.additionalProperties);
      }
      if (requiredOrOptions.description !== undefined) {
        description = assertNonEmptyString(requiredOrOptions.description, 'schema options.description');
      }
      if (requiredOrOptions.required !== undefined) {
        if (!Array.isArray(requiredOrOptions.required)) {
          throw new TypeError('schema options.required must be an array');
        }
        required = requiredOrOptions.required.slice();
      } else if (requiredOrOptions.optional !== undefined) {
        if (!Array.isArray(requiredOrOptions.optional)) {
          throw new TypeError('schema options.optional must be an array');
        }
        const optionalSet = new Set(requiredOrOptions.optional);
        required = propKeys.filter(function (key) {
          return !optionalSet.has(key);
        });
      } else {
        required = propKeys.slice();
      }
    } else {
      throw new TypeError('schema second argument must be a required array or options object');
    }

    const result = {
      type: 'object',
      properties: clonedProps,
      required: required,
      additionalProperties: additionalProperties,
    };
    if (description !== undefined) {
      result.description = description;
    }
    return result;
  }

  schema.empty = function emptySchema() {
    return {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    };
  };

  schema.string = function stringSchema(maxLengthOrOptions) {
    const out = { type: 'string' };
    if (typeof maxLengthOrOptions === 'number') {
      if (!Number.isInteger(maxLengthOrOptions) || maxLengthOrOptions < 0) {
        throw new TypeError('string maxLength must be a non-negative integer');
      }
      out.maxLength = maxLengthOrOptions;
      return out;
    }
    if (maxLengthOrOptions === undefined) {
      return out;
    }
    const opts = assertPlainObject(maxLengthOrOptions, 'schema.string options');
    assignNumberConstraints(out, opts, ['minLength', 'maxLength']);
    if (opts.pattern !== undefined) {
      out.pattern = assertNonEmptyString(opts.pattern, 'schema.string pattern');
    }
    if (opts.enum !== undefined) {
      if (!Array.isArray(opts.enum) || opts.enum.length === 0) {
        throw new TypeError('schema.string enum must be a non-empty array');
      }
      out.enum = opts.enum.slice();
    }
    if (opts.description !== undefined) {
      out.description = assertNonEmptyString(opts.description, 'schema.string description');
    }
    return out;
  };

  schema.id = function idSchema(options) {
    const out = {
      type: 'string',
      pattern: '^[A-Za-z0-9_-]{8,64}$',
    };
    if (options === undefined) {
      return out;
    }
    const opts = assertPlainObject(options, 'schema.id options');
    assignNumberConstraints(out, opts, ['minLength', 'maxLength']);
    if (opts.pattern !== undefined) {
      out.pattern = assertNonEmptyString(opts.pattern, 'schema.id pattern');
    }
    if (opts.description !== undefined) {
      out.description = assertNonEmptyString(opts.description, 'schema.id description');
    }
    return out;
  };

  schema.integer = function integerSchema(options) {
    const out = { type: 'integer' };
    if (options === undefined) {
      return out;
    }
    const opts = assertPlainObject(options, 'schema.integer options');
    assignNumberConstraints(out, opts, ['minimum', 'maximum']);
    if (opts.description !== undefined) {
      out.description = assertNonEmptyString(opts.description, 'schema.integer description');
    }
    return out;
  };

  schema.number = function numberSchema(options) {
    const out = { type: 'number' };
    if (options === undefined) {
      return out;
    }
    const opts = assertPlainObject(options, 'schema.number options');
    assignNumberConstraints(out, opts, ['minimum', 'maximum']);
    if (opts.description !== undefined) {
      out.description = assertNonEmptyString(opts.description, 'schema.number description');
    }
    return out;
  };

  schema.boolean = function booleanSchema(options) {
    const out = { type: 'boolean' };
    if (options === undefined) {
      return out;
    }
    const opts = assertPlainObject(options, 'schema.boolean options');
    if (opts.description !== undefined) {
      out.description = assertNonEmptyString(opts.description, 'schema.boolean description');
    }
    return out;
  };

  schema.array = function arraySchema(items, maxItemsOrOptions) {
    const out = {
      type: 'array',
      items: cloneJSON(assertPlainObject(items, 'schema.array items')),
    };
    if (typeof maxItemsOrOptions === 'number') {
      if (!Number.isInteger(maxItemsOrOptions) || maxItemsOrOptions < 0) {
        throw new TypeError('array maxItems must be a non-negative integer');
      }
      out.maxItems = maxItemsOrOptions;
      return out;
    }
    if (maxItemsOrOptions === undefined) {
      return out;
    }
    const opts = assertPlainObject(maxItemsOrOptions, 'schema.array options');
    assignNumberConstraints(out, opts, ['minItems', 'maxItems']);
    if (opts.description !== undefined) {
      out.description = assertNonEmptyString(opts.description, 'schema.array description');
    }
    return out;
  };

  schema.nullable = function nullableSchema(inner) {
    return {
      anyOf: [cloneJSON(assertPlainObject(inner, 'schema.nullable inner')), { type: 'null' }],
    };
  };

  schema.enumOf = function enumOfSchema(values, options) {
    if (!Array.isArray(values) || values.length === 0) {
      throw new TypeError('schema.enumOf values must be a non-empty array');
    }
    const out = { enum: values.map(cloneJSON) };
    if (options !== undefined) {
      const opts = assertPlainObject(options, 'schema.enumOf options');
      if (opts.description !== undefined) {
        out.description = assertNonEmptyString(opts.description, 'schema.enumOf description');
      }
    }
    return out;
  };

  schema.okOrError = function okOrErrorSchema(successProperties, required) {
    const props = successProperties === undefined ? {} : assertPlainObject(successProperties, 'schema.okOrError successProperties');
    const successReq = required === undefined ? Object.keys(props) : required.slice();
    return {
      anyOf: [
        schema(Object.assign({ ok: { const: true } }, props), ['ok'].concat(successReq)),
        schema(
          {
            ok: { const: false },
            code: schema.string(64),
            message: schema.string(512),
            revision: schema.integer({ minimum: 0 }),
          },
          ['ok', 'code']
        ),
      ],
    };
  };

  function readOperation(spec) {
    assertPlainObject(spec, 'readOperation spec');
    const name = assertNonEmptyString(spec.name, 'readOperation.name');
    if (typeof spec.handler !== 'function') {
      throw new TypeError('readOperation.handler must be a function');
    }
    const outputSchema = cloneJSON(assertPlainObject(spec.outputSchema, 'readOperation.outputSchema'));
    const inputSchema =
      spec.inputSchema === undefined
        ? schema.empty()
        : cloneJSON(assertPlainObject(spec.inputSchema, 'readOperation.inputSchema'));
    const version = spec.version === undefined ? 1 : spec.version;
    const scopes = normalizeScopes(spec.scopes, ['metadata.read'], true);
    const metadata = pickMetadata(spec, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });
    const useFence = spec.fence !== false;
    const userHandler = spec.handler;

    return Object.assign(
      {
        name: name,
        version: version,
        scopes: scopes,
        inputSchema: inputSchema,
        outputSchema: outputSchema,
        handler: function wrappedReadHandler(input, invocation) {
          if (useFence && invocation && typeof invocation.fence === 'function') {
            let asyncPromise = null;
            let isAsync = false;
            const syncResult = invocation.fence(function fencedRead() {
              const value = userHandler(input, invocation);
              if (value && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function') {
                isAsync = true;
                asyncPromise = Promise.resolve(value);
                return undefined;
              }
              return value;
            });
            if (!isAsync) {
              return syncResult;
            }
            return asyncPromise.then(function afterAsyncRead(settled) {
              invocation.fence(function postAsyncFence() {
                return true;
              });
              return settled;
            });
          }
          return userHandler(input, invocation);
        },
      },
      metadata
    );
  }

  function writeOperation(spec) {
    assertPlainObject(spec, 'writeOperation spec');
    const name = assertNonEmptyString(spec.name, 'writeOperation.name');
    if (typeof spec.handler !== 'function') {
      throw new TypeError('writeOperation.handler must be a function');
    }
    const inputSchema = cloneJSON(assertPlainObject(spec.inputSchema, 'writeOperation.inputSchema'));
    const outputSchema = cloneJSON(assertPlainObject(spec.outputSchema, 'writeOperation.outputSchema'));
    const version = spec.version === undefined ? 1 : spec.version;
    const scopes = normalizeScopes(spec.scopes, ['config.write'], false);
    const metadata = pickMetadata(spec, {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });

    return Object.assign(
      {
        name: name,
        version: version,
        scopes: scopes,
        inputSchema: inputSchema,
        outputSchema: outputSchema,
        handler: function wrappedWriteHandler(input, invocation) {
          return spec.handler(input, invocation);
        },
      },
      metadata
    );
  }

  function createTransactionOperations(config) {
    assertPlainObject(config, 'createTransactionOperations config');
    const prefix = assertNonEmptyString(config.prefix, 'config.prefix');
    if (typeof config.getRevision !== 'function') {
      throw new TypeError('config.getRevision must be a function');
    }
    if (typeof config.getState !== 'function') {
      throw new TypeError('config.getState must be a function');
    }
    if (typeof config.planPreview !== 'function') {
      throw new TypeError('config.planPreview must be a function');
    }
    if (typeof config.commitState !== 'function') {
      throw new TypeError('config.commitState must be a function');
    }
    if (config.afterCommit !== undefined && typeof config.afterCommit !== 'function') {
      throw new TypeError('config.afterCommit must be a function');
    }

    const patchSchema = cloneJSON(assertPlainObject(config.patchSchema, 'config.patchSchema'));
    const changeSchema =
      config.changeSchema === undefined
        ? { type: 'object', additionalProperties: true }
        : cloneJSON(assertPlainObject(config.changeSchema, 'config.changeSchema'));
    const uiSchema =
      config.uiSchema === undefined
        ? { type: 'object', additionalProperties: true }
        : cloneJSON(assertPlainObject(config.uiSchema, 'config.uiSchema'));

    const version = config.version === undefined ? 1 : config.version;
    const maxOps = config.maxOperationsPerPreview === undefined ? 50 : config.maxOperationsPerPreview;
    const previewTtlMs = config.previewTtlMs === undefined ? 300000 : config.previewTtlMs;
    const maxPendingPreviews = config.maxPendingPreviews === undefined ? 64 : config.maxPendingPreviews;
    const maxReceipts = config.maxReceipts === undefined ? 64 : config.maxReceipts;
    const enableUndo = config.enableUndo !== false;
    const descriptions = isPlainObject(config.descriptions) ? config.descriptions : {};
    const examples = isPlainObject(config.examples) ? config.examples : {};

    const previews = new Map();
    const receipts = new Map();
    const receiptOwners = new Map();
    const inFlightApplies = new Map();

    function nowMs() {
      if (typeof target.monotonicMs === 'function') {
        return target.monotonicMs();
      }
      return Date.now();
    }

    function nextID(invocation) {
      if (invocation && typeof invocation.newID === 'function') {
        return invocation.newID();
      }
      fallbackSeq += 1;
      return 'tx_' + Date.now().toString(36) + '_' + fallbackSeq.toString(36);
    }

    function principalOf(invocation) {
      if (!invocation || !invocation.identity) {
        return 'anonymous';
      }
      return JSON.stringify([
        invocation.identity.packageId || '',
        invocation.identity.libraryPath || '',
        invocation.clientId || '',
        invocation.grantId || '',
      ]);
    }

    function receiptKey(principal, requestId) {
      return principal + '\0' + requestId;
    }

    function prunePreviews() {
      const currentMs = nowMs();
      for (const entry of previews.entries()) {
        if (currentMs - entry[1].createdAtMs > previewTtlMs) {
          previews.delete(entry[0]);
        }
      }
      while (previews.size > maxPendingPreviews) {
        const oldestKey = previews.keys().next().value;
        previews.delete(oldestKey);
      }
    }

    function savePreview(record) {
      previews.set(record.previewId, record);
      prunePreviews();
    }

    function saveReceipt(principal, record) {
      const key = receiptKey(principal, record.requestId);
      receipts.set(key, record);
      receiptOwners.set(record.requestId, principal);
      while (receipts.size > maxReceipts) {
        const oldestKey = receipts.keys().next().value;
        const oldest = receipts.get(oldestKey);
        receipts.delete(oldestKey);
        if (oldest && receiptOwners.get(oldest.requestId) === oldest.principal) {
          receiptOwners.delete(oldest.requestId);
        }
      }
    }

    function findPreviewByRequestId(requestId) {
      prunePreviews();
      for (const preview of previews.values()) {
        if (preview.requestId === requestId) {
          return preview;
        }
      }
      return null;
    }

    function errorResult(code, message, extra) {
      const out = {
        ok: false,
        code: code,
        revision: config.getRevision(),
      };
      if (message) {
        out.message = String(message).slice(0, 512);
      }
      if (extra) {
        Object.assign(out, extra);
      }
      return out;
    }

    function runFence(invocation, fn) {
      if (invocation && typeof invocation.fence === 'function') {
        return invocation.fence(fn);
      }
      return fn();
    }

    function runCommit(invocation, fn) {
      if (invocation && typeof invocation.commit === 'function') {
        return invocation.commit(fn);
      }
      return fn();
    }

    const idSchema = schema.id();
    const nonNegInt = schema.integer({ minimum: 0 });
    const previewOutputSchema = schema.okOrError({
      previewId: idSchema,
      requestId: idSchema,
      revision: nonNegInt,
      changes: schema.array(changeSchema, { maxItems: maxOps }),
      unchanged: schema.boolean(),
    });
    const receiptOutputSchema = schema(
      {
        ok: schema.boolean(),
        code: schema.string(64),
        message: schema.string(512),
        requestId: idSchema,
        revision: nonNegInt,
        savedRevision: nonNegInt,
        unchanged: schema.boolean(),
        ui: uiSchema,
      },
      ['ok']
    );

    const ops = [
      writeOperation({
        name: prefix + '.preview',
        version: version,
        scopes: ['config.write'],
        description: descriptions.preview || 'Validate operations against expectedRevision and create an atomic preview token.',
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        examples: examples.preview,
        inputSchema: schema({
          expectedRevision: nonNegInt,
          operations: schema.array(patchSchema, { minItems: 1, maxItems: maxOps }),
        }),
        outputSchema: previewOutputSchema,
        handler: function handlePreview(input, invocation) {
          return runFence(invocation, function planInFence() {
            const currentRevision = config.getRevision();
            if (input.expectedRevision !== currentRevision) {
              return errorResult('CONFLICT', 'Expected revision ' + input.expectedRevision + ' does not match current revision ' + currentRevision);
            }
            const principal = principalOf(invocation);
            let plan;
            try {
              plan = config.planPreview(cloneJSON(input.operations), {
                principal: principal,
                revision: currentRevision,
                input: cloneJSON(input),
                invocation: invocation,
              });
            } catch (err) {
              if (err && typeof err.code === 'string' && err.code.trim().length > 0) {
                return errorResult(err.code, err.message);
              }
              throw err;
            }
            if (!isPlainObject(plan)) {
              throw new TypeError('config.planPreview must return a plain object');
            }
            if (plan.ok === false) {
              return errorResult(plan.code || 'VALIDATION_ERROR', plan.message);
            }
            const previewId = nextID(invocation);
            const requestId = nextID(invocation);
            const changes = Array.isArray(plan.changes) ? cloneJSON(plan.changes) : [];
            const unchanged = Boolean(plan.unchanged);
            savePreview({
              previewId: previewId,
              requestId: requestId,
              principal: principal,
              baseRevision: currentRevision,
              changes: changes,
              unchanged: unchanged,
              nextState: plan.nextState,
              inversePlan: typeof plan.inversePlan === 'function' ? plan.inversePlan : null,
              metadata: isPlainObject(plan.metadata) ? cloneJSON(plan.metadata) : {},
              createdAtMs: nowMs(),
              isUndo: false,
            });
            return {
              ok: true,
              previewId: previewId,
              requestId: requestId,
              revision: currentRevision,
              changes: changes,
              unchanged: unchanged,
            };
          });
        },
      }),
      writeOperation({
        name: prefix + '.apply',
        version: version,
        scopes: ['config.write'],
        description: descriptions.apply || 'Commit a previously created preview atomically if revision matches and client owns it.',
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        examples: examples.apply,
        inputSchema: schema({
          previewId: idSchema,
          requestId: idSchema,
        }),
        outputSchema: receiptOutputSchema,
        handler: function handleApply(input, invocation) {
          const principal = principalOf(invocation);
          const owner = receiptOwners.get(input.requestId);
          if (owner !== undefined && owner !== principal) {
            return errorResult('FORBIDDEN', 'Transaction requestId belongs to another client principal');
          }
          const key = receiptKey(principal, input.requestId);
          const existing = receipts.get(key);
          if (existing) {
            if (existing.previewId !== input.previewId) {
              return errorResult('OPERATION_MISMATCH', 'requestId was already used with a different previewId', {
                requestId: input.requestId,
              });
            }
            return Object.assign(cloneJSON(existing.receipt), { revision: config.getRevision() });
          }

          const inFlight = inFlightApplies.get(key);
          if (inFlight) {
            if (inFlight.previewId !== input.previewId) {
              return errorResult('OPERATION_MISMATCH', 'requestId is currently applying with a different previewId', {
                requestId: input.requestId,
              });
            }
            return inFlight.promise;
          }

          prunePreviews();
          const preview = previews.get(input.previewId);
          if (!preview) {
            return errorResult('UNKNOWN', 'Preview not found or expired', { requestId: input.requestId });
          }
          if (preview.principal !== principal) {
            return errorResult('FORBIDDEN', 'Preview belongs to another client principal');
          }
          if (preview.requestId !== input.requestId) {
            return errorResult('OPERATION_MISMATCH', 'previewId does not match requestId', {
              requestId: input.requestId,
            });
          }

          const commitResult = runCommit(invocation, function atomicApply() {
            const currentRevision = config.getRevision();
            if (currentRevision !== preview.baseRevision) {
              return { conflict: true, revision: currentRevision };
            }
            if (preview.unchanged) {
              return { conflict: false, nextRevision: currentRevision, unchanged: true };
            }
            const nextRevision = currentRevision + 1;
            config.commitState(preview.nextState, nextRevision, {
              kind: preview.isUndo ? 'undo' : 'apply',
              previewId: preview.previewId,
              requestId: preview.requestId,
              principal: principal,
              metadata: cloneJSON(preview.metadata),
            });
            return { conflict: false, nextRevision: nextRevision, unchanged: false };
          });

          previews.delete(input.previewId);
          if (commitResult && commitResult.conflict) {
            return errorResult('CONFLICT', 'State revision changed before apply', {
              requestId: input.requestId,
            });
          }

          const baseReceipt = {
            ok: true,
            requestId: input.requestId,
            revision: config.getRevision(),
            savedRevision: commitResult.nextRevision,
            unchanged: Boolean(commitResult.unchanged),
          };

          const finalizeReceipt = function (finalReceipt) {
            saveReceipt(principal, {
              previewId: preview.previewId,
              requestId: preview.requestId,
              principal: principal,
              savedRevision: finalReceipt.savedRevision,
              inversePlan: preview.inversePlan,
              receipt: cloneJSON(finalReceipt),
            });
            return cloneJSON(finalReceipt);
          };

          if (typeof config.afterCommit !== 'function') {
            return finalizeReceipt(baseReceipt);
          }

          const promise = Promise.resolve()
            .then(function runAfterCommit() {
              return config.afterCommit(cloneJSON(baseReceipt));
            })
            .then(function onAfterCommit(patch) {
              if (isPlainObject(patch)) {
                if (Object.prototype.hasOwnProperty.call(patch, 'ui') && isPlainObject(patch.ui)) {
                  baseReceipt.ui = cloneJSON(patch.ui);
                } else if (Object.keys(patch).length > 0) {
                  baseReceipt.ui = cloneJSON(patch);
                }
              }
              baseReceipt.revision = config.getRevision();
              return finalizeReceipt(baseReceipt);
            })
            .catch(function onAfterCommitError(err) {
              baseReceipt.revision = config.getRevision();
              baseReceipt.message = String((err && err.message) || err || 'afterCommit failed').slice(0, 512);
              return finalizeReceipt(baseReceipt);
            })
            .finally(function cleanupInFlight() {
              inFlightApplies.delete(key);
            });

          inFlightApplies.set(key, { previewId: preview.previewId, promise: promise });
          return promise;
        },
      }),
      writeOperation({
        name: prefix + '.status',
        version: version,
        scopes: ['config.write'],
        description: descriptions.status || 'Inspect the status or final receipt of a transaction requestId.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        examples: examples.status,
        inputSchema: schema({ requestId: idSchema }),
        outputSchema: receiptOutputSchema,
        handler: function handleStatus(input, invocation) {
          return runFence(invocation, function checkStatus() {
            const principal = principalOf(invocation);
            const owner = receiptOwners.get(input.requestId);
            if (owner !== undefined && owner !== principal) {
              return errorResult('FORBIDDEN', 'Transaction requestId belongs to another client principal');
            }
            const existing = receipts.get(receiptKey(principal, input.requestId));
            if (existing) {
              return Object.assign(cloneJSON(existing.receipt), { revision: config.getRevision() });
            }
            const pending = findPreviewByRequestId(input.requestId);
            if (pending) {
              if (pending.principal !== principal) {
                return errorResult('FORBIDDEN', 'Pending preview belongs to another client principal');
              }
              return errorResult('PENDING', 'Preview has not been applied yet', {
                requestId: input.requestId,
              });
            }
            return errorResult('UNKNOWN', 'Transaction requestId not found', {
              requestId: input.requestId,
            });
          });
        },
      }),
    ];

    if (enableUndo) {
      ops.push(
        writeOperation({
          name: prefix + '.undo',
          version: version,
          scopes: ['config.write'],
          description: descriptions.undo || 'Generate an undo preview for the most recently committed requestId if revision has not diverged.',
          annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
          examples: examples.undo,
          inputSchema: schema({ requestId: idSchema }),
          outputSchema: previewOutputSchema,
          handler: function handleUndo(input, invocation) {
            return runFence(invocation, function planUndo() {
              const principal = principalOf(invocation);
              const owner = receiptOwners.get(input.requestId);
              if (owner !== undefined && owner !== principal) {
                return errorResult('FORBIDDEN', 'Transaction requestId belongs to another client principal');
              }
              const record = receipts.get(receiptKey(principal, input.requestId));
              if (!record) {
                return errorResult('UNKNOWN', 'Applied transaction requestId not found', {
                  requestId: input.requestId,
                });
              }
              const currentRevision = config.getRevision();
              if (currentRevision !== record.savedRevision) {
                return errorResult('CONFLICT', 'Cannot undo after subsequent state revision changes');
              }
              if (typeof record.inversePlan !== 'function') {
                return errorResult('UNSUPPORTED', 'Transaction did not register an inversePlan');
              }
              const inv = record.inversePlan(config.getState());
              if (!isPlainObject(inv)) {
                throw new TypeError('inversePlan must return a plain object');
              }
              const previewId = nextID(invocation);
              const undoRequestId = nextID(invocation);
              const changes = Array.isArray(inv.changes) ? cloneJSON(inv.changes) : [{ op: 'undo', requestId: input.requestId }];
              savePreview({
                previewId: previewId,
                requestId: undoRequestId,
                principal: principal,
                baseRevision: currentRevision,
                changes: changes,
                unchanged: Boolean(inv.unchanged),
                nextState: inv.nextState,
                inversePlan: null,
                metadata: isPlainObject(inv.metadata) ? cloneJSON(inv.metadata) : { undoneRequestId: input.requestId },
                createdAtMs: nowMs(),
                isUndo: true,
              });
              return {
                ok: true,
                previewId: previewId,
                requestId: undoRequestId,
                revision: currentRevision,
                changes: changes,
                unchanged: Boolean(inv.unchanged),
              };
            });
          },
        })
      );
    }

    return ops;
  }

  attachMember(target, 'schema', schema);
  attachMember(target, 'readOperation', readOperation);
  attachMember(target, 'writeOperation', writeOperation);
  attachMember(target, 'createTransactionOperations', createTransactionOperations);
})(globalThis);
