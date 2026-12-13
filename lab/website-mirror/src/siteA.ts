import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';

export interface UserProfile {
  username: string;
  displayName: string;
  userId: string;
  role: string;
  department: string;
  quotaLabel: string;
  privateMemo: string;
}

interface CatalogItem {
  id: number;
  title: string;
  category: string;
  summary: string;
  body: string;
  owner: 'public' | 'test001' | 'test002';
}

interface SessionRecord {
  sid: string;
  username: string;
  createdAt: number;
  source: 'login' | 'handoff';
}

interface HandoffCodeRecord {
  code: string;
  username: string;
  targetOrigin: string;
  expiresAt: number;
  used: boolean;
}

const USERS: Record<string, { password: string; profile: UserProfile }> = {
  test001: {
    password: '10001',
    profile: {
      username: 'test001',
      displayName: '张三',
      userId: 'U-10001',
      role: '系统架构师',
      department: '核心平台组',
      quotaLabel: '高级配额 500/月',
      privateMemo: '张三专属备忘：关注 HTTP 反向代理与 CookieJar 隔离实验进度。',
    },
  },
  test002: {
    password: '10002',
    profile: {
      username: 'test002',
      displayName: '李四',
      userId: 'U-10002',
      role: '安全审计师',
      department: '合规风控组',
      quotaLabel: '审计配额 1200/月',
      privateMemo: '李四专属备忘：核查跨端口 Cookie 隔离与一次性凭证重放保护。',
    },
  },
};

const CATALOG: CatalogItem[] = [
  {
    id: 1,
    title: 'RFC 6265 Cookie 状态管理规范解析',
    category: '网络协议',
    summary: '深入解读 Domain、Path、HttpOnly 与 SameSite 的作用域规则。',
    body: 'RFC 6265 定义了浏览器与服务端如何通过 Set-Cookie 与 Cookie 头维护会话状态。需要注意的是，Cookie 作用域按主机与路径划分，而非按端口隔离。',
    owner: 'public',
  },
  {
    id: 2,
    title: 'Node.js 流式反向代理与响应解压实战',
    category: '代理架构',
    summary: '对比流式透传与缓冲改写对 TTFB 与 SSE 的影响。',
    body: '在构建完整网页镜像代理时，图片、下载和 SSE 应当保持流式透传，仅对 HTML 与 CSS 进行解压、解析和 URL 改写。',
    owner: 'public',
  },
  {
    id: 3,
    title: 'HTML5 DOM 与 CSS AST 安全改写实践',
    category: '前端解析',
    summary: '使用 parse5/cheerio 与 css-tree 替代脆弱正则。',
    body: '正则表达式难以安全处理多属性顺序、srcset 列表、内联样式与 CSS @import 规则，采用结构化解析器可以避免误伤脚本和正文文本。',
    owner: 'public',
  },
  {
    id: 4,
    title: 'WebSocket 升级握手与长连接转发',
    category: '实时通信',
    summary: '解析 HTTP Upgrade 101 握手期间的请求头与会话注入。',
    body: 'WebSocket 握手发生在 HTTP GET Upgrade 阶段，服务端代理可以在此阶段校验登录态并注入对应的上游 Cookie。',
    owner: 'public',
  },
  {
    id: 5,
    title: '多上下文浏览器自动化隔离测试指南',
    category: '质量保障',
    summary: '利用 Playwright BrowserContext 隔离 Cookie 与 LocalStorage。',
    body: '每个 BrowserContext 拥有独立的存储分区，可同时模拟互不干扰的客户端会话，避免测试污染。',
    owner: 'public',
  },
  {
    id: 6,
    title: '浏览器同源策略与跨端口 Cookie 陷阱',
    category: '安全研究',
    summary: '为何同 IP 不同端口的 Cookie 会相互可见及如何防御。',
    body: '127.0.0.1:3001 与 127.0.0.1:3002 属于不同 Origin，但浏览器 Cookie 默认跨端口共享，因此反向代理必须主动剥离浏览器 Cookie。',
    owner: 'public',
  },
  {
    id: 101,
    title: '[张三内部资料] 核心网关分片迁移方案 v3',
    category: '架构私有',
    summary: '仅 test001（张三）可见的系统架构部内部方案。',
    body: '文档编号 ARCH-10001：核心网关采用账号维度 CookieJar 路由表，禁止任何客户端直传上游凭证。',
    owner: 'test001',
  },
  {
    id: 102,
    title: '[张三内部资料] 镜像通道压测基准报告',
    category: '架构私有',
    summary: '仅 test001（张三）可见的性能压测记录。',
    body: '文档编号 PERF-10001：千并发长连接下单账号内存开销稳定，无 Cookie 串号。',
    owner: 'test001',
  },
  {
    id: 201,
    title: '[李四审计档案] 第三方授权站点合规清单',
    category: '审计私有',
    summary: '仅 test002（李四）可见的合规风控审查底稿。',
    body: '文档编号 AUDIT-10002：所有外部目标站点必须列入固定白名单，禁止绕过登录、付费或版权控制。',
    owner: 'test002',
  },
  {
    id: 202,
    title: '[李四审计档案] 一次性交接凭证重放检测日志',
    category: '审计私有',
    summary: '仅 test002（李四）可见的安全审计日志。',
    body: '文档编号 SEC-10002：授权 code 有效期 60 秒且服务端消费后即销毁，任何二次兑换均拒绝并返回 410。',
    owner: 'test002',
  },
];

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVQYV2NkYGD4z8DAwMgABYQwMgAA2g4EA5qU1nAAAAAASUVORK5CYII=',
  'base64',
);

