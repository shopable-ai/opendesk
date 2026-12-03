import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const html = readFileSync(new URL('../../apps/screen-recorder/native-spotlight.html', import.meta.url), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];

function editor() {
  const nodes = new Map(), keys = new Map(), messages = [];
  let receive;
  function node(id) {
    if (!nodes.has(id)) {
      const listeners = new Map();
      nodes.set(id, {id, style: {}, dataset: {}, attrs: new Map(), clientHeight: 200,
        addEventListener: (name, handler) => listeners.set(name, handler),
        dispatch: (name, event = {}) => listeners.get(name)(event),
        getBoundingClientRect: () => ({left: 10, top: 20, width: 400, height: 200}),
        setAttribute(name, value) { this.attrs.set(name, value); },
        removeAttribute(name) { this.attrs.delete(name); },
        focus() {},
      });
    }
    return nodes.get(id);
  }
  runInNewContext(script, {
    document: {getElementById: node, addEventListener: (name, handler) => keys.set(name, handler)},
    ResizeObserver: class { observe() {} },
    window: {OpenDeskApp: {postMessage: value => messages.push(structuredClone(value)), onMessage: handler => receive = handler}},
  });
  return {node, keys, messages, receive};
}

test('Spotlight preview computes radius from height and keeps fixed coordinates across modes', () => {
  const {node, keys, messages, receive} = editor();
  const settings = {enabled: true, mode: 'fixed', radius: 23, opacity: 65, x: 0.4, y: 0.5};
  receive({type: 'initialize', settings, available: true});
  const preview = node('preview'), mode = node('mode');
  assert.equal(preview.tabIndex, 0);
  assert.ok(node('mask').style.background.includes('at 40% 50%, transparent 46px, rgba(0,0,0,0.65)'));
  preview.dispatch('click', {clientX: 210, clientY: 20});
  preview.dispatch('keydown', {key: 'ArrowRight', preventDefault() {}});
  preview.dispatch('keydown', {key: 'ArrowDown', shiftKey: true, preventDefault() {}});
  preview.dispatch('keydown', {key: 'ArrowUp', shiftKey: true, preventDefault() {}});
  preview.dispatch('keydown', {key: 'ArrowUp', preventDefault() {}});
  assert.equal(preview.attrs.get('aria-label'), '固定位置，横向 52%，纵向 0%');
  mode.value = 'follow';
  mode.dispatch('input');
  preview.dispatch('pointermove', {clientX: 310, clientY: 170});
  assert.match(node('mask').style.background, /at 75% 75%/);
  assert.equal(preview.tabIndex, -1);
  node('apply').onclick();
  assert.equal(node('apply').disabled, true);
  assert.deepEqual(messages[0], {type: 'apply', settings: {...settings, mode: 'follow', x: 0.52, y: 0}});
  keys.get('keydown')({key: 'Escape', preventDefault() {}});
  assert.deepEqual(messages[1], {type: 'cancel'});
});
