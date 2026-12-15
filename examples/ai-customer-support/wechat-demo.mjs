import { createFixtureDriver } from '../../apps/ai-wechat/opendesk-customer-service/wechat-fixture.mjs';
import { verifyWechatDraft } from '../../tests/wechat/customer-service-native-verify.mjs';
import { showWechatDraft } from './desktop/wechat-window.mjs';

export async function main() {
  const fixture = await File.readJSON('tests/wechat/fixtures/customer-service-conversation.json');
  const verify = Execution.env.OPENDESK_SUPPORT_WECHAT_VERIFY === '1' ? verifyWechatDraft : undefined;
  await showWechatDraft({ ...fixture, mode: 'synthetic', driver: createFixtureDriver(fixture) }, verify);
}
