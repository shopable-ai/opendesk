'use strict';

const sensitiveChinese = [
  /退款|退[费費钱錢货貨单單订訂]|[钱錢]退|投[诉訴]|[举舉][报報]|[维維][权權]|[赔賠][付偿償]/,
  /[隐隱]私|[个個]人(?:信息|資料|资料)|客[户戶](?:信息|資料|资料)|身[份分][证證]|手[机機][号號]|[电電][话話][号號][码碼]/,
  /收[货貨]地址|家庭地址|[银銀]行卡|信用卡|密[码碼]|[验驗][证證][码碼]|[账帳賬][号號](?:安全|被[盗盜])/,
  /支付|付款|扣款|[转轉][账帳賬]|打款|[汇匯]款|收款|到[账帳賬]|交易|[订訂][单單]|[库庫]存/,
  /我的(?:物流|快[递遞]|包裹)|物流(?:[状狀][态態]|[进進]度|[单單][号號])|快[递遞][单單][号號]/,
  /承[诺諾]|保[证證]|一定(?:能|[会會])|必[达達]|保[价價]/,
];
const sensitiveEnglish = [
  /\b(?:refund(?:s|ed|ing)?|chargebacks?|complaints?|complain(?:s|ed|ing)?|compensation)\b/,
  /\b(?:privacy|personal (?:data|information)|(?:credit|debit) cards?|card numbers?|phone numbers?|home address(?:es)?|passwords?|verification codes?)\b/,
  /\b(?:pay(?:s|ing)?|paid|payments?|transactions?|bank transfers?|my order|order (?:number|status)|tracking (?:number|status)|in stock)\b/,
  /\b(?:promis(?:e[sd]?|ing)|guarantee(?:[sd]|ing)?)\b/,
];

const chinesePrefix = /^(?:(?:你好|您好)[,、!。 ]*|(?:请问(?:一下)?|我想(?:问(?:一下)?|了解(?:一下)?|咨询(?:一下)?)|想问(?:一下)?)[,、 ]*|(?:你们|贵店|贵公司)的? *)+/;
const chineseSuffix = / *(?:是几点到几点|几点到几点|是几点|是什么时候|是什么|是多久|是多少|在哪里|在哪儿|在哪|几点|多久|多少|有哪些|吗|呢|呀|啊)$/;
const englishPrefix = /^(?:(?:hi|hello)[,!. ]+)?(?:what (?:is|are) |(?:can|could) you tell me |please tell me )?(?:your |the )?/;
const sentenceEnd = /[.!?。…~ ]+$/;
const clauseSeparator = /[,、;:!?。\n]|\.\s+/;

function normalize(text) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[^\S\r\n]+/g, ' ')
    .trim();
}

function questionForms(text) {
  const question = text.replace(sentenceEnd, '');
  // Match literal aliases as well as the topic inside a simple question.
  const chinese = question.replace(chinesePrefix, '').replace(chineseSuffix, '');
  const english = question.replace(englishPrefix, '').replace(/ please$/, '');
  return [question, chinese, english];
}

function isSensitive(text) {
  const compact = text.replace(/\s/g, '');
  return sensitiveChinese.some(pattern => pattern.test(compact)) ||
    sensitiveEnglish.some(pattern => pattern.test(text));
}

function prepareEntries(entries) {
  if (!Array.isArray(entries)) return null;

  const prepared = [];
  const ids = new Set();

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const { id, phrases, reply } = entry;
    const validId = typeof id === 'string' ? Boolean(normalize(id)) : Number.isFinite(id);
    if (!validId || ids.has(id) || typeof reply !== 'string' || !normalize(reply) ||
        !Array.isArray(phrases) || phrases.length === 0) {
      return null;
    }

    const aliases = new Set();
    for (const phrase of phrases) {
      if (typeof phrase !== 'string') return null;
      const alias = normalize(phrase).replace(sentenceEnd, '');
      if (!alias) return null;
      aliases.add(alias);
    }
    ids.add(id);
    prepared.push({ id, aliases, reply });
  }

  return prepared;
}

function handoff(reason) {
  return { status: 'handoff', reason };
}

function decideFromEntries(entries, source, fullQuestion, clauses) {
  const matches = entries.filter(({ aliases }) =>
    fullQuestion.some(form => aliases.has(form)) || clauses.some(form => aliases.has(form)));

  if (matches.length === 0) return null;
  if (matches.length > 1) return handoff(source === 'rule' ? 'ambiguous_rule' : 'ambiguous_knowledge');

  const { id, aliases, reply } = matches[0];
  if (!fullQuestion.some(form => aliases.has(form))) return handoff('unclear_match');
  if (isSensitive(normalize(reply))) return handoff('sensitive_reply');
  return { status: 'reply', source, evidenceId: id, text: reply };
}

export function decideReply(messageText, options = {}) {
  if (typeof messageText !== 'string') return handoff('invalid_message');
  const message = normalize(messageText);
  const fullQuestion = questionForms(message);
  if (!fullQuestion[0]) return handoff('invalid_message');
  if (isSensitive(message)) return handoff('sensitive_message');

  if (!options || typeof options !== 'object' || Array.isArray(options)) return handoff('invalid_config');
  const { rules = [], knowledge = [] } = options;
  const ruleEntries = prepareEntries(rules);
  const knowledgeEntries = prepareEntries(knowledge);
  if (!ruleEntries || !knowledgeEntries) return handoff('invalid_config');

  const clauses = message.split(clauseSeparator).flatMap(part => questionForms(part.trim()));
  return decideFromEntries(ruleEntries, 'rule', fullQuestion, clauses) ||
    decideFromEntries(knowledgeEntries, 'knowledge', fullQuestion, clauses) ||
    handoff('no_match');
}
