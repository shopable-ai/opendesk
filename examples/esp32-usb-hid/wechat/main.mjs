import { createObserver, requireState } from './window.mjs';
import { createHid } from './hid.mjs';
import { createConversation } from './conversation.mjs';
import { createMessaging } from './messaging.mjs';
import { createMessageReader } from './messages.mjs';

export async function main(runtime = globalThis) {
  const { Execution, File, console } = runtime;
  const env = Execution.env;
  const root = env.OPENDESK_WECHAT_EVIDENCE;
  const stage = env.OPENDESK_WECHAT_STAGE || 'observe';
  const name = env.OPENDESK_WECHAT_CONTACT;
  const contactType = env.OPENDESK_WECHAT_CONTACT_TYPE || 'private';
  const context = { name, contactType, stage, message: env.OPENDESK_WECHAT_MESSAGE,
    hardware: env.OPENDESK_WECHAT_HID_HELPER, ledger: env.OPENDESK_ESP32_HID_LEDGER,
    binding: ['read-list', 'read-visible', 'scroll-history', 'read-draft'].includes(stage) ? env.OPENDESK_WECHAT_BINDING : undefined,
    scrollSteps: Number(env.OPENDESK_WECHAT_SCROLL_STEPS || 1) };

  function evidence(label, extension) {
    return File.join(root, label + '.' + extension);
  }

  function save(label, data) {
    File.write(evidence(label, 'json'), JSON.stringify(data, null, 2) + '\n');
    return data;
  }

  const artifacts = {evidence, save};
  const observer = createObserver(runtime, artifacts);
  const hid = createHid(runtime, context, artifacts, observer);
  const conversation = createConversation(runtime, context, artifacts, observer, hid);
  const messaging = createMessaging(runtime, context, artifacts, observer, hid, conversation);
  const reader = createMessageReader(runtime, context, artifacts, observer, hid, conversation);
  const stages = { observe: () => observer.detectPage('observe'), 'focus-search': conversation.focusSearch, search: conversation.searchContact,
    open: async () => messaging.observeConversation('conversation-after', await conversation.openConversation()),
    read: () => messaging.observeConversation(), 'focus-draft': messaging.focusDraft, draft: messaging.enterDraft,
    'read-list': reader.readList, 'read-visible': reader.readVisible, 'scroll-history': reader.scrollHistory,
    'read-draft': () => messaging.observeDraft(), send: messaging.sendMessage, verify: messaging.verifySentMessage };

  try {
    requireState(typeof root === 'string' && File.isDir(root), 'Set OPENDESK_WECHAT_EVIDENCE to an existing private run directory');
    requireState(Object.prototype.hasOwnProperty.call(stages, stage), 'Unknown WeChat stage');
    requireState(contactType === 'private' || (contactType === 'system' && name === '文件传输助手' &&
      stage !== 'send' && stage !== 'verify'), 'System mode only supports a File Transfer Assistant draft');
    const result = await stages[stage]();
    const summary = { success: true, state: stage, evidence: result.png, messagesSelected: result.messagesSelected,
      searchPlaceholder: result.searchPlaceholder, error: null };
    save(stage + '-result', summary);
    console.log(JSON.stringify(summary));
  } catch (error) {
    const summary = { success: false, state: 'stopped', stage, error: String(error) };
    if (root && File.isDir(root)) save(stage + '-result', summary);
    console.log(JSON.stringify(summary));
    throw error;
  }
}
