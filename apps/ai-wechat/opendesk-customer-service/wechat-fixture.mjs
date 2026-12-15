function fromJson(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createFixtureDriver({ target, pages }) {
  let page = 0;
  let writes = 0;
  let draftText = '';
  const matches = [{ id: target.conversationId, name: target.conversationName, kind: 'private' }];

  function snapshot() {
    return { accountId: target.accountId, windowId: target.windowId, foreground: true,
      matches, activeConversationId: target.conversationId, draftText,
      canScroll: page < pages.length - 1,
      conversations: { state: 'visible-only', items: [{ name: target.conversationName, selected: true }] },
      history: { state: 'visible-only', latestBoundary: page === 0 ? 'reached' : 'unknown',
        olderBoundary: page === pages.length - 1 ? 'reached' : 'unknown', items: pages[page] } };
  }

  return {
    async observe() { page = 0; return fromJson(snapshot()); },
    async scrollHistory() { page += 1; return fromJson(snapshot()); },
    async writeDraft(expected, text) {
      const now = snapshot();
      const latest = now.history.items[now.history.items.length - 1];
      if (!now.foreground || now.windowId !== expected.windowId || now.accountId !== expected.accountId ||
          now.activeConversationId !== expected.conversationId || now.history.latestBoundary !== 'reached' ||
          latest.id !== expected.messageId || latest.text !== expected.messageText ||
          now.draftText !== expected.draftText || expected.draftText !== '') return 'stale';
      draftText = text;
      writes += 1;
      return 'written';
    },
    audit: () => ({ writes, sends: 0 }),
  };
}
