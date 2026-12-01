// Presentation data only. The manager should render notice fields as text.
(function(root) {
  'use strict';

  const sourceEnv = 'OPENDESK_PROMPT_MANAGER_CONFIG_URL';
  const schema = 1;
  const defaults = Object.freeze({version: 0, source: null, status: 'bundled', notice: null});
  const maxBytes = 8192;
  const cacheMaxBytes = maxBytes * 2 + 512; // Includes the JSON-escaped response and metadata.
  const timeout = 1500;

  function portOf(source) {
    if (typeof source !== 'string') return null;
    const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/presentation\.json$/.exec(source);
    return match && match[0] === source && Number(match[1]) <= 65535 ? match[1] : null;
  }

  function hasFields(value, fields) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === fields.length &&
      fields.every(key => Object.prototype.hasOwnProperty.call(value, key));
  }

  function readDocument(body) {
    const value = JSON.parse(body);
    if (!hasFields(value, ['schema', 'version', 'notice']) || value.schema !== schema ||
        !Number.isSafeInteger(value.version) || value.version < 1) throw new Error('invalid presentation');

    const notice = value.notice;
    if (notice !== null && (!hasFields(notice, ['title', 'text']) ||
        typeof notice.title !== 'string' || typeof notice.text !== 'string')) {
      throw new Error('invalid notice');
    }

    // JSON.parse accepts duplicate members. Count key separators outside strings
    // after parsing so duplicate versions or notice fields cannot be ambiguous.
    const tokens = /"(?:[^"\\]|\\[\s\S])*"|:/g;
    let keys = 0;
    for (let match; (match = tokens.exec(body));) if (match[0] === ':') keys++;
    if (keys !== (notice === null ? 3 : 5)) throw new Error('duplicate presentation keys');

    return {body, version: value.version, notice: notice === null ? null : Object.freeze(notice)};
  }

  // request is supplied by trusted host code. It must issue a direct, anonymous
  // GET, enforce timeout (ms) and maxBytes while reading, and forbid cross-origin
  // redirects. It returns {status, data: ArrayBuffer}. Native http.download with
  // its default redirect policy can follow up to five same-origin redirects.
  // Do not pass http.request: it can follow cross-origin redirects and has a
  // fixed 10 MiB limit.
  // cachePath is a basename; each source port and schema gets its own file.
  function create({source: configured = root.Execution?.env?.[sourceEnv], cachePath,
    request, file = root.File, dirname = root.path?.dirname} = {}) {
    const port = portOf(configured);
    const source = port === null ? null : configured;
    const cache = source && typeof cachePath === 'string' && cachePath.length > 0
      ? cachePath + '.schema' + schema + '-' + port + '.json' : null;
    let active = null;
    let state = configured === undefined || configured === '' ? defaults
      : Object.freeze({...defaults, source, status: source ? 'bundled' : 'invalid-source'});
    let initialized, inFlight;

    function report(status) {
      state = Object.freeze({version: active?.version ?? defaults.version, source, status,
        notice: active?.notice ?? null});
      return state;
    }

    function decodeCache(record) {
      if (!hasFields(record, ['schema', 'source', 'version', 'body']) || record.schema !== schema ||
          record.source !== source || typeof record.body !== 'string' ||
          record.body.length > maxBytes || new TextEncoder().encode(record.body).byteLength > maxBytes) {
        throw new Error('invalid presentation cache');
      }
      const entry = readDocument(record.body);
      if (record.version !== entry.version) throw new Error('invalid cached version');
      return entry;
    }

    async function readCache() {
      let record;
      try { record = await file.readJSON(cache, {maxBytes: cacheMaxBytes}); }
      catch (error) {
        if (error.code === 'FILE_NOT_FOUND') return {};
        if (['FILE_TOO_LARGE', 'INVALID_ENCODING', 'JSON_PARSE_FAILED', 'JSON_DEPTH_EXCEEDED'].includes(error.code)) {
          return {invalid: true};
        }
        throw error;
      }
      try { return {entry: decodeCache(record)}; }
      catch (_) { return {invalid: true}; }
    }

    function start() {
      if (!initialized) initialized = (async () => {
        if (!source) return state;
        if (!cache) return report('cache-error');
        try {
          const saved = await readCache();
          if (saved.invalid) return report('cache-error');
          if (saved.entry) {
            active = saved.entry;
            return report('cached');
          }
          return state;
        } catch (_) { return report('cache-error'); }
      })();
      return initialized.then(() => state);
    }

    async function persist(candidate) {
      // Another process may have advanced the cache since start(). Atomic
      // replacement alone cannot protect a read/compare/write sequence.
      const saved = (await readCache()).entry;
      if (saved && active && saved.version === active.version && saved.body !== active.body) {
        return report('cache-error');
      }
      if (saved && (!active || saved.version > active.version)) active = saved;
      if (active && candidate.version < active.version) return report('downgrade');
      const sameVersion = active && candidate.version === active.version;
      if (sameVersion && candidate.body !== active.body) return report('version-conflict');
      if (saved && saved.body === candidate.body) return report('unchanged');

      await file.writeJSON(cache, {schema, source, version: candidate.version, body: candidate.body},
        {maxBytes: cacheMaxBytes, spaces: 0, createDirs: false});
      const verified = (await readCache()).entry;
      if (!verified || verified.body !== candidate.body) return report('cache-error');
      active = verified;
      return report(sameVersion ? 'unchanged' : 'updated');
    }

    async function accept(candidate) {
      try {
        file.ensureDir(dirname(cache));
        const lease = file.open(cache + '.lock', 'a');
        try {
          if (!lease.tryLock()) return report('cache-error');
          return await persist(candidate);
        } finally { lease.close(); }
      } catch (_) { return report('cache-error'); }
    }

    async function refresh() {
      await start();
      if (!source || !cache) return state;
      if (typeof request !== 'function') return report('transport-unavailable');
      let response;
      try { response = await request({url: source, timeout, maxBytes}); }
      catch (_) { return report('request-failed'); }
      let candidate;
      try {
        if (response.status !== 200 || !(response.data instanceof ArrayBuffer) ||
            response.data.byteLength > maxBytes) return report('invalid-response');
        const body = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(response.data);
        candidate = readDocument(body);
      } catch (_) { return report('invalid-response'); }
      return accept(candidate);
    }

    function check() {
      if (!inFlight) inFlight = refresh().finally(() => { inFlight = undefined; });
      return inFlight;
    }

    return Object.freeze({start, current: () => state, check});
  }

  const api = Object.freeze({create, defaults, sourceEnv});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OpenDeskPromptPresentation = api;
})(globalThis);
