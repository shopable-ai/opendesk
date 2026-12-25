'use strict';

// Reuse the existing in-memory Runtime doubles without registering its tests.
// Keep the original filename so its package/resource paths remain unchanged.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const filename = path.resolve(__dirname, '../codex-prompt-shortcuts.test.cjs');
let source = fs.readFileSync(filename, 'utf8');
function seam(before, after) {
  assert.equal(source.split(before).length, 2, 'fixture seam changed: ' + before);
  source = source.replace(before, after);
}
// Supply optional host capabilities/quit receipts, not application behavior.
seam("guardQuit:true,mainWindowId:'promptToolbar'",
  "guardQuit:true,dockReopen:linkedMac.dockReopen===true,mainWindowId:'promptToolbar'");
seam('onAction(handler,{guardQuit}){assert.equal(guardQuit,true);appAction=handler;}',
  'quit(){linkedMac.onQuit?.();},onAction(handler,{guardQuit}){assert.equal(guardQuit,true);appAction=handler;}');
// This unused eager model is for the original suite, not fixture consumers.
seam('const model = harness();', 'const model = null;');
// Observe even transient show requests during run(), before harness returns.
seam('env.active=linkedMac.active;', 'env.active=linkedMac.active;hooks.beforeShow=linkedMac.beforeShow;');
// A native show revoked before commit returns an unchanged hidden readback.
// The callback implements a host protocol double, not a production JS guard.
seam('if(hooks.beforeShow)await hooks.beforeShow(panel);',
  'if(hooks.beforeShow&&await hooks.beforeShow(panel)===false)return clone(state);');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = Module._nodeModulePaths(path.dirname(filename));
const originalRequire = loaded.require.bind(loaded);
loaded.require = id => id === 'node:test' ? () => {} : originalRequire(id);
loaded._compile(source + '\nmodule.exports={harness,library,prompt,codex,clone,error,dockFixture,dockPagingLibrary,dockButtonId,dockPromptButtons,settlePositionDrag};', filename);
module.exports = loaded.exports;
