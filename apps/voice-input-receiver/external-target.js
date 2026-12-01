'use strict';

async function bindTextEditWindow(title) {
  const exePath = '/System/Applications/TextEdit.app/Contents/MacOS/TextEdit';
  const capabilities = Accessibility.getCapabilities();
  if (!capabilities.hostAuthorization.enabled || !capabilities.permission.granted ||
      !capabilities.implementation.actions.insertText) {
    throw Error('请使用支持定向输入的 macOS OpenDesk，并开启辅助功能权限。');
  }
  const exactWindow = await window.get({exePath, title});
  if (!exactWindow) throw Error('找不到此标题的 TextEdit 窗口。');
  const editor = await Accessibility.find({role: 'textField'}, {within: exactWindow});
  if (!editor || editor.nativeRole !== 'AXTextArea') {
    if (editor) await Accessibility.release(editor);
    throw Error('窗口需要一个可识别的 TextEdit 编辑区。');
  }
  return {
    title,
    release: () => Accessibility.release(editor),
    async insert(value, allowed) {
      let current;
      try {
        current = await window.current(exactWindow);
      } catch (error) {
        throw {actionState: 'not_started', code: 'STALE_TARGET'};
      }
      if (!current || current.title !== title) throw {actionState: 'not_started', code: 'STALE_TARGET'};
      if (!allowed()) VoiceReceiverCore.fail(503, 'REQUEST_STOPPED');
      const result = await Accessibility.perform(editor, {action: 'insertText', value}, {timeout: 3000});
      if (result?.actionState === 'not_started') throw {actionState: 'not_started', code: result.code || 'NOT_READY'};
      if (result?.actionState !== 'acknowledged') throw Error('Input result is unknown');
    },
  };
}

globalThis.VoiceReceiverBindTextEditWindow = bindTextEditWindow;
