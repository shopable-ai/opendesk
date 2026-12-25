'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {runtime, root} = require('./runtime');

async function verify() {
  const child = spawn('go', ['run', '-mod=readonly', '-tags', 'voice_fixture', path.join(__dirname, 'main.go')],
    {cwd: root, env: {...process.env, GOPROXY: 'off', GOTOOLCHAIN: 'local'}, stdio: ['pipe', 'pipe', 'inherit']});
  const exit = once(child, 'close');
  const replies = createInterface({input: child.stdout})[Symbol.asyncIterator]();
  async function read() {
    const reply = await replies.next();
    if (reply.done) throw Error('Synthetic receiver stopped before completion');
    return JSON.parse(reply.value);
  }
  try {
    const actions = [];
    const app = await runtime({draft: {async control(action, argument) {
      actions.push(action);
      if (action === 'bind') return;
      if (action === 'allowed') child.stdin.write(JSON.stringify(argument) + '\n');
      if (action === 'complete') child.stdin.write(argument + '\n');
      if (!['take', 'allowed', 'complete'].includes(action)) throw Error('Unexpected action');
      return read();
    }}});
    await app.poll();
    child.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0);
    assert.deepEqual(actions, ['bind', 'take', 'allowed', 'complete']);
    const expected = '原文\n# 合成文稿 🧪\nEnglish 与中文\n';
    assert.deepEqual(app.writes, [expected]);
    assert.equal(app.state('draft').value, expected);
    assert.match(app.state('delivery-status').text, /手机投递已写入/);
    console.log('PASS  Synthetic TLS 1.3 + CPace → authorization → bound panel → exact readback → receipt → replay → revoke');
  } finally {
    child.stdin.end();
    await exit;
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
