import { createLifecycleConversationQueue } from './queue/reference.mjs';
import { stripPythonWhitespace } from './rules-reference.mjs';

export function historyKey({ conversationId, senderId, isGroup }) {
  return isGroup ? ['group', conversationId ?? '', senderId || '?'].join(':') : conversationId || senderId;
}

export function mergeUserTexts(texts) {
  const unique = new Set();
  for (const value of texts) {
    const text = stripPythonWhitespace(value ?? '');
    if (text) unique.add(text);
  }
  return [...unique].join('\n');
}

const questionWords = ['吗', '怎么', '如何', '为什么', '多少', '能不能', '可不可以', '是否'];

function looksLikeQuestion(text) {
  const content = stripPythonWhitespace(text ?? '');
  return content.endsWith('?') || content.endsWith('？') || questionWords.some(word => content.includes(word));
}

function groupTriggerPasses(message, mode) {
  if (!message.isGroup || mode === 'all') return true;
  if (mode === 'question') return Boolean(message.mentionsMe || looksLikeQuestion(message.content));
  return Boolean(message.mentionsMe);
}

// The pool, rule handlers, answer service and callbacks are supplied by the caller.
export function createTextSupport({
  matchOrdinary,
  configFor = () => undefined,
  aiRules,
  resolveRuleTarget = message => message.conversationId,
  onAiRuleError = () => {},
  senderCoolingDown = () => false,
  authorized = () => true,
  answer,
  onDecision = () => {},
  onHandoff = () => {},
  fallback = {},
  queueOptions,
}) {
  const {
    enabled = false,
    isManaged = () => false,
    ignoresSender = () => false,
    groupTrigger = () => 'all',
    handoffFor = () => null,
  } = fallback;

  const queue = queueOptions && createLifecycleConversationQueue({
    mergeWindowMs: 1500,
    ...queueOptions,
    textOf: message => message.content,
    async worker({ key, payload: message, texts }) {
      if (!authorized(message)) return;
      const text = mergeUserTexts(texts) || message.content || '';
      const source = message.isGroup ? message.roomName || message.roomId || message.conversationId : '私聊';
      const sceneNote = message.isGroup
        ? '当前是群聊「' + source + '」，正在跟你说话的是「' + (message.senderName || message.senderId) + '」。'
        : '';
      const inquiry = !message.isGroup || Boolean(message.mentionsMe || looksLikeQuestion(text));
      const result = await answer({
        text, key, conversationId: message.conversationId, senderId: message.senderId,
        isGroup: Boolean(message.isGroup), inquiry, sceneNote, source,
      });
      if (result.action === 'human') await onHandoff({ key, message, text, result });
      await onDecision({
        route: 'ai-fallback', key, result,
        actions: result.shouldSend ? [{ kind: 'text', message, text: result.text }] : [],
      });
    },
  });

  function matchDedicated(message, config) {
    if (!aiRules) return null;
    const conversationId = resolveRuleTarget(message);
    if (!aiRules.hasRulesFor(conversationId)) return null;
    try {
      return aiRules.match(message, config, {
        conversationId, atMe: Boolean(message.isGroup && message.mentionsMe),
        senderName: message.senderName || message.senderId, groupName: message.roomName || '',
      });
    } catch (error) {
      onAiRuleError(error, message);
      return null;
    }
  }

  return {
    receive(message) {
      if (!authorized(message)) return { route: 'suppressed', reason: 'session' };

      const card = Boolean(message.isCard || message.isAppCard);
      const config = configFor(message);
      let actions = matchOrdinary(message, config);
      let route = 'ordinary-rule';
      if (!actions.length && !card) {
        const dedicated = matchDedicated(message, config);
        if (dedicated != null) {
          actions = [dedicated];
          route = 'ai-rule';
        }
      }
      if (actions.length) {
        if (senderCoolingDown(message, actions)) return { route: 'suppressed', reason: 'sender-cooldown' };
        return {
          route,
          actions: actions.map(action => ({
            kind: action.notifyOnly ? 'notify' : action.aiQuestion ? 'ask-rule-ai' : 'rule-reply',
            action,
          })),
        };
      }

      if (card) return { route: 'suppressed', reason: 'card' };
      if (!enabled) return { route: 'suppressed', reason: 'ai-disabled' };
      if (!queue) return { route: 'suppressed', reason: 'queue-missing' };
      if (!isManaged(message.conversationId)) return { route: 'suppressed', reason: 'unmanaged' };
      if (ignoresSender(message.conversationId, message.senderId)) {
        return { route: 'suppressed', reason: 'ignored-sender' };
      }
      if (!groupTriggerPasses(message, message.isGroup && groupTrigger(message.conversationId))) {
        return { route: 'suppressed', reason: 'group-trigger' };
      }
      const key = historyKey(message);
      if (handoffFor(key, message) != null) return { route: 'suppressed', reason: 'active-handoff' };
      return { route: 'ai-queue', key, accepted: queue.submit(key, message) };
    },
    stop: wait => queue?.stop(wait),
  };
}
