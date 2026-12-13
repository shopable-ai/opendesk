(() => {
  const { assert, equal, test } = RuntimeAPITest;
  RuntimeAPITest.contractObject('automation');

  test({
    name: 'automation.app is fail-closed outside explicit App Mode without replacing global App',
    tier: 'unit',
    covers: ['automation.app', 'automation.app.getCapabilities', 'automation.app.onAction', 'automation.app.updateMenuItem', 'automation.app.updateTray', 'automation.app.quit'],
  }, async () => {
    assert(typeof App === 'object' && typeof App.list === 'function', 'existing external-application App global was replaced');
    assert(automation && typeof automation.app === 'object', 'automation.app capability handle is missing');
    const capabilities = automation.app.getCapabilities();
    equal(capabilities.enabled, false, 'ordinary Script Mode enabled the App Shell');
    equal(capabilities.available, false, 'ordinary Script Mode reported App Shell availability');

    for (const invoke of [
      () => automation.app.onAction(() => {}),
      () => automation.app.updateMenuItem('status', { label: 'changed' }),
      () => automation.app.updateTray({ tooltip: 'changed' }),
      () => automation.app.quit(),
    ]) {
      let error = null;
      try { await invoke(); } catch (caught) { error = caught; }
      assert(error, 'disabled App Shell operation did not reject');
      equal(error.code, 'APP_MODE_DISABLED', 'disabled App Shell error code');
    }
  });

  test({
    name: 'automation.app.automation is fail-closed outside explicit App Mode',
    tier: 'unit',
    covers: ['automation.app.automation', 'automation.app.automation.available', 'automation.app.automation.monotonicMs', 'automation.app.automation.register'],
  }, async () => {
    const autoAPI = automation.app.automation;
    assert(autoAPI && typeof autoAPI === 'object', 'automation.app.automation namespace missing');
    equal(autoAPI.available, false, 'ordinary Script Mode reported automation availability');
    assert(typeof autoAPI.monotonicMs === 'function', 'monotonicMs helper missing');
    const now = autoAPI.monotonicMs();
    assert(typeof now === 'number' && Number.isFinite(now) && now > 0, 'monotonicMs must return a positive number');

    let error = null;
    try {
      const maybePromise = autoAPI.register({ libraryPath: '/tmp/unused', operations: [] });
      if (maybePromise && typeof maybePromise.then === 'function') {
        await maybePromise;
      }
    } catch (caught) {
      error = caught;
    }
    assert(error, 'disabled automation.register did not throw or reject');
    equal(error.code, 'APP_MODE_DISABLED', 'disabled automation.register error code');
  });

  test({
    name: 'automation.app.automation JS SDK builds schemas, operation hints, fences, and isolated transactions',
    tier: 'unit',
    covers: [
      'automation.app.automation.schema',
      'automation.app.automation.readOperation',
      'automation.app.automation.writeOperation',
      'automation.app.automation.createTransactionOperations',
    ],
  }, async () => {
    const autoAPI = automation.app.automation;
    const s = autoAPI.schema;
    assert(typeof s === 'function', 'automation.app.automation.schema missing');

    const built = s(
      {
        id: s.id(),
        count: s.integer({ minimum: 0, maximum: 100 }),
        score: s.number({ minimum: 0 }),
        tags: s.array(s.string(32), 5),
        mode: s.enumOf(['fast', 'safe']),
        note: s.nullable(s.string(100)),
        ok: s.boolean(),
      },
      { optional: ['note'] }
    );
    equal(built.type, 'object');
    equal(built.additionalProperties, false);
    assert(Array.isArray(built.required) && built.required.indexOf('note') === -1, 'optional field excluded from required');
    assert(built.required.indexOf('id') >= 0 && built.required.indexOf('mode') >= 0, 'required fields present');

    const empty = s.empty();
    equal(empty.type, 'object');
    equal(empty.additionalProperties, false);
    equal(empty.required.length, 0);

    const outcome = s.okOrError({ count: s.integer({ minimum: 0 }) });
    assert(Array.isArray(outcome.anyOf) && outcome.anyOf.length === 2, 'okOrError must define ok/error branches');

    let rejectedConfigWrite = false;
    try {
      autoAPI.readOperation({
        name: 'bad.read',
        scopes: ['config.write'],
        outputSchema: empty,
        handler: () => ({}),
      });
    } catch (err) {
      rejectedConfigWrite = err instanceof TypeError;
    }
    assert(rejectedConfigWrite, 'readOperation must reject config.write scope');

    let fenceCalls = 0;
    const asyncProto = Object.getPrototypeOf(async () => {});
    const makeInvocation = (clientId) => ({
      identity: { packageId: 'com.example.sdk', packagePath: '/tmp/app', libraryPath: '/tmp/lib', generation: 1 },
      clientId,
      grantId: 'grant_' + clientId,
      scopes: ['metadata.read', 'config.write'],
      newID: (() => {
        let seq = 0;
        return () => 'id_' + clientId + '_' + (++seq).toString().padStart(6, '0');
      })(),
      fence(fn) {
        assert(typeof fn === 'function' && Object.getPrototypeOf(fn) !== asyncProto, 'fence callback must not be async');
        fenceCalls += 1;
        const val = fn();
        assert(!(val && typeof val.then === 'function'), 'fence callback must not return a Promise');
        return val;
      },
      commit(fn) {
        assert(typeof fn === 'function' && Object.getPrototypeOf(fn) !== asyncProto, 'commit callback must not be async');
        return fn();
      },
      replace(fn) {
        return fn();
      },
    });

    const invA = makeInvocation('clientA');
    const invB = makeInvocation('clientB');

    const syncRead = autoAPI.readOperation({
      name: 'counter.sync',
      description: 'Read counter synchronously',
      outputSchema: s({ count: s.integer({ minimum: 0 }) }),
      handler: () => ({ count: 7 }),
    });
    equal(syncRead.annotations.readOnlyHint, true);
    equal(syncRead.annotations.idempotentHint, true);
    equal(syncRead.annotations.destructiveHint, false);
    const syncRes = syncRead.handler({}, invA);
    equal(syncRes.count, 7);
    equal(fenceCalls, 1);

    const asyncRead = autoAPI.readOperation({
      name: 'counter.async',
      outputSchema: s({ count: s.integer({ minimum: 0 }) }),
      handler: async () => ({ count: 11 }),
    });
    const asyncRes = await asyncRead.handler({}, invA);
    equal(asyncRes.count, 11);
    equal(fenceCalls, 3);

    const writeOp = autoAPI.writeOperation({
      name: 'counter.write',
      description: 'Write counter',
      inputSchema: s({ value: s.integer({ minimum: 0 }) }),
      outputSchema: s({ count: s.integer({ minimum: 0 }) }),
      handler: ({ value }) => ({ count: value }),
    });
    equal(writeOp.scopes[0], 'config.write');
    equal(writeOp.annotations.readOnlyHint, false);

    let state = { revision: 0, label: 'initial' };
    let commits = 0;
    const txOps = autoAPI.createTransactionOperations({
      prefix: 'demo',
      getRevision: () => state.revision,
      getState: () => ({ label: state.label }),
      patchSchema: s({ op: s.enumOf(['setLabel']), label: s.string(64) }),
      planPreview: (ops, ctx) => {
        const nextLabel = ops[0].label;
        const prevLabel = state.label;
        return {
          unchanged: nextLabel === prevLabel,
          changes: [{ op: 'setLabel', label: nextLabel }],
          nextState: { label: nextLabel },
          inversePlan: () => ({
            changes: [{ op: 'undo', label: prevLabel }],
            nextState: { label: prevLabel },
          }),
        };
      },
      commitState: (nextState, nextRevision) => {
        commits += 1;
        state = { revision: nextRevision, label: nextState.label };
      },
      afterCommit: async () => ({ ui: { renderedLabel: state.label } }),
    });
    equal(txOps.length, 4);
    const byName = Object.fromEntries(txOps.map((op) => [op.name, op]));

    const stalePreview = byName['demo.preview'].handler({ expectedRevision: 9, operations: [{ op: 'setLabel', label: 'bad' }] }, invA);
    equal(stalePreview.ok, false);
    equal(stalePreview.code, 'CONFLICT');

    const prev = byName['demo.preview'].handler({ expectedRevision: 0, operations: [{ op: 'setLabel', label: 'updated' }] }, invA);
    equal(prev.ok, true);
    equal(prev.revision, 0);

    const pendingStatusA = byName['demo.status'].handler({ requestId: prev.requestId }, invA);
    equal(pendingStatusA.ok, false);
    equal(pendingStatusA.code, 'PENDING');

    const foreignStatusB = byName['demo.status'].handler({ requestId: prev.requestId }, invB);
    equal(foreignStatusB.ok, false);
    equal(foreignStatusB.code, 'FORBIDDEN');

    const foreignApplyB = await byName['demo.apply'].handler({ previewId: prev.previewId, requestId: prev.requestId }, invB);
    equal(foreignApplyB.ok, false);
    equal(foreignApplyB.code, 'FORBIDDEN');

    const mismatchApply = await byName['demo.apply'].handler({ previewId: prev.previewId, requestId: 'wrong_request_id' }, invA);
    equal(mismatchApply.ok, false);
    equal(mismatchApply.code, 'OPERATION_MISMATCH');

    const receipt = await byName['demo.apply'].handler({ previewId: prev.previewId, requestId: prev.requestId }, invA);
    equal(receipt.ok, true);
    equal(receipt.savedRevision, 1);
    equal(receipt.ui.renderedLabel, 'updated');
    equal(commits, 1);
    equal(state.label, 'updated');

    const replay = await byName['demo.apply'].handler({ previewId: prev.previewId, requestId: prev.requestId }, invA);
    equal(replay.ok, true);
    equal(replay.savedRevision, 1);
    equal(commits, 1, 'idempotent retry must not double-commit');

    const replayMismatch = await byName['demo.apply'].handler({ previewId: 'other_preview_1', requestId: prev.requestId }, invA);
    equal(replayMismatch.ok, false);
    equal(replayMismatch.code, 'OPERATION_MISMATCH');

    const unknownStatus = byName['demo.status'].handler({ requestId: 'unknown_request_1' }, invA);
    equal(unknownStatus.ok, false);
    equal(unknownStatus.code, 'UNKNOWN');

    const undoPrev = byName['demo.undo'].handler({ requestId: prev.requestId }, invA);
    equal(undoPrev.ok, true);
    const undoReceipt = await byName['demo.apply'].handler({ previewId: undoPrev.previewId, requestId: undoPrev.requestId }, invA);
    equal(undoReceipt.ok, true);
    equal(undoReceipt.savedRevision, 2);
    equal(state.label, 'initial');

    const undoAfterDiverged = byName['demo.undo'].handler({ requestId: prev.requestId }, invA);
    equal(undoAfterDiverged.ok, false);
    equal(undoAfterDiverged.code, 'CONFLICT');
  });
})();
