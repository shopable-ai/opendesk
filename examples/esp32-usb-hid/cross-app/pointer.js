'use strict';

function checkPointer(before, after, { action, dx = 0, dy = 0 }) {
  const events = after.events.slice(before.events.length);
  const find = (type, target, predicate = () => true) => events.find(event =>
    event.trusted && event.type === type && (!target || event.target === target) && predicate(event));
  const target = 'pointer-target';
  const result = {
    focus: before.focused && after.focused,
    trusted: events.length > 0 && events.every(event => event.trusted),
    noDroppedEvents: before.droppedEvents === 0 && after.droppedEvents === 0,
  };
  const measurements = {};
  if (action === 'move') {
    result.moveEvent = Boolean(find('pointermove'));
    if (before.pointer && after.pointer) {
      measurements.hidCounts = [dx, dy];
      measurements.domDeltaCssPx = [after.pointer.clientX - before.pointer.clientX,
        after.pointer.clientY - before.pointer.clientY];
    }
    result.displacement = Boolean(measurements.domDeltaCssPx && (dx !== 0 || dy !== 0) &&
      measurements.domDeltaCssPx.every((delta, axis) => Math.sign(delta) === Math.sign([dx, dy][axis])));
  } else if (action === 'click') {
    const down = find('pointerdown', target, event => event.button === 0 && event.buttons === 1);
    const up = find('pointerup', target, event => event.button === 0 && event.buttons === 0);
    const click = find('click', target, event => event.button === 0);
    result.click = after.clicks === before.clicks + 1 && Boolean(down && up && click &&
      events.indexOf(down) < events.indexOf(up) && events.indexOf(up) < events.indexOf(click));
  } else if (action === 'scroll') {
    measurements.scrollDeltaCssPx = after.scrollTop - before.scrollTop;
    result.scroll = measurements.scrollDeltaCssPx !== 0 && Boolean(find('wheel', target) && find('scroll', target));
  } else {
    throw new TypeError('Unknown pointer action: ' + action);
  }
  return { result, measurements };
}

module.exports = { checkPointer };
