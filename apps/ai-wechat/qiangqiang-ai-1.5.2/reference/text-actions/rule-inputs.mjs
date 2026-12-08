import { stripPythonWhitespace } from '../rules-reference.mjs';

/** _rule_targets (RVA 0x29f90b0). Rule IDs and room IDs are separate lookup sets. */
export function ruleTargets({ targetId, targetIds = [], roomId }) {
  const targets = new Set([targetId, ...targetIds].filter(Boolean));
  return { targets, roomTargets: new Set([roomId, ...targets].filter(Boolean)) };
}

/** _target_matches (RVA 0x2a00540). IDs are already read from the message model. */
export function targetMatches(message, rule) {
  const { targetType = 'friend', memberIds } = rule;
  const { conversationId, isGroup, roomId, fromId, senderId } = message;
  if (targetType === 'multi') return memberIds?.has(conversationId) ?? false;
  if (targetType === 'all') return true;
  const { targets, roomTargets } = ruleTargets(rule);
  if (targetType === 'room') return Boolean(isGroup) && (roomTargets.size === 0 || roomTargets.has(roomId));
  if (isGroup) return targets.has(senderId);
  return targets.size === 0 || targets.has(fromId);
}

/** _passes_length (RVA 0x29fc4b0). Bounds are inclusive and zero disables one bound. */
export function passesLength(text, { lengthMin = 0, lengthMax = 0 } = {}) {
  const size = [...text].length;
  return (!lengthMin || size >= lengthMin) && (!lengthMax || size <= lengthMax);
}

/** apply_escape_pairs (RVA 0x29fd4e0). Apply every nonempty pair in configuration order. */
export function applyEscapePairs(text, pairs = []) {
  let result = text || '';
  for (const { src, dst } of pairs) {
    if (src && dst) result = result.replaceAll(src, () => dst);
  }
  return result;
}

/** apply_concat (RVA 0x29f9760). A find result of -1 also feeds the slice offset. */
export function applyConcat(original, reply, locator) {
  const text = original || '';
  const addition = reply || '';
  const marker = stripPythonWhitespace(locator || '');
  if (!marker || !text) return text + ' ' + addition;

  const index = text.indexOf(marker);
  const offset = index < 0 ? [...marker].length - 1 : [...text.slice(0, index + marker.length)].length;
  const characters = [...text];
  return characters.slice(0, offset).join('') + ' ' + addition + characters.slice(offset).join('');
}
