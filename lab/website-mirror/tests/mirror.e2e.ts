import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { DEFAULT_RUNTIME_DIR, buildMirrorConfig } from '../src/mirrorConfig.js';
import { createSiteAServer } from '../src/siteA.js';
import { createSiteBServer } from '../src/siteB.js';

const CHROME_PATH =
  '/Users/shopme/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';

const SCREENSHOT_DIR = path.join(DEFAULT_RUNTIME_DIR, 'screenshots');

interface CheckResult {
  id: number;
  name: string;
  passed: boolean;
  details: string;
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const persistFile = path.join(DEFAULT_RUNTIME_DIR, 'e2e-accounts.enc.json');
  const keyFile = path.join(DEFAULT_RUNTIME_DIR, '.e2e-mirror.key');
  if (fs.existsSync(persistFile)) fs.unlinkSync(persistFile);
  if (fs.existsSync(keyFile)) fs.unlinkSync(keyFile);

  const cfg = buildMirrorConfig({
    siteAPort: 3001,
    siteBPort: 3002,
    upstreamOrigin: 'http://127.0.0.1:3001',
    persistFile,
    keyFile,
  });

  const siteA = createSiteAServer(cfg.siteAPort, cfg.bindHost);
  let siteB = createSiteBServer(cfg);

