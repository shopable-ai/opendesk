'use strict';

// Review fixture. The production panel would receive these groups from Go.
const fixture = [
  ['connections', '安装', [['install', '安装 Flow…']]],
  ['tools', '工具', [['recorder', '录制自动化'], ['shortcuts', '提示词快捷栏'], ['assistant', 'AI 助手']]],
  ['scheduling', '计划', [['scheduler', '计划中心'], ['new-schedule', '新建计划…']]],
  ['diagnostics', '权限与日志', [['permissions', '系统权限'], ['log', '运行日志']]],
  ['resources', '资源', [['examples', '示例代码'], ['api', 'API 文档']]],
  ['developer', '开发者', [['developer', '开发者']]],
  ['browser', '浏览器集成', [['browser', '浏览器连接']]],
  ['support', '帮助与服务', [['support', '帮助与服务']]],
  ['about', '关于', [['about', '关于 OpenDesk']]],
];
const defaults = fixture.map(([id, title, entries]) => ({
  id, title, items: entries.map(([id, label]) => ({id, label, shown: true})),
}));
let applied = structuredClone(defaults);
let draft = structuredClone(applied);
const groups = document.querySelector('#groups');
const preview = document.querySelector('#preview');
const save = document.querySelector('#save');
const reset = document.querySelector('#reset');
const status = document.querySelector('#status');
const rowTemplate = document.querySelector('#setting-row');
const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function groupNode(group) {
  const field = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = group.title;
  field.append(legend);
  group.items.forEach((item, index) => {
    const row = rowTemplate.content.firstElementChild.cloneNode(true);
    row.dataset.id = item.id;
    row.querySelector('label span').textContent = item.label;
    const checkbox = row.querySelector('input');
    checkbox.checked = item.shown;
    checkbox.addEventListener('change', () => {
      item.shown = checkbox.checked;
      syncStatus();
    });
    const directions = [['up', '上移', -1], ['down', '下移', 1]];
    const moves = row.querySelector('.move');
    if (group.items.length < 2) moves.remove();
    else for (const [direction, label, offset] of directions) {
      const button = moves.querySelector('[data-direction="' + direction + '"]');
      const next = index + offset;
      button.setAttribute('aria-label', label + ' ' + item.label);
      button.title = label + ' ' + item.label;
      button.disabled = next < 0 || next >= group.items.length;
      button.addEventListener('click', () => {
        [group.items[next], group.items[index]] = [group.items[index], group.items[next]];
        const replacement = groupNode(group);
        field.replaceWith(replacement);
        const moved = [...replacement.querySelectorAll('.setting-row')].find(node => node.dataset.id === item.id);
        (moved.querySelector('[data-direction="' + direction + '"]:enabled') || moved.querySelector('input')).focus();
        syncStatus();
      });
    }
    field.append(row);
  });
  return field;
}

function syncStatus(message) {
  const dirty = !equal(draft, applied);
  save.disabled = !dirty;
  reset.disabled = equal(draft, defaults);
  status.textContent = message || (dirty ? '有未保存的更改。' : '没有未保存的更改。');
}

function renderPreview() {
  const labels = applied.map(group => group.items.filter(item => item.shown).map(item => item.label));
  preview.replaceChildren(...[['显示主窗口'], ...labels, ['语言', '菜单配置…', '退出']].filter(group => group.length).map(group => {
    const list = document.createElement('ul');
    for (const label of group) {
      const row = document.createElement('li');
      row.textContent = label;
      list.append(row);
    }
    return list;
  }));
}

reset.addEventListener('click', () => {
  draft = structuredClone(defaults);
  groups.replaceChildren(...draft.map(groupNode));
  syncStatus(equal(draft, applied) ? '已撤销草稿，菜单仍为默认布局。' : '已恢复默认草稿，保存后应用。');
  (save.disabled ? groups.querySelector('input') : save).focus();
});
save.addEventListener('click', () => {
  const hadFocus = document.activeElement === save;
  applied = structuredClone(draft);
  renderPreview();
  syncStatus('示例菜单已更新。');
  if (hadFocus) status.focus();
});
groups.replaceChildren(...draft.map(groupNode));
renderPreview();
syncStatus();
