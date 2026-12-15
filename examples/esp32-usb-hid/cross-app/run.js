'use strict';

const { readFileSync } = require('node:fs');
const { checkText } = require('./text-input.js');
const { checkPointer } = require('./pointer.js');

const scenarios = {
  key: { field: 'keyboard', value: 'a', codes: ['KeyA'] },
  ascii: { field: 'keyboard', value: 'aBc 42, .!?',
    codes: ['KeyB', 'KeyC', 'Space', 'Digit4', 'Digit2', 'Comma', 'Space', 'Period', 'Digit1', 'Slash'] },
  shift: { field: 'keyboard', value: 'aBc 42, .!?Z', codes: ['KeyZ'], shiftCode: 'KeyZ' },
  ime: { field: 'multiline', value: '你好', codes: [], composition: true },
  click: { action: 'click' },
  scroll: { action: 'scroll' },
};

function evaluate(spec, before, after) {
  const { result, measurements } = spec.action ? checkPointer(before, after, spec) :
    { result: checkText(before, after, spec) };
  return { evidence: 'dom-observation', passed: Object.values(result).every(Boolean), result, measurements };
}

function main(args) {
  const [name, beforePath, afterPath, dx, dy] = args;
  const spec = name === 'move' ? { action: 'move', dx: Number(dx), dy: Number(dy) } :
    Object.hasOwn(scenarios, name) && scenarios[name];
  const validAxis = value => Number.isInteger(value) && value >= -32768 && value <= 32767;
  if (!spec || !beforePath || !afterPath || (name === 'move' ?
    args.length !== 5 || !validAxis(spec.dx) || !validAxis(spec.dy) : args.length !== 3)) {
    throw new Error('Usage: node run.js key|ascii|shift|ime|click|scroll|move BEFORE.json AFTER.json [DX DY]');
  }
  const read = path => {
    const snapshot = JSON.parse(readFileSync(path, 'utf8'));
    return snapshot.observation || snapshot;
  };
  const verdict = evaluate(spec, read(beforePath), read(afterPath));
  console.log(JSON.stringify(verdict, null, 2));
  if (!verdict.passed) process.exitCode = 1;
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
