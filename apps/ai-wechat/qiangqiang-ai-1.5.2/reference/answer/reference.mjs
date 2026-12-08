import { historyKey } from '../customer-support-reference.mjs';
import { stripPythonWhitespace } from '../rules-reference.mjs';
import { buildSearchQuery, hitEvidence } from '../retrieval-context/context.mjs';
import { buildMessages, controlMarker, DEFAULT_SYSTEM_PROMPT, leakedSystemPrompt, looksUnanswered } from './prompt.mjs';

const FALLBACK_STREAK_TTL_S = 1800;
const LAST_USER_MAX_KEYS = 2000;
const defaults = Object.freeze({
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  humanKeywords: [],
  handoffText: '',
  fallbackText: '',
  handoffAfterFallbacks: 0,
  recordGaps: true,
  suppressNoEvidenceReply: true,
  aiSelfJudge: false,
  retrievalTopK: 5,
  retrievalMinScore: 0.55,
  retrievalFullScanMaxChunks: 8000,
  retrievalLexicalGate: false,
  retrievalContextRadius: 1,
  retrievalFollowupMaxChars: 8,
  retrievalFollowupTtlS: 180,
  historyRounds: 5,
  temperature: 0.3,
  maxTokens: 512,
  timeoutS: 45,
});

/** Keep one state object per answer service and share it across its invocations. The clock returns seconds. */
export function createAnswerState({ clock = () => Date.now() / 1000 } = {}) {
  const history = new Map();
  const lastUsers = new Map();
  const streaks = new Map();
  return {
    turns(key) {
      return history.get(key)?.map((turn) => ({ ...turn })) ?? [];
    },
    rememberReply(key, text, reply, rounds) {
      if (!key || rounds <= 0) return;
      const turns = history.get(key) ?? [];
      turns.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
      history.set(key, turns.slice(-2 * rounds));
    },
    noteUser(key, text) {
      if (!key || !text) return;
      lastUsers.set(key, { text, at: clock() });
      if (lastUsers.size <= LAST_USER_MAX_KEYS) return;
      const entries = [...lastUsers].sort((left, right) => left[1].at - right[1].at);
      for (const [oldestKey] of entries.slice(0, Math.floor(entries.length / 2))) {
        lastUsers.delete(oldestKey);
      }
    },
    lastUser(key, ttlS) {
      if (!key || ttlS <= 0) return '';
      const entry = lastUsers.get(key);
      if (!entry) return '';
      if (clock() - entry.at <= ttlS) return entry.text;
      lastUsers.delete(key);
      return '';
    },
    noteFallback(key) {
      const now = clock();
      const prior = streaks.get(key);
      const count = prior && now - prior.at <= FALLBACK_STREAK_TTL_S ? prior.count + 1 : 1;
      streaks.set(key, { count, at: now });
      return count;
    },
    resetFallbacks(key) {
      streaks.delete(key);
    },
  };
}

function replyResult() {
  return {
    action: 'ignore', text: '', reason: '', knowledgeGap: false,
    retrieved: [], retrievalQuery: '', retrievalScore: null, acceptedCount: 0,
    skippedEmbedding: false, scanMode: '', scanned: 0, queryCacheHit: false,
    promptTokens: 0, completionTokens: 0, attachments: [], attachmentFaq: '',
  };
}

function fallback(cfg, reason, knowledgeGap = false) {
  return { action: 'fallback', text: cfg.fallbackText, reason, knowledgeGap };
}

function human(cfg, reason) {
  return { action: 'human', text: cfg.handoffText || cfg.fallbackText, reason };
}

function isQuotaError(error) {
  const text = String(error?.message ?? error);
  return text.includes('Token') && /余额|用完|额度/.test(text);
}

