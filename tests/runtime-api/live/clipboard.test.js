(() => {
  const { assert, equal, expectThrow } = RuntimeAPITest;
  RuntimeAPITest.test({
    name: 'clipboard text, rich formats, true clear, and global helpers restore operator state',
    tier: 'live',
    covers: [
      'clipboard.copy', 'clipboard.paste', 'clipboard.clear', 'clipboard.read', 'clipboard.write',
      'clipboard.getFormats', 'clipboard.getCapabilities', 'clipboard.stageText', 'global.copyToClipboard', 'global.getClipboard',
    ],
  }, async () => {
    const original = clipboard.read();
    assert(original.unsupportedNativeFormats.length === 0, 'cannot losslessly restore private native clipboard formats');
    const originalPayload = {};
    for (const key of ['text', 'html', 'rtfBase64', 'pngBase64', 'files']) {
      if (original[key] !== undefined) originalPayload[key] = original[key];
    }
    const first = `opendesk-剪贴板-${Date.now()}`;
    const second = `polyfill-✓-${Date.now()}`;
    const html = `<strong>${first}</strong>`;
    const rtfBase64 = 'e1xydGYxXGFuc2kgT3BlbkRlc2sgcmljaCBjbGlwYm9hcmR9';
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const fixturePath = File.join(RuntimeAPITest.context.runDir, 'clipboard-live-fixture.txt');
    File.write(fixturePath, 'fixture');
    let ownedChangeCount = null;
    try {
      await clipboard.copy(first);
      ownedChangeCount = clipboard.read({ formats: [] }).changeCount;
      equal(await clipboard.paste(), first);
      const writeResult = clipboard.write({ text: first, html, rtfBase64, pngBase64, files: [fixturePath] });
      ownedChangeCount = writeResult.changeCount;
      const rich = clipboard.read();
      equal(rich.text, first);
      equal(rich.html, html);
      equal(rich.rtfBase64, rtfBase64);
      equal(rich.pngBase64, pngBase64);
      equal(rich.files.length, 1);
      equal(rich.files[0], fixturePath);
      equal(clipboard.getFormats().length, 5);
      equal(clipboard.getCapabilities().watcher.api, 'Events.on');
      if (clipboard.getCapabilities().platform === 'darwin') {
        const staged = clipboard.stageText('暂存 😀\n第二行');
        try {
          equal(staged.isCurrent(), true);
          equal(clipboard.paste(), '暂存 😀\n第二行');
          await expectThrow(() => clipboard.stageText('nested'), 'TEMPORARY_BUSY');
        } finally {
          const restored = staged.restore();
          ownedChangeCount = restored ? clipboard.read({ formats: [] }).changeCount : null;
          equal(restored, true);
        }
        equal(staged.isCurrent(), false);
        equal(staged.restore(), false);
        const again = clipboard.read();
        for (const key of ['text', 'html', 'rtfBase64', 'pngBase64']) equal(again[key], rich[key]);
        equal(again.files.join('\n'), rich.files.join('\n'));

        const replaced = clipboard.stageText('do not restore over a new copy');
        try {
          ownedChangeCount = clipboard.write({ text: second }).changeCount;
          equal(replaced.isCurrent(), false);
          equal(replaced.restore(), false);
          equal(clipboard.paste(), second);
        } finally {
          if (replaced.restore()) ownedChangeCount = clipboard.read({ formats: [] }).changeCount;
        }
      }
      await clipboard.clear();
      ownedChangeCount = clipboard.read({ formats: [] }).changeCount;
      equal(clipboard.getFormats().length, 0);
      equal(await clipboard.paste(), '');
      await copyToClipboard(second);
      ownedChangeCount = clipboard.read({ formats: [] }).changeCount;
      equal(await getClipboard(), second);
    } finally {
      const current = clipboard.read({ formats: [] });
      if (current.changeCount === ownedChangeCount) {
        if (Object.keys(originalPayload).length === 0) clipboard.clear();
        else clipboard.write(originalPayload);
      }
      if (File.exists(fixturePath)) File.remove(fixturePath);
    }
  });
})();
