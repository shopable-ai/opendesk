import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { DEFAULT_RUNTIME_DIR, buildMirrorConfig } from '../src/mirrorConfig.js';
import { rewriteHtml, rewriteCss } from '../src/rewriter.js';
import { createSiteBServer } from '../src/siteB.js';
import { resolveUpstreamProxyConfig, shouldBypassProxy } from '../src/upstreamProxy.js';

const CHROME_PATH =
  '/Users/shopme/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';

const REAL_RUNTIME_DIR = path.join(DEFAULT_RUNTIME_DIR, 'real-site');
const SCREENSHOT_DIR = path.join(REAL_RUNTIME_DIR, 'screenshots');

interface CheckEntry {
  id: string;
  target: string;
  name: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  details: string;
  metrics?: Record<string, unknown>;
}

interface NetworkAuditEntry {
  target: string;
  totalRequests: number;
  mirrorRequests: number;
  directTargetRequests: string[];
  thirdPartyRequests: string[];
  thirdPartySetCookies: Array<{ url: string; header: string }>;
  thirdPartyConsoleErrors: string[];
  upstreamFavicon404s: string[];
  upstreamSetCookieLeaks: Array<{ url: string; header: string }>;
  consoleErrors: string[];
  pageErrors: string[];
}

function createAudit(target: string): NetworkAuditEntry {
  return {
    target,
    totalRequests: 0,
    mirrorRequests: 0,
    directTargetRequests: [],
    thirdPartyRequests: [],
    thirdPartySetCookies: [],
    thirdPartyConsoleErrors: [],
    upstreamFavicon404s: [],
    upstreamSetCookieLeaks: [],
    consoleErrors: [],
    pageErrors: [],
  };
}

function assertCleanAudit(audit: NetworkAuditEntry) {
  assert.equal(
    audit.directTargetRequests.length,
    0,
    `Direct requests to ${audit.target} detected: ${JSON.stringify(audit.directTargetRequests)}`,
  );
  assert.equal(
    audit.upstreamSetCookieLeaks.length,
    0,
    `Upstream Set-Cookie leaks on ${audit.target}: ${JSON.stringify(audit.upstreamSetCookieLeaks)}`,
  );
  assert.equal(
    audit.pageErrors.length,
    0,
    `Page errors on ${audit.target}: ${JSON.stringify(audit.pageErrors)}`,
  );
  assert.equal(
    audit.consoleErrors.length,
    0,
    `Unexpected console errors on ${audit.target}: ${JSON.stringify(audit.consoleErrors)}`,
  );
}

function attachAuditors(page: Page, targetHosts: string[], audit: NetworkAuditEntry) {
  const isTargetHost = (hostname: string) =>
    targetHosts.some((h) => hostname === h || hostname.endsWith('.' + h));

  page.on('request', (req) => {
    const urlStr = req.url();
    if (urlStr.startsWith('data:') || urlStr.startsWith('blob:') || urlStr.startsWith('about:')) {
      return;
    }
    audit.totalRequests += 1;
    let parsed: URL;
    try {
      parsed = new URL(urlStr);
    } catch {
      return;
    }
    if (parsed.origin === 'http://127.0.0.1:3002') {
      audit.mirrorRequests += 1;
      return;
    }
    if (isTargetHost(parsed.hostname)) {
      audit.directTargetRequests.push(`${req.method()} ${urlStr}`);
      return;
    }
    audit.thirdPartyRequests.push(`${req.method()} ${urlStr}`);
  });

  page.on('response', async (resp) => {
    try {
      const respUrl = resp.url();
      if (resp.status() === 404 && respUrl.endsWith('/favicon.ico')) {
        audit.upstreamFavicon404s.push(respUrl);
      }
      const headers = await resp.allHeaders();
      const setCookie = headers['set-cookie'];
      if (setCookie) {
        let parsed: URL | null = null;
        try {
          parsed = new URL(respUrl);
        } catch {
          parsed = null;
        }
        if (parsed && parsed.origin === 'http://127.0.0.1:3002') {
          if (!setCookie.startsWith('b_client_id=')) {
            audit.upstreamSetCookieLeaks.push({ url: respUrl, header: setCookie });
          }
        } else if (parsed && isTargetHost(parsed.hostname)) {
          audit.upstreamSetCookieLeaks.push({ url: respUrl, header: setCookie });
        } else {
          audit.thirdPartySetCookies.push({ url: respUrl, header: setCookie });
        }
      }
    } catch {
      // Response may be aborted on navigation
    }
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      const locUrl = msg.location()?.url || '';
      if (locUrl.endsWith('/favicon.ico') && text.includes('404')) {
        return;
      }
      if (locUrl) {
        try {
          const parsedLoc = new URL(locUrl);
          if (parsedLoc.origin !== 'http://127.0.0.1:3002' && !isTargetHost(parsedLoc.hostname)) {
            audit.thirdPartyConsoleErrors.push(`${text} (${locUrl})`);
            return;
          }
        } catch {
          // Non-URL location falls through to consoleErrors
        }
      }
      audit.consoleErrors.push(`${text} (${locUrl})`);
    }
  });

  page.on('pageerror', (err) => {
    audit.pageErrors.push(err.message);
  });
}

