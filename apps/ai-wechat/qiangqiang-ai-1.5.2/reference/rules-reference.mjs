/** Offline reference for the rule predicates recovered from 1.5.2. */

/**
 * wxmonitor.rules_engine._text_matches (RVA 0x29f7ef0).
 * Pass a normalized message string or null and arrays of configured strings.
 */
export function textMatches(content, { blockWords = [], andKeywords = [], keywords = [] } = {}) {
  const text = content ?? '';
  if (blockWords.some((word) => word !== '' && text.includes(word))) return false;
  if (!andKeywords.every((word) => text.includes(word))) return false;
  if (keywords.length === 0) return true;
  return keywords.some((word) => word !== '' && text.includes(word));
}

/**
 * Ordinary branch of first_keyword_hit (RVA 0x29fe480).
 * Pass normalized ordinary text and plain rules without extraction or solitaire.
 * The caller supplies each rule's targetEligible boolean.
 */
export function firstPlainKeywordHit(content, rules) {
  for (const rule of rules) {
    if (!rule.enabled || !rule.targetEligible) continue;
    if (!rule.keywords?.length && !rule.andKeywords?.length) continue;
    if (textMatches(content, rule)) return rule;
  }
  return null;
}

// Python str.strip() includes Unicode White_Space and U+001C..U+001F.
const pythonWhitespaceAtEdges = /^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu;

export function stripPythonWhitespace(text) {
  return text.replace(pythonWhitespaceAtEdges, '');
}

/** wxmonitor.rules_engine._shield_word_in (RVA 0x2a026f0). */
export function firstShieldWord(text, shieldWords) {
  for (const segment of (shieldWords ?? '').split(/[/\r\n]+/u)) {
    const word = stripPythonWhitespace(segment);
    if (word !== '' && text.includes(word)) return word;
  }
  return '';
}

/** wxmonitor.rules_engine._has_shield_word (RVA 0x29fa6c0). */
export function hasShieldWord(text, shieldWords) {
  return firstShieldWord(text, shieldWords) !== '';
}

/** wxmonitor.rules_engine._sender_is_listened (RVA 0x2a01870). */
export function senderIsListened({ isGroup, senderId }, { listenSenders = [], excludeSenders = [] } = {}) {
  if (!isGroup) return true;
  if (listenSenders.length > 0) return listenSenders.includes(senderId);
  return !excludeSenders.includes(senderId);
}
