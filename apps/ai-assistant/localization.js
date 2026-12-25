(function installAssistantLocalization(global) {
  'use strict';

  const locale = global.System.product.locale;
  const entries = [
    ['common.close', '关闭'], ['common.cancel', '取消'], ['common.refresh', '刷新'],
    ['common.open', '打开'], ['common.delete', '删除'], ['common.restore', '恢复'],
    ['common.save', '保存'], ['common.stop', '停止'], ['common.run', '运行'],
    ['common.status', '状态'], ['common.loading', '正在加载…'], ['common.error', '失败'],
    ['assistant.title', 'AI 助手'], ['assistant.newConversation', '新建对话'],
    ['assistant.recent', '最近对话'], ['assistant.archived', '已归档'],
    ['assistant.noArchived', '暂无已归档对话'], ['assistant.more', '查看更多'],
    ['assistant.newTitle', '新对话'], ['assistant.localSession', '本地会话'],
    ['assistant.titlePlaceholder', '对话标题'], ['assistant.saveTitle', '保存标题'],
    ['assistant.archiveCurrent', '归档当前对话'], ['assistant.archive', '归档'],
    ['assistant.modelLoading', '正在读取模型配置…'], ['assistant.historyLocal', '会话历史保存在本地。'],
    ['assistant.refreshModel', '刷新模型配置状态'], ['assistant.connectionHelp', '查看连接说明'],
    ['assistant.messageEmpty', '点击“发送”才会提交消息。回车换行，草稿自动保存在本机。'],
    ['assistant.saveDraft', '保存草稿'],
    ['assistant.draftSaved', '草稿已保存在本机'],
    ['assistant.draftSaving', '正在保存草稿…'],
    ['assistant.draftCleared', '草稿已清空'],
    ['assistant.noDraft', '当前没有草稿'],
    ['assistant.draftFailure', '草稿未保存。请检查磁盘空间和写入权限，再点“保存草稿”。'],
    ['assistant.draftReadFailure', '无法读取草稿，请重试。'],
    ['assistant.emptyMessage', '请输入消息后再发送。'],
    ['assistant.emptyTitle', '请填写对话标题后再保存。'],
    ['assistant.titleSaved', '对话标题已保存'],
    ['assistant.refreshed', '已刷新本机配置，未发起模型请求。'],
    ['assistant.confirmDelete', '确认删除'],
    ['assistant.composerHint', '直接描述需求；发送不会自动运行脚本、命令或桌面动作。'],
    ['assistant.composerPlaceholder', '描述你想完成的事'],
    ['assistant.chatHistory', '聊天记录'], ['assistant.message', '聊天消息'],
    ['assistant.messagePlaceholder', '输入消息。发送只由按钮触发，输入法确认不会自动发送。'],
    ['assistant.noActions', '普通聊天不会运行脚本、命令或桌面动作。'],
    ['assistant.stopRequest', '停止当前请求'], ['assistant.send', '发送消息'],
    ['assistant.sendShort', '发送'], ['assistant.stopShort', '停止'],
    ['assistant.pending', '处理中'], ['assistant.stopping', '正在停止'],
    ['assistant.stopped', '已停止'], ['assistant.interrupted', '已中断'],
    ['assistant.generating', '正在生成回复…'], ['assistant.user', '你'],
    ['assistant.openConversation', '打开对话'], ['assistant.restoreConversation', '恢复对话'],
    ['assistant.restoreAndOpen', '恢复并打开对话'], ['assistant.conversation', '对话'],
    ['assistant.recentMore', '查看更多最近对话'], ['assistant.earlierRecent', '更早的最近对话'],
    ['assistant.earlierConversation', '更早的对话…'], ['assistant.archivedMore', '查看更多已归档对话'],
    ['assistant.earlierArchived', '更早的已归档对话'], ['assistant.earlierArchive', '更早的归档…'],
    ['assistant.oneRequest', '当前仅允许一个在途模型请求；仍可切换会话并编辑、保存其他草稿。'],
    ['assistant.hideConnectionHelp', '隐藏连接说明'], ['assistant.modelUnknown', '模型状态未知'],
    ['assistant.historyNeverResends', '会话历史保存在本地；查看历史不会自动重新发送。'],
    ['assistant.requestStopping', '正在停止此对话的请求'], ['assistant.requestGettingReply', '此对话正在获取回复'],
    ['assistant.otherConversation', '其他对话'], ['assistant.saveFailed', '保存失败：'],
    ['assistant.requestStopped', '请求已停止。'], ['assistant.requestStoppedLateDropped', '请求已停止；迟到回复已丢弃。'],
    ['assistant.requestFailed', '请求失败：'], ['assistant.noConversation', '没有可发送的当前会话'],
    ['assistant.requestBusy', '已有请求正在处理；可以切换会话或编辑其他草稿，但不能创建隐形队列。'],
    ['assistant.recoveredInterrupted', '个上次未完成请求标记为中断；没有自动重发。'],
    ['assistant.recoveredPrefix', '已将 '],
  ].sort((left, right) => right[1].length - left[1].length);

  function translate(value) {
    if (typeof value !== 'string') return value;
    for (const [key, fallback] of entries) {
      if (value.includes(fallback)) value = value.split(fallback).join(locale.translate(key, fallback));
    }
    return value;
  }

  // Translate presentation patches only. Runtime event IDs and values such
  // as the unsent composer draft pass through untouched.
  function presentation(patch) {
    const result = {...patch};
    for (const key of ['title', 'label', 'text', 'placeholder', 'html']) {
      if (typeof patch[key] === 'string') result[key] = translate(patch[key]);
    }
    if (patch.content) result.content = presentation(patch.content);
    if (Array.isArray(patch.items)) result.items = patch.items.map(presentation);
    if (Array.isArray(patch.options)) result.options = patch.options.map(presentation);
    return result;
  }

  function localized(target, method, wrap) {
    return new Proxy(target, {get(object, key) {
      const value = object[key];
      if (key === method) return (...args) => wrap(value.bind(object), ...args);
      return typeof value === 'function' ? value.bind(object) : value;
    }});
  }

  global.OpenDeskAssistantUI = localized(global.ui, 'createWindow', async (create, spec) => {
    const window = await create(presentation(spec));
    return localized(window, 'control', (control, id) => {
      const handle = control(id);
      return localized(handle, 'update', (update, patch) => update(presentation(patch)));
    });
  });
})(globalThis);
