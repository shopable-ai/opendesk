// Parent-owned live gate; from repository root, after refreshing the native host:
// ./dist/opendesk -ui -script-text "await (0,eval)(File.read('tests/runtime-api/trusted-app-window.js'))" -console-mode script
// Windows uses ./dist/opendesk.exe with the same arguments and its matching UI host.
// script-text deliberately keeps the content root at the repository root;
// all generated HTML/evidence remains under .runtime/, never tests/.
(async () => {
  'use strict';
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const rejected = async (fn, code) => {
    let caught;
    try { await fn(); } catch (error) { caught = error; }
    assert(caught && caught.code === code, 'expected ' + code + ', got ' + caught);
  };
  assert(typeof ui.createTrustedWindow === 'function', 'trusted entry missing');
  let caps = ui.getCapabilities();
  const position = { mode: 'absolute', bounds: { x: 120, y: 120, width: 380, height: 480 } };
  const spec = { id: 'trustedA', position, content: { file: '.runtime/tests/trusted-app-window/app.html', sha256: '0'.repeat(64) } };
  if (!caps.enabled) {
    await rejected(() => ui.createTrustedWindow(spec), 'UI_DISABLED');
    console.log('TRUSTED_APP_WINDOW_DISABLED_OK'); return;
  }
  await rejected(() => ui.createTrustedWindow({ ...spec, trusted: true }), 'INVALID_SPEC');
  await rejected(() => ui.createTrustedWindow({ ...spec, allowChromeChange: true }), 'INVALID_SPEC');
  for (const field of ['html', 'css', 'assets', 'controls', 'trust']) {
    await rejected(() => ui.createTrustedWindow({ ...spec, content: { ...spec.content, [field]: null } }), 'INVALID_SPEC');
  }
  await rejected(() => ui.createWindow({ ...spec, trustedContent: { html: '<script></script>' } }), 'INVALID_SPEC');
  const windowsPlatform = caps.platform === 'windows';
  const observePicker = windowsPlatform && System.getEnv('OPENDESK_TRUSTED_TEST_PICKER') === '1';
  const probeOrigin = windowsPlatform ? System.getEnv('OPENDESK_TRUSTED_TEST_PROBE_ORIGIN', '') : '';
  assert(!probeOrigin || /^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(probeOrigin), 'probe requires a local IPv4 endpoint');
  if (windowsPlatform) {
    caps = await ui.probeCapabilities();
    assert(ui.getCapabilities().window.trustedWindow === caps.window.trustedWindow, 'negotiated capability was not cached');
  }
  if (!windowsPlatform && !caps.window.trustedWindow) {
    await rejected(() => ui.createTrustedWindow(spec), 'UNSUPPORTED_CAPABILITY');
    console.log('TRUSTED_APP_WINDOW_UNSUPPORTED_OK'); return;
  }
  (0, eval)(File.read('tests/runtime-api/crypto.js'));
  const root = '.runtime/tests/trusted-app-window';
  File.ensureDir(root);
  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><button id="click">React-compatible local app</button><script>
    const api=window.OpenDeskApp;
    let seen=0;
    api.onMessage(value=>{
      if(value&&value.command==='null'){api.postMessage(null);return;}
      if(value&&value.command==='probe'){const violations=[];const violation=e=>violations.push(e.effectiveDirective);addEventListener('securitypolicyviolation',violation);let invalid=0;for(const v of [undefined,()=>1,NaN,{v:undefined}]){try{api.postMessage(v);}catch(e){invalid++;}}let evalBlocked=false;try{eval('1');}catch(e){evalBlocked=true;}fetch('https://opendesk.invalid/blocked').then(()=>api.postMessage({probeFailed:true}),()=>setTimeout(()=>{removeEventListener('securitypolicyviolation',violation);api.postMessage({invalid,evalBlocked,connectBlocked:violations.includes('connect-src'),violations});},100));return;}
      if(value&&value.command==='navigate'){location.href='https://opendesk.invalid/escape';return;}
      if(value&&value.command==='popup'){window.open('https://opendesk.invalid/escape');return;}
      api.postMessage({value,seen:++seen,globals:[typeof File.read,typeof Runtime,typeof desktop,typeof ui],bridge:typeof api.onMessage});
    });
    document.querySelector('button').onclick=()=>api.postMessage({clicked:true});
  </script></body></html>`;
  File.write(spec.content.file, windowsPlatform ? File.read('tests/runtime-api/custom-ui/trusted-windows.html') : html);
  spec.content.sha256 = RuntimeAPICrypto.hashFile(spec.content.file);
  await rejected(() => ui.createTrustedWindow({ ...spec, content: { ...spec.content, sha256: '' } }), 'INVALID_SPEC');
  await rejected(() => ui.createTrustedWindow({ ...spec, content: { ...spec.content, sha256: '0'.repeat(64) } }), 'INVALID_SPEC');
  await rejected(() => ui.createTrustedWindow({ ...spec, content: { ...spec.content, file: '../escape.html' } }), 'INVALID_SPEC');
  await rejected(() => ui.createWindow({ id: 'restrictedScript', position, content: { html: '<script>1</script>' } }), 'INVALID_SPEC');
  if (windowsPlatform && !caps.window.trustedWindow) {
    await rejected(() => ui.createTrustedWindow(spec), 'UNSUPPORTED_CAPABILITY');
    console.log('TRUSTED_APP_WINDOW_UNSUPPORTED_OK'); return;
  }
  const windows = [];
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function nextEvent(window, type) {
    return new Promise((resolve, reject) => {
      const off = window.on(type, event => { clearTimeout(timer); off(); resolve(event); });
      const timer = setTimeout(() => { off(); reject(new Error(type + ' timeout')); }, 5000);
    });
  }
  async function exchange(window, value) {
    const response = nextEvent(window, 'message');
    const [event] = await Promise.all([response, window.postMessage(value)]);
    return event.value;
  }
  try {
    let ordinaryEvents = 0;
    if (windowsPlatform) {
      await rejected(() => ui.createWindow({ id: 'restrictedHandler', position, content: { html: '<button onclick="1">Blocked</button>' } }), 'INVALID_SPEC');
      const ordinary = await ui.createWindow({ id: 'ordinary', position, content: { html: '<button id="plain">Restricted native window</button>' } });
      windows.push(ordinary);
      ordinary.on('message', () => { ordinaryEvents++; });
      assert(typeof ordinary.postMessage === 'undefined', 'ordinary surface exposed the trusted bridge');
      assert((await ordinary.show()).visible && ordinary.controls().some(control => control.id === 'plain'), 'ordinary surface startup failed');
      await rejected(() => ordinary.setBounds({...position.bounds, chrome:'none'}), 'UNSUPPORTED_CAPABILITY');
      await rejected(() => ui.createTrustedWindow({ ...spec, id: 'unsupportedChrome', kind: 'floating', chrome: 'none' }), 'UNSUPPORTED_CAPABILITY');
    }
    const a = await ui.createTrustedWindow(spec); windows.push(a);
    assert(Array.isArray(a.controls()) && a.controls().length === 0, "trusted controls must be empty");
    for (const chrome of ['invalid', null, '', true]) {
      await rejected(() => a.setBounds({...position.bounds, chrome}), 'INVALID_SPEC');
    }
    await rejected(() => a.setBounds({...position.bounds, chrome:'none'}), 'UNSUPPORTED_CAPABILITY');
    if (windowsPlatform) {
      await a.setAlwaysOnTop(true);
      const small = await a.setBounds({...position.bounds, width:304, height:54});
      assert(small.chrome === 'system', 'small topmost window lost system chrome');
      await a.setAlwaysOnTop(false);
    }
    await a.setSize(380, 480);
    if (windowsPlatform) {
      await rejected(() => a.setDraggable(false), 'UNSUPPORTED_CAPABILITY');
      await rejected(() => a.show({focus: true}), 'UNSUPPORTED_CAPABILITY');
      assert((await a.show()).visible, 'Windows system window did not show');
    } else await a.setDraggable(false);
    if (observePicker) {
      let activations = 0, selections = 0;
      const off = a.on('message', ({value}) => {
        if (value?.pickerActivated) activations++;
        if (Number.isInteger(value?.fileSelected)) selections++;
      });
      console.log('PICKER_READY: click the file input once within 20 seconds');
      await wait(20000);
      off();
      assert(activations === 1 && selections === 0, 'picker event counts ' + JSON.stringify({activations, selections}));
      console.log('PICKER_EVENTS ' + JSON.stringify({activations, selections}));
    }
    const b = await ui.createTrustedWindow({ ...spec, id: 'trustedB', kind: windowsPlatform ? 'normal' : 'floating' }); windows.push(b);
    if (windowsPlatform) assert((await b.show()).visible, 'second Windows system window did not show');
    // Snapshot integrity: subsequent filesystem writes must not change the loaded bytes.
    File.write(spec.content.file, '<script>throw Error("mutated")</script>');
    const payload = { text: '</script>\u2028\u2029 " \\', list: [null, true, 1] };
    const answer = await exchange(a, payload);
    assert(answer.value.text === payload.text && JSON.stringify(answer.value.list) === JSON.stringify(payload.list) && Object.keys(answer.value).length === 2, 'data encoding changed');
    assert(answer.globals.every(value => value === 'undefined'), 'Runtime authority leaked');
    assert(answer.bridge === 'function', 'page bridge missing');
    const count = {a: 0, b: 0};
    a.on('message', () => { count.a++; });
    b.on('message', () => { count.b++; });
    assert(await exchange(a, { command: 'null' }) === null, 'root JSON null lost');
    const probe = await exchange(a, { command: 'probe', probeOrigin });
    assert(probe.invalid === (windowsPlatform ? 8 : 4) && probe.evalBlocked && probe.connectBlocked, 'page JSON/CSP boundary failed');
    if (windowsPlatform) {
      assert(probe.violations.includes('connect-src') && probe.violations.some(name => name.startsWith('script-src')) && probe.violations.includes('img-src'), 'CSP did not reject the connection, external script and neighboring image');
      assert([probe.peerConnection, probe.filePicker, probe.menu, probe.focusOwner].every(value => value === 'undefined'), 'Windows page exposed an excluded capability');
    }
    await exchange(a, null);
    assert(count.a === 3 && count.b === 0 && ordinaryEvents === 0, 'unexpected message or cross-window delivery');
    if (windowsPlatform) {
      assert((await exchange(b, 'second surface')).seen === 1, 'second window did not have independent page state');
      assert(count.a === 3 && count.b === 1, 'reverse cross-window delivery');
      assert((await exchange(a, {command: 'boundary'})) === '€'.repeat(21844) + 'ab', 'exact 64 KiB UTF-8 payload changed');
    }
    for (const value of [undefined, () => 1, { value: undefined }, NaN, 'x'.repeat(65536)]) {
      await rejected(() => a.postMessage(value), 'INVALID_SPEC');
    }
    const cycle = {}; cycle.self = cycle;
    await rejected(() => a.postMessage(cycle), 'INVALID_SPEC');
    await a.postMessage({ command: 'navigate' });
    await a.postMessage({ command: 'popup' });
    await wait(100);
    assert((await exchange(a, 'still here')).value === 'still here', 'navigation escaped');
    if (windowsPlatform) {
      assert(count.a === 5 && count.b === 1 && ordinaryEvents === 0, 'negative probes leaked messages');
      const closed = nextEvent(a, 'close');
      await a.postMessage({command: 'source-change'});
      assert((await closed).reason === 'document-changed', 'source change did not revoke and close the bridge');
      const floodClosed = nextEvent(b, 'close');
      await b.postMessage({command: 'flood'});
      assert((await floodClosed).reason === 'message-rate-limit' && count.b > 1 && count.b < 65, 'message flood did not revoke its window');
      assert((await windows[0].getState()).visible && ordinaryEvents === 0, 'trusted browser shutdown affected the ordinary window');
    } else await a.close();
    await rejected(() => a.postMessage(null), 'INVALID_STATE');
    const result = { trustedAppWindow: 'passed', protocol: caps.protocolVersion, platform: caps.platform, messageCounts: {...count, ordinary: ordinaryEvents} };
    File.write(root + '/result.json', JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
  } finally { for (const window of windows) await window.close(); }
})();
