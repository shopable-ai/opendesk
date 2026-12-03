'use strict';

if (typeof HardwareKeyboard === 'undefined' || typeof HardwareKeyboard.status !== 'function') {
  console.log(JSON.stringify({ state: 'runtime_api_unavailable' }));
  throw new Error('Run this script with an OpenDesk Runtime that includes HardwareKeyboard in a trusted local CLI execution.');
}

const result = HardwareKeyboard.status();
// The held-cancel runner reads the deviceId receipt key.
const receipt = result.device ? { ...result, deviceId: result.device.id } : result;
console.log(JSON.stringify(receipt));
if (result.state !== 'ready') throw new Error('HardwareKeyboard is unavailable: ' + result.state);
