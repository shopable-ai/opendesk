import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const url = pathToFileURL(join(root, 'preview', 'index.html')).href;
const screenshots = process.env.SUPPORT_TEST_EVIDENCE
  ? resolve(process.env.SUPPORT_TEST_EVIDENCE)
  : resolve(root, '..', '..', '.runtime', 'tests', 'ai-customer-support');
await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({ headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
const coreOnly = process.argv.includes('--core');
let passed = 0;
async function scenario(name, exercise) {
  if (coreOnly && ['short-window-keeps-navigation-visible','responsive-and-zoom'].includes(name)) return;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();
  const faults = [];
  page.on('pageerror', error => faults.push(error.message));
  try {
    await page.goto(url, { waitUntil: 'load' });
    await page.locator('#od-r12').waitFor({ state: 'visible' });
    await exercise(page);
    assert.deepEqual(faults, [], 'No uncaught browser exceptions: ' + name);
    passed++;
    console.log('PASS browser: ' + name);
  } catch (error) {
    await page.screenshot({ path: join(screenshots, 'FAIL-' + name.replace(/[^a-z0-9-]/gi, '-') + '.png'), fullPage: true });
    throw error;
  } finally {
    await context.close();
  }
}
try {
  await scenario('disconnected-app-settings-and-local-state', async page => {
    // Browser-only host stub: it acknowledges transport and provides no binding.
    await page.addInitScript(() => {
      const listeners = new Set();
      window.__supportMessages = [];
      window.OpenDeskApp = {
        postMessage(raw) {
          const message = JSON.parse(raw);
          window.__supportMessages.push(message);
          if (message.type === 'support.ready') queueMicrotask(() => {
            for (const handler of listeners) handler({ type:'support.hostReady', protocol:1, mode:'disconnected' });
          });
        },
        onMessage(handler) { listeners.add(handler); return () => listeners.delete(handler); }
      };
    });
    await page.reload();
    await page.locator('#od-r12[data-native="true"]').waitFor();
    await page.getByRole('tab', { name:'商品', exact:true }).click();
    const search = page.getByRole('searchbox', { name:'搜索商品名称型号和规格' });
    await search.fill('OD-JK-101');
    await page.getByRole('button', { name:'查看商品：轻量连帽外套 · OD-JK-101', exact:true }).click();
    await page.getByRole('button', { name:'打开设置' }).click();
    for (const name of ['原生窗口授权', '智能托管', '发送后模拟回读验证']) {
      assert.equal(await page.getByRole('checkbox', { name, exact:true }).isDisabled(), true, name);
    }
    const follow = page.getByRole('checkbox', { name:'智能窗口跟随', exact:true });
    const observing = page.getByRole('checkbox', { name:'继续观察新消息', exact:true });
    await follow.uncheck(); await observing.uncheck();
    await page.getByRole('button', { name:'← 返回', exact:true }).click();
    assert.equal(await page.locator('#odiv-products .product-detail-name').innerText(), '轻量连帽外套');
    await page.getByRole('tab', { name:'知识库', exact:true }).click();
    await page.getByRole('tab', { name:'商品', exact:true }).click();
    assert.equal(await page.locator('#odiv-products .product-detail-name').innerText(), '轻量连帽外套');
    await page.getByRole('button', { name:'← 返回商品', exact:true }).click();
    assert.equal(await search.inputValue(), 'OD-JK-101');
    await page.getByRole('button', { name:'打开设置' }).click();
    assert.equal(await follow.isChecked(), false);
    assert.equal(await observing.isChecked(), false);
    await follow.check(); await observing.check();
    await page.getByRole('button', { name:'← 返回', exact:true }).click();
    await page.getByRole('tab', { name:'推荐回复', exact:true }).click();
    assert.equal(await page.getByRole('button', { name:'→ 填入聊天草稿', exact:true }).isDisabled(), true);
    const messages = await page.evaluate(() => window.__supportMessages);
    assert.ok(messages.some(m => m.type === 'support.clientReady'));
    assert.ok(messages.some(m => m.type === 'support.settings' && m.follow === false));
    assert.ok(messages.some(m => m.type === 'support.settings' && m.paused === true));
    assert.ok(messages.every(m => ['support.ready', 'support.clientReady', 'support.settings'].includes(m.type)),
      'transport and local settings cannot fabricate observation or draft writes');
    assert.ok(messages.every(m => m.permission !== true && !m.binding));
  });
  await scenario('panel-state-survives-settings-and-navigation', async page => {
    await page.getByRole('tab', { name:'商品', exact:true }).click();
    const search = page.getByRole('searchbox', { name:'搜索商品名称型号和规格' });
    await search.fill('OD-JK-101');
    const original = await page.locator('#odiv-products').elementHandle();
    await page.getByRole('button', { name:'查看商品：轻量连帽外套 · OD-JK-101', exact:true }).click();
    await page.getByRole('button', { name:'打开设置' }).click();
    const follow = page.getByRole('checkbox', { name:'智能窗口跟随', exact:true });
    await follow.uncheck();
    await page.getByRole('button', { name:'← 返回', exact:true }).click();
    assert.equal(await page.locator('#odiv-products .product-detail-name').innerText(), '轻量连帽外套');
    await page.getByRole('button', { name:'← 返回商品', exact:true }).click();
    assert.equal(await search.inputValue(), 'OD-JK-101');
    assert.equal(await original.evaluate(node => node === document.querySelector('#odiv-products')), true,
      'hidden panels keep the original DOM node and local state');
    await page.getByRole('tab', { name:'知识库', exact:true }).click();
    await page.getByRole('tab', { name:'商品', exact:true }).click();
    assert.equal(await search.inputValue(), 'OD-JK-101');
    await page.getByRole('button', { name:'打开设置' }).click();
    assert.equal(await follow.isChecked(), false, 'setting survives return and page navigation');
    await follow.check();
    await page.getByRole('button', { name:'← 返回', exact:true }).click();
    assert.equal(await page.getByRole('tab', { name:'商品', exact:true }).getAttribute('aria-selected'), 'true');
  });
  await scenario('six-tab-navigation-settings-keyboard', async page => {
    const labels = ['推荐回复', '知识库', '客户档案', '商品', '图片', '订单'];
    const ids = ['reply', 'knowledge', 'customer', 'products', 'images', 'orders'];
    assert.equal(await page.locator('#odiv-tabs [role="tab"]').count(), 6);
    assert.equal(await page.locator('#od-contacts .contactbtn .avatar').count(), 3, 'R1.9.1 contact cards and avatars');
    assert.equal(await page.locator('#od-messages .bubble .bubble-text').count(), 1, 'R1.9.1 message bubbles');
    const messageStyle = await page.locator('#od-messages .bubble-text').first().evaluate(node => {
      const style = getComputedStyle(node);
      return { backgroundColor:style.backgroundColor, borderRadius:style.borderTopRightRadius };
    });
    assert.notEqual(messageStyle.backgroundColor, 'rgba(0, 0, 0, 0)', 'chat bubble must not be transparent');
    assert.notEqual(messageStyle.borderRadius, '0px', 'chat bubble must keep rounded styling');
    const overlap = await page.evaluate(() =>
      document.querySelector('.chat-body .contactlist').getBoundingClientRect().right -
      document.querySelector('.chat-body .conversation').getBoundingClientRect().left
    );
    assert.ok(overlap <= 1, 'R1.9.1 contact cards must not overlap the message column: ' + overlap);
    for (let i=0; i<labels.length; i++) {
      await page.getByRole('tab', { name:labels[i], exact:true }).click();
      assert.equal(await page.locator('#odiv-' + ids[i]).isVisible(), true, labels[i] + ' active panel');
      for (let k=0; k<ids.length; k++) if (i!==k) {
        assert.equal(await page.locator('#odiv-' + ids[k]).isVisible(), false, 'inactive panel ' + ids[k]);
      }
    }
    await page.getByRole('button', { name:'打开设置' }).click();
    assert.equal(await page.locator('#odiv-settings').isVisible(), true);
    assert.equal(await page.locator('#odiv-tabs').isVisible(), false);
    await page.getByRole('button', { name:'← 返回' }).click();
    assert.equal(await page.locator('#odiv-orders').isVisible(), true, 'return to previous business page');
    await page.getByRole('tab', { name:'推荐回复' }).focus();
    await page.keyboard.press('End');
    assert.equal(await page.getByRole('tab', { name:'订单' }).getAttribute('aria-selected'), 'true');
  });
  await scenario('customer-order-draft-isolation', async page => {
    await page.getByRole('tab', { name:'订单' }).click();
    assert.equal(await page.locator('#odiv-orders .order-row').count(), 3);
    await page.getByRole('button', { name:'查看订单 OD-DEMO-1001' }).click();
    await page.locator('#odiv-orders .product-actions .primary').click();
    const draft = page.getByRole('textbox', { name:'模拟聊天草稿' });
    assert.match(await draft.inputValue(), /OD-DEMO-1001/);
    await page.locator('#od-contacts button').filter({ hasText:'陈先生' }).click();
    assert.equal(await page.locator('#odiv-orders .order-row').count(), 3);
    assert.equal(await page.getByRole('button', { name:'查看订单 OD-DEMO-1001' }).count(), 0);
    assert.equal(await draft.inputValue(), '');
    await page.locator('#od-contacts button').filter({ hasText:'周女士' }).click();
    assert.equal(await page.locator('#odiv-orders .order-row').count(), 2);
    await page.locator('#od-contacts button').filter({ hasText:'林女士' }).click();
    assert.match(await draft.inputValue(), /OD-DEMO-1001/);
    await page.getByRole('button', { name:'查看订单 OD-DEMO-1002' }).click();
    await page.locator('#odiv-orders .product-actions .primary').click();
    assert.match(await draft.inputValue(), /OD-DEMO-1001/, 'existing draft not overwritten after cancel');
  });
  await scenario('product-image-roundtrip', async page => {
    await page.getByRole('tab', { name:'商品', exact:true }).click();
    assert.equal(await page.locator('#odiv-products .product-row').count(), 6);
    await page.locator('#odiv-products .product-row').first().click();
    await page.getByRole('button', { name:'查看关联图片' }).click();
    assert.equal(await page.locator('#odiv-images .product-lightbox-image').count(), 1);
    await page.getByRole('button', { name:'查看关联商品' }).click();
    assert.equal(await page.locator('#odiv-products .product-detail').count(), 1);
    await page.getByRole('tab', { name:'图片', exact:true }).click();
    await page.getByRole('button', { name:'← 返回图库' }).click();
    assert.equal(await page.locator('#odiv-images .product-gallery-tile').count(), 12);
  });
  await scenario('demo-product-link-message-and-customer-switch', async page => {
    await page.getByRole('tab',{name:'商品',exact:true}).click();
    const search=page.getByRole('searchbox',{name:'搜索商品名称型号和规格'});
    const link='https://catalog.opendesk.example/products/demo-jacket';
    await search.fill(link);
    assert.equal(await page.locator('#odiv-products .product-row').count(),1);
    await search.fill('https://catalog.opendesk.example.evil.test/products/demo-jacket');
    assert.equal(await page.locator('#odiv-products .product-row').count(),0,'spoofed domain is not accepted');
    await search.fill('OD-JK-101');
    assert.equal(await page.locator('#odiv-products .product-row').count(),1,'SKU search remains available');
    await page.getByRole('textbox',{name:'自定义客户提问'}).fill('请问 OD-JK-101 的尺码？');
    await page.getByRole('button',{name:'发送问题'}).click();
    await page.getByRole('tab',{name:'推荐回复',exact:true}).click();
    await page.getByRole('button',{name:'查看关联商品：轻量连帽外套'}).click();
    assert.equal(await page.locator('#odiv-products .product-detail-name').innerText(),'轻量连帽外套');
    await page.getByRole('button',{name:'查看关联图片'}).click();
    assert.equal(await page.locator('#odiv-images .product-lightbox-image').count(),1);
    await page.locator('#od-contacts button').filter({hasText:'陈先生'}).click();
    await page.getByRole('tab',{name:'推荐回复',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'查看关联商品：轻量连帽外套'}).count(),0,
      'product clue must follow the current customer message');
  });
  await scenario('knowledge-browsing-is-independent-of-the-conversation', async page => {
    await page.getByRole('tab',{name:'知识库',exact:true}).click();
    const knowledge=page.getByRole('tabpanel',{name:'知识库'});
    const search=knowledge.getByRole('searchbox');
    const count=knowledge.getByRole('status');
    const rows=knowledge.locator('.kb-rich-entry');
    assert.equal(await count.innerText(),'');
    assert.equal(await rows.count(),7);
    assert.equal(await rows.first().locator('.kb-rich-meta').innerText(),'售后');
    await search.fill('退款期限是多少');
    assert.equal(await count.innerText(),'找到 1 条知识');
    const refund=knowledge.getByRole('button',{name:/^签收后几天可以申请退款/});
    await refund.press('Enter');
    assert.equal(await refund.getAttribute('aria-expanded'),'true');
    assert.match(await knowledge.locator('.kb-rich-detail').innerText(),/签收后 7 天内[\s\S]*demo\/after-sales\.json/);
    await page.getByRole('button',{name:'发票 · 精确',exact:true}).click();
    await page.getByRole('button',{name:'暂停观察',exact:true}).click();
    assert.equal(await search.inputValue(),'退款期限是多少');
    assert.equal(await count.innerText(),'找到 1 条知识');
    assert.equal(await refund.getAttribute('aria-expanded'),'true');
    await search.fill('电子发票');
    assert.equal(await rows.count(),1);
    assert.match(await rows.first().innerText(),/^如何申请电子发票/);
    await search.fill('没有这条知识');
    assert.equal(await count.innerText(),'没有符合条件的知识。');
    assert.equal(await rows.count(),0);
    await search.fill('');
    assert.equal(await count.innerText(),'');
    await knowledge.getByRole('button',{name:'筛选知识'}).click();
    await knowledge.getByRole('button',{name:'已停用',exact:true}).click();
    assert.equal(await rows.count(),1);
    assert.equal(await count.innerText(),'找到 1 条知识');
    assert.equal(await rows.first().locator('.kb-rich-meta').innerText(),'活动 · 已停用');
    await knowledge.getByRole('button',{name:'清除筛选'}).click();
    await knowledge.getByRole('button',{name:'筛选知识'}).click();
    await knowledge.getByRole('combobox',{name:'筛选适用范围'}).selectOption('特定场景');
    assert.equal(await rows.count(),1);
    assert.equal(await rows.first().locator('.kb-rich-meta').innerText(),'套餐 · 仅适用 A 方案');
  });
  await scenario('knowledge-conflict-diagnostic', async page => {
    await page.getByRole('tab',{name:'知识库',exact:true}).click();
    await page.getByRole('button',{name:'导入知识'}).click();
    const entries=[
      {question:'冲突演示问题',answer:'结果甲',keywords:['冲突演示']},
      {question:'冲突演示问题',answer:'结果乙',keywords:['冲突演示']}
    ];
    await page.locator('#odiv-knowledge input[type="file"]').setInputFiles({
      name:'conflict.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({entries}))
    });
    await page.locator('#odiv-knowledge .kb-rich-entry').filter({hasText:'结果乙'}).waitFor();
    await page.getByRole('textbox',{name:'自定义客户提问'}).fill('冲突演示问题');
    await page.getByRole('button',{name:'发送问题'}).click();
    const knowledge=page.getByRole('tabpanel',{name:'知识库'});
    assert.equal(await knowledge.getByRole('status').innerText(),'');
    assert.equal(await knowledge.locator('.kb-rich-entry').count(),9);
    await page.getByRole('tab',{name:'推荐回复',exact:true}).click();
    const conflictStatus=page.locator('#odiv-reply').getByRole('status').filter({hasText:'知识有冲突 · 需核实'});
    assert.equal(await conflictStatus.count(),1,'conflict is stated once');
    assert.equal(await page.locator('#odiv-reply .reply-knowledge-trigger').count(),0,'conflict has no available evidence');
    assert.equal(await page.locator('#odiv-options .option-wrap').count(),2,
      'conflicting knowledge only yields clarification and handoff');
  });
  await scenario('knowledge-and-read-only-customer-profile', async page => {
    await page.getByRole('tab', { name:'知识库' }).click();
    await page.getByRole('button', { name:'导入知识' }).click();
    await page.locator('#odiv-knowledge input[type="file"]').setInputFiles(join(root, 'fixtures', 'knowledge-demo.json'));
    await page.waitForFunction(() => document.querySelectorAll('#odiv-knowledge .kb-rich-entry').length === 15);
    assert.equal(await page.locator('#odiv-knowledge .kb-rich-entry').count(), 15);
    await page.getByRole('tab', { name:'客户档案' }).click();
    const fixture=join(root,'fixtures','customer-profiles','store-demo','demo+t1.md');
    await page.locator('#odiv-customer input[type="file"]').setInputFiles(fixture);
    await page.getByText('已读取 demo+t1.md。',{exact:true}).waitFor({state:'attached'});
    await page.getByText('口味：辣椒另放',{exact:true}).waitFor();
    assert.equal(await page.locator('#odiv-customer textarea, #odiv-customer [contenteditable]').count(),0);
    assert.equal(await page.getByRole('button',{name:'整理聊天摘记'}).count(),0);
  });
  await scenario('auth-pause-invalid-file-empty-and-refresh', async page => {
    await page.getByRole('button', { name:'打开设置' }).click();
    const granted = page.getByRole('checkbox', { name:'模拟窗口授权' });
    await granted.uncheck();
    await page.getByRole('button', { name:'← 返回' }).click();
    await page.getByRole('tab', { name:'订单' }).click();
    assert.equal(await page.locator('#odiv-orders .order-row').count(), 0, 'permission revoked hides customer orders');
    await page.getByRole('tab', { name:'推荐回复' }).click();
    assert.equal(await page.locator('#odiv-reply .compact-actions button.primary').isDisabled(), true);
    await page.getByRole('button', { name:'打开设置' }).click();
    await granted.check();
    await page.getByRole('checkbox', { name:'继续观察新消息' }).uncheck();
    await page.getByRole('button', { name:'← 返回' }).click();
    assert.equal(await page.locator('#odiv-reply .compact-actions button.primary').isDisabled(), true, 'pause gates fill');
    await page.getByRole('button', { name:'打开设置' }).click();
    await page.getByRole('checkbox', { name:'继续观察新消息' }).check();
    await page.getByRole('button', { name:'← 返回' }).click();
    await page.getByRole('tab', { name:'知识库' }).click();
    await page.getByRole('button', { name:'导入知识' }).click();
    await page.locator('#odiv-knowledge input[type="file"]').setInputFiles({
      name:'invalid.json', mimeType:'application/json', buffer:Buffer.from('{"entries":[')
    });
    assert.equal(await page.locator('#odiv-knowledge').isVisible(), true, 'invalid file does not blank panel');
    await page.getByRole('alert').filter({hasText:'JSON 格式有误'}).waitFor();
    await page.getByRole('tab', { name:'商品' }).click();
    await page.getByRole('searchbox', { name:'搜索商品名称型号和规格' }).fill('THIS-DOES-NOT-EXIST');
    assert.equal(await page.locator('#odiv-products .product-row').count(), 0);
    await page.reload();
    await page.locator('#od-r12').waitFor({state:'visible'});
    assert.equal(await page.locator('#odiv-tabs [role="tab"]').count(), 6, 'refresh reinitializes a valid app');
  });
  await scenario('manual-send-readback-and-idempotence', async page => {
    await page.locator('#odiv-reply .compact-actions button.primary').click();
    const send = page.locator('.chat-send button.primary');
    assert.equal(await send.isEnabled(), true);
    await send.click();
    assert.equal(await page.locator('#od-messages .bubble.outgoing').count(), 1);
    assert.equal(await send.isDisabled(), true, 'same customer message cannot be resent');
    await page.locator('#od-contacts button').filter({ hasText:'陈先生' }).click();
    assert.equal(await page.locator('#od-messages .bubble.outgoing').count(), 0, 'other customer still has no agent reply');
    await page.locator('#od-contacts button').filter({ hasText:'林女士' }).click();
    assert.equal(await page.locator('#od-messages .bubble.outgoing').count(), 1, 'reply belongs only to original customer');
    await page.getByRole('textbox', { name:'自定义客户提问' }).fill('测试长文本：' + 'A'.repeat(1000));
    await page.getByRole('button', { name:'发送问题' }).click();
    assert.equal(await page.locator('#od-messages .bubble.outgoing').count(), 1, 'new customer question does not duplicate agent send');
    const last = await page.locator('#od-messages .bubble .bubble-text').last().innerText();
    assert.ok(last.length <= 400, 'new customer text bounded safely');
  });
  await scenario('draft-overwrite-cancel-and-accept', async page => {
    const draft=page.getByRole('textbox',{name:'模拟聊天草稿',exact:true});
    const fill=page.getByRole('button',{name:'→ 填入聊天草稿',exact:true});
    await draft.fill('人工保留草稿');
    page.once('dialog',dialog=>dialog.dismiss());
    await fill.click();
    assert.equal(await draft.inputValue(),'人工保留草稿');
    page.once('dialog',dialog=>dialog.accept());
    await fill.click();
    assert.match(await draft.inputValue(),/签收后 7 天/);
    const receipt=page.getByRole('status',{name:'聊天草稿状态'});
    assert.match(await receipt.innerText(),/已填入并回读模拟草稿 · 未发送/);
    await page.locator('#od-contacts button').filter({hasText:'陈先生'}).click();
    assert.equal(await draft.inputValue(),'');
    assert.match(await receipt.innerText(),/尚未填入聊天草稿/);
    await page.getByRole('tab',{name:'订单',exact:true}).click();
    await page.getByRole('button',{name:'查看订单 OD-DEMO-2001'}).click();
    await draft.fill('陈先生自己的草稿');
    page.once('dialog',dialog=>dialog.dismiss());
    await page.locator('#odiv-orders .product-actions .primary').click();
    assert.equal(await draft.inputValue(),'陈先生自己的草稿');
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#odiv-orders .product-actions .primary').click();
    assert.match(await draft.inputValue(),/OD-DEMO-2001/);
    assert.doesNotMatch(await draft.inputValue(),/OD-DEMO-1001/);
  });
  await scenario('knowledge-markdown-and-rejected-files', async page => {
    await page.getByRole('tab',{name:'知识库',exact:true}).click();
    await page.getByRole('button',{name:'导入知识',exact:true}).click();
    const knowledge=page.getByRole('tabpanel',{name:'知识库'});
    const input=page.locator('#odiv-knowledge input[type="file"]');
    await input.setInputFiles({name:'care.md',mimeType:'text/markdown',buffer:Buffer.from('## 清洗方法\n请手洗并自然晾干。')});
    await page.getByRole('status').filter({hasText:'已导入 1 条知识'}).waitFor();
    assert.doesNotMatch(await knowledge.innerText(),/导入 1 条|共 8 条/);
    await page.getByRole('button',{name:/清洗方法/}).click();
    assert.match(await page.locator('#odiv-knowledge .kb-rich-detail').innerText(),/care.md/);
    assert.match(await page.locator('#odiv-knowledge .kb-rich-detail').innerText(),/默认只提供推荐/);
    assert.doesNotMatch(await page.locator('#odiv-knowledge .kb-rich-detail').innerText(),/同义问题/);
    for(const [name,body,reason] of [['bad-types.json',JSON.stringify([{question:{x:1},answer:'答案'}]),'字段类型不符合要求'],
      ['too-large.json','x'.repeat(262145),'文件超过 256KB'],
      ['unsupported.txt','## 应被拒绝的问题\n这是有效的 Markdown 答案。','仅支持 256KB 内的 JSON / Markdown']]){
      await input.setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(body)});
      await knowledge.getByRole('alert').filter({hasText:reason}).waitFor();
      assert.equal(await page.getByRole('status').filter({hasText:reason}).count(),0);
      assert.equal(await page.locator('#odiv-knowledge .kb-rich-entry').count(),8,'rejected file must not change accepted knowledge');
    }
  });
  await scenario('profile-rejected-read-keeps-active-customer', async page => {
    await page.getByRole('tab',{name:'客户档案',exact:true}).click();
    const input=page.locator('#odiv-customer input[type="file"]');
    const fixtures=join(root,'fixtures','customer-profiles');
    await input.setInputFiles(join(fixtures,'store-demo','demo+t1.md'));
    await page.getByText('已读取 demo+t1.md。',{exact:true}).waitFor({state:'attached'});
    await input.setInputFiles(join(fixtures,'store-outlet','demo+t1.md'));
    await page.getByRole('alert').filter({hasText:'这是另一家店的档案'}).waitFor();
    await page.getByText('口味：辣椒另放',{exact:true}).waitFor();
    assert.equal(await page.getByText('取货：到店自提',{exact:true}).count(),0);
    await page.getByRole('button',{name:'客户列表',exact:true}).click();
    await page.locator('.profile-directory-row').filter({hasText:'客户号 t2'}).click();
    assert.equal(await page.getByText('口味：辣椒另放',{exact:true}).count(),0);
    await input.setInputFiles(join(fixtures,'store-demo','demo+t1.md'));
    await page.getByRole('alert').filter({hasText:'客户编号或来源不符'}).waitFor();
  });
  await scenario('automatic-unknown-readback-stops-session', async page => {
    await page.getByRole('button',{name:'打开设置'}).click();
    await page.getByRole('checkbox',{name:'发送后模拟回读验证',exact:true}).uncheck();
    await page.getByRole('checkbox',{name:'智能托管',exact:true}).click();
    await page.getByRole('button',{name:'理解并启用',exact:true}).click();
    await page.getByRole('button',{name:'← 返回'}).click();
    await page.getByRole('button',{name:'发票 · 精确',exact:true}).click();
    assert.match(await page.locator('#odiv-reply .receipt').innerText(),/未确认/);
    assert.equal(await page.getByRole('button',{name:'恢复托管',exact:true}).isVisible(),true);
    await page.getByRole('button',{name:'发票 · 精确',exact:true}).click();
    assert.equal(await page.locator('#od-messages .bubble.outgoing').count(),1,'unknown receipt does not permit more automatic sends');
    await page.screenshot({path:join(screenshots,'automatic-readback-unknown.png')});
  });
  await scenario('short-window-keeps-navigation-visible', async page => {
    await page.getByRole('textbox', {name:'自定义客户提问'}).fill('长文本：'+'售后说明'.repeat(100));
    await page.getByRole('button', {name:'发送问题',exact:true}).click();
    for (const size of [{width:320,height:640},{width:960,height:408}]) {
      await page.setViewportSize(size);
      await page.getByRole('button', {name:'编辑选中回复'}).click();
      const bounds = await page.locator('#odiv-tabs').boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= size.height, 'tabs remain in viewport after focusing a bottom action');
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2), 'long content must not scroll the outer page');
      await page.getByRole('button', {name:'打开设置'}).click();
      await page.getByRole('button', {name:'重置跟随位置'}).click();
      const back = await page.getByRole('button', {name:'← 返回'}).boundingBox();
      assert.ok(back.y >= 0 && back.y + back.height <= size.height, 'settings return stays visible after scrolling settings');
      await page.getByRole('button', {name:'← 返回'}).click();
      await page.screenshot({path:join(screenshots,`short-${size.width}x${size.height}.png`)});
    }
  });
  await scenario('responsive-and-zoom', async page => {
    for (const width of [320,360,380,400,440,520,1280]) {
      await page.setViewportSize({ width, height: 880 });
      assert.equal(await page.locator('#odiv-tabs [role="tab"]').count(), 6);
      assert.equal(await page.locator('.merge-assistant').isVisible(), true);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 2, 'body horizontal overflow at ' + width + ' px: ' + overflow);
      if ([320,380,520,1280].includes(width)) {
        await page.screenshot({path:join(screenshots,'preview-' + width + '-light.png'),fullPage:true});
      }
    }
    await page.setViewportSize({ width: 960, height: 900 });
    await page.evaluate(() => {document.body.style.zoom='2';});
    assert.equal(await page.locator('#odiv-tabs [role="tab"]').count(), 6);
    const width = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(width <= 2, '200% zoom body overflow: ' + width);
    await page.screenshot({path:join(screenshots,'preview-200pct.png'),fullPage:true});
  });
  console.log('BROWSER_SMOKE_PASSED=' + passed + '; scope='+(coreOnly?'core':'all')+'; environment='+process.platform+' headless Chromium; executable='+(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||'Playwright bundled')+' (CSS zoom is not browser zoom)');
} finally {
  await browser.close();
}
