(() => {
  const { assert, equal, test } = RuntimeAPITest;
  const helper = FloatingToolbarTest;
  const operation = 'FloatingWindow.replaceButtons';

  test({
    name: 'FloatingWindow atomically replaces ordered buttons on the same visible and hidden panel',
    tier: 'custom-ui',
    covers: [operation],
  }, async () => {
    const panel = new FloatingWindow({
      orientation: 'vertical', alwaysOnTop: true, draggable: true,
      position: { mode: 'anchor', horizontal: 'right', vertical: 'center', display: 'primary', margin: 32 },
    });
    const clicks = [];
    const callbackErrors = [];
    let settleOld;
    panel.onError(error => callbackErrors.push(error));
    const entry = label => ({ label, icon: { text: label }, callback: event => clicks.push(event.targetId) });
    panel.addButton('original', 'Old', 'timer', () => {
      clicks.push('original');
      return new Promise((_resolve, reject) => { settleOld = () => reject(new Error('retired completion')); });
    });
    try {
      await helper.expectUIError(() => panel.replaceButtons([entry('A')]), 'INVALID_STATE', operation);
      const initial = await helper.show(panel);
      assert(initial.nativeWindowId > 0 && initial.onScreen && initial.isPanel);
      await helper.expectUIError(() => panel.addButton('extra', 'Extra', 'timer'), 'INVALID_STATE', 'FloatingWindow.addButton');
      await helper.expectUIError(() => panel.removeButton('original'), 'INVALID_STATE', 'FloatingWindow.removeButton');
      await helper.expectUIError(() => panel.replaceButtons([]), 'INVALID_SPEC', operation);
      await helper.expectUIError(() => panel.replaceButtons([entry('A'), { ...entry('B'), id: 'original' }]), 'INVALID_SPEC', operation);
      equal((await panel.getButtonState('original')).label, 'Old');

      await helper.axPress(panel, initial, 'original');
      await helper.waitFor(() => typeof settleOld === 'function', 'old callback did not start');
      const replacing = panel.replaceButtons([entry('C'), entry('A'), entry('B')]);
      await helper.expectUIError(() => panel.replaceButtons([entry('A')]), 'UI_BUSY', operation);
      const expandedIds = await replacing;
      equal(new Set(expandedIds).size, 3);
      assert(!expandedIds.includes('original'));
      settleOld();
      await helper.expectUIError(() => panel.getButtonState('original'), 'NOT_FOUND', 'FloatingWindow.getButtonState');
      let expanded;
      await helper.waitFor(async () => {
        expanded = await panel.getState();
        return expanded.onScreen && expanded.bounds.height > initial.bounds.height;
      }, 'WindowServer did not publish the expanded panel');
      equal(expanded.nativeWindowId, initial.nativeWindowId);
      equal(expanded.hostPid, initial.hostPid);
      equal(expanded.layer, initial.layer);
      equal(expanded.draggable, initial.draggable);
      equal(expanded.bounds.x, initial.bounds.x);
      assert(Math.abs(expanded.bounds.y + expanded.bounds.height / 2 - initial.bounds.y - initial.bounds.height / 2) <= 1,
        'vertical center anchor shifted');
      const buttons = await Promise.all(expandedIds.map(id => helper.state(panel, id)));
      equal(buttons.map(button => button.label).join(','), 'C,A,B');
      assert(buttons[0].screenBounds.y < buttons[1].screenBounds.y && buttons[1].screenBounds.y < buttons[2].screenBounds.y);
      await helper.axPress(panel, expanded, expandedIds[1]);
      await helper.waitFor(() => clicks.length === 2, 'replacement callback did not run');
      equal(clicks.join(','), ['original', expandedIds[1]].join(','));
      equal(callbackErrors.length, 0, 'retired callback completion must not affect the replacement');

      assert(!(await panel.hide()).visible);
      const [contractedId] = await panel.replaceButtons([entry('A')]);
      assert(!expandedIds.includes(contractedId));
      const hidden = await panel.getState();
      equal(hidden.nativeWindowId, initial.nativeWindowId);
      assert(!hidden.visible && !hidden.onScreen, 'replacement ordered the hidden panel onscreen');
      const reshown = await helper.show(panel);
      equal(reshown.nativeWindowId, initial.nativeWindowId);
      equal(reshown.bounds.height, initial.bounds.height);
      equal((await helper.state(panel, contractedId)).label, 'A');
      const [nextId] = await panel.replaceButtons([entry('A')]);
      assert(nextId !== contractedId && !expandedIds.includes(nextId));
      await helper.expectUIError(() => panel.getButtonState(contractedId), 'NOT_FOUND', 'FloatingWindow.getButtonState');
      helper.evidence.lifecycle.replaceButtons = { initial, expanded, hidden, reshown, expandedIds, contractedId, nextId, clicks };
      helper.persist();
    } finally {
      await panel.close();
    }
    await helper.expectUIError(() => panel.replaceButtons([entry('A')]), 'INVALID_STATE', operation);

    const mixed = new FloatingWindow();
    mixed.addLabel('status', 'Status');
    mixed.addButton('fixed', 'Fixed', 'timer');
    try {
      await mixed.show();
      await helper.expectUIError(() => mixed.replaceButtons([entry('A')]), 'INVALID_STATE', operation);
      equal((await mixed.getButtonState('fixed')).label, 'Fixed');
    } finally {
      await mixed.close();
    }
  });
})();
