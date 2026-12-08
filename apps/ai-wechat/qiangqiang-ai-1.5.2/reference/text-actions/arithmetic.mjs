// Finite real-number subset of the recovered Python AST evaluator.
const MATH_CHARACTERS = new Map(Object.entries({
  '＋': '+', '－': '-', '＊': '*', '／': '/', '％': '%', '（': '(', '）': ')', '．': '.',
  '×': '*', '÷': '/', '✕': '*', '✖': '*',
}));
const PRECEDENCE = new Map([['+', 1], ['-', 1], ['*', 2], ['/', 2], ['//', 2], ['%', 2], ['**', 4]]);
const TOKEN = /[ \t\r\n\f]*((?:[0-9](?:_?[0-9])*(?:\.(?:[0-9](?:_?[0-9])*)?)?|\.[0-9](?:_?[0-9])*)(?:[eE][+-]?[0-9](?:_?[0-9])*)?|[A-Za-z_][A-Za-z_0-9]*|\*\*|\/\/|[+*/%,()-])/y;
const MAX_EXPRESSION_LENGTH = 512;

function normalizeMath(text) {
  const translated = text.replace(/[＋－＊／％（）．×÷✕✖０-９]/gu, character =>
    MATH_CHARACTERS.get(character) ?? String(character.codePointAt(0) - 0xff10));
  return translated.replace(/(?<=\p{Nd})\s*[xX]\s*(?=\p{Nd})/gu, '*');
}

function finite(value) {
  if (!Number.isFinite(value)) throw new RangeError('Expected a finite real value');
  return value;
}

function divide(left, right, operation) {
  if (right === 0) throw new RangeError('Division by zero');
  if (operation === '/') return left / right;
  const remainder = left % right;
  const adjust = remainder !== 0 && (remainder < 0) !== (right < 0);
  if (operation === '%') return adjust ? remainder + right : remainder;
  const quotient = (left - remainder) / right - Number(adjust);
  const lower = Math.floor(quotient);
  return quotient - lower > 0.5 ? lower + 1 : lower;
}

function operate(operation, left, right) {
  switch (operation) {
    case '+': return left + right;
    case '-': return left - right;
    case '*': return left * right;
    case '/':
    case '//':
    case '%': return divide(left, right, operation);
    case '**':
      if (Math.abs(right) > 64 || Math.abs(left) > 1_000_000) throw new RangeError('Power out of range');
      return left ** right;
  }
}

function roundDecimal(value, digits) {
  if (!Number.isInteger(digits)) throw new TypeError('Precision must be an integer');
  if (digits > 323) return value;
  if (digits < -308) return 0;

  // Convert the double to a rational so half-even uses its exact binary value.
  const buffer = new DataView(new ArrayBuffer(8));
  buffer.setFloat64(0, Math.abs(value));
  const bits = buffer.getBigUint64(0);
  const power = Number(bits >> 52n);
  const exponent = Math.max(1, power) - 1075;
  let numerator = bits & ((1n << 52n) - 1n);
  if (power > 0) numerator |= 1n << 52n;
  let denominator = 1n;
  if (exponent >= 0) numerator <<= BigInt(exponent);
  else denominator <<= BigInt(-exponent);
  if (digits >= 0) numerator *= 10n ** BigInt(digits);
  else denominator *= 10n ** BigInt(-digits);
  let rounded = numerator / denominator;
  const twiceRemainder = (numerator % denominator) * 2n;
  if (twiceRemainder > denominator || (twiceRemainder === denominator && rounded % 2n === 1n)) rounded += 1n;
  return (value < 0 ? -1 : 1) * Number(String(rounded) + 'e' + String(-digits));
}

function callArithmetic(name, args) {
  if (name === 'round' && (args.length === 1 || args.length === 2)) return roundDecimal(args[0], args[1] ?? 0);
  if (args.length === 0 && (name === 'int' || name === 'float')) return 0;
  if (args.length === 1) {
    // The sample maps this name to an identity function on an already parsed value.
    if (name === 'eval' || name === 'float') return args[0];
    if (name === 'int') return Math.trunc(args[0]);
    if (name === 'abs') return Math.abs(args[0]);
  }
  throw new SyntaxError('Unsupported arithmetic call');
}

function parseArithmetic(source) {
  if (source.length > MAX_EXPRESSION_LENGTH || /^[ \t]/u.test(source)) throw new SyntaxError('Invalid expression');
  const input = source.replace(/[ \t\r\n\f]+$/u, '');
  const scanner = new RegExp(TOKEN);
  let token;

  function advance() {
    if (scanner.lastIndex === input.length) {
      token = undefined;
      return;
    }
    const result = scanner.exec(input);
    if (!result) throw new SyntaxError('Invalid arithmetic token');
    token = result[1];
  }

  function take(expected) {
    if (token !== expected) return false;
    advance();
    return true;
  }

  function requireToken(expected) {
    if (!take(expected)) throw new SyntaxError('Expected ' + expected);
  }

  function readValue() {
    if (take('+')) return readExpression(3);
    if (take('-')) return -readExpression(3);
    if (take('(')) {
      const result = readExpression(1);
      requireToken(')');
      return result;
    }
    if (token == null) throw new SyntaxError('Expected an arithmetic value');
    const value = token;
    advance();
    if (/^[0-9.]/u.test(value)) {
      const number = value.replaceAll('_', '');
      if (/^0[0-9]*[1-9][0-9]*$/u.test(number)) throw new SyntaxError('Leading zero in integer');
      return finite(Number(number));
    }
    requireToken('(');
    const args = [];
    while (token !== ')') {
      args.push(readExpression(1));
      if (!take(',')) break;
    }
    requireToken(')');
    return finite(callArithmetic(value, args));
  }

  function readExpression(minimum) {
    let value = readValue();
    while (PRECEDENCE.get(token) >= minimum) {
      const operation = token;
      const precedence = PRECEDENCE.get(operation);
      advance();
      const right = readExpression(operation === '**' ? precedence : precedence + 1);
      value = finite(operate(operation, value, right));
    }
    return value;
  }

  advance();
  const result = readExpression(1);
  if (token !== undefined) throw new SyntaxError('Trailing arithmetic tokens');
  return result;
}

export function renderArithmetic(expression, capture) {
  const expanded = expression.replace(/g(\p{Nd}+)/gu, (_, group) =>
    capture(group).replace(/^[ \t\r\n:：=，,、|；;]+|[ \t\r\n:：=，,、|；;]+$/gu, ''));
  try {
    const result = parseArithmetic(normalizeMath(expanded));
    if (Number.isInteger(result)) return BigInt(result).toString();
    if (Math.abs(result) < 0.0001) return result.toExponential().replace(/e-(\d)$/u, 'e-0$1');
    return String(result);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError) return '';
    throw error;
  }
}
