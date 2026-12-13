import * as cheerio from 'cheerio';
import * as csstree from 'css-tree';

export interface RewriteContext {
  upstreamOrigin: string;
  currentUpstreamOrigin?: string;
  mirrorOrigin: string;
  allowedOrigins?: string[];
  injectControlBar?: boolean;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildMirrorBaseForOrigin(
  origin: string,
  primaryOrigin: string,
  mirrorOrigin: string,
): string {
  if (origin === primaryOrigin) {
    return mirrorOrigin;
  }
  const u = new URL(origin);
  return `${mirrorOrigin}/__mirror/ext/${u.protocol.replace(':', '')}/${u.host}`;
}

interface OriginMapping {
  origin: string;
  host: string;
  mirrorBase: string;
  wsOrigin: string;
  wsMirrorBase: string;
}

function getOriginMappings(ctx: RewriteContext): OriginMapping[] {
  const seen = new Set<string>();
  const origins: string[] = [];
  for (const raw of [ctx.upstreamOrigin, ...(ctx.allowedOrigins || [])]) {
    if (!raw) continue;
    try {
      const normalized = new URL(raw).origin;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        origins.push(normalized);
      }
    } catch {
      // Ignore malformed origins
    }
  }

  return origins
    .sort((a, b) => b.length - a.length)
    .map((origin) => {
      const u = new URL(origin);
      const mirrorBase = buildMirrorBaseForOrigin(origin, ctx.upstreamOrigin, ctx.mirrorOrigin);
      return {
        origin,
        host: u.host,
        mirrorBase,
        wsOrigin: origin.replace(/^http/, 'ws'),
        wsMirrorBase: mirrorBase.replace(/^http/, 'ws'),
      };
    });
}

export function rewriteUrlString(rawUrl: string, ctx: RewriteContext): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return rawUrl;
  }

  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch && !/^(?:https?|wss?)$/i.test(schemeMatch[1])) {
    return rawUrl;
  }

  const mappings = getOriginMappings(ctx);

  if (trimmed.startsWith('//')) {
    for (const m of mappings) {
      const prefix = '//' + m.host;
      if (trimmed === prefix) {
        return m.mirrorBase;
      }
      if (
        trimmed.startsWith(prefix + '/') ||
        trimmed.startsWith(prefix + '?') ||
        trimmed.startsWith(prefix + '#')
      ) {
        return m.mirrorBase + trimmed.slice(prefix.length);
      }
    }
    return rawUrl;
  }

  if (/^https?:/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      for (const m of mappings) {
        if (
          parsed.origin === m.origin ||
          (m.origin.startsWith('https://') && parsed.origin === `http://${m.host}`)
        ) {
          if (trimmed === m.origin || trimmed === `http://${m.host}`) {
            return m.mirrorBase;
          }
          return `${m.mirrorBase}${parsed.pathname}${parsed.search}${parsed.hash}`;
        }
      }
    } catch {
      // Fall through to rawUrl
    }
    return rawUrl;
  }

  if (/^wss?:/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      for (const m of mappings) {
        if (
          parsed.origin === m.wsOrigin ||
          (m.wsOrigin.startsWith('wss://') && parsed.origin === `ws://${m.host}`)
        ) {
          if (trimmed === m.wsOrigin || trimmed === `ws://${m.host}`) {
            return m.wsMirrorBase;
          }
          return `${m.wsMirrorBase}${parsed.pathname}${parsed.search}${parsed.hash}`;
        }
      }
    } catch {
      // Fall through to rawUrl
    }
    return rawUrl;
  }

  if (
    ctx.currentUpstreamOrigin &&
    ctx.currentUpstreamOrigin !== ctx.upstreamOrigin &&
    trimmed.startsWith('/') &&
    !trimmed.startsWith('/__mirror/')
  ) {
    const currMirrorBase = buildMirrorBaseForOrigin(
      ctx.currentUpstreamOrigin,
      ctx.upstreamOrigin,
      ctx.mirrorOrigin,
    );
    return `${currMirrorBase}${trimmed}`;
  }

  return rawUrl;
}

