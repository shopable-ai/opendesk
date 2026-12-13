import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveUpstreamProxyConfig, type UpstreamProxyConfig } from './upstreamProxy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(PROJECT_ROOT, '../..');
export const DEFAULT_RUNTIME_DIR = path.resolve(REPO_ROOT, '.runtime/tests/website-mirror');

export interface MirrorConfig {
  bindHost: string;
  siteAPort: number;
  siteBPort: number;
  upstreamOrigin: string;
  allowedUpstreams: string[];
  sessionCheckPath: string | null;
  persistFile: string | null;
  keyFile: string | null;
  upstreamProxy: UpstreamProxyConfig | null;
}

export function normalizeOrigin(urlStr: string): string {
  const u = new URL(urlStr);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Unsupported protocol: ${u.protocol}`);
  }
  return u.origin;
}

export function buildMirrorConfig(overrides?: Partial<MirrorConfig>): MirrorConfig {
  const upstreamOrigin = normalizeOrigin(
    overrides?.upstreamOrigin || process.env.MIRROR_UPSTREAM_ORIGIN || 'http://127.0.0.1:3001',
  );
  const envAllowed = (process.env.MIRROR_ALLOWED_UPSTREAMS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(normalizeOrigin);

  const allowedSet = new Set<string>([
    'http://127.0.0.1:3001',
    upstreamOrigin,
    ...(overrides?.allowedUpstreams?.map(normalizeOrigin) || []),
    ...envAllowed,
  ]);

  if (!allowedSet.has(upstreamOrigin)) {
    throw new Error(`Upstream origin ${upstreamOrigin} is not in allowlist`);
  }

  return {
    bindHost: overrides?.bindHost || '127.0.0.1',
    siteAPort: overrides?.siteAPort ?? Number(process.env.SITE_A_PORT || 3001),
    siteBPort: overrides?.siteBPort ?? Number(process.env.SITE_B_PORT || 3002),
    upstreamOrigin,
    allowedUpstreams: Array.from(allowedSet),
    sessionCheckPath:
      overrides?.sessionCheckPath !== undefined
        ? overrides.sessionCheckPath
        : process.env.MIRROR_SESSION_CHECK_PATH !== undefined
          ? process.env.MIRROR_SESSION_CHECK_PATH || null
          : '/api/session',
    persistFile:
      overrides?.persistFile !== undefined
        ? overrides.persistFile
        : path.join(DEFAULT_RUNTIME_DIR, 'accounts.enc.json'),
    keyFile:
      overrides?.keyFile !== undefined
        ? overrides.keyFile
        : path.join(DEFAULT_RUNTIME_DIR, '.mirror.key'),
    upstreamProxy:
      overrides?.upstreamProxy !== undefined
        ? overrides.upstreamProxy
        : resolveUpstreamProxyConfig(),
  };
}