const ALLOWED_MIRROR_ORIGINS = new Set(['http://127.0.0.1:3002']);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    result[key] = decodeURIComponent(val);
  }
  return result;
}

export function createSiteAServer(port = 3001, host = '127.0.0.1') {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json());

  const sessions = new Map<string, SessionRecord>();
  const handoffCodes = new Map<string, HandoffCodeRecord>();
  const bookmarks = new Map<string, Set<number>>([
    ['test001', new Set([1, 101])],
    ['test002', new Set([6, 201])],
  ]);
  const activeSseTimers = new Set<NodeJS.Timeout>();

  function getSessionFromCookieHeader(cookieHeader: string | undefined): SessionRecord | null {
    const cookies = parseCookies(cookieHeader);
    const sid = cookies['a_sid'];
    if (!sid) return null;
    return sessions.get(sid) || null;
  }

  function getSession(req: express.Request): SessionRecord | null {
    return getSessionFromCookieHeader(req.headers.cookie);
  }

  function createSession(username: string, source: 'login' | 'handoff'): SessionRecord {
    const sid = `a_${crypto.randomBytes(18).toString('hex')}`;
    const record: SessionRecord = { sid, username, createdAt: Date.now(), source };
    sessions.set(sid, record);
    return record;
  }

  function visibleCatalog(username: string | null): CatalogItem[] {
    return CATALOG.filter((item) => item.owner === 'public' || item.owner === username);
  }

  function layoutHtml(opts: {
    title: string;
    session: SessionRecord | null;
    content: string;
    activeNav?: string;
  }): string {
    const user = opts.session ? USERS[opts.session.username]?.profile : null;
    const originUrl = `http://${host}:${port}`;
    const wsOriginUrl = `ws://${host}:${port}`;
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(opts.title)} - 星云文库（站点 A）</title>
  <link rel="stylesheet" href="/styles/site.css" />
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <a class="brand" href="/">
        <img src="/assets/logo.png" srcset="/assets/logo.png 1x, /assets/logo-2x.png 2x" alt="Logo" width="24" height="24" class="brand-logo" />
        <span>星云文库 Portal A</span>
      </a>
      <nav class="main-nav">
        <a href="/" class="${opts.activeNav === 'home' ? 'active' : ''}">首页</a>
        <a href="/items" class="${opts.activeNav === 'items' ? 'active' : ''}">资料库</a>
        <a href="/profile" class="${opts.activeNav === 'profile' ? 'active' : ''}">个人中心</a>
      </nav>
      <div class="auth-box" data-testid="site-a-auth-box">
        ${
          user
            ? `<span class="user-pill" data-testid="site-a-user" style="background-image: url('${originUrl}/assets/badge-bg.svg')">${escapeHtml(user.displayName)} (${escapeHtml(user.username)})</span>
               <form method="POST" action="/logout" class="inline-form">
                 <button type="submit" class="btn-secondary" data-testid="btn-logout">退出登录</button>
               </form>`
            : `<a href="/login" class="btn-primary" data-testid="link-login">登录</a>`
        }
      </div>
    </div>
  </header>

  <main class="container main-content">
    ${opts.content}
  </main>

  <footer class="site-footer container">
    <div class="footer-row">
      <span>Origin: <code id="site-origin-label">${originUrl}</code></span>
      <span>|</span>
      <span id="js-ping-status" data-origin="${originUrl}">JS 状态：待检测</span>
      <button type="button" id="btn-js-ping" class="btn-link">检测动态 API</button>
      <span>|</span>
      <span id="ws-status" data-ws-origin="${wsOriginUrl}">WS: 未连接</span>
      <button type="button" id="btn-ws-connect" class="btn-link">连接 WS</button>
      <span>|</span>
      <span id="sse-status" data-sse-origin="${originUrl}">SSE: 未订阅</span>
      <button type="button" id="btn-sse-connect" class="btn-link">订阅 SSE</button>
    </div>
  </footer>
  <script src="/scripts/app.js"></script>
