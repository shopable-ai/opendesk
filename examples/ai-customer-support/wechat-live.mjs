import { createWechatHidObserver } from '../../apps/ai-wechat/opendesk-customer-service/wechat-hid-observer.mjs';
import { showWechatDraft } from './desktop/wechat-window.mjs';

export async function main() {
  const config = await File.readJSON(Execution.env.OPENDESK_SUPPORT_WECHAT_CONFIG);
  if (typeof config?.conversationName !== 'string' || !config.conversationName.trim()) {
    throw Error('The local WeChat configuration requires conversationName.');
  }
  const target = { conversationName: config.conversationName };
  await showWechatDraft({ mode: 'wechat', target, rules: config.rules, knowledge: config.knowledge,
    driver: createWechatHidObserver(globalThis, target) });
}
