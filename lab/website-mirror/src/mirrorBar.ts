import { buildMirrorBaseForOrigin } from './rewriter.js';

interface ShimMapping {
  httpOrigins: string[];
  wsOrigins: string[];
  hosts: string[];
  mirrorBase: string;
  wsMirrorBase: string;
}

function buildShimMappings(
  upstreamOrigin: string,
  mirrorOrigin: string,
  allowedUpstreams?: string[],
): ShimMapping[] {
  const seen = new Set<string>();
  const origins: string[] = [];
  for (const raw of [upstreamOrigin, ...(allowedUpstreams || [])]) {
    if (!raw) continue;
    try {
      const normalized = new URL(raw).origin;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        origins.push(normalized);
      }
    } catch {
      // Ignore invalid origins
    }
  }

  return origins
    .sort((a, b) => b.length - a.length)
    .map((origin) => {
      const u = new URL(origin);
      const mirrorBase = buildMirrorBaseForOrigin(origin, upstreamOrigin, mirrorOrigin);
      const httpOrigins = [origin];
      const wsOrigins = [origin.replace(/^http/, 'ws')];
      if (origin.startsWith('https://')) {
        httpOrigins.push(`http://${u.host}`);
        wsOrigins.push(`ws://${u.host}`);
      }
      return {
        httpOrigins,
        wsOrigins,
        hosts: [`//${u.host}`],
        mirrorBase,
        wsMirrorBase: mirrorBase.replace(/^http/, 'ws'),
      };
    });
}

export function getShimScript(
  upstreamOrigin: string,
  mirrorOrigin: string,
  allowedUpstreams?: string[],
): string {
  const mappings = buildShimMappings(upstreamOrigin, mirrorOrigin, allowedUpstreams);
  return `(function () {
  var MAPPINGS = ${JSON.stringify(mappings)};

  function hasBoundary(rest) {
    return rest === '' || rest.charAt(0) === '/' || rest.charAt(0) === '?' || rest.charAt(0) === '#';
  }

  function matchList(str, prefixes, targetBase) {
    for (var i = 0; i < prefixes.length; i++) {
      var p = prefixes[i];
      if (str.indexOf(p) === 0) {
        var rest = str.slice(p.length);
        if (hasBoundary(rest)) {
          return targetBase + rest;
        }
      }
    }
    return null;
  }

  function toUrlString(input) {
    if (typeof input === 'string') return input;
    if (typeof URL !== 'undefined' && input instanceof URL) return input.href;
    return null;
  }

  function rewriteRuntimeUrl(input) {
    var str = toUrlString(input);
    if (str === null) return input;
    for (var i = 0; i < MAPPINGS.length; i++) {
      var m = MAPPINGS[i];
      var hit =
        matchList(str, m.httpOrigins, m.mirrorBase) ||
        matchList(str, m.wsOrigins, m.wsMirrorBase) ||
        matchList(str, m.hosts, m.mirrorBase);
      if (hit !== null) return hit;
    }
    return input;
  }

  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);
    window.fetch = function (resource, init) {
      if (typeof resource === 'string' || (typeof URL !== 'undefined' && resource instanceof URL)) {
        resource = rewriteRuntimeUrl(resource);
      } else if (resource && typeof Request !== 'undefined' && resource instanceof Request) {
        var nextUrl = rewriteRuntimeUrl(resource.url);
        if (nextUrl !== resource.url) {
          resource = new Request(nextUrl, resource);
        }
      }
      return origFetch(resource, init);
    };
  }

  if (typeof XMLHttpRequest !== 'undefined') {
    var origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      if (typeof url === 'string' || (typeof URL !== 'undefined' && url instanceof URL)) {
        args[1] = rewriteRuntimeUrl(url);
      }
      return origOpen.apply(this, args);
    };
  }

  if (typeof window.WebSocket === 'function') {
    var OrigWebSocket = window.WebSocket;
    window.WebSocket = function (url, protocols) {
      var target = rewriteRuntimeUrl(url);
      return protocols !== undefined ? new OrigWebSocket(target, protocols) : new OrigWebSocket(target);
    };
    window.WebSocket.prototype = OrigWebSocket.prototype;
  }

  if (typeof window.EventSource === 'function') {
    var OrigEventSource = window.EventSource;
    window.EventSource = function (url, dict) {
      return new OrigEventSource(rewriteRuntimeUrl(url), dict);
    };
    window.EventSource.prototype = OrigEventSource.prototype;
  }

  if (typeof history !== 'undefined') {
    ['pushState', 'replaceState'].forEach(function (fn) {
      var orig = history[fn];
      if (typeof orig === 'function') {
        history[fn] = function (state, title, url) {
          if (typeof url === 'string' || (typeof URL !== 'undefined' && url instanceof URL)) {
            url = rewriteRuntimeUrl(url);
          }
          return orig.call(this, state, title, url);
        };
      }
    });
  }

  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    var origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      return origBeacon(rewriteRuntimeUrl(url), data);
    };
  }
})();`;
}

