import crypto from 'node:crypto';
import http from 'node:http';
import type net from 'node:net';
import zlib from 'node:zlib';
import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { AccountManager } from './accountManager.js';
import { getMirrorBarScript, getShimScript } from './mirrorBar.js';
import { buildMirrorConfig, normalizeOrigin, type MirrorConfig } from './mirrorConfig.js';
import {
  rewriteCss,
  rewriteHtml,
  rewriteTextOrigin,
  rewriteUrlString,
  type RewriteContext,
} from './rewriter.js';

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function getOrIssueClientId(req: http.IncomingMessage, res?: http.ServerResponse): string {
  const cookies = parseCookies(req.headers.cookie);
  const existing = cookies['b_client_id'];
  if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
    return existing;
  }
  const fresh = `bc_${crypto.randomBytes(12).toString('hex')}`;
  if (res && !res.headersSent) {
    res.setHeader('Set-Cookie', `b_client_id=${fresh}; HttpOnly; Path=/; SameSite=Lax`);
  }
  return fresh;
}

function isBodylessResponse(statusCode?: number, method?: string): boolean {
  return (
    method?.toUpperCase() === 'HEAD' ||
    (statusCode !== undefined &&
      ((statusCode >= 100 && statusCode < 200) || statusCode === 204 || statusCode === 304))
  );
}

function createDecompressor(contentEncoding?: string) {
  switch ((contentEncoding || '').toLowerCase()) {
    case 'gzip':
      return zlib.createGunzip();
    case 'br':
      return zlib.createBrotliDecompress();
    case 'deflate':
      return zlib.createInflate();
    case 'zstd':
      return zlib.createZstdDecompress();
    default:
      return null;
  }
}

type ResolvedTarget =
  | { forbidden: true; reason: string }
  | { forbidden: false; targetOrigin: string; rewrittenPath: string };