async function waitForMirrorBar(page: Page) {
  await page.waitForFunction(
    () => {
      const h = document.getElementById('__mirror-bar-host');
      return Boolean(h?.shadowRoot?.querySelector('[data-testid="mirror-control-bar"]'));
    },
    { timeout: 15000 },
  );
  await page.waitForTimeout(150);
}

async function inspectBarAndLayout(page: Page, headerSelectors: string[]) {
  return page.evaluate((selectors) => {
    const barHost = document.getElementById('__mirror-bar-host');
    const barRect = barHost?.getBoundingClientRect();
    const shadowBar = barHost?.shadowRoot?.querySelector('[data-testid="mirror-control-bar"]');
    const controls = Array.from(shadowBar?.querySelectorAll('select, button, a.btn') || []).map(
      (el) => {
        const r = el.getBoundingClientRect();
        return {
          text: el.textContent?.trim() || '',
          left: Math.round(r.left),
          top: Math.round(r.top),
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      },
    );

    let matchedHeaderSelector: string | null = null;
    let headerRect: { top: number; bottom: number; height: number } | null = null;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        matchedHeaderSelector = sel;
        headerRect = {
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          height: Math.round(r.height),
        };
        break;
      }
    }

    const visibleImages = Array.from(document.querySelectorAll('img'))
      .filter((img) => {
        const st = getComputedStyle(img);
        const r = img.getBoundingClientRect();
        const isVisible =
          st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        if (!isVisible) return false;
        const isLazyBelowFold =
          img.getAttribute('loading') === 'lazy' && r.top >= window.innerHeight;
        return !isLazyBelowFold;
      })
      .map((img) => ({
        src: img.currentSrc || img.getAttribute('src') || '',
        srcset: img.getAttribute('srcset') || '',
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
      }));

    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      barRect: barRect
        ? {
            top: Math.round(barRect.top),
            bottom: Math.round(barRect.bottom),
            height: Math.round(barRect.height),
          }
        : null,
      matchedHeaderSelector,
      headerRect,
      styleSheetCount: document.styleSheets.length,
      bodyFont: getComputedStyle(document.body).fontFamily,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      controls,
      visibleImages,
      mirrorStatusText:
        barHost?.shadowRoot?.querySelector('[data-testid="mirror-status-badge"]')?.textContent?.trim() || '',
    };
  }, headerSelectors);
}

async function assertMirrorUiConditions(
  page: Page,
  headerSelectors: string[],
  viewportWidth: number,
) {
  const layout = await inspectBarAndLayout(page, headerSelectors);
  assert.ok(layout.barRect && layout.barRect.top === 0, `Bar top should be 0, got ${JSON.stringify(layout.barRect)}`);
  if (layout.headerRect) {
    assert.ok(
      layout.barRect.bottom <= layout.headerRect.top + 1,
      `Mirror bar bottom (${layout.barRect.bottom}) overlapped header (${layout.matchedHeaderSelector} top=${layout.headerRect.top})`,
    );
  }
  assert.ok(
    layout.scrollWidth <= layout.innerWidth,
    `Horizontal overflow at ${viewportWidth}px: scrollWidth=${layout.scrollWidth} > innerWidth=${layout.innerWidth}`,
  );
  assert.ok(layout.controls.length >= 4, 'Expected mirror bar controls');
  for (const ctrl of layout.controls) {
    assert.ok(
      ctrl.w > 0 && ctrl.h > 0 && ctrl.left >= 0 && ctrl.right <= viewportWidth,
      `Control out of viewport at ${viewportWidth}px: ${JSON.stringify(ctrl)}`,
    );
  }
  return layout;
}