export function getMirrorBarScript(): string {
  return `(function () {
  var host = document.getElementById('__mirror-bar-host');
  if (!host) return;

  function applyHostLayout() {
    var bodyStyle = document.body ? window.getComputedStyle(document.body) : null;
    var bodyRect = document.body ? document.body.getBoundingClientRect() : null;
    host.style.display = 'block';
    host.style.zIndex = '2147483647';
    host.style.width = '100%';
    host.style.boxSizing = 'border-box';
    host.style.textAlign = 'left';

    var bodyConstrained =
      bodyStyle &&
      bodyRect &&
      (bodyRect.width < window.innerWidth - 4 ||
        parseFloat(bodyStyle.paddingTop) > 0 ||
        (bodyStyle.display.indexOf('flex') !== -1 && bodyStyle.flexDirection.indexOf('row') === 0));

    if (bodyConstrained) {
      host.style.position = 'fixed';
      host.style.top = '0';
      host.style.left = '0';
      host.style.marginTop = '0';
      var barH = Math.ceil(host.getBoundingClientRect().height);
      if (barH > 0) {
        var topMostContent = Infinity;
        var children = document.body.children;
        for (var c = 0; c < children.length; c++) {
          var child = children[c];
          if (child === host || child.tagName === 'SCRIPT' || child.tagName === 'STYLE') continue;
          var cr = child.getBoundingClientRect();
          if (cr.width > 0 && cr.height > 0 && cr.top < topMostContent) {
            topMostContent = cr.top;
          }
        }
        if (topMostContent < barH) {
          document.documentElement.style.paddingTop = barH + 'px';
        }
      }
    } else {
      if (document.body && document.body.firstElementChild !== host) {
        document.body.prepend(host);
      }
      host.style.position = 'sticky';
      host.style.top = '0';
      host.style.left = '0';
      if (bodyStyle && bodyStyle.display.indexOf('flex') !== -1) {
        host.style.flex = '0 0 auto';
      }
      if (bodyStyle && bodyStyle.display.indexOf('grid') !== -1) {
        host.style.gridColumn = '1 / -1';
      }
      if (bodyStyle && parseFloat(bodyStyle.marginTop) > 0) {
        host.style.marginTop = '-' + bodyStyle.marginTop;
      }
    }
  }

  function adjustFixedHeaders() {
    applyHostLayout();
    var barRect = host.getBoundingClientRect();
    if (!barRect || barRect.height <= 0) return;

    var candidates = document.querySelectorAll(
      'header, nav, [role="banner"], .mw-header, .vector-sticky-pinned-container, body > div, body > header, body > nav'
    );
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el === host || host.contains(el)) continue;
      var st = window.getComputedStyle(el);
      if (st.position !== 'fixed') continue;
      var r = el.getBoundingClientRect();
      if (r.height <= 0 || r.height > window.innerHeight * 0.6) continue;
      var hasOrig = el.hasAttribute('data-mirror-orig-top');
      if (hasOrig || (r.top < barRect.bottom - 1 && r.bottom > barRect.top)) {
        if (!hasOrig) {
          var parsedTop = parseFloat(st.top);
          el.setAttribute('data-mirror-orig-top', isNaN(parsedTop) ? '0' : String(parsedTop));
        }
        var baseTop = parseFloat(el.getAttribute('data-mirror-orig-top') || '0');
        el.style.top = (baseTop + Math.ceil(barRect.height)) + 'px';
      }
    }
  }

  applyHostLayout();
  var shadow = host.attachShadow({ mode: 'open' });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function postJson(url, payload) {
    var res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload || {})
    });
    return res.json();
  }

  async function render() {
    var state;
    try {
      var resp = await fetch('/__mirror/api/state', { credentials: 'include', cache: 'no-store' });
      state = await resp.json();
    } catch (e) {
      shadow.innerHTML = '<div style="background:#7f1d1d;color:#fff;padding:8px 14px;font:13px sans-serif;">镜像控制栏加载失败</div>';
      adjustFixedHeaders();
      return;
    }

    var active = state.activeAccount;
    var statusText = '未登录（访客）';
    var statusClass = 'anon';
    var isExpired = false;
    if (active) {
      if (active.status === 'authenticated') {
        statusText = '已登录 · ' + active.label;
        statusClass = 'ok';
      } else if (active.status === 'expired') {
        statusText = '会话已失效 · ' + active.label;
        statusClass = 'expired';
        isExpired = true;
      } else {
        statusText = '待登录 · ' + active.label;
        statusClass = 'anon';
      }
    }

    var optionsHtml = '<option value="guest"' + (!state.activeAccountId ? ' selected' : '') + '>未登录访客模式</option>';
    (state.accounts || []).forEach(function (acc) {
      var selected = acc.id === state.activeAccountId ? ' selected' : '';
      var tag = acc.status === 'authenticated' ? '✓ ' : (acc.status === 'expired' ? '! 已失效 ' : '… ');
      optionsHtml += '<option value="' + escapeHtml(acc.id) + '"' + selected + '>' + escapeHtml(tag + acc.label) + '</option>';
    });

    shadow.innerHTML =
      '<style>' +
      '*, *::before, *::after { box-sizing:border-box; }' +
      '.bar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 12px; background:#0b1324; color:#e2e8f0; padding:8px 14px; border-bottom:2px solid #38bdf8; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; font-size:13px; box-shadow:0 2px 8px rgba(0,0,0,0.25); width:100%; max-width:100%; }' +
      '.left, .right { display:flex; align-items:center; gap:8px; flex-wrap:wrap; max-width:100%; min-width:0; }' +
      '.brand { font-weight:700; color:#38bdf8; white-space:nowrap; }' +
      '.upstream-tag { color:#94a3b8; font-size:12px; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }' +
      '.pill { padding:3px 9px; border-radius:999px; font-weight:600; font-size:12px; white-space:nowrap; max-width:100%; overflow:hidden; text-overflow:ellipsis; }' +
      '.pill.ok { background:#065f46; color:#d1fae5; }' +
      '.pill.expired { background:#991b1b; color:#fee2e2; }' +
      '.pill.anon { background:#334155; color:#cbd5e1; }' +
      'select, button, a.btn { font-size:12px; line-height:1.3; padding:5px 10px; border-radius:6px; border:1px solid #475569; background:#1e293b; color:#f8fafc; cursor:pointer; text-decoration:none; white-space:nowrap; max-width:100%; }' +
      'button.primary { background:#0284c7; border-color:#0284c7; }' +
      'button.warn { background:#b45309; border-color:#d97706; }' +
      'button.danger { background:#991b1b; border-color:#991b1b; }' +
      '</style>' +
      '<div class="bar" data-testid="mirror-control-bar">' +
      '  <div class="left">' +
      '    <span class="brand">镜像站 B 控制台</span>' +
      '    <span class="pill ' + statusClass + '" id="mirror-status-badge" data-testid="mirror-status-badge">' + escapeHtml(statusText) + '</span>' +
      '    <span class="upstream-tag">上游: ' + escapeHtml(state.upstream) + '</span>' +
      (isExpired ? '<button type="button" class="warn" id="mirror-reauth-btn" data-testid="mirror-reauth-btn">重新登录</button>' : '') +
      '  </div>' +
      '  <div class="right">' +
      '    <label for="mirror-account-select" style="color:#cbd5e1;">切换账号:</label>' +
      '    <select id="mirror-account-select" data-testid="mirror-account-select">' + optionsHtml + '</select>' +
      '    <button type="button" class="primary" id="mirror-add-mode-b" data-testid="mirror-add-mode-b">+ B内登录 (模式B)</button>' +
      '    <a class="btn" href="' + escapeHtml(state.upstream) + '" target="_blank" rel="noopener" data-testid="mirror-open-a-link">前往 A 授权 (模式A)</a>' +
      '    <a class="btn" href="/" data-testid="mirror-home-link">返回首页</a>' +
      (state.activeAccountId ? '<button type="button" class="danger" id="mirror-remove-account" data-testid="mirror-remove-account">移除当前账号</button>' : '') +
      '  </div>' +
      '</div>';

    var sel = shadow.getElementById('mirror-account-select');
    if (sel) {
      sel.addEventListener('change', async function () {
        await postJson('/__mirror/api/switch', { accountId: sel.value });
        window.location.reload();
      });
    }

    var addBtn = shadow.getElementById('mirror-add-mode-b');
    if (addBtn) {
      addBtn.addEventListener('click', async function () {
        await postJson('/__mirror/api/accounts/new-login-slot', {});
        window.location.href = '/login';
      });
    }

    var reauthBtn = shadow.getElementById('mirror-reauth-btn');
    if (reauthBtn) {
      reauthBtn.addEventListener('click', function () {
        window.location.href = '/login';
      });
    }

    var rmBtn = shadow.getElementById('mirror-remove-account');
    if (rmBtn) {
      rmBtn.addEventListener('click', async function () {
        await postJson('/__mirror/api/accounts/logout', { accountId: state.activeAccountId });
        window.location.href = '/';
      });
    }

    requestAnimationFrame(adjustFixedHeaders);
    window.addEventListener('resize', adjustFixedHeaders);
  }

  render();
})();`;
}