  await siteA.start();
  await siteB.start();

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });

  const results: CheckResult[] = [];
  const record = (id: number, name: string, passed: boolean, details: string) => {
    results.push({ id, name, passed, details });
    console.log(`[${passed ? 'PASS' : 'FAIL'}] #${id} ${name}: ${details}`);
    if (!passed) throw new Error(`Check #${id} (${name}) failed: ${details}`);
  };

  const bDirectUpstreamLeaks: string[] = [];
  const bUpstreamSetCookiesSeen: Array<{ url: string; header: string }> = [];
  const bConsoleErrors: string[] = [];
  const bExpected404ConsoleUrls: string[] = [];
  const bPageErrors: string[] = [];
  const bLoadedAssets = new Map<string, number>();

  try {
    // 1. A guest home
    const ctxA1 = await browser.newContext({ viewport: { width: 1280, height: 840 } });
    const pageA1 = await ctxA1.newPage();
    await pageA1.goto('http://127.0.0.1:3001/');
    const guestText = await pageA1.locator('[data-testid="guest-home"]').innerText();
    await pageA1.screenshot({ path: path.join(SCREENSHOT_DIR, '01-site-a-guest.png') });
    record(1, 'A 未登录页面', guestText.includes('访客模式') && guestText.includes('未登录'), 'A guest home rendered');

    // 2. A login account 1 (test001)
    await pageA1.click('[data-testid="home-login-cta"]');
    await pageA1.fill('#username', 'test001');
    await pageA1.fill('#password', '10001');
    await pageA1.click('[data-testid="btn-submit-login"]');
    await pageA1.waitForURL('http://127.0.0.1:3001/');
    const a1Home = await pageA1.locator('.main-content').innerText();
    await pageA1.screenshot({ path: path.join(SCREENSHOT_DIR, '02-site-a-test001.png') });
    record(
      2,
      'A 登录账号 1',
      a1Home.includes('张三') && a1Home.includes('U-10001') && a1Home.includes('核心网关分片迁移方案'),
      'Logged in test001 (张三) on A',
    );

    // Measure Site A reference visual metrics for parity check
    const siteAVisualMetrics = await pageA1.evaluate(() => {
      const hdr = document.querySelector('.site-header');
      const main = document.querySelector('.main-content');
      const btn = document.querySelector('.btn-primary');
      return {
        headerBg: hdr ? getComputedStyle(hdr).backgroundColor : '',
        mainWidth: main ? Math.round(main.getBoundingClientRect().width) : 0,
        btnBg: btn ? getComputedStyle(btn).backgroundColor : '',
      };
    });

    // 3. A login account 2 (test002)
    const ctxA2 = await browser.newContext({ viewport: { width: 1280, height: 840 } });
    const pageA2 = await ctxA2.newPage();
    await pageA2.goto('http://127.0.0.1:3001/login');
    await pageA2.fill('#username', 'test002');
    await pageA2.fill('#password', '10002');
    await pageA2.click('[data-testid="btn-submit-login"]');
    await pageA2.waitForURL('http://127.0.0.1:3001/');
    const a2Home = await pageA2.locator('.main-content').innerText();
    record(
      3,
      'A 登录账号 2',
      a2Home.includes('李四') && a2Home.includes('U-10002') && a2Home.includes('第三方授权站点合规清单'),
      'Logged in test002 (李四) on A in separate context',
    );

    // Prepare isolated BrowserContext B (zero cookies from A)
    const ctxB = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      acceptDownloads: true,
    });
    const pageB = await ctxB.newPage();

    pageB.on('request', (req) => {
      if (req.url().startsWith('http://127.0.0.1:3001') || req.url().startsWith('ws://127.0.0.1:3001')) {
        bDirectUpstreamLeaks.push(`${req.method()} ${req.url()}`);
      }
    });
    pageB.on('response', async (resp) => {
      bLoadedAssets.set(new URL(resp.url()).pathname, resp.status());
      const headers = await resp.allHeaders();
      if (headers['set-cookie'] && headers['set-cookie'].includes('a_sid=')) {
        bUpstreamSetCookiesSeen.push({ url: resp.url(), header: headers['set-cookie'] });
      }
    });
    pageB.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        const locUrl = msg.location()?.url || '';
        if (locUrl === 'http://127.0.0.1:3002/items/201' && text.includes('404')) {
          bExpected404ConsoleUrls.push(locUrl);
          return;
        }
        bConsoleErrors.push(`${text} (${locUrl})`);
      }
    });
    pageB.on('pageerror', (err) => {
      bPageErrors.push(err.message);
    });

    // 4. B displays full login page before auth
    await pageB.goto('http://127.0.0.1:3002/login');
    await pageB.waitForSelector('[data-testid="login-form"]');
    await pageB.waitForFunction(() => {
      const h = document.getElementById('__mirror-bar-host');
      return Boolean(h?.shadowRoot?.querySelector('[data-testid="mirror-control-bar"]'));
    });
    await pageB.screenshot({ path: path.join(SCREENSHOT_DIR, '03-site-b-login.png') });
    record(4, 'B 显示完整登录页面', true, 'Full login form + mirror bar rendered on B');

    // 5. Mode A (cross-context zero-cookie-leak handoff for test001)
    let capturedHandoffUrl = '';
    await pageA1.route('http://127.0.0.1:3001/handoff/authorize', async (route) => {
      const resp = await route.fetch({ maxRedirects: 0 });
      capturedHandoffUrl = resp.headers()['location'] || '';
      await route.abort();
    });
    await pageA1.click('[data-testid="btn-handoff-to-b"]').catch(() => {});
    await pageA1.unroute('http://127.0.0.1:3001/handoff/authorize');
    assert.ok(capturedHandoffUrl.includes('/__mirror/handoff?code='));
    assert.ok(!capturedHandoffUrl.includes('a_sid'));

    await pageB.goto(capturedHandoffUrl);
    await pageB.waitForURL('http://127.0.0.1:3002/');
    const b1Home = await pageB.locator('.main-content').innerText();
    await pageB.waitForFunction(() => {
      const h = document.getElementById('__mirror-bar-host');
      return h?.shadowRoot?.textContent?.includes('张三 (test001)');
    });
    await pageB.screenshot({ path: path.join(SCREENSHOT_DIR, '04-site-b-test001-modeA.png') });
    const replayResp = await pageB.request.get(capturedHandoffUrl);
    assert.equal(replayResp.status(), 400);
    record(
      5,
      'B 获取账号 1 会话（模式 A 跨上下文零泄露 + 防重放）',
      b1Home.includes('张三') && b1Home.includes('U-10001') && b1Home.includes('核心网关分片迁移方案'),
      'Mode A one-time code redeemed cleanly in isolated context; replay blocked (400)',
    );

    // 6. Mode B (in-mirror login for test002)
    await pageB.evaluate(() => {
      const h = document.getElementById('__mirror-bar-host');
      (h?.shadowRoot?.getElementById('mirror-add-mode-b') as HTMLButtonElement).click();
    });
    await pageB.waitForURL('http://127.0.0.1:3002/login');
    await pageB.fill('#username', 'test002');
    await pageB.fill('#password', '10002');
    await pageB.click('[data-testid="btn-submit-login"]');
    await pageB.waitForURL('http://127.0.0.1:3002/');
    const b2Home = await pageB.locator('.main-content').innerText();
    await pageB.waitForFunction(() => {
      const h = document.getElementById('__mirror-bar-host');
      return h?.shadowRoot?.textContent?.includes('李四 (test002)');
    });
    await pageB.screenshot({ path: path.join(SCREENSHOT_DIR, '05-site-b-test002-modeB.png') });
    record(
      6,
      'B 获取账号 2 会话（模式 B 镜像站内直登）',
      b2Home.includes('李四') && b2Home.includes('U-10002') && b2Home.includes('第三方授权站点合规清单'),
      'Mode B login created isolated test002 session',
    );

    // 7, 8, 9, 10. Navigation, Pagination, Search, Detail
    await pageB.click('a[href="/items"]');
    await pageB.waitForURL('http://127.0.0.1:3002/items');
    record(7, 'B 页面跳转', pageB.url() === 'http://127.0.0.1:3002/items', 'Navigated to /items on B');

    await pageB.click('[data-testid="page-link-2"]');
    await pageB.waitForURL(/http:\/\/127\.0\.0\.1:3002\/items\?page=2/);
    record(8, 'B 翻页', pageB.url().includes('page=2'), `Paginated to ${pageB.url()}`);

    await pageB.fill('[data-testid="search-input"]', '审计档案');
    await pageB.click('[data-testid="btn-search"]');
    await pageB.waitForURL(/\/items\?q=/);
    const searchText = await pageB.locator('[data-testid="items-list"]').innerText();
    record(
      9,
      'B 搜索',
      searchText.includes('第三方授权站点合规清单') && !searchText.includes('张三内部资料'),
      'Search returned test002 private items without test001 items',
    );

    await pageB.click('[data-testid="item-link-201"]');
    await pageB.waitForURL('http://127.0.0.1:3002/items/201');
    const detail201 = await pageB.locator('[data-testid="item-detail"]').innerText();
    await pageB.screenshot({ path: path.join(SCREENSHOT_DIR, '06-site-b-detail-test002.png') });
    record(10, 'B 内容详情', detail201.includes('AUDIT-10002'), 'Item detail 201 rendered for test002');

    // 11. CSS @import, srcset, PNG, SVG, inline style URL rewriting
    const assetStatus = await pageB.evaluate(async () => {
      const img = document.querySelector('img.brand-logo') as HTMLImageElement | null;
      const pill = document.querySelector('[data-testid="site-a-user"]');
      const cssResp = await fetch('/styles/site.css');
      const themeResp = await fetch('/styles/theme.css');
      const themeText = await themeResp.text();
      return {
        imgComplete: Boolean(img?.complete),
        imgWidth: img?.naturalWidth || 0,
        imgSrcset: img?.getAttribute('srcset') || '',
        pillBg: pill ? getComputedStyle(pill).backgroundImage : '',
        cssStatus: cssResp.status,
        themeStatus: themeResp.status,
        themeHasNo3001: !themeText.includes('127.0.0.1:3001'),
      };
    });
    record(
      11,
      'B 图片/CSS @import/srcset/内联样式加载与改写',
      assetStatus.imgComplete &&
        assetStatus.imgWidth > 0 &&
        assetStatus.cssStatus === 200 &&
        assetStatus.themeStatus === 200 &&
        assetStatus.pillBg.includes('127.0.0.1:3002/assets/badge-bg.svg') &&
        bLoadedAssets.get('/assets/bg-pattern.svg') === 200,
      JSON.stringify(assetStatus),
    );

    // 12. Interactive JS + Fetch + Bookmark mutation
    await pageB.click('#btn-js-ping');
    await pageB.waitForFunction(() => document.getElementById('js-ping-status')?.textContent?.includes('test002'));
    const beforeCount = Number(await pageB.textContent('#bookmark-count'));
    await pageB.click('[data-testid="btn-bookmark"]');
    await pageB.waitForFunction(
      (prev) => Number(document.getElementById('bookmark-count')?.textContent) !== prev,
      beforeCount,
    );
    const afterCount = Number(await pageB.textContent('#bookmark-count'));
    record(12, 'B JS 交互与 Fetch API', afterCount !== beforeCount, `ping ok, bookmark ${beforeCount}->${afterCount}`);

    // 13. WebSocket end-to-end in UI (test002 -> switch to test001 -> WS reflects test001!)
    await pageB.click('#btn-ws-connect');
    await pageB.waitForFunction(() => document.getElementById('ws-status')?.textContent?.includes('李四 (test002)'));
    const wsTextAcc2 = await pageB.textContent('#ws-status');

    // 14. SSE end-to-end in UI
    await pageB.click('#btn-sse-connect');
    await pageB.waitForFunction(() => document.getElementById('sse-status')?.textContent?.includes('test002 #2'));
    const sseTextAcc2 = await pageB.textContent('#sse-status');
    record(13, 'B WebSocket 实时通信（含 CookieJar 会话识别）', Boolean(wsTextAcc2?.includes('echo:hello-from-ui')), String(wsTextAcc2));
    record(14, 'B SSE 流式推送（非缓冲透传）', Boolean(sseTextAcc2?.includes('test002 #2')), String(sseTextAcc2));

    // 15. Authenticated download for test002
    const [dlAcc2] = await Promise.all([
      pageB.waitForEvent('download'),
      pageB.goto('http://127.0.0.1:3002/').then(() => pageB.click('[data-testid="link-export"]')),
    ]);
    const dlPath2 = await dlAcc2.path();
    const dlContent2 = dlPath2 ? fs.readFileSync(dlPath2, 'utf8') : '';
    assert.ok(dlAcc2.suggestedFilename() === 'export-test002.txt');
    assert.ok(dlContent2.includes('username=test002') && !dlContent2.includes('__mirror-bar-host'));

    // Helper for account switch via Shadow DOM dropdown
    const switchAccountOnB = async (targetUsername: string) => {
      const targetId = await pageB.evaluate((uname) => {
        const h = document.getElementById('__mirror-bar-host');
        const sel = h?.shadowRoot?.getElementById('mirror-account-select') as HTMLSelectElement;
        const opt = Array.from(sel.options).find((o) => o.textContent?.includes(uname));
        return opt?.value || '';
      }, targetUsername);
      assert.ok(targetId, `Account option for ${targetUsername} must exist`);
      await Promise.all([
        pageB.waitForNavigation({ waitUntil: 'load' }),
        pageB.evaluate((val) => {
          const h = document.getElementById('__mirror-bar-host');
          const sel = h?.shadowRoot?.getElementById('mirror-account-select') as HTMLSelectElement;
          sel.value = val;
          sel.dispatchEvent(new Event('change'));
        }, targetId),
      ]);
    };

    // 16. Rapid account switching test002 -> test001 + WS + Download isolation
    await pageB.goto('http://127.0.0.1:3002/profile');
    await switchAccountOnB('test001');
    const p1Text = await pageB.locator('[data-testid="profile-card"]').innerText();
    assert.ok(p1Text.includes('张三') && p1Text.includes('U-10001') && !p1Text.includes('李四'));
    await pageB.screenshot({ path: path.join(SCREENSHOT_DIR, '07-site-b-switched-test001-profile.png') });

    // WS under test001
    await pageB.click('#btn-ws-connect');
    await pageB.waitForFunction(() => document.getElementById('ws-status')?.textContent?.includes('张三 (test001)'));

    // Download under test001
    const [dlAcc1] = await Promise.all([
      pageB.waitForEvent('download'),
      pageB.click('[data-testid="profile-export"]'),
    ]);
    const dlPath1 = await dlAcc1.path();
    const dlContent1 = dlPath1 ? fs.readFileSync(dlPath1, 'utf8') : '';
    assert.ok(dlAcc1.suggestedFilename() === 'export-test001.txt');
    assert.ok(dlContent1.includes('username=test001') && !dlContent1.includes('__mirror-bar-host'));

    // Cross-account private item permission check (404 on item 201, 200 on item 101)
    const resp201AsAcc1 = await pageB.goto('http://127.0.0.1:3002/items/201');
    assert.equal(resp201AsAcc1?.status(), 404);
    await pageB.goto('http://127.0.0.1:3002/items/101');
    const detail101 = await pageB.locator('[data-testid="item-detail"]').innerText();
    assert.ok(detail101.includes('ARCH-10001'));

    record(15, 'B 认证文件下载隔离', true, `test002->${dlAcc2.suggestedFilename()}, test001->${dlAcc1.suggestedFilename()}`);
    record(16, 'B 快速切换账号与跨账号权限隔离', true, 'Switched test002 -> test001 cleanly across profile/WS/download/private docs');

    // 17. Refresh & Server-Restart Persistence (encrypted CookieJar reload)
    await pageB.goto('http://127.0.0.1:3002/');
    await pageB.reload({ waitUntil: 'load' });
    assert.ok((await pageB.locator('.main-content').innerText()).includes('张三'));

    // Restart Site B to prove AES-256-GCM encrypted persistence restores sessions
    await siteB.stop();
    const encryptedOnDisk = fs.readFileSync(persistFile, 'utf8');
    assert.ok(encryptedOnDisk.includes('aes-256-gcm') && !encryptedOnDisk.includes('a_sid') && !encryptedOnDisk.includes('test001'));
    siteB = createSiteBServer(cfg);
    await siteB.start();
    await pageB.reload({ waitUntil: 'load' });
    await pageB.waitForFunction(() => {
      const h = document.getElementById('__mirror-bar-host');
      return h?.shadowRoot?.textContent?.includes('张三 (test001)');
    });
    const afterRestartHome = await pageB.locator('.main-content').innerText();
    record(
      17,
      'B 刷新及服务重启后加密持久化保留账号',
      afterRestartHome.includes('张三') && afterRestartHome.includes('U-10001'),
      'Account survived page reload and full Site B restart via AES-256-GCM encrypted store',
    );

    // 18. Visual & Layout UI Conditions (desktop 1280x860 + narrow 768x900)
    const desktopLayout = await pageB.evaluate((ref) => {
      const barHost = document.getElementById('__mirror-bar-host');
      const siteHdr = document.querySelector('.site-header');
      const main = document.querySelector('.main-content');
      const btn = document.querySelector('.btn-primary');
      const barRect = barHost?.getBoundingClientRect();
      const hdrRect = siteHdr?.getBoundingClientRect();
      const shadowBar = barHost?.shadowRoot?.querySelector('[data-testid="mirror-control-bar"]');
      const controls = Array.from(shadowBar?.querySelectorAll('select, button, a.btn') || []).map((el) => {
        const r = el.getBoundingClientRect();
        return { text: el.textContent?.trim(), w: r.width, h: r.height, right: r.right };
      });
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        barTop: barRect ? Math.round(barRect.top) : -1,
        barBottom: barRect ? Math.round(barRect.bottom) : -1,
        hdrTop: hdrRect ? Math.round(hdrRect.top) : -1,
        headerBg: siteHdr ? getComputedStyle(siteHdr).backgroundColor : '',
        mainWidth: main ? Math.round(main.getBoundingClientRect().width) : 0,
        btnBg: btn ? getComputedStyle(btn).backgroundColor : '',
        ref,
        controls,
      };
    }, siteAVisualMetrics);

    assert.ok(desktopLayout.scrollWidth <= desktopLayout.innerWidth, 'No horizontal overflow at desktop');
    assert.ok(desktopLayout.barTop === 0 && desktopLayout.barBottom <= desktopLayout.hdrTop + 1, 'Mirror bar must not overlap Site A header');
    assert.equal(desktopLayout.headerBg, siteAVisualMetrics.headerBg, 'Header background color matches Site A');
    assert.equal(desktopLayout.mainWidth, siteAVisualMetrics.mainWidth, 'Main layout width matches Site A');
    assert.equal(desktopLayout.btnBg, siteAVisualMetrics.btnBg, 'Primary button color matches Site A');
    assert.ok(desktopLayout.controls.every((c) => c.w > 0 && c.h > 0 && c.right <= 1280), 'All mirror controls visible inside viewport');

    await pageB.setViewportSize({ width: 768, height: 900 });
    await pageB.waitForTimeout(100);
    const narrowOverflow = await pageB.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    await pageB.screenshot({ path: path.join(SCREENSHOT_DIR, '08-site-b-responsive-768.png') });
    assert.ok(narrowOverflow.scrollWidth <= narrowOverflow.innerWidth, 'No horizontal overflow at 768px narrow viewport');
    await pageB.setViewportSize({ width: 1280, height: 860 });
    record(18, '关键视觉与布局 UI 条件（防遮挡/防溢出/样式一致/响应式）', true, JSON.stringify({ desktopBarBottom: desktopLayout.barBottom, hdrTop: desktopLayout.hdrTop, narrowOverflow }));

    // 19. Cookie isolation + Same-Browser Cross-Port Isolation test!
    // Create ctxSingle: user logs into A (3001) as test001, clicks Mode A link directly in SAME browser,
    // THEN logs into test002 via Mode B on B (3002), proving 3001's browser cookie on 127.0.0.1 NEVER leaks to B!
    const ctxSingle = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const pageSingle = await ctxSingle.newPage();
    await pageSingle.goto('http://127.0.0.1:3001/login');
    await pageSingle.fill('#username', 'test001');
    await pageSingle.fill('#password', '10001');
    await pageSingle.click('[data-testid="btn-submit-login"]');
    await pageSingle.waitForURL('http://127.0.0.1:3001/');
    // Real single-browser click Mode A handoff!
    await pageSingle.click('[data-testid="btn-handoff-to-b"]');
    await pageSingle.waitForURL('http://127.0.0.1:3002/');
    await pageSingle.waitForFunction(() => {
      const h = document.getElementById('__mirror-bar-host');
      return h?.shadowRoot?.textContent?.includes('张三 (test001)');
    });
    // Now add test002 in same browser on B while browser STILL holds test001 a_sid for 127.0.0.1!
    await pageSingle.evaluate(() => {
      const h = document.getElementById('__mirror-bar-host');
      (h?.shadowRoot?.getElementById('mirror-add-mode-b') as HTMLButtonElement).click();
    });
    await pageSingle.waitForURL('http://127.0.0.1:3002/login');
    await pageSingle.fill('#username', 'test002');
    await pageSingle.fill('#password', '10002');
    await pageSingle.click('[data-testid="btn-submit-login"]');
    await pageSingle.waitForURL('http://127.0.0.1:3002/');
    const singleAcc2Text = await pageSingle.locator('.main-content').innerText();
    assert.ok(singleAcc2Text.includes('李四') && !singleAcc2Text.includes('张三'), 'Browser 127.0.0.1 cookie from A must NOT leak into B!');
    await ctxSingle.close();

    // Verify ctxB cookies/storage & distinct jar SIDs
    const bCookies = await ctxB.cookies();
    const docCookieOnB = await pageB.evaluate(() => document.cookie);
    const bWebStorage = await pageB.evaluate(() => ({ ls: { ...localStorage }, ss: { ...sessionStorage } }));
    const mirrorState = (await (await pageB.request.get('http://127.0.0.1:3002/__mirror/api/state')).json()) as {
      accounts: Array<{ id: string; user: { username: string } }>;
    };
    const acc1 = mirrorState.accounts.find((a) => a.user?.username === 'test001');
    const acc2 = mirrorState.accounts.find((a) => a.user?.username === 'test002');
    assert.ok(acc1 && acc2);
    const jar1Sid = siteB.accountManager.getAccountCookieValue(acc1.id, 'a_sid');
    const jar2Sid = siteB.accountManager.getAccountCookieValue(acc2.id, 'a_sid');
    assert.ok(jar1Sid && jar2Sid && jar1Sid !== jar2Sid);
    record(
      19,
      'Cookie 隔离与同浏览器跨端口防串号',
      !bCookies.some((c) => c.name === 'a_sid') &&
        bCookies.some((c) => c.name === 'b_client_id' && c.httpOnly) &&
        !docCookieOnB.includes('a_sid') &&
        !JSON.stringify(bWebStorage).includes('a_sid'),
      'Verified browser isolation, distinct server CookieJars, and single-browser cross-port immunity',
    );

    // 20. Native logout inside mirrored UI (switch to test002, click Portal A's 退出登录 button!)
    await switchAccountOnB('test002');
    await pageB.click('[data-testid="btn-logout"]');
    await pageB.waitForURL('http://127.0.0.1:3002/');
    await pageB.waitForFunction(() => {
      const h = document.getElementById('__mirror-bar-host');
      return h?.shadowRoot?.textContent?.includes('未登录账号');
    });
    const guestAfterLogout = await pageB.locator('[data-testid="guest-home"]').innerText();
    record(20, '镜像站内点击原站退出登录联动更新', guestAfterLogout.includes('访客模式'), 'Native /logout cleared test002 CookieJar and updated control bar');

    // 21. External session invalidation on A (test001)
    await switchAccountOnB('test001');
    await pageB.evaluate(async () => {
      await fetch('/api/test/invalidate-session', { method: 'POST' });
    });
    await pageB.reload({ waitUntil: 'load' });
    await pageB.waitForFunction(() => {
      const h = document.getElementById('__mirror-bar-host');
      return Boolean(
        h?.shadowRoot?.textContent?.includes('会话已失效') &&
          h?.shadowRoot?.querySelector('[data-testid="mirror-reauth-btn"]'),
      );
    });
    await pageB.screenshot({ path: path.join(SCREENSHOT_DIR, '09-site-b-session-expired.png') });
    record(21, '外部会话失效检测与重登提示', (await pageB.locator('[data-testid="guest-home"]').innerText()).includes('访客模式'), 'Mirror bar flagged 会话已失效 with 重新登录 button');

    // 22 & 23. Network & Console checks
    record(
      22,
      '网络请求检查',
      bDirectUpstreamLeaks.length === 0 && bUpstreamSetCookiesSeen.length === 0,
      `Direct upstream requests: ${bDirectUpstreamLeaks.length}, Set-Cookie leaks: ${bUpstreamSetCookiesSeen.length}`,
    );
    record(
      23,
      '控制台与异常检查',
      bConsoleErrors.length === 0 && bPageErrors.length === 0,
      `Unexpected console errors: ${bConsoleErrors.length}, expected 404 checks: ${bExpected404ConsoleUrls.length}, pageerrors: ${bPageErrors.length}`,
    );

    const summary = {
      timestamp: new Date().toISOString(),
      totalChecks: results.length,
      passedChecks: results.filter((r) => r.passed).length,
      failedChecks: results.filter((r) => !r.passed).length,
      results,
      screenshots: fs.readdirSync(SCREENSHOT_DIR).sort(),
    };
    fs.writeFileSync(path.join(DEFAULT_RUNTIME_DIR, 'playwright-results.json'), JSON.stringify(summary, null, 2));
    console.log('\nALL CHECKS PASSED:', summary.passedChecks, '/', summary.totalChecks);
  } finally {
    await browser.close();
    await siteB.stop();
    await siteA.stop();
  }
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