function resolveTargetForRequest(
  rawUrl: string,
  primaryOrigin: string,
  allowedUpstreams: string[],
): ResolvedTarget {
  if (!rawUrl.startsWith('/__mirror/ext/')) {
    return { forbidden: false, targetOrigin: primaryOrigin, rewrittenPath: rawUrl };
  }
  const match = rawUrl.match(/^\/__mirror\/ext\/(https?)\/([^/?#]+)((?:\/.*|\?.*)?)$/i);
  if (!match) {
    return { forbidden: true, reason: 'Malformed external mirror path' };
  }
  let candidateOrigin: string;
  try {
    candidateOrigin = normalizeOrigin(`${match[1].toLowerCase()}://${match[2]}`);
  } catch {
    return { forbidden: true, reason: 'Invalid external origin' };
  }
  if (!allowedUpstreams.includes(candidateOrigin)) {
    return { forbidden: true, reason: `Upstream origin not in allowlist: ${candidateOrigin}` };
  }
  const rawRest = match[3] || '/';
  const rewrittenPath = rawRest.startsWith('/') ? rawRest : `/${rawRest}`;
  return { forbidden: false, targetOrigin: candidateOrigin, rewrittenPath };
}

function rewriteMirrorRefererToUpstream(
  referer: string,
  mirrorOrigin: string,
  primaryOrigin: string,
  targetOrigin: string,
): string {
  if (!referer.startsWith(mirrorOrigin)) return referer;
  const pathPart = referer.slice(mirrorOrigin.length) || '/';
  const extMatch = pathPart.match(/^\/__mirror\/ext\/(https?)\/([^/?#]+)((?:\/.*|\?.*)?)$/i);
  if (extMatch) {
    const rest = extMatch[3] || '/';
    return `${extMatch[1].toLowerCase()}://${extMatch[2]}${rest.startsWith('/') ? rest : `/${rest}`}`;
  }
  return `${targetOrigin || primaryOrigin}${pathPart}`;
}

function copySanitizedHeaders(
  proxyRes: http.IncomingMessage,
  res: http.ServerResponse,
  rewriteCtx: RewriteContext,
  stripEncodingHeaders: boolean,
): void {
  if (proxyRes.statusCode) res.statusCode = proxyRes.statusCode;
  if (proxyRes.statusMessage) res.statusMessage = proxyRes.statusMessage;

  const dropHeaders = new Set([
    'set-cookie',
    'content-security-policy',
    'content-security-policy-report-only',
    'x-frame-options',
    'clear-site-data',
    'public-key-pins',
    'strict-transport-security',
    'cross-origin-embedder-policy',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
  ]);
  if (stripEncodingHeaders) {
    dropHeaders.add('content-encoding');
    dropHeaders.add('transfer-encoding');
    dropHeaders.add('trailer');
    dropHeaders.add('content-length');
  }

  for (const [rawKey, rawVal] of Object.entries(proxyRes.headers)) {
    if (rawVal === undefined) continue;
    const key = rawKey.toLowerCase();
    if (dropHeaders.has(key)) continue;

    if (key === 'location') {
      const loc = Array.isArray(rawVal) ? rawVal[0] : rawVal;
      res.setHeader('location', loc ? rewriteUrlString(loc, rewriteCtx) : '');
      continue;
    }

    if (key === 'refresh' && typeof rawVal === 'string') {
      res.setHeader('refresh', rewriteTextOrigin(rawVal, rewriteCtx));
      continue;
    }

    res.setHeader(rawKey, rawVal);
  }

  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Cookie');
}

export function createSiteBServer(overrides?: Partial<MirrorConfig>) {
  const cfg = buildMirrorConfig(overrides);
  const { bindHost: host, siteBPort: port, upstreamOrigin, allowedUpstreams } = cfg;
  if (!allowedUpstreams.includes(upstreamOrigin)) {
    throw new Error(`Upstream origin not in allowlist: ${upstreamOrigin}`);
  }
  const mirrorOrigin = `http://${host}:${port}`;

  const accountManager = new AccountManager({
    upstreamOrigin,
    sessionCheckPath: cfg.sessionCheckPath,
    persistPath: cfg.persistFile,
    keyPath: cfg.keyFile,
    upstreamProxy: cfg.upstreamProxy,
  });

  const app = express();

  app.use((req, res, next) => {
    (req as any).mirrorClientId = getOrIssueClientId(req, res);
    next();
  });

  const jsonParser = express.json();

  app.get('/__mirror/shim.js', (_req, res) => {
    res
      .type('application/javascript; charset=utf-8')
      .send(getShimScript(upstreamOrigin, mirrorOrigin, allowedUpstreams));
  });

  app.get('/__mirror/bar.js', (_req, res) => {
    res.type('application/javascript; charset=utf-8').send(getMirrorBarScript());
  });

  app.get('/__mirror/handoff', async (req, res) => {
    const clientId = (req as any).mirrorClientId as string;
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) {
      res.status(400).send('Missing handoff code');
      return;
    }
    try {
      await accountManager.exchangeHandoffCode(clientId, code);
      res.redirect('/');
    } catch (err) {
      res.status(400).send(`Handoff failed: ${(err as Error).message}`);
    }
  });

  app.get('/__mirror/api/state', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientId = (req as any).mirrorClientId as string;
    const active = accountManager.getAccountForClient(clientId);
    if (active.id !== 'guest') {
      await accountManager.verifyAccountSession(active);
    }
    const activeId = accountManager.getActiveAccountId(clientId);
    res.json({
      upstream: upstreamOrigin,
      mirrorOrigin,
      activeAccountId: activeId,
      activeAccount:
        active.id === 'guest'
          ? null
          : {
              id: active.id,
              label: active.label,
              status: active.status,
              authMode: active.authMode,
              user: active.user,
            },
      accounts: accountManager.listAccountsPublic(),
    });
  });

  app.post('/__mirror/api/switch', jsonParser, async (req, res) => {
    const clientId = (req as any).mirrorClientId as string;
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : 'guest';
    try {
      const selected = accountManager.setActiveAccount(clientId, accountId);
      if (selected.id !== 'guest') {
        await accountManager.verifyAccountSession(selected);
      }
      res.json({ ok: true, activeAccountId: accountManager.getActiveAccountId(clientId) });
    } catch (err) {
      res.status(404).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/__mirror/api/accounts/new-login-slot', jsonParser, (req, res) => {
    const clientId = (req as any).mirrorClientId as string;
    const slot = accountManager.createPendingLoginSlot(clientId);
    res.json({ ok: true, accountId: slot.id });
  });

  app.post('/__mirror/api/accounts/logout', jsonParser, async (req, res) => {
    const clientId = (req as any).mirrorClientId as string;
    const accountId =
      typeof req.body?.accountId === 'string'
        ? req.body.accountId
        : accountManager.getActiveAccountId(clientId);
    if (accountId) {
      await accountManager.logoutAccount(clientId, accountId, cfg.sessionCheckPath ? '/logout' : '');
    }
    res.json({ ok: true });
  });

  app.get('/__mirror/api/debug/account/:id', (req, res) => {
    res.json({
      id: req.params.id,
      cookieNames: accountManager.getAccountCookieNames(req.params.id),
    });
  });

  app.use((req, res, next) => {
    const resolved = resolveTargetForRequest(req.url, upstreamOrigin, allowedUpstreams);
    if (resolved.forbidden) {
      res.status(403).send(resolved.reason);
      return;
    }
    (req as any).mirrorTargetOrigin = resolved.targetOrigin;
    req.url = resolved.rewrittenPath;

    const clientId = (req as any).mirrorClientId as string;
    (req as any).mirrorAccount = accountManager.getAccountForClient(clientId);
    delete req.headers.cookie;
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
    next();
  });

  const proxyMiddleware = createProxyMiddleware({
    target: upstreamOrigin,
    changeOrigin: true,
    // Manual server.on('upgrade') handles WS after extracting clientId & stripping browser cookies
    ws: false,
    selfHandleResponse: true,
    router: (req, _res, options) => {
      const clientId = getOrIssueClientId(req);
      const account =
        (req as any).mirrorAccount || accountManager.getAccountForClient(clientId);
      (req as any).mirrorAccount = account;
      (req as any).mirrorClientId = clientId;
      (options as any).agent = account.agent;
      return (req as any).mirrorTargetOrigin || upstreamOrigin;
    },
    on: {
      proxyReq: (proxyReq, req) => {
        proxyReq.removeHeader('cookie');
        const targetOrigin = (req as any).mirrorTargetOrigin || upstreamOrigin;
        const origHeader = req.headers.origin;
        if (typeof origHeader === 'string' && origHeader.startsWith(mirrorOrigin)) {
          proxyReq.setHeader('origin', targetOrigin);
        }
        const refHeader = req.headers.referer;
        if (typeof refHeader === 'string' && refHeader.startsWith(mirrorOrigin)) {
          proxyReq.setHeader(
            'referer',
            rewriteMirrorRefererToUpstream(refHeader, mirrorOrigin, upstreamOrigin, targetOrigin),
          );
        }
      },
      proxyReqWs: (proxyReq, req) => {
        proxyReq.removeHeader('cookie');
        const targetOrigin = (req as any).mirrorTargetOrigin || upstreamOrigin;
        proxyReq.setHeader('origin', targetOrigin);
      },
      proxyRes: (proxyRes, req, res) => {
        const account = (req as any).mirrorAccount;
        const clientId = (req as any).mirrorClientId as string;
        const targetOrigin = (req as any).mirrorTargetOrigin || upstreamOrigin;
        const contentType = String(proxyRes.headers['content-type'] || '').toLowerCase();
        const contentDisposition = String(proxyRes.headers['content-disposition'] || '').toLowerCase();
        const status = proxyRes.statusCode || 200;
        const isRedirect = status >= 300 && status < 400;
        const isAttachment = contentDisposition.includes('attachment');
        const isSse = contentType.includes('text/event-stream');
        const isHtml = contentType.includes('text/html');
        const isCss = contentType.includes('text/css');
        const isJsOrJson =
          contentType.includes('javascript') || contentType.includes('json');
        const shouldRewriteBody =
          !isBodylessResponse(status, req.method) &&
          !isRedirect &&
          !isAttachment &&
          !isSse &&
          (isHtml || isCss || isJsOrJson);

        const rewriteCtx: RewriteContext = {
          upstreamOrigin,
          currentUpstreamOrigin: targetOrigin,
          mirrorOrigin,
          allowedOrigins: allowedUpstreams,
          injectControlBar:
            !String(req.headers['x-requested-with'] || '')
              .toLowerCase()
              .includes('xmlhttprequest') &&
            String(req.headers['sec-fetch-dest'] || '').toLowerCase() !== 'iframe' &&
            targetOrigin === upstreamOrigin,
        };

        const hadSetCookie = Boolean(proxyRes.headers['set-cookie']);

        if (!shouldRewriteBody) {
          if (isBodylessResponse(status, req.method)) {
            proxyRes.resume();
            copySanitizedHeaders(proxyRes, res, rewriteCtx, false);
            res.end();
            return;
          }

          if (hadSetCookie && account && clientId) {
            const rawChunks: Buffer[] = [];
            proxyRes.on('data', (c) => rawChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
            proxyRes.on('end', async () => {
              try {
                await accountManager.syncAfterProxyAuth(clientId, account);
              } finally {
                copySanitizedHeaders(proxyRes, res, rewriteCtx, false);
                res.end(Buffer.concat(rawChunks));
              }
            });
            proxyRes.on('error', (err) => {
              if (!res.headersSent) res.statusCode = 502;
              res.end(`Proxy response error: ${err.message}`);
            });
            return;
          }

          copySanitizedHeaders(proxyRes, res, rewriteCtx, false);
          if (isSse && typeof (res as any).flushHeaders === 'function') {
            (res as any).flushHeaders();
          }
          proxyRes.on('error', (err) => {
            if (!res.headersSent) {
              res.statusCode = 502;
              res.end(`Proxy response error: ${err.message}`);
            } else {
              res.destroy();
            }
          });
          proxyRes.pipe(res);
          return;
        }

        const chunks: Buffer[] = [];
        const decompressor = createDecompressor(proxyRes.headers['content-encoding']);
        const stream: NodeJS.ReadableStream = decompressor
          ? proxyRes.pipe(decompressor)
          : proxyRes;

        const handleStreamError = (err: Error) => {
          if (!res.headersSent) {
            res.statusCode = 502;
            res.end(`Proxy response decode error: ${err.message}`);
          } else {
            res.destroy();
          }
        };

        if (decompressor) {
          proxyRes.on('error', handleStreamError);
        }
        stream.on('error', handleStreamError);

        stream.on('data', (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });

        stream.on('end', async () => {
          if (hadSetCookie && account && clientId) {
            await accountManager.syncAfterProxyAuth(clientId, account);
          }
          copySanitizedHeaders(proxyRes, res, rewriteCtx, true);
          const raw = Buffer.concat(chunks).toString('utf8');
          let out = raw;
          if (isHtml && raw.trim().length > 0) {
            out = rewriteHtml(raw, rewriteCtx);
          } else if (isCss) {
            out = rewriteCss(raw, rewriteCtx);
          } else if (isJsOrJson) {
            out = rewriteTextOrigin(raw, rewriteCtx);
          }
          const outBuf = Buffer.from(out, 'utf8');
          res.setHeader('Content-Length', String(outBuf.length));
          res.end(outBuf);
        });
      },
      error: (err, _req, res) => {
        if ('headersSent' in res && !res.headersSent) {
          (res as http.ServerResponse).statusCode = 502;
          (res as http.ServerResponse).end(`Upstream proxy error: ${err.message}`);
        }
      },
    },
  });

  app.use(proxyMiddleware);

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (!res.headersSent) {
      res.status(502).send(`Upstream proxy error: ${err.message}`);
    }
  });

  const server = http.createServer(app);
  server.on('upgrade', (req, socket, head) => {
    const resolved = resolveTargetForRequest(req.url || '/', upstreamOrigin, allowedUpstreams);
    if (resolved.forbidden) {
      socket.destroy();
      return;
    }
    (req as any).mirrorTargetOrigin = resolved.targetOrigin;
    req.url = resolved.rewrittenPath;

    const clientId = getOrIssueClientId(req);
    (req as any).mirrorClientId = clientId;
    (req as any).mirrorAccount = accountManager.getAccountForClient(clientId);
    delete req.headers.cookie;
    proxyMiddleware.upgrade(req, socket as net.Socket, head);
  });

  return {
    app,
    server,
    config: cfg,
    accountManager,
    start: () =>
      new Promise<void>((resolve) => {
        server.listen(port, host, resolve);
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        accountManager.destroyAll();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
