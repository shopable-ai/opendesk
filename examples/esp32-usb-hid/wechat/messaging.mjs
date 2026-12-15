import { center, contains, found, green, linesIn, profile, rects, requireState, sameWindow } from './window.mjs';

export function createMessaging({File, sleep}, {name, message, contactType, stage}, {evidence, save}, {detectPage, color}, {act, align, click, paste}, {requireConversation}) {
  function readMessages(frame) {
    return linesIn(requireConversation(frame), rects.history).map((line) => {
      const [x, y] = center(line.bbox);
      const left = line.bbox.x / profile.scale;
      const sent = x > 640 && left > 575 && [left - 5, left - 2].every((sx) => green(color(frame, Math.round(sx), Math.round(y))));
      return { text: line.text, confidence: line.confidence, bbox: line.bbox, direction: sent ? 'outgoing' : 'unknown' };
    });
  }

  async function observeConversation(label = 'conversation-readback', frame) {
    const after = requireConversation(frame || await detectPage(label));
    save('conversation-messages', { contact: name, evidence: after.png, messages: readMessages(after) });
    return after;
  }

  function editorEmpty(frame) {
    return !green(color(frame, 815, 605)) && found(frame, rects.send, '发送').length === 1 &&
      linesIn(frame, rects.editor).every((line) => {
        const [x, y] = center(line.bbox);
        // A blinking caret can be joined to the first glyph by Apple Vision.
        return contains([320, 506, 441, 530], x, y) &&
          ['长按鼠标 语音输入', '怅按鼠标 语音输入'].includes(line.text);
      });
  }

  async function focusDraft() {
    const before = requireConversation(await detectPage('focus-draft-before'));
    requireState(editorEmpty(before), 'The composer must be empty and Send disabled');
    await click(before, rects.editor, [334, 529], (f) => editorEmpty(requireConversation(f)));
    const after = requireConversation(await detectPage('focus-draft-after'));
    requireState(editorEmpty(after), 'Composer changed while focusing');
    return after;
  }

  function matchesDraft(frame, text) {
    const editor = linesIn(frame, rects.editor);
    return editor.length === 1 && editor[0].text === text && editor[0].confidence >= 0.8 &&
      green(color(frame, 815, 605)) && found(frame, rects.send, '发送').length === 1;
  }

  async function observeDraft(label = 'draft-readback') {
    for (let i = 1; i <= 4; i++) {
      const frame = requireConversation(await detectPage(label + '-' + i));
      if (matchesDraft(frame, message)) return frame;
      const editor = linesIn(frame, rects.editor);
      // Read again only when the observed suffix is compatible with a blinking caret.
      if (editor.length !== 1 || editor[0].text !== message + '|') break;
      await sleep(180);
    }
    throw new Error('Exact text and enabled Send did not read back');
  }

  async function enterDraft() {
    const focused = requireConversation(JSON.parse(File.read(evidence('focus-draft-after', 'json'))));
    let before;
    for (let i = 1; i <= 5; i++) {
      before = requireConversation(await detectPage(i === 1 ? 'draft-before' : 'draft-before-' + i));
      requireState(sameWindow(before.target, focused.target), 'Focus receipt is for another window');
      requireState(editorEmpty(before), 'Composer contains content or is unconfirmed');
      if (contactType === 'private') break;
      // WeChat 4.2.1 exposes no focused AX composer. Read the empty editor's blinking caret.
      if ([513, 517, 522].every((y) => green(color(before, 321, y)))) {
        save('draft-focus-confirmed', { evidence: before.png, caretX: 321, caretY: [513, 517, 522] });
        break;
      }
      requireState(i < 5, 'Live composer focus is unconfirmed');
      await sleep(180);
    }
    await paste(before, rects.editor, message);
    return observeDraft('draft-after');
  }

  function verifyNewOutgoing(frame, text) {
    const messages = readMessages(frame);
    const matches = messages.filter((item) => item.text === text && item.confidence >= 0.8);
    return editorEmpty(frame) && matches.length === 1 && matches[0].direction === 'outgoing' ? matches[0] : null;
  }

  async function verifySentMessage() {
    const attempt = JSON.parse(File.read(evidence('send-attempt', 'jsonl')).trim());
    requireState(attempt.text === message && attempt.contact === name && attempt.baselineMatches === 0, 'Send attempt does not match this run');
    const label = stage === 'send' ? 'send' : 'verify';
    const report = label === 'send' ? 'sent-message' : 'sent-message-recheck';
    let last;
    for (let i = 1; i <= 3; i++) {
      last = requireConversation(await detectPage(label + '-after-' + i));
      requireState(sameWindow(last.target, attempt.window), 'Window changed after send attempt');
      const outgoing = verifyNewOutgoing(last, message);
      if (outgoing) {
        save(report, { success: true, contact: name, ...outgoing, evidence: last.png });
        return last;
      }
      await sleep(350);
    }
    save(report, { success: false, state: 'unknown', contact: name, evidence: last.png });
    throw new Error('Send outcome unknown. Use read-only verification');
  }

  async function sendMessage() {
    const attemptFile = evidence('send-attempt', 'jsonl');
    const lease = File.open(attemptFile, 'a');
    try {
      requireState(lease.tryLock(), 'Another send execution owns this run');
      requireState(File.read(attemptFile).trim() === '', 'Send already attempted in this run');
      const initial = await observeDraft('send-preflight');
      const button = found(initial, rects.send, '发送')[0];
      await align(initial.target, rects.send, center(button.bbox));
      const before = await observeDraft('send-before');
      requireState(sameWindow(initial.target, before.target), 'Conversation window changed');
      const previous = readMessages(before).filter((item) => item.text === message);
      requireState(previous.length === 0, 'Same text already appears in the conversation');
      lease.write(JSON.stringify({ contact: name, text: message, window: before.target,
        baselineMatches: previous.length, evidence: before.png, time: new Date().toISOString() }) + '\n');
      lease.sync();
      try {
        await act(before.target, rects.send, 'focus-composer');
      } catch (error) {
        save('send-command-uncertain', { error: String(error) });
      }
      return await verifySentMessage();
    } finally {
      lease.close();
    }
  }

  return {observeConversation, focusDraft, observeDraft, enterDraft, sendMessage, verifySentMessage};
}
