import { execFileSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { Agent as AgentBase, type AgentConnectOpts } from 'agent-base';
import { createCookieAgent, MixedCookieAgent } from 'http-cookie-agent/http';
import type { CookieJar } from 'tough-cookie';

export interface UpstreamProxyConfig {
  proxyUrl: string;
  bypassList: string[];
  source: 'override' | 'env' | 'macos-scutil';
}

const ALWAYS_BYPASS_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0']);

function parseNoProxyList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseScutilProxyOutput(output: string): UpstreamProxyConfig | null {
  const lines = output.split(/\r?\n/);
  const scalars: Record<string, string> = {};
  const exceptions: string[] = [];
  let inExceptions = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (inExceptions) {
      if (line === '}') {
        inExceptions = false;
        continue;
      }
      const itemMatch = line.match(/^\d+\s*:\s*(.+)$/);
      if (itemMatch) {
        exceptions.push(itemMatch[1].trim());
      }
      continue;
    }

    if (/^ExceptionsList\s*:\s*<array>\s*\{/.test(line)) {
      inExceptions = true;
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.+)$/);
    if (kvMatch) {
      scalars[kvMatch[1]] = kvMatch[2].trim();
    }
  }

  const httpsEnabled = scalars['HTTPSEnable'] === '1' && scalars['HTTPSProxy'] && scalars['HTTPSPort'];
  const httpEnabled = scalars['HTTPEnable'] === '1' && scalars['HTTPProxy'] && scalars['HTTPPort'];

  let proxyUrl: string | null = null;
  if (httpsEnabled) {
    proxyUrl = `http://${scalars['HTTPSProxy']}:${scalars['HTTPSPort']}`;
  } else if (httpEnabled) {
    proxyUrl = `http://${scalars['HTTPProxy']}:${scalars['HTTPPort']}`;
  }

  if (!proxyUrl) return null;
  return {
    proxyUrl,
    bypassList: exceptions,
    source: 'macos-scutil',
  };
}

export function resolveUpstreamProxyConfig(
  override?: string | null,
): UpstreamProxyConfig | null {
  if (override === null || override === '') {
    if (override === '') return null;
  }
  if (typeof override === 'string' && override.trim()) {
    return {
      proxyUrl: override.trim(),
      bypassList: parseNoProxyList(process.env.NO_PROXY || process.env.no_proxy),
      source: 'override',
    };
  }

  const envProxy =
    process.env.MIRROR_UPSTREAM_PROXY ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy;

  if (envProxy && envProxy.trim()) {
    return {
      proxyUrl: envProxy.trim(),
      bypassList: parseNoProxyList(process.env.NO_PROXY || process.env.no_proxy),
      source: 'env',
    };
  }

  if (process.platform === 'darwin' && process.env.MIRROR_DISABLE_SYSTEM_PROXY !== '1') {
    try {
      const output = execFileSync('scutil', ['--proxy'], {
        encoding: 'utf8',
        timeout: 2000,
      });
      return parseScutilProxyOutput(output);
    } catch {
      return null;
    }
  }

  return null;
}

function ipToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

function matchesCidr(ip: string, cidr: string): boolean {
  const slashIdx = cidr.indexOf('/');
  if (slashIdx <= 0) return false;
  const baseIp = ipToUint32(cidr.slice(0, slashIdx));
  const targetIp = ipToUint32(ip);
  const prefixLen = Number(cidr.slice(slashIdx + 1));
  if (baseIp === null || targetIp === null || Number.isNaN(prefixLen) || prefixLen < 0 || prefixLen > 32) {
    return false;
  }
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (baseIp & mask) === (targetIp & mask);
}

export function shouldBypassProxy(rawHost: string | undefined, bypassList: string[]): boolean {
  if (!rawHost) return false;
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (ALWAYS_BYPASS_HOSTS.has(host)) return true;

  for (const rawEntry of bypassList) {
    const entry = rawEntry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    if (entry === '<local>' && !host.includes('.')) return true;
    if (entry.includes('/') && net.isIPv4(host) && matchesCidr(host, entry)) return true;
    if (entry.startsWith('*.')) {
      const suffix = entry.slice(1);
      if (host.endsWith(suffix) || host === entry.slice(2)) return true;
      continue;
    }
    if (entry.startsWith('.')) {
      if (host.endsWith(entry) || host === entry.slice(1)) return true;
      continue;
    }
    if (host === entry || host.endsWith('.' + entry)) return true;
  }

  return false;
}

