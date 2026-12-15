import { center, found, linesIn, rects, requireState, sameWindow } from './window.mjs';

export function requireMessages(frame) {
  requireState(frame.messagesSelected && frame.searchPlaceholder && !frame.target.searchOverlay, 'Messages page or its search field is unconfirmed');
  return frame;
}

export function createConversation({File}, {name, contactType, binding}, {evidence, save}, {detectPage}, {click, paste}) {
  async function focusSearch() {
    const before = requireMessages(await detectPage('search-focus-before'));
    await click(before, rects.search, [146, 28], (f) => f.messagesSelected && f.searchPlaceholder);
    return detectPage('search-focus-after');
  }

  async function searchContact() {
    const before = await detectPage('search-before');
    requireState(before.messagesSelected && before.target.searchOverlay === 96 && before.searchPlaceholder &&
      found(before, [100, 46, 263, 77], '搜索网络结果').length === 1 &&
      linesIn(before, rects.search).every((line) => line.text === '搜索' || line.confidence < 0.8),
      'The empty message search field is unconfirmed');
    await paste(before, rects.search, name);
    const after = await detectPage('search-after');
    requireState(after.target.searchOverlay && found(after, rects.search, name).length === 1, 'Search input did not read back');
    return after;
  }

  function verifyContact(frame, expectedName) {
    requireState(frame.messagesSelected && frame.target.searchOverlay && found(frame, rects.search, expectedName).length === 1,
      'Search query or results overlay changed');
    if (contactType === 'system') {
      const overlayBottom = 35 + frame.target.searchOverlay;
      const section = found(frame, [78, 46, 125, overlayBottom], '功能');
      requireState(section.length === 1, 'System function section is unconfirmed');
      const top = center(section[0].bbox)[1];
      // This layout places web suggestions above 功能. An OCR icon may prefix its heading.
      const webHeadings = linesIn(frame, [78, 46, 205, top]).filter((line) => line.confidence >= 0.8 &&
        ['搜索网络结果', '六 搜索网络结果'].includes(line.text));
      const matches = found(frame, [120, top, 350, overlayBottom - 18], expectedName);
      const exactResults = found(frame, [76, 44, 390, overlayBottom - 18], expectedName);
      requireState(webHeadings.length === 1 && matches.length === 1 && exactResults.length === 1,
        'System result is missing, ambiguous or outside its function section');
      const [x, y] = center(matches[0].bbox);
      requireState(y > top + 25 && y < top + 65 && y + 16 < overlayBottom - 18,
        'System result row is outside its measured bounds');
      return { name: matches[0].text, type: contactType, point: [x, y], rect: [121, y - 16, 335, y + 16],
        evidence: frame.png, section: section[0], result: matches[0], webHeading: webHeadings[0] };
    }
    const label = [78, 46, 125, 415];
    const contacts = found(frame, label, '联系人');
    const following = linesIn(frame, rects.results).filter((line) => ['群聊', '搜索网络结果', '聊天记录', '公众号'].includes(line.text));
    requireState(contacts.length === 1, 'Contact section is unconfirmed');
    const top = center(contacts[0].bbox)[1];
    const bottom = Math.min(...following.map((line) => center(line.bbox)[1]).filter((y) => y > top));
    requireState(Number.isFinite(bottom) && bottom > top + 32, 'Contact section end is unconfirmed');
    const names = linesIn(frame, [120, top + 12, 350, bottom - 12]);
    const matches = names.filter((line) => line.text === expectedName && line.confidence >= 0.8);
    requireState(matches.length === 1 && names.length === 1, 'Private contact is missing, ambiguous or visually incomplete');
    const [x, y] = center(matches[0].bbox);
    return { name: matches[0].text, type: 'private', point: [x, y], rect: [121, y - 16, 335, y + 16],
      evidence: frame.png, contactLabels: names, sectionEnds: following };
  }

  function requireConversation(frame) {
    const opened = JSON.parse(File.read(binding || evidence('contact-verified', 'json')));
    requireState(opened.contact.name === name && opened.contact.type === contactType && sameWindow(frame.target, opened.window) &&
      frame.messagesSelected && frame.searchPlaceholder && !frame.target.searchOverlay &&
      frame.titles.length === 1 && frame.titles[0] === name, 'Conversation title or identity changed');
    return frame;
  }

  async function openConversation() {
    const before = await detectPage('contact-before');
    const contact = verifyContact(before, name);
    save('contact-verified', { contact, window: before.target });
    await click(before, contact.rect, contact.point, (f) => {
      const latest = verifyContact(f, name);
      return latest.point.every((value, axis) => Math.abs(value - contact.point[axis]) <= 3);
    });
    return requireConversation(await detectPage('conversation-after'));
  }

  return {focusSearch, searchContact, verifyContact, requireConversation, openConversation};
}