async function describeReply({ text, request, key, cfg, state, adapters }) {
  const { retrieve, model, quotaExceeded, chargeUsage, getFaqAttachments } = adapters;
  const { remember = true, isGroup = false, sceneNote = '' } = request;
  const result = replyResult();
  if (text === '') return { ...result, reason: '空消息' };
  if (cfg.humanKeywords.some((word) => word && text.includes(word))) {
    return { ...result, ...human(cfg, '命中转人工关键词') };
  }
  if (await quotaExceeded?.()) {
    return { ...result, action: 'quota', reason: '已达今日 Token 上限（本地设置）' };
  }

  const query = buildSearchQuery(state.lastUser(key, cfg.retrievalFollowupTtlS), text, cfg.retrievalFollowupMaxChars);
  const retrieval = await retrieve(query, {
    topK: cfg.retrievalTopK,
    minScore: cfg.retrievalMinScore,
    fullScanMax: cfg.retrievalFullScanMaxChunks,
    lexicalGate: cfg.retrievalLexicalGate,
    contextRadius: cfg.retrievalContextRadius,
  });
  const { hits = [], accepted = [], unavailableReason, notConfigured, skippedEmbedding = false } = retrieval;
  const acceptedHashes = new Set(accepted.map((hit) => hit.chunkHash ?? hit.chunk_hash));
  const topScore = retrieval.topScore ?? hits[0]?.score ?? null;
  Object.assign(result, {
    retrievalQuery: query,
    retrievalScore: topScore,
    retrieved: hits.map((hit) => {
      const chunkHash = hit.chunkHash ?? hit.chunk_hash;
      return {
        text: hitEvidence(hit), score: hit.score, lexical: hit.lexical,
        chunkHash, docName: hit.docName ?? hit.doc_name, kind: hit.kind ?? 'doc',
        matchedText: hit.matchedText ?? hit.matched_text ?? '', faqId: hit.faqId ?? hit.faq_id ?? 0,
        accepted: chunkHash == null ? accepted.includes(hit) : acceptedHashes.has(chunkHash),
      };
    }),
    acceptedCount: accepted.length,
    scanMode: retrieval.scanMode ?? '',
    scanned: retrieval.scanned ?? 0,
    queryCacheHit: retrieval.queryCacheHit ?? false,
    skippedEmbedding,
  });
  if (remember) state.noteUser(key, text);
  if (notConfigured) return { ...result, reason: unavailableReason ?? '' };
  if (accepted.length === 0) {
    const reason = unavailableReason || (skippedEmbedding ? '词面无匹配，未调用 Embedding' :
      '最高相似度 ' + (topScore ?? 0).toFixed(2) + ' 低于阈值 ' + cfg.retrievalMinScore.toFixed(2));
    return { ...result, ...fallback(cfg, reason, !unavailableReason) };
  }

  const messages = buildMessages({
    systemPrompt: cfg.systemPrompt,
    sceneNote,
    history: state.turns(key),
    evidence: accepted.map(hitEvidence),
    text,
    suppressNoEvidenceReply: cfg.suppressNoEvidenceReply,
    aiSelfJudge: cfg.aiSelfJudge,
    isGroup,
  });
  let completion;
  try {
    completion = await model(messages, {
      temperature: cfg.temperature, maxTokens: cfg.maxTokens, timeoutS: cfg.timeoutS,
    });
  } catch (error) {
    return { ...result, action: isQuotaError(error) ? 'quota' : 'error', reason: String(error?.message ?? error) };
  }

  const usage = completion.usage ?? {};
  result.promptTokens = usage.promptTokens ?? usage.prompt_tokens ?? 0;
  result.completionTokens = usage.completionTokens ?? usage.completion_tokens ?? 0;
  await chargeUsage?.(usage);
  const content = stripPythonWhitespace(completion.text ?? '');
  if (!content) return { ...result, ...fallback(cfg, '模型返回空内容') };

  switch (controlMarker(content)) {
    case 'handoff': return { ...result, ...human(cfg, 'AI 判断需要人工处理') };
    case 'no_answer': return { ...result, ...fallback(cfg, 'AI 判断资料里没有答案', true) };
    case 'silent': return { ...result, reason: 'AI 判断这条不用回复' };
  }
  if (leakedSystemPrompt(content, cfg.systemPrompt)) {
    return { ...result, ...fallback(cfg, '回复疑似泄漏系统提示词，已丢弃') };
  }
  if (cfg.suppressNoEvidenceReply && looksUnanswered(content)) {
    return { ...result, ...fallback(cfg, '模型表示资料不足，已按知识不足处理', true) };
  }

  if (remember) state.rememberReply(key, text, content, cfg.historyRounds);
  const top = accepted[0];
  const faqId = top.faqId ?? top.faq_id;
  if (top.kind === 'faq' && faqId && getFaqAttachments) {
    try {
      result.attachments = await getFaqAttachments(faqId) ?? [];
      if (result.attachments.length) {
        const first = stripPythonWhitespace(top.text ?? '').split('\n', 1)[0];
        result.attachmentFaq = first.startsWith('问：') ? first.slice(2) : first;
      }
    } catch {
      // The FAQ attachment lookup is optional to the text reply.
    }
  }
  return { ...result, action: 'reply', text: content };
}

async function followUp(result, { request, text, key, cfg, state, adapters }) {
  if (request.inquiry === false) return result;
  if (result.action === 'reply') {
    state.resetFallbacks(key);
    return result;
  }
  if (!result.knowledgeGap) return result;
  if (cfg.recordGaps && adapters.recordGap) {
    try {
      await adapters.recordGap(text, result.reason, request.source ?? '');
    } catch {
      // A gap-store failure does not interrupt the handoff counter.
    }
  }
  if (cfg.handoffAfterFallbacks > 0 && state.noteFallback(key) >= cfg.handoffAfterFallbacks) {
    return { ...result, ...human(cfg, '连续 ' + cfg.handoffAfterFallbacks + ' 次答不上来，自动转人工') };
  }
  return result;
}

/** Compose the recovered answer and inquiry follow-up with local or synthetic adapters. */
export async function answerText(request, adapters) {
  const text = stripPythonWhitespace(request.text ?? '');
  const cfg = { ...defaults, ...request.config };
  const key = historyKey(request);
  const state = adapters.state ?? createAnswerState();
  const context = { text, request, key, cfg, state, adapters };
  const result = await followUp(await describeReply(context), context);
  const shouldSend = Boolean(result.text && ['reply', 'fallback', 'human'].includes(result.action));
  return { ...result, shouldSend };
}
