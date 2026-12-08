// Offline reconstruction of the wxmonitor.dsl and work-hours branches in the PE.
import { renderArithmetic } from './arithmetic.mjs';

const GROUP_TOKEN = /\{([\p{L}\p{N}_]+)\}/gu;
const FN_TOKEN = /\{fn:([A-Za-z_][\p{L}\p{N}_]*)\}/gu;
const MATH_TOKEN = /\{=([^}]+)\}/gu;
const DECIMAL = /\p{Nd}/u;
const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const DAY_END = 1440;

function decimalToAscii(text) {
  return text.replace(/\p{Nd}/gu, character => {
    const codePoint = character.codePointAt(0);
    let start = codePoint;
    while (DECIMAL.test(String.fromCodePoint(start - 1))) start -= 1;
    return String((codePoint - start) % 10);
  });
}

function registryHas(registry, name) {
  if (registry instanceof Map) return registry.has(name);
  return registry != null && Object.hasOwn(registry, name);
}

function registryGet(registry, name) {
  if (registry instanceof Map) return registry.get(name);
  return registryHas(registry, name) ? registry[name] : undefined;
}

export function missingFunctions(template, registry = null) {
  if (!template?.includes('{fn:')) return [];
  const missing = new Set();
  for (const [, name] of template.matchAll(FN_TOKEN)) {
    if (!registryHas(registry, name)) missing.add(name);
  }
  return [...missing];
}

function replaceGroup(token, key, match) {
  if (match == null) throw new TypeError('A capture token requires a regular expression match');
  if (/^\p{Nd}+$/u.test(key)) {
    const index = Number(decimalToAscii(key));
    return index < match.length ? match[index] ?? '' : token;
  }
  return match.groups && Object.hasOwn(match.groups, key) ? match.groups[key] ?? '' : token;
}

export function renderTemplate(template, match, { message = '', funcRegistry = null, when = null } = {}) {
  let output = template;
  if (template.includes('{fn:')) {
    if (match == null) throw new TypeError('A function template requires a regular expression match');
    const numberedGroups = Array.from(match).slice(1).map(value => value ?? '');
    const groups = numberedGroups.length ? numberedGroups : [match[0]];
    const now = when ?? new Date();
    const results = new Map();
    for (const [, name] of template.matchAll(FN_TOKEN)) {
      const fn = registryGet(funcRegistry, name);
      if (fn == null) return null;
      const result = fn(message, now, groups);
      if (typeof result !== 'string') return null;
      results.set(name, result);
    }
    if (results.size > 0) output = template.replace(FN_TOKEN, (_, name) => results.get(name) ?? '');
  }
  output = output.replace(MATH_TOKEN, (_, expression) => renderArithmetic(expression, group => {
    if (match == null) throw new TypeError('A capture reference requires a regular expression match');
    return match[Number(decimalToAscii(group))] ?? '';
  }));
  return output.replace(GROUP_TOKEN, (token, key) => replaceGroup(token, key, match));
}

function integerValue(value) {
  if (typeof value === 'boolean') return Number(value);
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : undefined;
  if (typeof value !== 'string') return undefined;
  const text = decimalToAscii(value.trim());
  if (!/^[+-]?[0-9](?:_?[0-9])*$/.test(text)) return undefined;
  return Number(text.replaceAll('_', ''));
}

function workRange(start, end) {
  const begin = Math.min(DAY_END, Math.max(0, integerValue(start) ?? 0));
  const finish = Math.min(DAY_END, Math.max(0, integerValue(end) ?? 0));
  return finish <= begin ? [0, DAY_END] : [begin, finish];
}

function normalizeWeekdays(value) {
  if (!Array.isArray(value) && !(value instanceof Set)) return [...ALL_WEEKDAYS];
  const selected = new Set();
  for (const item of value) {
    if (typeof item === 'boolean') continue;
    const day = integerValue(item);
    if (day >= 0 && day <= 6) selected.add(day);
  }
  return selected.size ? [...selected].sort((a, b) => a - b) : [...ALL_WEEKDAYS];
}

// This is the from_dict(to_dict()) projection for the four work-hours fields.
export function normalizeWorkHours(config = {}) {
  const flag = config.work_hours_enabled;
  const [start, end] = workRange(config.work_start_min, config.work_end_min === undefined ? DAY_END : config.work_end_min);
  return {
    work_hours_enabled: typeof flag === 'boolean' ? flag : typeof flag === 'number' && flag !== 0,
    work_start_min: start,
    work_end_min: end,
    work_weekdays: normalizeWeekdays(config.work_weekdays),
  };
}

export function allowsReplyAt(config, moment = null) {
  if (!config.work_hours_enabled) return true;
  const now = moment ?? new Date();
  const weekday = (now.getDay() + 6) % 7;
  const days = config.work_weekdays?.length ? config.work_weekdays : ALL_WEEKDAYS;
  if (!days.includes(weekday)) return false;
  const [start, end] = workRange(config.work_start_min, config.work_end_min);
  const minute = now.getHours() * 60 + now.getMinutes();
  return start <= minute && minute < end;
}