function rewriteSrcset(srcset: string, ctx: RewriteContext): string {
  return srcset
    .split(',')
    .map((entry) => {
      const trimmed = entry.trim();
      if (!trimmed) return entry;
      const parts = trimmed.split(/\s+/);
      parts[0] = rewriteUrlString(parts[0], ctx);
      return parts.join(' ');
    })
    .join(', ');
}

export function rewriteCss(cssText: string, ctx: RewriteContext): string {
  try {
    const ast = csstree.parse(cssText, {
      parseValue: true,
      parseAtrulePrelude: true,
    });
    csstree.walk(ast, (node) => {
      if (node.type === 'Url' && node.value !== undefined) {
        node.value = rewriteUrlString(node.value, ctx);
      } else if (node.type === 'Atrule' && node.name === 'import' && node.prelude) {
        csstree.walk(node.prelude, (inner) => {
          if ((inner.type === 'String' || inner.type === 'Url') && inner.value !== undefined) {
            inner.value = rewriteUrlString(inner.value, ctx);
          }
        });
      }
    });
    return csstree.generate(ast);
  } catch {
    return rewriteTextOrigin(cssText, ctx);
  }
}

export function rewriteTextOrigin(text: string, ctx: RewriteContext): string {
  let out = text;
  const mappings = getOriginMappings(ctx);

  for (const m of mappings) {
    const hostEsc = escapeRegExp(m.host);
    const httpRe = new RegExp(`https?:\\/\\/${hostEsc}(?=[\\/"'?&#\\s),;\\}\\]\`\\\\]|$)`, 'gi');
    out = out.replace(httpRe, () => m.mirrorBase);

    const wsRe = new RegExp(`wss?:\\/\\/${hostEsc}(?=[\\/"'?&#\\s),;\\}\\]\`\\\\]|$)`, 'gi');
    out = out.replace(wsRe, () => m.wsMirrorBase);

    const escapedHttpRe = new RegExp(
      `https?:\\\\\\/\\\\\\/${hostEsc}(?=[\\\\/"'?&#\\s),;\\}\\]\`]|$)`,
      'gi',
    );
    out = out.replace(escapedHttpRe, () => m.mirrorBase.replace(/\//g, '\\/'));
  }

  for (const m of mappings) {
    const hostEsc = escapeRegExp(m.host);
    const protoRelRe = new RegExp(
      `(?<![a-zA-Z0-9:/\\\\])\\/\\/${hostEsc}(?=[\\/"'?&#\\s),;\\}\\]\`\\\\]|$)`,
      'gi',
    );
    out = out.replace(protoRelRe, () => m.mirrorBase);

    const escapedProtoRelRe = new RegExp(
      `(?<![a-zA-Z0-9:/\\\\])\\\\\\/\\\\\\/${hostEsc}(?=[\\\\/"'?&#\\s),;\\}\\]\`]|$)`,
      'gi',
    );
    out = out.replace(escapedProtoRelRe, () => m.mirrorBase.replace(/\//g, '\\/'));
  }

  return out;
}

export function rewriteHtml(html: string, ctx: RewriteContext): string {
  if (!html || !html.trim()) {
    return html;
  }

  const $ = cheerio.load(html);

  // Drop upstream CSP meta tags & SRI integrity hashes that block mirror shim/rewritten content
  $('meta[http-equiv="Content-Security-Policy" i], meta[http-equiv="Content-Security-Policy-Report-Only" i]').remove();
  $('script[integrity], link[integrity], img[integrity]').removeAttr('integrity').removeAttr('crossorigin');

  const urlAttrs: Array<[string, string]> = [
    ['a', 'href'],
    ['area', 'href'],
    ['base', 'href'],
    ['link', 'href'],
    ['img', 'src'],
    ['img', 'data-src'],
    ['img', 'data-lazy-src'],
    ['script', 'src'],
    ['iframe', 'src'],
    ['source', 'src'],
    ['source', 'data-src'],
    ['video', 'src'],
    ['video', 'poster'],
    ['audio', 'src'],
    ['embed', 'src'],
    ['track', 'src'],
    ['input', 'src'],
    ['object', 'data'],
    ['form', 'action'],
    ['button', 'formaction'],
    ['input', 'formaction'],
    ['use', 'href'],
    ['use', 'xlink:href'],
    ['image', 'href'],
    ['image', 'xlink:href'],
  ];

  for (const [selector, attr] of urlAttrs) {
    const attrEscape = attr.replace(':', '\\:');
    $(`${selector}[${attrEscape}]`).each((_idx, el) => {
      const val = $(el).attr(attr);
      if (val !== undefined) {
        $(el).attr(attr, rewriteUrlString(val, ctx));
      }
    });
  }

  $('img[srcset], source[srcset], img[data-srcset], source[data-srcset]').each((_idx, el) => {
    for (const attrName of ['srcset', 'data-srcset']) {
      const val = $(el).attr(attrName);
      if (val !== undefined) {
        $(el).attr(attrName, rewriteSrcset(val, ctx));
      }
    }
  });

  $('link[imagesrcset]').each((_idx, el) => {
    const val = $(el).attr('imagesrcset');
    if (val !== undefined) {
      $(el).attr('imagesrcset', rewriteSrcset(val, ctx));
    }
  });

  $('[style]').each((_idx, el) => {
    const styleVal = $(el).attr('style');
    if (styleVal && /url\s*\(/i.test(styleVal)) {
      const wrapped = `* { ${styleVal} }`;
      const rewritten = rewriteCss(wrapped, ctx);
      const inner = rewritten.replace(/^\*\{|\}$/g, '').trim();
      $(el).attr('style', inner);
    }
  });

  $('style').each((_idx, el) => {
    const content = $(el).html();
    if (content) {
      $(el).html(rewriteCss(content, ctx));
    }
  });

  $('[data-origin], [data-ws-origin], [data-sse-origin]').each((_idx, el) => {
    for (const attrName of ['data-origin', 'data-ws-origin', 'data-sse-origin']) {
      const val = $(el).attr(attrName);
      if (val) $(el).attr(attrName, rewriteUrlString(val, ctx));
    }
  });

  $('meta[http-equiv="refresh" i][content]').each((_idx, el) => {
    const content = $(el).attr('content');
    if (content) {
      $(el).attr('content', rewriteTextOrigin(content, ctx));
    }
  });

  $('script:not([src])').each((_idx, el) => {
    const code = $(el).html();
    if (code) {
      $(el).html(rewriteTextOrigin(code, ctx));
    }
  });

  if (ctx.injectControlBar !== false && $('body').length > 0 && $('html').length > 0) {
    const baseHref = $('base[href]').first().attr('href') || '';
    const useAbsoluteMirrorUrl =
      baseHref !== '' &&
      /^https?:/i.test(baseHref) &&
      !baseHref.startsWith(ctx.mirrorOrigin);
    const shimSrc = useAbsoluteMirrorUrl ? `${ctx.mirrorOrigin}/__mirror/shim.js` : '/__mirror/shim.js';
    const barSrc = useAbsoluteMirrorUrl ? `${ctx.mirrorOrigin}/__mirror/bar.js` : '/__mirror/bar.js';

    if ($('head').length > 0 && $('script[data-mirror-shim="1"]').length === 0) {
      $('head').prepend(`<script data-mirror-shim="1" src="${shimSrc}"></script>`);
    } else if ($('script[data-mirror-shim="1"]').length === 0) {
      $('body').prepend(`<script data-mirror-shim="1" src="${shimSrc}"></script>`);
    }

    if ($('#__mirror-bar-host').length === 0) {
      $('body').prepend(
        `<div id="__mirror-bar-host"></div><script data-mirror-bar="1" src="${barSrc}" defer></script>`,
      );
    }
  }

  return $.html();
}