function openConnectTunnel(
  proxyUrlStr: string,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const proxy = new URL(proxyUrlStr);
    const isTlsProxy = proxy.protocol === 'https:';
    const proxyPort = Number(proxy.port) || (isTlsProxy ? 443 : 80);
    const authority = net.isIPv6(targetHost) ? `[${targetHost}]:${targetPort}` : `${targetHost}:${targetPort}`;

    const headers: Record<string, string> = {
      Host: authority,
    };
    if (proxy.username || proxy.password) {
      const cred = Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
      ).toString('base64');
      headers['Proxy-Authorization'] = `Basic ${cred}`;
    }

    const requester = isTlsProxy ? https.request : http.request;
    const connectReq = requester({
      host: proxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: authority,
      headers,
      timeout: timeoutMs,
    });

    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      connectReq.destroy();
      reject(err);
    };

    connectReq.on('timeout', () => fail(new Error(`Upstream proxy CONNECT timeout for ${authority}`)));
    connectReq.on('error', (err) => fail(err));
    connectReq.on('connect', (proxyRes, socket, head) => {
      if (settled) {
        socket.destroy();
        return;
      }
      if (proxyRes.statusCode !== 200) {
        socket.destroy();
        fail(new Error(`Upstream proxy CONNECT failed (${proxyRes.statusCode}) for ${authority}`));
        return;
      }
      settled = true;
      if (head && head.length > 0) {
        socket.unshift(head);
      }
      resolve(socket);
    });

    connectReq.end();
  });
}

class HttpConnectTunnelAgent extends AgentBase {
  private readonly proxyUrl: string;

  constructor(opts: http.AgentOptions & { proxyUrl: string }) {
    super(opts);
    this.proxyUrl = opts.proxyUrl;
  }

  async connect(req: http.ClientRequest, opts: AgentConnectOpts): Promise<net.Socket> {
    const targetHost = opts.host || (typeof req.host === 'string' ? req.host : '');
    const secure = Boolean(opts.secureEndpoint || req.protocol === 'https:');
    const targetPort = Number(opts.port) || (secure ? 443 : 80);

    const rawSocket = await openConnectTunnel(this.proxyUrl, targetHost, targetPort);
    if (!secure) {
      return rawSocket;
    }

    const explicitServername = opts.secureEndpoint ? opts.servername : undefined;
    return new Promise<tls.TLSSocket>((resolve, reject) => {
      const tlsSocket = tls.connect({
        socket: rawSocket,
        servername: net.isIP(targetHost) ? undefined : explicitServername || targetHost,
        ALPNProtocols: ['http/1.1'],
      });
      const onError = (err: Error) => {
        tlsSocket.destroy();
        reject(err);
      };
      tlsSocket.once('error', onError);
      tlsSocket.once('secureConnect', () => {
        tlsSocket.off('error', onError);
        resolve(tlsSocket);
      });
    });
  }
}

const ProxiedCookieConnectAgent = createCookieAgent(HttpConnectTunnelAgent);

export type CookieAwareAgent = InstanceType<typeof MixedCookieAgent>;

class ProxyRoutingMixedCookieAgent extends AgentBase {
  private readonly directAgent: CookieAwareAgent;
  private readonly proxiedAgent: InstanceType<typeof ProxiedCookieConnectAgent>;
  private readonly bypassList: string[];

  constructor(opts: { jar: CookieJar; proxyConfig: UpstreamProxyConfig }) {
    super();
    this.directAgent = new MixedCookieAgent({
      cookies: { jar: opts.jar as any },
      keepAlive: true,
    });
    this.proxiedAgent = new ProxiedCookieConnectAgent({
      cookies: { jar: opts.jar as any },
      proxyUrl: opts.proxyConfig.proxyUrl,
    });
    this.bypassList = opts.proxyConfig.bypassList;
  }

  connect(req: http.ClientRequest, opts: AgentConnectOpts) {
    const targetHost = opts.host || (typeof req.host === 'string' ? req.host : '');
    if (shouldBypassProxy(targetHost, this.bypassList)) {
      return this.directAgent;
    }
    return this.proxiedAgent;
  }

  destroy(): void {
    this.directAgent.destroy();
    this.proxiedAgent.destroy();
    super.destroy();
  }
}

export function createCookieAwareAgent(
  jar: CookieJar,
  proxyConfig: UpstreamProxyConfig | null,
): CookieAwareAgent {
  if (!proxyConfig) {
    return new MixedCookieAgent({
      cookies: { jar: jar as any },
      keepAlive: true,
    });
  }
  return new ProxyRoutingMixedCookieAgent({
    jar,
    proxyConfig,
  }) as unknown as CookieAwareAgent;
}
