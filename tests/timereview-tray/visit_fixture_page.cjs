const fs = require('node:fs');
const { chromium } = require(process.env.TIMEREVIEW_PLAYWRIGHT_MODULE || 'playwright');

async function visit() {
  const target = new URL(fs.readFileSync(0, 'utf8'));
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' ||
      !target.port || target.username || target.password) {
    throw new Error('Expected a private fixture URL');
  }
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      const pageRequest = request.isNavigationRequest() && request.method() === 'GET' &&
        url.pathname === target.pathname && url.search === target.search;
      const beacon = request.method() === 'POST' && /^\/beacon\/[a-f0-9]{32}$/.test(url.pathname);
      return url.origin === target.origin && (pageRequest || beacon) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const beacon = page.waitForResponse(response => response.ok() &&
      response.request().method() === 'POST' && new URL(response.url()).pathname.startsWith('/beacon/'));
    const [navigation] = await Promise.all([page.goto(target.href), beacon]);
    if (!navigation?.ok() || page.url() !== target.href) {
      throw new Error('Fixture did not load the captured URL');
    }
    process.stdout.write(JSON.stringify({ engine: 'chromium', version: browser.version(), headless: true }));
  } finally {
    await browser.close();
  }
}

visit().catch(error => {
  // Browser errors can include the private login callback URL.
  process.stderr.write('Fixture browser navigation or beacon failed (' + error.name + ')\n');
  process.exitCode = 1;
});
