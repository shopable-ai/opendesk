import { hasShieldWord, senderIsListened, textMatches } from '../rules-reference.mjs';
import { applyConcat, applyEscapePairs, passesLength, targetMatches } from './rule-inputs.mjs';
import { allowsReplyAt, missingFunctions, normalizeWorkHours, renderTemplate } from './template.mjs';

function randint(low, high) {
  return low + Math.floor(Math.random() * (high - low + 1));
}

function searchPattern(pattern, text) {
  return new RegExp(pattern, 'u').exec(text);
}

function tryExtract(pattern, content, search) {
  try {
    return search(pattern, content);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function replyNotes(rule) {
  const notes = [];
  if (rule.useAi) notes.push('规则配置了 AI 回复（首版未执行，使用固定回复）');
  if (rule.imagePath) notes.push('规则配置了图片回复（首版未执行）');
  return notes;
}

function rejectionReason(template, funcRegistry) {
  const missing = missingFunctions(template, funcRegistry);
  if (missing.length) {
    return '回复里用到的函数「' + missing.join('、') + '」在这台电脑上没有（多半是从别的电脑同步过来的），这条规则不会回复：点这条规则的「正则」按钮重新生成';
  }
  return '回复里用到的函数判定这条消息不回复';
}

/** Ordinary text projection of wxmonitor.rules_engine.match, RVA 0x2a05450. */
export function matchTextActions(message, rules, {
  config = {}, now, choose = (pool) => pool[randint(0, pool.length - 1)],
  delayRandint = randint, search = searchPattern, funcRegistry, why,
} = {}) {
  const { msgType = 1, isPrivate = !message.isGroup } = message;
  if (msgType !== 1) return [];
  if (!allowsReplyAt(normalizeWorkHours(config.workHours), now)) return [];
  if (!senderIsListened(message, config)) return [];

  const content = applyEscapePairs(message.content, config.escapePairs);
  if (!passesLength(content, config) || hasShieldWord(content, config.shieldWords)) return [];

  const delayMin = Math.max(0, config.extraDelayMin ?? 0);
  const delayMax = Math.max(delayMin, config.extraDelayMax ?? 0);
  const extraDelayMs = delayMax > 0 ? delayRandint(delayMin, delayMax) : 0;

  for (const rule of rules) {
    if (!rule.enabled || rule.solitaireEnabled || !targetMatches(message, rule) || !textMatches(content, rule)) continue;

    const extracted = rule.extractPattern ? tryExtract(rule.extractPattern, content, search) : null;
    if (rule.extractPattern && extracted === null) {
      if (rule.keywords?.length || rule.andKeywords?.length) {
        why?.push([rule, '关键词命中了，但「正则」没从消息里取到内容']);
      }
      continue;
    }

    const usePrivateReply = isPrivate && rule.privateReplies?.length > 0;
    const pool = usePrivateReply ? rule.privateReplies : rule.replies;
    const template = pool?.length ? choose(pool) : null;
    let text = template;
    if (template !== null && extracted !== null) {
      text = renderTemplate(template, extracted, { message: content, funcRegistry, when: now });
      if (text === null) {
        if (why) why.push([rule, rejectionReason(template, funcRegistry)]);
        continue;
      }
    }

    if (rule.concatEnabled) text = applyConcat(content, text, rule.concatLocator);
    if (text !== null) text = applyEscapePairs(text, config.escapePairs);

    const ruleDelay = usePrivateReply ? Number(rule.privateDelay ?? 0) / 1000 : Number(rule.delay ?? 0);
    const terms = new Set([...(rule.andKeywords ?? []), ...(rule.keywords ?? [])]);
    return [{
      rule,
      message,
      text,
      delay: (ruleDelay > 0 ? ruleDelay : 0) + extraDelayMs / 1000,
      atWxid: message.isGroup && rule.atSender ? message.senderId ?? null : null,
      quote: Boolean(rule.quoteReply),
      ttsReply: text !== null && rule.voiceConfig?.enabled ? rule.voiceConfig : null,
      notes: replyNotes(rule),
      hitKeywords: [...terms].filter((word) => word && content.includes(word)),
      notifyOnly: Boolean(config.notifyOnly),
    }];
  }
  return [];
}
