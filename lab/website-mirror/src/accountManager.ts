import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { CookieJar, type SerializedCookieJar } from 'tough-cookie';
import {
  createCookieAwareAgent,
  type CookieAwareAgent,
  type UpstreamProxyConfig,
} from './upstreamProxy.js';

export type AccountStatus = 'authenticated' | 'anonymous' | 'expired';

export interface AccountUserInfo {
  username: string;
  displayName: string;
  userId: string;
  role: string;
  department?: string;
  bookmarksCount?: number;
}

export type MixedCookieAgentInstance = CookieAwareAgent;

export interface MirrorAccount {
  id: string;
  label: string;
  status: AccountStatus;
  user: AccountUserInfo | null;
  jar: CookieJar;
  agent: MixedCookieAgentInstance;
  createdAt: number;
  lastVerifiedAt: number;
  authMode: 'mode_a_handoff' | 'mode_b_login' | 'guest';
}

interface PersistedState {
  version: 1;
  accounts: Array<{
    id: string;
    label: string;
    status: AccountStatus;
    user: AccountUserInfo | null;
    jar: SerializedCookieJar;
    createdAt: number;
    lastVerifiedAt: number;
    authMode: 'mode_a_handoff' | 'mode_b_login' | 'guest';
  }>;
  clientSelections: Record<string, string | null>;
}

interface EncryptedEnvelope {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
}