async function verifyCookiesOnlyMirrorClientId(ctx: BrowserContext, page: Page) {
  const cookies = await ctx.cookies('http://127.0.0.1:3002');
  const cookieNames = cookies.map((c) => c.name);
  const docCookie = await page.evaluate(() => document.cookie);
  assert.ok(
    cookies.some((c) => c.name === 'b_client_id' && c.httpOnly),
    `Expected HttpOnly b_client_id cookie, got: ${JSON.stringify(cookies)}`,
  );
  assert.equal(
    cookies.length,
    1,
    `Expected ONLY b_client_id in browser jar, got: ${JSON.stringify(cookieNames)}`,
  );
  assert.equal(docCookie, '', `Expected empty document.cookie (HttpOnly only), got: ${docCookie}`);
  return cookieNames;
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  for (const oldFile of fs.readdirSync(SCREENSHOT_DIR)) {
    if (oldFile.endsWith('.png')) {
      fs.unlinkSync(path.join(SCREENSHOT_DIR, oldFile));
    }
  }
  const results: CheckEntry[] = [];
  const audits: NetworkAuditEntry[] = [];

  const record = (entry: CheckEntry) => {
    results.push(entry);
    console.log(`[${entry.status}] ${entry.id} (${entry.target}) ${entry.name}: ${entry.details}`);
    if (entry.status === 'FAIL') {
      throw new Error(`Real-site check ${entry.id} (${entry.name}) failed: ${entry.details}`);
    }
  };

  // 0. Static verification of rewriter edge cases (<base>, srcset, @import, //..., allowlist boundary)
  {
    const ctx = {
      upstreamOrigin: 'https://docs.example.com',
      mirrorOrigin: 'http://127.0.0.1:3002',
      allowedOrigins: ['https://docs.example.com', 'https://cdn.example.com'],
    };
    const sampleHtml = `<!DOCTYPE html><html><head>
      <base href="https://docs.example.com/v2/">
      <meta http-equiv="Content-Security-Policy" content="default-src 'self'">
      <script src="https://cdn.example.com/app.js" integrity="sha384-abc" crossorigin="anonymous"></script>
    </head><body>
      <img src="//cdn.example.com/hero.png" srcset="//cdn.example.com/hero.png 1x, https://cdn.example.com/hero@2x.png 2x">
      <a href="https://docs.example.com.evil.com/phish">External</a>
    </body></html>`;
    const rewrittenHtml = rewriteHtml(sampleHtml, ctx);
    assert.ok(rewrittenHtml.includes('base href="http://127.0.0.1:3002/v2/"'), 'base[href] rewritten');
    assert.ok(!rewrittenHtml.includes('Content-Security-Policy'), 'CSP meta removed');
    assert.ok(!rewrittenHtml.includes('integrity='), 'integrity removed');
    assert.ok(
      rewrittenHtml.includes('http://127.0.0.1:3002/__mirror/ext/https/cdn.example.com/hero@2x.png 2x'),
      'CDN srcset rewritten',
    );
    assert.ok(
      rewrittenHtml.includes('href="https://docs.example.com.evil.com/phish"'),
      'Non-allowlisted lookalike domain must NOT be rewritten to mirror',
    );

    const cssOut = rewriteCss(
      `@import url("https://cdn.example.com/base.css"); .a { background: url(//cdn.example.com/bg.woff2); }`,
      ctx,
    );
    assert.ok(cssOut.includes('http://127.0.0.1:3002/__mirror/ext/https/cdn.example.com/base.css'));
    assert.ok(cssOut.includes('http://127.0.0.1:3002/__mirror/ext/https/cdn.example.com/bg.woff2'));
    record({
      id: 'R0',
      target: 'rewriter-edge-cases',
      name: '静态改写边界验证（<base>/CDN srcset/@import/CSP/白名单防绕过）',
      status: 'PASS',
      details: 'Verified <base>, //cdn, srcset, @import, CSP/SRI removal, and suffix-spoof guard',
    });
  }

  // 1. System proxy environment check
  const detectedProxy = resolveUpstreamProxyConfig();
  assert.ok(
    detectedProxy && detectedProxy.proxyUrl.includes('127.0.0.1:7897'),
    `Expected macOS scutil proxy 127.0.0.1:7897, got ${JSON.stringify(detectedProxy)}`,
  );
  assert.equal(shouldBypassProxy('127.0.0.1', detectedProxy.bypassList), true);
  assert.equal(shouldBypassProxy('en.wikipedia.org', detectedProxy.bypassList), false);
  record({
    id: 'R1',
    target: 'system-proxy',
    name: 'macOS 系统代理探测与回环安全旁路',
    status: 'PASS',
    details: `Detected ${detectedProxy.source} -> ${detectedProxy.proxyUrl}; 127.0.0.1 bypassed`,
    metrics: { detectedProxy },
  });

  const browser: Browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });

  const persistFile = path.join(REAL_RUNTIME_DIR, 'real-accounts.enc.json');
  const keyFile = path.join(REAL_RUNTIME_DIR, '.real-mirror.key');

  const resetPersist = () => {
    if (fs.existsSync(persistFile)) fs.unlinkSync(persistFile);
    if (fs.existsSync(keyFile)) fs.unlinkSync(keyFile);
  };

  try {
    // =========================================================================
    // Target 1: https://example.com (Simple Static HTTPS Baseline)
    // =========================================================================
    {
      resetPersist();
      const cfg = buildMirrorConfig({
        siteBPort: 3002,
        upstreamOrigin: 'https://example.com',
        allowedUpstreams: ['https://example.com'],
        sessionCheckPath: null,
        persistFile,
        keyFile,
      });
      const siteB = createSiteBServer(cfg);
      await siteB.start();
      const audit = createAudit('https://example.com');
      audits.push(audit);
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      try {
        const page = await ctx.newPage();
        attachAuditors(page, ['example.com'], audit);

        const resp = await page.goto('http://127.0.0.1:3002/', { waitUntil: 'load' });
        assert.equal(resp?.status(), 200);
        await waitForMirrorBar(page);
        const pageTitle = await page.title();
        const bodyText = await page.locator('body').innerText();
        assert.ok(pageTitle.includes('Example Domain'));
        assert.ok(bodyText.includes('documentation examples') || bodyText.includes('文档示例'));

        const desktop = await assertMirrorUiConditions(page, ['svg', 'p'], 1280);
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-example-com-desktop.png') });

        await page.setViewportSize({ width: 768, height: 900 });
        await page.waitForTimeout(150);
        const narrow = await assertMirrorUiConditions(page, ['svg', 'p'], 768);
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-example-com-768.png') });

        const cookieNames = await verifyCookiesOnlyMirrorClientId(ctx, page);
        assertCleanAudit(audit);

        record({
          id: 'R2',
          target: 'https://example.com',
          name: 'HTTPS 静态页面镜像、控制栏非遮挡与响应式验证',
          status: 'PASS',
          details: `200 OK, barBottom=${desktop.barRect?.bottom} <= h1Top=${desktop.headerRect?.top}, narrowWidth=${narrow.scrollWidth}/${narrow.innerWidth}, cookies=${JSON.stringify(cookieNames)}`,
          metrics: { desktop, narrow },
        });
      } finally {
        await ctx.close();
        await siteB.stop();
      }
    }

    // =========================================================================
    // Target 2: https://httpbin.org (Redirects, Visitor Cookie Isolation, shim.js)
    // =========================================================================
    {
      resetPersist();
      const cfg = buildMirrorConfig({
        siteBPort: 3002,
        upstreamOrigin: 'https://httpbin.org',
        allowedUpstreams: ['https://httpbin.org'],
        sessionCheckPath: null,
        persistFile,
        keyFile,
      });
      const siteB = createSiteBServer(cfg);
      await siteB.start();
      const audit = createAudit('https://httpbin.org');
      audits.push(audit);

      const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      try {
        const page1 = await ctx1.newPage();
        const page2 = await ctx2.newPage();
        attachAuditors(page1, ['httpbin.org'], audit);
        attachAuditors(page2, ['httpbin.org'], audit);

        // 2a. 302 Location rewrite (/redirect-to?url=https://httpbin.org/html -> http://127.0.0.1:3002/html)
        await page1.goto(
          'http://127.0.0.1:3002/redirect-to?url=' + encodeURIComponent('https://httpbin.org/html'),
          { waitUntil: 'load' },
        );
        assert.equal(page1.url(), 'http://127.0.0.1:3002/html');
        await waitForMirrorBar(page1);
        const bodyHtml = await page1.locator('h1').innerText();
        assert.ok(bodyHtml.includes('Herman Melville'));
        const htmlLayout = await assertMirrorUiConditions(page1, ['h1'], 1280);
        await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '03-httpbin-html.png') });

        // 2b. Relative redirect chain
        await page1.goto('http://127.0.0.1:3002/relative-redirect/2', { waitUntil: 'load' });
        assert.equal(page1.url(), 'http://127.0.0.1:3002/get');

        // 2c. Dynamic JS requests via shim.js (fetch, XHR, history.pushState)
        await page1.goto('http://127.0.0.1:3002/html', { waitUntil: 'load' });
        const shimCheck = await page1.evaluate(async () => {
          const fetchRes = await fetch('https://httpbin.org/get?via=shim_fetch');
          const fetchJson = await fetchRes.json();

          const xhrData = await new Promise<{ status: number; url: string }>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('GET', '//httpbin.org/get?via=shim_xhr');
            xhr.onload = () => resolve({ status: xhr.status, url: JSON.parse(xhr.responseText).url });
            xhr.onerror = () => reject(new Error('XHR failed'));
            xhr.send();
          });

          history.pushState({ test: 1 }, '', 'https://httpbin.org/pushed-by-shim');
          return {
            fetchStatus: fetchRes.status,
            fetchArgs: fetchJson.args,
            xhrStatus: xhrData.status,
            xhrUrl: xhrData.url,
            pushedLocation: window.location.href,
          };
        });
        assert.equal(shimCheck.fetchStatus, 200);
        assert.equal(shimCheck.fetchArgs?.via, 'shim_fetch');
        assert.equal(shimCheck.xhrStatus, 200);
        assert.equal(shimCheck.pushedLocation, 'http://127.0.0.1:3002/pushed-by-shim');

        // 2d. Visitor Cookie isolation between two independent guest browsers
        await page1.goto('http://127.0.0.1:3002/cookies/set/visitor_tag/alpha_guest', {
          waitUntil: 'load',
        });
        await page2.goto('http://127.0.0.1:3002/cookies/set/visitor_tag/beta_guest', {
          waitUntil: 'load',
        });

        const p1CookiesView = JSON.parse(await page1.locator('body').innerText()) as {
          cookies: Record<string, string>;
        };
        const p2CookiesView = JSON.parse(await page2.locator('body').innerText()) as {
          cookies: Record<string, string>;
        };
        assert.equal(p1CookiesView.cookies.visitor_tag, 'alpha_guest');
        assert.equal(p2CookiesView.cookies.visitor_tag, 'beta_guest');

        // Reload page1 to verify ctx2 did not overwrite ctx1's server CookieJar
        await page1.goto('http://127.0.0.1:3002/cookies', { waitUntil: 'load' });
        const p1ReloadCookies = JSON.parse(await page1.locator('body').innerText()) as {
          cookies: Record<string, string>;
        };
        assert.equal(p1ReloadCookies.cookies.visitor_tag, 'alpha_guest');

        await page1.goto('http://127.0.0.1:3002/html', { waitUntil: 'load' });
        await waitForMirrorBar(page1);
        const stateResp = await (await page1.request.get('http://127.0.0.1:3002/__mirror/api/state')).json();
        assert.equal(stateResp.activeAccountId, null, 'Visitor cookies must NOT create fake logged-in account');
        assert.equal((stateResp.accounts || []).length, 0);

        await verifyCookiesOnlyMirrorClientId(ctx1, page1);
        await verifyCookiesOnlyMirrorClientId(ctx2, page2);

        assertCleanAudit(audit);

        record({
          id: 'R3',
          target: 'https://httpbin.org',
          name: '302 Location 改写、shim.js 动态请求拦截与多访客 CookieJar 隔离',
          status: 'PASS',
          details: `Redirects stayed on 127.0.0.1:3002, shim fetch/XHR/pushState passed, visitor jars isolated (alpha vs beta), 0 direct requests & 0 Set-Cookie leaks`,
          metrics: { shimCheck, htmlLayout },
        });
      } finally {
        await ctx1.close();
        await ctx2.close();
        await siteB.stop();
      }
    }

    // =========================================================================
    // Target 3: https://www.w3.org/blog/ -> /TR/ (Complex Real Site: CSS/Webfonts, srcset, Nav, Set-Cookie Isolation)
    // =========================================================================
    {
      resetPersist();
      const cfg = buildMirrorConfig({
        siteBPort: 3002,
        upstreamOrigin: 'https://www.w3.org',
        allowedUpstreams: ['https://www.w3.org'],
        sessionCheckPath: null,
        persistFile,
        keyFile,
      });
      const siteB = createSiteBServer(cfg);
      await siteB.start();
      const audit = createAudit('https://www.w3.org/blog/');
      audits.push(audit);
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      try {
        const page = await ctx.newPage();
        attachAuditors(page, ['www.w3.org', 'w3.org'], audit);

        const resp = await page.goto('http://127.0.0.1:3002/blog/', {
          waitUntil: 'load',
          timeout: 30000,
        });
        assert.equal(resp?.status(), 200);
        await waitForMirrorBar(page);

        const desktop = await assertMirrorUiConditions(
          page,
          ['header.global-header', 'nav#global-nav'],
          1280,
        );
        assert.ok(desktop.styleSheetCount >= 1, `Expected loaded stylesheets, got ${desktop.styleSheetCount}`);
        assert.ok(desktop.visibleImages.length >= 3, `Expected visible images, got ${desktop.visibleImages.length}`);
        const brokenVisibleImgs = desktop.visibleImages.filter((im) => !im.complete || im.naturalWidth <= 0);
        assert.equal(
          brokenVisibleImgs.length,
          0,
          `Broken visible images on W3C: ${JSON.stringify(brokenVisibleImgs)}`,
        );

        const srcsetCheck = await page.evaluate(() => {
          const els = Array.from(document.querySelectorAll('img[srcset], source[srcset]'));
          return els.map((el) => el.getAttribute('srcset') || '');
        });
        assert.ok(srcsetCheck.length >= 1, 'Expected srcset elements on W3C blog');
        assert.ok(
          srcsetCheck.every((s) => !s.includes('https://www.w3.org')),
          `Unrewritten origin in srcset: ${JSON.stringify(srcsetCheck)}`,
        );
        assert.equal(desktop.mirrorStatusText, '未登录（访客）');
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-w3c-desktop-1280.png') });

        // Narrow responsive check (768x900)
        await page.setViewportSize({ width: 768, height: 900 });
        await page.waitForTimeout(200);
        const narrow = await assertMirrorUiConditions(
          page,
          ['header.global-header', 'nav#global-nav'],
          768,
        );
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-w3c-responsive-768.png') });
        await page.setViewportSize({ width: 1280, height: 860 });
        await page.waitForTimeout(150);

        // Site navigation to /TR/ stays inside http://127.0.0.1:3002
        await page.goto('http://127.0.0.1:3002/TR/', { waitUntil: 'load', timeout: 30000 });
        assert.ok(
          page.url().startsWith('http://127.0.0.1:3002/TR/'),
          `Navigation leaked outside mirror: ${page.url()}`,
        );
        await waitForMirrorBar(page);
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-w3c-tr-nav.png') });

        const cookieNames = await verifyCookiesOnlyMirrorClientId(ctx, page);
        const bClientId = (await ctx.cookies('http://127.0.0.1:3002'))[0].value;
        const guestUpstreamCookies = siteB.accountManager.getGuestCookieNames(bClientId);

        assertCleanAudit(audit);
        assert.equal(
          audit.thirdPartyRequests.length,
          0,
          `Unexpected third-party requests on W3C blog/TR: ${JSON.stringify(audit.thirdPartyRequests)}`,
        );

        record({
          id: 'R4',
          target: 'https://www.w3.org/blog/',
          name: 'W3C 官网（CSS/字体/srcset改写/非遮挡导航/站内跳转/768响应式/Cookie隔离）',
          status: 'PASS',
          details: `Loaded ${desktop.visibleImages.length} visible imgs (0 broken), ${srcsetCheck.length} srcsets rewritten, navigated to ${page.url()}, cookies=${JSON.stringify(cookieNames)}, guestJar=${JSON.stringify(guestUpstreamCookies)}, 0 direct & 0 third-party requests`,
          metrics: {
            desktopBarBottom: desktop.barRect?.bottom,
            desktopHeaderTop: desktop.headerRect?.top,
            desktopScrollWidth: desktop.scrollWidth,
            narrowScrollWidth: narrow.scrollWidth,
            visibleImageCount: desktop.visibleImages.length,
            srcsetCount: srcsetCheck.length,
            guestUpstreamCookies,
          },
        });
      } finally {
        await ctx.close();
        await siteB.stop();
      }
    }

    // =========================================================================
    // Target 4: https://docs.python.org/3/ (CSS @import, Search Form, Relative Links)
    // =========================================================================
    {
      resetPersist();
      const cfg = buildMirrorConfig({
        siteBPort: 3002,
        upstreamOrigin: 'https://docs.python.org',
        allowedUpstreams: ['https://docs.python.org', 'https://analytics.python.org'],
        sessionCheckPath: null,
        persistFile,
        keyFile,
      });
      const siteB = createSiteBServer(cfg);
      await siteB.start();
      const audit = createAudit('https://docs.python.org/3/');
      audits.push(audit);
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      try {
        const page = await ctx.newPage();
        attachAuditors(page, ['docs.python.org', 'analytics.python.org'], audit);

        const resp = await page.goto('http://127.0.0.1:3002/3/', {
          waitUntil: 'load',
          timeout: 30000,
        });
        assert.equal(resp?.status(), 200);
        await waitForMirrorBar(page);

        const desktop = await assertMirrorUiConditions(
          page,
          ['nav.nav-content', 'div.related'],
          1280,
        );
        const brokenImgs = desktop.visibleImages.filter((im) => !im.complete || im.naturalWidth <= 0);
        assert.equal(brokenImgs.length, 0, `Broken images on Python Docs: ${JSON.stringify(brokenImgs)}`);
        assert.ok(desktop.visibleImages.length >= 1, 'Expected Python logo visible');

        // Verify CSS @import basic.css loaded through mirror
        const cssImportCheck = await page.evaluate(async () => {
          const r1 = await fetch('/3/_static/classic.css');
          const t1 = await r1.text();
          const r2 = await fetch('/3/_static/basic.css');
          return {
            classicStatus: r1.status,
            hasImportBasic: t1.includes('@import'),
            basicStatus: r2.status,
          };
        });
        assert.equal(cssImportCheck.classicStatus, 200);
        assert.equal(cssImportCheck.basicStatus, 200);
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-python-docs-desktop.png') });

        // Narrow 768x900
        await page.setViewportSize({ width: 768, height: 900 });
        await page.waitForTimeout(200);
        const narrow = await assertMirrorUiConditions(
          page,
          ['nav.nav-content', 'div.related'],
          768,
        );
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-python-docs-768.png') });
        await page.setViewportSize({ width: 1280, height: 860 });

        // Search form navigation stays on 127.0.0.1:3002
        const searchBox = page.locator('form.inline-search input[name="q"]:visible, form.search input[name="q"]:visible').first();
        await searchBox.fill('asyncio');
        await Promise.all([
          page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }),
          searchBox.press('Enter'),
        ]);
        assert.ok(page.url().startsWith('http://127.0.0.1:3002/3/search.html?q=asyncio'));
        await waitForMirrorBar(page);

        await verifyCookiesOnlyMirrorClientId(ctx, page);
        assertCleanAudit(audit);

        record({
          id: 'R5',
          target: 'https://docs.python.org/3/',
          name: 'Python 官方文档（CSS @import/相对资源/搜索表单/桌面与768响应式）',
          status: 'PASS',
          details: `classic.css @import basic.css OK, ${desktop.visibleImages.length} visible imgs OK, search navigated to ${page.url()}, 0 direct requests`,
          metrics: { cssImportCheck, desktop, narrow },
        });
      } finally {
        await ctx.close();
        await siteB.stop();
      }
    }

    // =========================================================================
    // Target 5 (Compliance Stop Check): Reference Targets with Anti-Bot/CAPTCHA
    // Strictly single read-only observation with JS disabled in Playwright so NO
    // challenge script is executed or waited out; immediately stop & record [受阻].
    // =========================================================================
    for (const refTarget of [
      {
        id: 'R6',
        origin: 'https://z-library.sk',
        path: '/',
        screenshot: '09-blocked-z-library-sk.png',
        label: 'z-library.sk 公开页合规阻断探测',
      },
      {
        id: 'R7',
        origin: 'https://zlib.pro',
        path: '/line.php?id=21944',
        screenshot: '10-blocked-zlib-pro.png',
        label: 'zlib.pro 公开页合规阻断探测',
      },
      {
        id: 'R8',
        origin: 'https://en.wikipedia.org',
        path: '/wiki/Main_Page',
        screenshot: '11-blocked-wikipedia.png',
        label: 'en.wikipedia.org 代理出口 IP 限流阻断探测',
      },
    ]) {
      resetPersist();
      const cfg = buildMirrorConfig({
        siteBPort: 3002,
        upstreamOrigin: refTarget.origin,
        allowedUpstreams: [refTarget.origin],
        sessionCheckPath: null,
        persistFile,
        keyFile,
      });
      const siteB = createSiteBServer(cfg);
      await siteB.start();
      // Disable JS execution on challenge pages so no challenge/PoW is ever executed or waited out
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 860 },
        javaScriptEnabled: false,
      });
      try {
        const page = await ctx.newPage();
        const statusTrail: number[] = [];
        page.on('response', (r) => {
          if (r.url().startsWith('http://127.0.0.1:3002/')) {
            statusTrail.push(r.status());
          }
        });
        const resp = await page.goto(`http://127.0.0.1:3002${refTarget.path}`, {
          waitUntil: 'domcontentloaded',
          timeout: 15000,
        });
        const finalStatus = resp?.status() || 0;
        const title = await page.title();
        const bodyPreview = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 140);
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, refTarget.screenshot) });

        const isBlocked =
          finalStatus === 403 ||
          finalStatus === 517 ||
          finalStatus === 429 ||
          title.includes('Access Denied') ||
          title.includes('Just a moment') ||
          title.includes('Wikimedia Error');
        assert.ok(isBlocked, `Expected anti-bot/rate-limit block status, got ${finalStatus} (${title})`);

        record({
          id: refTarget.id,
          target: `${refTarget.origin}${refTarget.path}`,
          name: refTarget.label,
          status: 'BLOCKED',
          details: `Encountered anti-bot/verification/rate-limit block (statusTrail=${JSON.stringify(statusTrail)}, final=${finalStatus}, title="${title}", preview="${bodyPreview}"). Stopped immediately without bypass.`,
          metrics: { statusTrail, finalStatus, title, screenshot: refTarget.screenshot },
        });
      } finally {
        await ctx.close();
        await siteB.stop();
      }
    }

    const summary = {
      timestamp: new Date().toISOString(),
      detectedProxy,
      totalChecks: results.length,
      passedChecks: results.filter((r) => r.status === 'PASS').length,
      blockedChecks: results.filter((r) => r.status === 'BLOCKED').length,
      failedChecks: results.filter((r) => r.status === 'FAIL').length,
      results,
      networkAudits: audits,
      screenshots: fs.readdirSync(SCREENSHOT_DIR).sort(),
    };
    fs.writeFileSync(
      path.join(REAL_RUNTIME_DIR, 'real-site-results.json'),
      JSON.stringify(summary, null, 2),
    );
    fs.writeFileSync(
      path.join(REAL_RUNTIME_DIR, 'network-audit.json'),
      JSON.stringify(audits, null, 2),
    );

    console.log(
      `\nREAL-SITE VERIFICATION COMPLETE: ${summary.passedChecks} PASS, ${summary.blockedChecks} BLOCKED ([受阻]), ${summary.failedChecks} FAIL`,
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('REAL-SITE E2E FAILED:', err);
  process.exit(1);
});
