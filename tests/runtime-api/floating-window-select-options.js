// Run from the repository root:
// ./dist/opendesk -ui -script tests/runtime-api/floating-window-select-options.js -console-mode script
'use strict';

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const expectSyncError = (code, run) => {
  try { run(); } catch (error) {
    assert(error.code === code, 'Expected ' + code + ', got ' + error.code);
    return;
  }
  throw new Error('Expected ' + code);
};

const toolbar = new FloatingWindow();
const ordinary = [{ value: 'system', label: 'System' }, { value: 'mic', label: 'Mic' }];
toolbar.addSelect('ordinary', 'Ordinary', { options: ordinary });
const options = [
  { value: 'system', label: 'System', disabled: true },
  { value: 'mic', label: 'Mic', separatorBefore: true },
  { value: 'both', label: 'Both' },
];
expectSyncError('INVALID_SPEC', () => toolbar.addSegmentedControl('segments', 'Segments', { options }));
expectSyncError('INVALID_SPEC', () => toolbar.addSelect('invalid', 'Invalid', {
  options: [{ ...ordinary[0], separatorBefore: 'yes' }, ordinary[1]],
}));

if (ui.getCapabilities().platform === 'darwin') {
  toolbar.addSelect('audio', 'Audio', { options });
  expectSyncError('INVALID_SPEC', () => toolbar.addSelect('invalid', 'Invalid', { options, value: 'system' }));
  expectSyncError('INVALID_SPEC', () => toolbar.addSelect('invalid', 'Invalid', {
    options: ordinary.map(option => ({ ...option, disabled: true })),
  }));
  expectSyncError('INVALID_SPEC', () => toolbar.updateControl('audio', { value: 'system' }));
  expectSyncError('INVALID_SPEC', () => toolbar.updateControl('audio', { options: ordinary }));
  const initial = await toolbar.getControlState('audio');
  assert(initial.value === 'mic' && initial.renderedValue === 'mic', 'Default must skip disabled options');
  assert(initial.options.length === 3 && initial.options[0].disabled === true && initial.options[1].separatorBefore === true,
    'Readback must preserve flags, bounds, and option order');
  const updated = await toolbar.updateControl('audio', { value: 'both', disabled: true });
  assert(updated.value === 'both' && updated.disabled && updated.options[1].separatorBefore,
    'Updating the whole control must preserve its option flags');
} else {
  expectSyncError('UNSUPPORTED_CAPABILITY', () => toolbar.addSelect('audio', 'Audio', { options }));
}

const legacy = await toolbar.getControlState('ordinary');
assert(legacy.value === 'system' && legacy.options.length === ordinary.length,
  'Options without flags must retain their original default and count');
assert(legacy.options.every((option, index) => option.value === ordinary[index].value &&
  option.label === ordinary[index].label && Object.keys(option).length === 2),
  'Options without flags must retain their original public shape');
await toolbar.close();
console.log('Floating Select declaration and readback checks passed');
