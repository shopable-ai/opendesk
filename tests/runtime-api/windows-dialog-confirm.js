// Interactive Windows smoke, -ui. Use only the named test window for each
// action. Stop on the first mismatch. The last dialog checks reopening.
const cases = [
  ['Enter', 'confirm', true],
  ['Enter', 'cancel', false],
  ['Escape', 'confirm', false],
  ['Click confirm', 'cancel', true],
  ['Click cancel', 'confirm', false],
  ['Close', 'confirm', false],
  ['Enter', 'confirm', true],
];
for (const [index, [action, defaultAction, expected]] of cases.entries()) {
  const result = await Dialog.confirm({
    title: 'ODDialogQA' + index,
    message: '合成测试第一行\n第二行中文',
    confirmText: '确认测试',
    cancelText: '取消测试',
    defaultAction,
  });
  console.log('DIALOG_RESULT', index, action, defaultAction, result);
  if (result !== expected) throw new Error('Unexpected dialog result at step ' + index);
}
console.log('DIALOG_ACTIONS_PASS');