export function httpRequestWithAgent(
  urlStr: string,
  opts: {
    method?: string;
    agent: http.Agent;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const requester = u.protocol === 'https:' ? https.request : http.request;
    const req = requester(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method: opts.method || 'GET',
        agent: opts.agent,
        headers: opts.headers,
        timeout: 15000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Request timeout for ${urlStr}`));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

export class AccountManager {
  private accounts = new Map<string, MirrorAccount>();
  private clientSelections = new Map<string, string | null>();
  private guestSlots = new Map<string, MirrorAccount>();
  private guestSlot: MirrorAccount;
  private upstreamOrigin: string;
  private sessionCheckPath: string | null;
  private persistPath: string | null;
  private keyPath: string | null;
  private upstreamProxy: UpstreamProxyConfig | null;

  constructor(opts: {
    upstreamOrigin: string;
    sessionCheckPath?: string | null;
    persistPath?: string | null;
    keyPath?: string | null;
    upstreamProxy?: UpstreamProxyConfig | null;
  }) {
    this.upstreamOrigin = opts.upstreamOrigin;
    this.sessionCheckPath =
      opts.sessionCheckPath !== undefined ? opts.sessionCheckPath : '/api/session';
    this.persistPath = opts.persistPath ?? null;
    this.keyPath = opts.keyPath ?? null;
    this.upstreamProxy = opts.upstreamProxy ?? null;
    this.guestSlot = this.createEmptyAccount('guest', '未登录访客', 'guest');
    if (this.persistPath) {
      this.loadFromDisk();
    }
  }

  private getOrCreateKey(): Buffer | null {
    if (!this.keyPath) return null;
    fs.mkdirSync(path.dirname(this.keyPath), { recursive: true });
    if (fs.existsSync(this.keyPath)) {
      const hex = fs.readFileSync(this.keyPath, 'utf8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length === 32) return buf;
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(this.keyPath, key.toString('hex'), { mode: 0o600 });
    return key;
  }

  private createJar(): CookieJar {
    return new CookieJar(undefined, {
      allowSpecialUseDomain: true,
      allowSecureOnLocal: true,
      rejectPublicSuffixes: true,
    });
  }

  private createAgent(jar: CookieJar): MixedCookieAgentInstance {
    return createCookieAwareAgent(jar, this.upstreamProxy);
  }

  private getOrCreateGuestSlot(clientId: string): MirrorAccount {
    if (!clientId || clientId === 'guest') {
      return this.guestSlot;
    }
    let slot = this.guestSlots.get(clientId);
    if (!slot) {
      slot = this.createEmptyAccount('guest', '未登录访客', 'guest');
      this.guestSlots.set(clientId, slot);
    }
    return slot;
  }

  private createEmptyAccount(
    id: string,
    label: string,
    authMode: MirrorAccount['authMode'],
    jar?: CookieJar,
  ): MirrorAccount {
    const cookieJar = jar || this.createJar();
    return {
      id,
      label,
      status: 'anonymous',
      user: null,
      jar: cookieJar,
      agent: this.createAgent(cookieJar),
      createdAt: Date.now(),
      lastVerifiedAt: Date.now(),
      authMode,
    };
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    try {
      const key = this.getOrCreateKey();
      if (!key) return;
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      const data: PersistedState = {
        version: 1,
        accounts: Array.from(this.accounts.values()).map((acc) => ({
          id: acc.id,
          label: acc.label,
          status: acc.status,
          user: acc.user,
          jar: acc.jar.serializeSync()!,
          createdAt: acc.createdAt,
          lastVerifiedAt: acc.lastVerifiedAt,
          authMode: acc.authMode,
        })),
        clientSelections: Object.fromEntries(this.clientSelections.entries()),
      };
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
      const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      const tag = cipher.getAuthTag();
      const envelope: EncryptedEnvelope = {
        alg: 'aes-256-gcm',
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: encrypted.toString('base64'),
      };
      fs.writeFileSync(this.persistPath, JSON.stringify(envelope, null, 2), { mode: 0o600 });
    } catch {
      // Best-effort persistence for local lab
    }
  }

  private loadFromDisk(): void {
    if (!this.persistPath || !fs.existsSync(this.persistPath)) return;
    try {
      const key = this.getOrCreateKey();
      if (!key) return;
      const envelope = JSON.parse(fs.readFileSync(this.persistPath, 'utf8')) as EncryptedEnvelope;
      if (envelope.alg !== 'aes-256-gcm') return;
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(envelope.iv, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
        decipher.final(),
      ]);
      const raw = JSON.parse(decrypted.toString('utf8')) as PersistedState;
      for (const item of raw.accounts || []) {
        const jar = CookieJar.deserializeSync(item.jar);
        const acc = this.createEmptyAccount(item.id, item.label, item.authMode, jar);
        acc.status = item.status;
        acc.user = item.user;
        acc.createdAt = item.createdAt;
        acc.lastVerifiedAt = item.lastVerifiedAt;
        this.accounts.set(acc.id, acc);
      }
      for (const [cid, accId] of Object.entries(raw.clientSelections || {})) {
        this.clientSelections.set(cid, accId);
      }
    } catch {
      // Ignore corrupt or rotated key state
    }
  }

  getAccountForClient(clientId: string): MirrorAccount {
    const selectedId = this.clientSelections.get(clientId);
    if (selectedId && this.accounts.has(selectedId)) {
      return this.accounts.get(selectedId)!;
    }
    return this.getOrCreateGuestSlot(clientId);
  }

  getActiveAccountId(clientId: string): string | null {
    const selectedId = this.clientSelections.get(clientId);
    if (selectedId && this.accounts.has(selectedId)) {
      return selectedId;
    }
    return null;
  }

  setActiveAccount(clientId: string, accountId: string | null): MirrorAccount {
    if (!accountId || accountId === 'guest') {
      this.clientSelections.set(clientId, null);
      this.saveToDisk();
      return this.getOrCreateGuestSlot(clientId);
    }
    const found = this.accounts.get(accountId);
    if (!found) {
      throw new Error(`Account not found: ${accountId}`);
    }
    this.clientSelections.set(clientId, found.id);
    this.saveToDisk();
    return found;
  }

  createPendingLoginSlot(clientId: string): MirrorAccount {
    const id = `acc_${crypto.randomBytes(6).toString('hex')}`;
    const slot = this.createEmptyAccount(id, '待登录新账号', 'mode_b_login');
    this.accounts.set(id, slot);
    this.clientSelections.set(clientId, id);
    this.saveToDisk();
    return slot;
  }

  async verifyAccountSession(account: MirrorAccount): Promise<MirrorAccount> {
    const cookies = account.jar.getCookiesSync(this.upstreamOrigin);
    if (account.id === 'guest' && cookies.length === 0) {
      return account;
    }

    if (!this.sessionCheckPath) {
      // Generic mode for external targets without custom /api/session probe
      account.lastVerifiedAt = Date.now();
      if (cookies.length > 0) {
        account.status = 'authenticated';
        if (account.label === '待登录新账号' || account.label === '已登录账号') {
          account.label = `会话账号 (${cookies.length} cookies)`;
        }
      } else if (account.status === 'authenticated') {
        account.status = 'expired';
      }
      this.saveToDisk();
      return account;
    }

    try {
      const resp = await httpRequestWithAgent(`${this.upstreamOrigin}${this.sessionCheckPath}`, {
        method: 'GET',
        agent: account.agent,
      });
      if (resp.statusCode === 200) {
        const data = JSON.parse(resp.body) as {
          authenticated?: boolean;
          user?: AccountUserInfo | null;
        };
        account.lastVerifiedAt = Date.now();
        if (data.authenticated && data.user) {
          account.status = 'authenticated';
          account.user = data.user;
          account.label = `${data.user.displayName} (${data.user.username})`;
        } else {
          const remainingCookies = account.jar.getCookiesSync(this.upstreamOrigin);
          if (account.user && remainingCookies.length > 0) {
            account.status = 'expired';
          } else {
            account.status = 'anonymous';
            account.user = null;
            if (account.id !== 'guest') {
              account.label = '未登录账号';
            }
          }
        }
      }
    } catch {
      // Keep last known state if upstream probe temporarily fails
    }
    this.saveToDisk();
    return account;
  }

  async syncAfterProxyAuth(clientId: string, account: MirrorAccount): Promise<MirrorAccount> {
    if (account.id === 'guest') {
      if (!this.sessionCheckPath) {
        // Public sites often issue visitor/tracking cookies; keep them isolated per-client in guest slot
        return account;
      }
      const cookies = account.jar.getCookiesSync(this.upstreamOrigin);
      if (cookies.length === 0) {
        return account;
      }
      await this.verifyAccountSession(account);
      if (account.status !== 'authenticated') {
        return account;
      }
      const id = `acc_${crypto.randomBytes(6).toString('hex')}`;
      const promoted = this.createEmptyAccount(
        id,
        account.label !== '未登录访客' ? account.label : '已登录账号',
        'mode_b_login',
        account.jar,
      );
      promoted.status = account.status;
      promoted.user = account.user;
      promoted.lastVerifiedAt = account.lastVerifiedAt;
      if (clientId && clientId !== 'guest') {
        this.guestSlots.set(clientId, this.createEmptyAccount('guest', '未登录访客', 'guest'));
      } else {
        this.guestSlot = this.createEmptyAccount('guest', '未登录访客', 'guest');
      }
      this.accounts.set(id, promoted);
      this.clientSelections.set(clientId, id);
      this.saveToDisk();
      return promoted;
    }
    return this.verifyAccountSession(account);
  }

  async exchangeHandoffCode(clientId: string, code: string): Promise<MirrorAccount> {
    const id = `acc_${crypto.randomBytes(6).toString('hex')}`;
    const account = this.createEmptyAccount(id, '授权导入中', 'mode_a_handoff');
    const body = JSON.stringify({ code });
    const resp = await httpRequestWithAgent(`${this.upstreamOrigin}/api/handoff/exchange`, {
      method: 'POST',
      agent: account.agent,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(body)),
      },
      body,
    });
    if (resp.statusCode !== 200) {
      account.agent.destroy();
      throw new Error(`Handoff exchange failed (${resp.statusCode}): ${resp.body}`);
    }
    const parsed = JSON.parse(resp.body) as { ok?: boolean; user?: AccountUserInfo };
    if (!parsed.ok || !parsed.user) {
      account.agent.destroy();
      throw new Error('Invalid handoff exchange response');
    }
    for (const [existingId, existing] of this.accounts.entries()) {
      if (existing.user?.username === parsed.user.username) {
        existing.agent.destroy();
        this.accounts.delete(existingId);
      }
    }
    account.user = parsed.user;
    account.status = 'authenticated';
    account.label = `${parsed.user.displayName} (${parsed.user.username})`;
    account.lastVerifiedAt = Date.now();
    this.accounts.set(id, account);
    this.clientSelections.set(clientId, id);
    this.saveToDisk();
    return account;
  }

  async logoutAccount(clientId: string, accountId: string, logoutPath = '/logout'): Promise<void> {
    const account = this.accounts.get(accountId);
    if (!account) return;
    if (logoutPath) {
      try {
        await httpRequestWithAgent(`${this.upstreamOrigin}${logoutPath}`, {
          method: 'POST',
          agent: account.agent,
        });
      } catch {
        // Ignore upstream errors during cleanup
      }
    }
    account.jar.removeAllCookiesSync();
    account.agent.destroy();
    this.accounts.delete(accountId);
    if (this.clientSelections.get(clientId) === accountId) {
      this.clientSelections.set(clientId, null);
    }
    this.saveToDisk();
  }

  listAccountsPublic() {
    return Array.from(this.accounts.values()).map((acc) => ({
      id: acc.id,
      label: acc.label,
      status: acc.status,
      authMode: acc.authMode,
      user: acc.user,
      cookieCount: acc.jar.getCookiesSync(this.upstreamOrigin).length,
      lastVerifiedAt: acc.lastVerifiedAt,
    }));
  }

  getAccountCookieNames(accountId: string): string[] {
    const acc = accountId === 'guest' ? this.guestSlot : this.accounts.get(accountId);
    if (!acc) return [];
    return acc.jar.getCookiesSync(this.upstreamOrigin).map((c) => c.key);
  }

  getAccountCookieValue(accountId: string, key: string): string | null {
    const acc = accountId === 'guest' ? this.guestSlot : this.accounts.get(accountId);
    if (!acc) return null;
    return acc.jar.getCookiesSync(this.upstreamOrigin).find((c) => c.key === key)?.value ?? null;
  }

  getGuestCookieNames(clientId: string): string[] {
    const acc = this.getOrCreateGuestSlot(clientId);
    return acc.jar.getCookiesSync(this.upstreamOrigin).map((c) => c.key);
  }

  getGuestCookieValue(clientId: string, key: string, targetOrigin?: string): string | null {
    const acc = this.getOrCreateGuestSlot(clientId);
    return acc.jar.getCookiesSync(targetOrigin || this.upstreamOrigin).find((c) => c.key === key)?.value ?? null;
  }

  destroyAll(): void {
    this.guestSlot.agent.destroy();
    for (const guest of this.guestSlots.values()) {
      guest.agent.destroy();
    }
    for (const acc of this.accounts.values()) {
      acc.agent.destroy();
    }
  }
}