</body>
</html>`;
  }

  // CSS with @import + relative url() in imported theme.css
  app.get('/styles/site.css', (_req, res) => {
    res.type('text/css; charset=utf-8').send(`@import "/styles/theme.css";
* { box-sizing: border-box; }
body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: var(--text); }
.container { max-width: 980px; margin: 0 auto; padding: 0 20px; }
.site-header { background: #0f172a; color: #fff; border-bottom: 3px solid var(--accent); }
.header-inner { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; min-height: 58px; gap: 12px; padding: 6px 0; }
.brand { display: flex; align-items: center; gap: 10px; color: #fff; text-decoration: none; font-weight: 700; font-size: 16px; }
.brand-logo { border-radius: 4px; background: #38bdf8; }
.main-nav { display: flex; gap: 10px; flex-wrap: wrap; }
.main-nav a { color: #cbd5e1; text-decoration: none; padding: 6px 10px; border-radius: 6px; font-size: 14px; }
.main-nav a.active, .main-nav a:hover { color: #fff; background: rgba(255,255,255,0.12); }
.auth-box { display: flex; align-items: center; gap: 10px; }
.user-pill { background-color: #1e3a8a; color: #e0f2fe; padding: 4px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; }
.inline-form { display: inline; margin: 0; }
.main-content { padding-top: 24px; padding-bottom: 36px; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 20px; margin-bottom: 18px; box-shadow: 0 1px 3px rgba(15,23,42,0.06); }
.badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; background: #dbeafe; color: #1e40af; }
.badge-private { background: #fef3c7; color: #92400e; }
.btn-primary { background: var(--accent); color: #fff; border: 0; padding: 8px 14px; border-radius: 6px; text-decoration: none; font-size: 14px; cursor: pointer; display: inline-block; }
.btn-secondary { background: #334155; color: #fff; border: 0; padding: 7px 12px; border-radius: 6px; font-size: 13px; cursor: pointer; text-decoration: none; display: inline-block; }
.btn-link { background: none; border: 0; color: var(--accent); cursor: pointer; text-decoration: underline; padding: 0; font-size: 13px; }
.form-row { margin-bottom: 14px; }
.form-row label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 5px; }
.form-row input { width: 100%; max-width: 340px; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; }
.search-bar { display: flex; gap: 8px; margin-bottom: 16px; }
.search-bar input { flex: 1; padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 6px; min-width: 0; }
.item-card { border-bottom: 1px solid var(--border); padding: 14px 0; }
.item-card:last-child { border-bottom: 0; }
.pagination { display: flex; gap: 8px; margin-top: 16px; align-items: center; }
.pagination a, .pagination span.current { padding: 5px 11px; border: 1px solid var(--border); border-radius: 6px; text-decoration: none; color: var(--text); font-size: 13px; }
.pagination span.current { background: var(--accent); color: #fff; border-color: var(--accent); }
.site-footer { padding: 16px 20px 32px; color: var(--muted); font-size: 13px; border-top: 1px solid var(--border); }
.footer-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.error-banner { background: #fee2e2; color: #991b1b; padding: 10px 14px; border-radius: 6px; margin-bottom: 14px; }
`);
  });

  app.get('/styles/theme.css', (_req, res) => {
    res.type('text/css; charset=utf-8').send(`
:root { --bg: #f6f8fb; --card: #ffffff; --text: #162032; --muted: #5b687c; --accent: #1d4ed8; --border: #dbe3ef; }
body { background: var(--bg) url('../assets/bg-pattern.svg') repeat; }
`);
  });

  app.get('/assets/logo.png', (_req, res) => {
    res.type('image/png').send(TINY_PNG);
  });

  app.get('/assets/logo-2x.png', (_req, res) => {
    res.type('image/png').send(TINY_PNG);
  });

  app.get('/favicon.ico', (_req, res) => {
    res.type('image/png').send(TINY_PNG);
  });

  app.get('/assets/bg-pattern.svg', (_req, res) => {
    res
      .type('image/svg+xml')
      .send(
        `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="2" cy="2" r="1" fill="#e2e8f0"/></svg>`,
      );
  });

  app.get('/assets/badge-bg.svg', (_req, res) => {
    res
      .type('image/svg+xml')
      .send(
        `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="24"><rect width="40" height="24" fill="rgba(56,189,248,0.08)"/></svg>`,
      );
  });

  app.get('/scripts/app.js', (_req, res) => {
    res.type('application/javascript; charset=utf-8').send(`
(function () {
  var pingBtn = document.getElementById('btn-js-ping');
  var pingStatus = document.getElementById('js-ping-status');
  if (pingBtn && pingStatus) {
    pingBtn.addEventListener('click', async function () {
      try {
        var origin = pingStatus.getAttribute('data-origin') || '';
        var resp = await fetch(origin + '/api/ping', { credentials: 'include' });
        var data = await resp.json();
        pingStatus.textContent = 'JS 状态：已连通 (' + (data.authenticated ? data.username : 'guest') + ')';
      } catch (err) {
        pingStatus.textContent = 'JS 状态：请求失败';
      }
    });
  }

  var wsBtn = document.getElementById('btn-ws-connect');
  var wsStatus = document.getElementById('ws-status');
  var activeWs = null;
  if (wsBtn && wsStatus) {
    wsBtn.addEventListener('click', function () {
      try {
        if (activeWs) activeWs.close();
        var wsOrigin = wsStatus.getAttribute('data-ws-origin') || '';
        activeWs = new WebSocket(wsOrigin + '/ws/notify');
        activeWs.onopen = function () {
          activeWs.send('hello-from-ui');
        };
        activeWs.onmessage = function (ev) {
          wsStatus.textContent = 'WS: ' + ev.data;
        };
        activeWs.onerror = function () {
          wsStatus.textContent = 'WS: 连接错误';
        };
      } catch (err) {
        wsStatus.textContent = 'WS: 异常';
      }
    });
  }

  var sseBtn = document.getElementById('btn-sse-connect');
  var sseStatus = document.getElementById('sse-status');
  var activeEs = null;
  if (sseBtn && sseStatus) {
    sseBtn.addEventListener('click', function () {
      try {
        if (activeEs) activeEs.close();
        var sseOrigin = sseStatus.getAttribute('data-sse-origin') || '';
        activeEs = new EventSource(sseOrigin + '/api/events');
        activeEs.onmessage = function (ev) {
          var payload = JSON.parse(ev.data);
          sseStatus.textContent = 'SSE: ' + payload.username + ' #' + payload.tick;
          if (payload.tick >= 2) {
            activeEs.close();
          }
        };
        activeEs.onerror = function () {
          sseStatus.textContent = 'SSE: 连接错误';
        };
      } catch (err) {
        sseStatus.textContent = 'SSE: 异常';
      }
    });
  }

  window.addEventListener('beforeunload', function () {
    if (activeWs) activeWs.close();
    if (activeEs) activeEs.close();
  });

  var bookmarkBtn = document.getElementById('btn-toggle-bookmark');
  if (bookmarkBtn) {
    bookmarkBtn.addEventListener('click', async function () {
      var itemId = bookmarkBtn.getAttribute('data-item-id');
      var resp = await fetch('/api/items/' + itemId + '/bookmark', { method: 'POST', credentials: 'include' });
      if (resp.status === 401) {
        window.location.href = '/login';
        return;
      }
      var data = await resp.json();
      bookmarkBtn.textContent = data.bookmarked ? '已收藏（点击取消）' : '加入收藏';
      var countEl = document.getElementById('bookmark-count');
      if (countEl) countEl.textContent = String(data.totalBookmarks);
    });
  }
})();
`);
  });

  app.get('/', (req, res) => {
    const session = getSession(req);
    const user = session ? USERS[session.username]?.profile : null;
    if (!user) {
      res.send(
        layoutHtml({
          title: '未登录首页',
          session: null,
          activeNav: 'home',
          content: `
            <div class="card" data-testid="guest-home">
              <span class="badge">访客模式</span>
              <h1>欢迎访问星云文库（未登录）</h1>
              <p>当前处于未登录状态，仅可浏览公开技术文档。请登录后查看账号专属档案与私有资料。</p>
              <p>
                <a class="btn-primary" href="/login" data-testid="home-login-cta">前往登录</a>
                <a class="btn-secondary" href="/items">浏览公开资料</a>
              </p>
            </div>
          `,
        }),
      );
      return;
    }

    const userBookmarks = bookmarks.get(user.username) || new Set<number>();
    const privateDocs = visibleCatalog(user.username).filter((i) => i.owner === user.username);
    res.send(
      layoutHtml({
        title: '已登录首页',
        session,
        activeNav: 'home',
        content: `
          <div class="card" data-testid="authed-home">
            <span class="badge">${escapeHtml(user.role)} · ${escapeHtml(user.department)}</span>
            <h1>你好，${escapeHtml(user.displayName)}（${escapeHtml(user.username)} / ${escapeHtml(user.userId)}）</h1>
            <p>${escapeHtml(user.privateMemo)}</p>
            <p>当前配额：<strong>${escapeHtml(user.quotaLabel)}</strong> ｜ 已收藏文档：<strong id="bookmark-count">${userBookmarks.size}</strong> 篇</p>
            <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:14px;">
              <a class="btn-primary" href="/items">进入资料库</a>
              <a class="btn-secondary" href="/profile">查看个人中心</a>
              <a class="btn-secondary" href="/api/export" data-testid="link-export">导出账号报告 (.txt)</a>
              <form method="POST" action="/handoff/authorize" class="inline-form">
                <button type="submit" class="btn-secondary" data-testid="btn-handoff-to-b">授权连接到镜像站 B（模式 A）</button>
              </form>
            </div>
          </div>
          <div class="card">
            <h2>你的专属私有资料（仅 ${escapeHtml(user.username)} 可见）</h2>
            ${privateDocs
              .map(
                (d) => `<div class="item-card">
                  <span class="badge badge-private">${escapeHtml(d.category)}</span>
                  <h3><a href="/items/${d.id}">${escapeHtml(d.title)}</a></h3>
                  <p>${escapeHtml(d.summary)}</p>
                </div>`,
              )
              .join('')}
          </div>
        `,
      }),
    );
  });

  app.get('/login', (req, res) => {
    const session = getSession(req);
    const error = typeof req.query.err === 'string' ? req.query.err : '';
    res.send(
      layoutHtml({
        title: '账号登录',
        session,
        content: `
          <div class="card" style="max-width:460px;">
            <h1>登录星云文库</h1>
            ${error ? `<div class="error-banner" data-testid="login-error">${escapeHtml(error)}</div>` : ''}
            <form method="POST" action="/login" data-testid="login-form">
              <div class="form-row">
                <label for="username">测试账号</label>
                <input id="username" name="username" type="text" required placeholder="test001 或 test002" />
              </div>
              <div class="form-row">
                <label for="password">密码</label>
                <input id="password" name="password" type="password" required placeholder="10001 或 10002" />
              </div>
              <button type="submit" class="btn-primary" data-testid="btn-submit-login">登录</button>
            </form>
            <p style="margin-top:14px; font-size:13px; color:#5b687c;">
              测试账号：<code>test001 / 10001</code>（张三）或 <code>test002 / 10002</code>（李四）
            </p>
          </div>
        `,
      }),
    );
  });

  app.post('/login', (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();
    const userRecord = USERS[username];
    if (!userRecord || userRecord.password !== password) {
      res.redirect('/login?err=' + encodeURIComponent('用户名或密码错误'));
      return;
    }
    const session = createSession(username, 'login');
    res.cookie('a_sid', session.sid, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
    });
    res.redirect(`http://${host}:${port}/`);
  });

  app.get('/profile', (req, res) => {
    const session = getSession(req);
    if (!session || !USERS[session.username]) {
      res.redirect('/login');
      return;
    }
    const user = USERS[session.username].profile;
    const userBookmarks = Array.from(bookmarks.get(user.username) || []);
    res.send(
      layoutHtml({
        title: '个人中心',
        session,
        activeNav: 'profile',
        content: `
          <div class="card" data-testid="profile-card">
            <h1>个人中心</h1>
            <ul>
              <li>用户名：<strong>${escapeHtml(user.username)}</strong></li>
              <li>姓名：<strong>${escapeHtml(user.displayName)}</strong></li>
              <li>工号：<strong>${escapeHtml(user.userId)}</strong></li>
              <li>角色：${escapeHtml(user.role)}</li>
              <li>部门：${escapeHtml(user.department)}</li>
              <li>配额：${escapeHtml(user.quotaLabel)}</li>
              <li>会话来源：${escapeHtml(session.source)}</li>
              <li>私有备忘：${escapeHtml(user.privateMemo)}</li>
              <li>收藏文档 ID：${userBookmarks.join(', ') || '无'}</li>
            </ul>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
              <form method="POST" action="/handoff/authorize" class="inline-form">
                <button type="submit" class="btn-primary">一键授权连接到镜像站 B（模式 A）</button>
              </form>
              <a class="btn-secondary" href="/api/export" data-testid="profile-export">导出账号报告</a>
            </div>
          </div>
        `,
      }),
    );
  });

  app.get('/items', (req, res) => {
    const session = getSession(req);
    const username = session?.username || null;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const pageRaw = Number.parseInt(String(req.query.page || '1'), 10);
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
    const pageSize = 3;

    let items = visibleCatalog(username);
    if (q) {
      const lower = q.toLowerCase();
      items = items.filter(
        (i) =>
          i.title.toLowerCase().includes(lower) ||
          i.summary.toLowerCase().includes(lower) ||
          i.category.toLowerCase().includes(lower),
      );
    }

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(page, totalPages);
    const paged = items.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    const pageLinks = Array.from({ length: totalPages }, (_, idx) => {
      const p = idx + 1;
      const href = `/items?page=${p}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
      return p === currentPage
        ? `<span class="current" data-testid="page-current">${p}</span>`
        : `<a href="${href}" data-testid="page-link-${p}">${p}</a>`;
    }).join('');

    res.send(
      layoutHtml({
        title: '资料列表',
        session,
        activeNav: 'items',
        content: `
          <div class="card">
            <h1>资料库（共 ${total} 条，第 ${currentPage}/${totalPages} 页）</h1>
            <form method="GET" action="/items" class="search-bar" data-testid="search-form">
              <input type="text" name="q" value="${escapeHtml(q)}" placeholder="搜索标题、分类或摘要" data-testid="search-input" />
              <button type="submit" class="btn-primary" data-testid="btn-search">搜索</button>
              ${q ? `<a href="/items" class="btn-secondary">清空</a>` : ''}
            </form>
            <div data-testid="items-list">
              ${
                paged.length
                  ? paged
                      .map(
                        (item) => `<div class="item-card" data-item-id="${item.id}">
                          <span class="badge ${item.owner !== 'public' ? 'badge-private' : ''}">${escapeHtml(item.category)}${item.owner !== 'public' ? ' · 私有' : ''}</span>
                          <h3><a href="/items/${item.id}" data-testid="item-link-${item.id}">${escapeHtml(item.title)}</a></h3>
                          <p>${escapeHtml(item.summary)}</p>
                        </div>`,
                      )
                      .join('')
                  : '<p data-testid="empty-items">没有匹配的资料。</p>'
              }
            </div>
            <div class="pagination" data-testid="pagination">${pageLinks}</div>
          </div>
        `,
      }),
    );
  });

  app.get('/items/:id', (req, res) => {
    const session = getSession(req);
    const username = session?.username || null;
    const id = Number.parseInt(req.params.id, 10);
    const item = visibleCatalog(username).find((i) => i.id === id);
    if (!item) {
      res.status(404).send(
        layoutHtml({
          title: '无权访问或不存在',
          session,
          activeNav: 'items',
          content: `<div class="card"><h1>404 - 文档不存在或当前账号无权限查看</h1><a class="btn-secondary" href="/items">返回列表</a></div>`,
        }),
      );
      return;
    }

    const userBookmarks = username ? bookmarks.get(username) || new Set<number>() : new Set<number>();
    const isBookmarked = userBookmarks.has(item.id);

    res.send(
      layoutHtml({
        title: item.title,
        session,
        activeNav: 'items',
        content: `
          <div class="card" data-testid="item-detail">
            <span class="badge ${item.owner !== 'public' ? 'badge-private' : ''}">${escapeHtml(item.category)}</span>
            <h1>${escapeHtml(item.title)}</h1>
            <p>${escapeHtml(item.body)}</p>
            <p>当前收藏总数：<strong id="bookmark-count">${userBookmarks.size}</strong></p>
            <div style="display:flex; gap:10px; margin-top:16px;">
              <button type="button" id="btn-toggle-bookmark" data-item-id="${item.id}" class="btn-primary" data-testid="btn-bookmark">
                ${isBookmarked ? '已收藏（点击取消）' : '加入收藏'}
              </button>
              <a href="/items" class="btn-secondary">返回列表</a>
            </div>
          </div>
        `,
      }),
    );
  });

  app.post('/api/items/:id/bookmark', (req, res) => {
    const session = getSession(req);
    if (!session) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const id = Number.parseInt(req.params.id, 10);
    const item = visibleCatalog(session.username).find((i) => i.id === id);
    if (!item) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    let set = bookmarks.get(session.username);
    if (!set) {
      set = new Set();
      bookmarks.set(session.username, set);
    }
    let bookmarked: boolean;
    if (set.has(id)) {
      set.delete(id);
      bookmarked = false;
    } else {
      set.add(id);
      bookmarked = true;
    }
    res.json({ ok: true, id, bookmarked, totalBookmarks: set.size });
  });

  // Download endpoint (authenticated per-account export)
  app.get('/api/export', (req, res) => {
    const session = getSession(req);
    if (!session || !USERS[session.username]) {
      res.status(401).send('Unauthorized export');
      return;
    }
    const profile = USERS[session.username].profile;
    const content = [
      `Portal A Account Export`,
      `username=${profile.username}`,
      `displayName=${profile.displayName}`,
      `userId=${profile.userId}`,
      `memo=${profile.privateMemo}`,
    ].join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="export-${profile.username}.txt"`);
    res.send(content);
  });

  // SSE streaming endpoint (authenticated per-account live ticks)
  app.get('/api/events', (req, res) => {
    const session = getSession(req);
    const username = session?.username || 'guest';
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    let tick = 1;
    const sendTick = () => {
      res.write(`data: ${JSON.stringify({ username, tick })}\n\n`);
      tick += 1;
    };
    sendTick();
    const timer = setInterval(sendTick, 80);
    activeSseTimers.add(timer);
    req.on('close', () => {
      clearInterval(timer);
      activeSseTimers.delete(timer);
    });
  });

  app.post('/logout', (req, res) => {
    const session = getSession(req);
    if (session) {
      sessions.delete(session.sid);
    }
    res.clearCookie('a_sid', { path: '/' });
    res.redirect('/');
  });

  app.get('/api/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = getSession(req);
    if (!session || !USERS[session.username]) {
      res.json({ authenticated: false, user: null });
      return;
    }
    const profile = USERS[session.username].profile;
    res.json({
      authenticated: true,
      user: {
        ...profile,
        bookmarksCount: (bookmarks.get(profile.username) || new Set()).size,
      },
      source: session.source,
    });
  });

  app.get('/api/ping', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = getSession(req);
    res.json({
      ok: true,
      service: 'site-a',
      authenticated: Boolean(session),
      username: session?.username || null,
    });
  });

  app.post('/handoff/authorize', (req, res) => {
    const session = getSession(req);
    if (!session || !USERS[session.username]) {
      res.redirect('/login');
      return;
    }
    const targetOrigin = 'http://127.0.0.1:3002';
    if (!ALLOWED_MIRROR_ORIGINS.has(targetOrigin)) {
      res.status(403).send('Forbidden mirror origin');
      return;
    }
    const code = crypto.randomBytes(24).toString('hex');
    handoffCodes.set(code, {
      code,
      username: session.username,
      targetOrigin,
      expiresAt: Date.now() + 60_000,
      used: false,
    });
    res.redirect(`${targetOrigin}/__mirror/handoff?code=${encodeURIComponent(code)}`);
  });

  app.post('/api/handoff/exchange', (req, res) => {
    const code = String(req.body?.code || '').trim();
    const record = handoffCodes.get(code);
    if (!record) {
      res.status(404).json({ ok: false, error: 'invalid_code' });
      return;
    }
    if (record.used || Date.now() > record.expiresAt) {
      handoffCodes.delete(code);
      res.status(410).json({ ok: false, error: 'expired_or_used_code' });
      return;
    }
    record.used = true;
    handoffCodes.delete(code);

    const newMirrorSession = createSession(record.username, 'handoff');
    const profile = USERS[record.username].profile;
    res.cookie('a_sid', newMirrorSession.sid, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
    });
    res.json({
      ok: true,
      user: {
        username: profile.username,
        displayName: profile.displayName,
        userId: profile.userId,
        role: profile.role,
      },
    });
  });

  app.post('/api/test/invalidate-session', (req, res) => {
    const session = getSession(req);
    if (session) {
      sessions.delete(session.sid);
      res.json({ ok: true, invalidated: true });
      return;
    }
    res.json({ ok: true, invalidated: false });
  });

  const server = http.createServer(app);

  // WebSocket server at /ws/notify
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/ws/notify')) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const session = getSessionFromCookieHeader(req.headers.cookie);
      const user = session ? USERS[session.username]?.profile : null;
      const greeting = user
        ? `欢迎 ${user.displayName} (${user.username})`
        : '欢迎 访客 (guest)';
      ws.send(greeting);
      ws.on('message', (msg) => {
        ws.send(`${greeting} | echo:${msg.toString()}`);
      });
    });
  });

  return {
    app,
    server,
    start: () =>
      new Promise<void>((resolve) => {
        server.listen(port, host, resolve);
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        for (const t of activeSseTimers) clearInterval(t);
        activeSseTimers.clear();
        for (const client of wss.clients) client.terminate();
        wss.close();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
