'use strict';

function checkText(before, after, { field, value, codes, shiftCode, composition = false }) {
  const events = after.events.slice(before.events.length);
  const check = (type, predicate = () => true) => events.some(event =>
    event.trusted && event.target === field && event.type === type && predicate(event));
  const edges = events.filter(event => (event.type === 'keydown' || event.type === 'keyup') &&
    !/^Shift(Left|Right)$/.test(event.code));
  const expectedEdges = codes.flatMap(code => ['keydown:' + code, 'keyup:' + code]);
  const actualEdges = edges.map(event => event.type + ':' + event.code);
  const result = {
    value: after[field] === value,
    focus: before.activeElement === field && after.activeElement === field && before.focused && after.focused,
    release: before.heldKeys.length === 0 && after.heldKeys.length === 0,
    trusted: events.length > 0 && events.every(event => event.trusted),
    noDroppedEvents: before.droppedEvents === 0 && after.droppedEvents === 0,
    keyEdges: edges.every(event => !event.repeat) &&
      (codes.length === 0 || JSON.stringify(expectedEdges) === JSON.stringify(actualEdges)),
    editEvents: check('beforeinput') && check('input'),
  };
  if (shiftCode) result.shift = check('keydown', event => event.code === shiftCode && event.shiftKey);
  if (composition) {
    result.composition = ['compositionstart', 'compositionupdate', 'compositionend'].every(type => check(type)) &&
      before.composition === null && after.composition === null;
  }
  return result;
}

module.exports = { checkText };
