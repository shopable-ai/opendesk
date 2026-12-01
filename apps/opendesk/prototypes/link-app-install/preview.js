'use strict';

const element = (id) => document.getElementById(id);
const sampleLink = 'https://downloads.example.com/prompt-shortcuts.zip';
const unavailableLink = 'https://downloads.example.com/unavailable/prompt-shortcuts.zip';
const differentLink = 'https://downloads.example.com/opendesk/apps/focus-timer/releases/1.2.0/macOS/universal/stable/packages/focus-timer-macos-universal.zip';
const samplePath = '/Users/demo/Downloads/prompt-shortcuts.zip';
const windowsSamplePath = 'C:\\Users\\demo\\Downloads\\prompt-shortcuts.zip';
const sampleRedirect = 'https://packages.example.com/opendesk/prompt-shortcuts.zip';
const promptApp = {name: '提示词快捷栏', version: '0.1.1-dev', id: 'com.opendesk.prompt-shortcuts.dev'};
const timerApp = {name: '专注计时器', version: '1.2.0', id: 'com.example.focus-timer'};
const samplePackages = new Map([
  [sampleLink, promptApp],
  [samplePath, promptApp],
  [windowsSamplePath.toLowerCase(), promptApp],
  ['https://downloads.example.com/get-release', promptApp],
  [differentLink, timerApp],
]);
const sampleFiles = new Map([
  [samplePath.split('/').at(-1), promptApp],
  [differentLink.split('/').at(-1), timerApp],
]);
const scenarios = {
  link: sampleLink,
  local: samplePath,
  windows: windowsSamplePath,
  different: differentLink,
  unavailable: unavailableLink,
  duplicate: sampleLink,
  save: sampleLink,
  refresh: sampleLink,
  launch: sampleLink,
};

const panels = ['source-form', 'review', 'result'].map(element);
const steps = [...document.querySelectorAll('.steps li')];
const sceneButtons = [...document.querySelectorAll('[data-scenario]')];
const source = element('source-input');
const fileInput = element('file-input');
const dropZone = element('drop-zone');
const launchButton = element('launch');
const launchStatus = element('launch-status');
const platform = (navigator.userAgentData?.platform || navigator.platform).toLowerCase();
const installedApps = new Set();
let scenario = 'link';
let stage = 0;
let pending;
let selectedFile = '';
let saveFailed = false;
let launchFailed = false;
let launchRequested = false;
let reviewedApp;

if (platform.startsWith('mac')) {
  element('menu-origin').textContent = '菜单栏中的 OpenDesk 图标';
} else if (platform.startsWith('win')) {
  element('menu-origin').textContent = '系统托盘中的 OpenDesk 图标';
  element('menu-icon').src = '../../assets/tray.ico';
  element('menu-path-help').hidden = false;
}

function showNotice(id, message) {
  const notice = element(id);
  notice.textContent = message;
  notice.hidden = !message;
}

function showSourceError(message, invalid = false, sampleScenario = '') {
  showNotice('source-error', message);
  const recovery = element('use-sample');
  recovery.hidden = !sampleScenario;
  recovery.dataset.scenario = sampleScenario;
  recovery.textContent = sampleScenario === 'local' || sampleScenario === 'windows' ? '使用本地 ZIP 样例' : '填入示例链接';
  if (invalid) source.setAttribute('aria-invalid', 'true');
  else source.removeAttribute('aria-invalid');
  source.setAttribute('aria-describedby', message ? 'source-instruction source-error' : 'source-instruction');
}

function showStage(index) {
  stage = index;
  element('window').hidden = false;
  element('closed').hidden = true;
  panels.forEach((panel, panelIndex) => { panel.hidden = panelIndex !== index; });
  steps.forEach((step, stepIndex) => {
    step.toggleAttribute('data-completed', stepIndex < index);
    step.firstElementChild.textContent = stepIndex < index ? '✓' : String(stepIndex + 1);
    if (stepIndex === index) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  });
}

function focusStageHeading(heading) {
  heading.focus({preventScroll: true});
  const bounds = heading.getBoundingClientRect();
  if (bounds.top < 0 || bounds.bottom > innerHeight) heading.scrollIntoView({block: 'nearest'});
}

function stopPending() {
  clearTimeout(pending);
  pending = undefined;
  source.readOnly = false;
  for (const id of ['continue', 'pick-file', 'cancel-source', 'back', 'install', 'close-window', 'done']) {
    element(id).disabled = false;
  }
  element('cancel-source').textContent = '取消';
  element('source-status').textContent = '';
  element('install-status').textContent = '';
  launchButton.disabled = launchRequested;
}

function setDetails(open) {
  const toggle = element('toggle-details');
  const action = open ? '收起来源详情' : '查看来源详情和应用 ID';
  toggle.closest('.review-card').toggleAttribute('data-details-open', open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', action);
  toggle.title = action;
}

function reset(nextScenario, focusTarget) {
  stopPending();
  scenario = nextScenario;
  source.value = scenarios[scenario];
  selectedFile = '';
  fileInput.value = '';
  saveFailed = false;
  launchFailed = false;
  launchRequested = false;
  reviewedApp = undefined;
  launchButton.disabled = false;
  element('launch-label').textContent = '打开应用';
  sceneButtons.forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.scenario === scenario));
  });
  showSourceError('');
  showNotice('save-error', '');
  launchStatus.textContent = '';
  setDetails(false);
  showStage(0);
  if (focusTarget) {
    focusTarget.focus();
    focusTarget.setSelectionRange(0, 0);
  }
}

function closeWindow() {
  if (pending !== undefined && stage !== 0) return;
  stopPending();
  element('window').hidden = true;
  element('closed').hidden = false;
  element('reopen').focus();
}

function resetDemo(nextScenario) {
  installedApps.clear();
  if (nextScenario === 'duplicate') installedApps.add(promptApp.id);
  reset(nextScenario, source);
}

function cancelSource() {
  if (pending === undefined) {
    closeWindow();
    return;
  }
  stopPending();
  source.focus();
}

function parseSource(value) {
  if (!value || value.length > 4096) return null;
  if (selectedFile === value) {
    return {label: '本地 ZIP · ' + value, full: value, app: sampleFiles.get(value), local: true};
  }
  const windowsPath = /^[a-z]:[\\/][^:]*$/i.test(value);
  const unixPath = value.startsWith('/') && !value.startsWith('//');
  if ((windowsPath || unixPath) && /\.zip$/i.test(value)) {
    const normalized = windowsPath ? value.replaceAll('/', '\\').toLowerCase() : value;
    const filename = (windowsPath ? value.split(/[\\/]/) : value.split('/')).at(-1);
    return {label: '本地 ZIP · ' + filename, full: value, app: samplePackages.get(normalized), local: true};
  }
  if (!/^https:\/\/[^/?#]/i.test(value) || value.includes('#') || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    const authority = value.slice('https://'.length).split(/[/?]/, 1)[0];
    if (!url.hostname || authority.includes('@') || authority.endsWith(':') || url.port === '0') return null;
    const full = url.origin + url.pathname;
    return {
      label: url.origin, full, app: samplePackages.get(full), queryOmitted: value.includes('?'),
      redirect: full === sampleLink ? sampleRedirect : '',
    };
  } catch {
    return null;
  }
}

function chooseFile(files) {
  if (!files.length || pending !== undefined) return;
  if (files.length !== 1 || !/\.zip$/i.test(files[0].name)) {
    showSourceError('来源未更换。请每次选取一个 ZIP 文件。');
    return;
  }
  selectedFile = files[0].name;
  source.value = selectedFile;
  showSourceError('');
  source.focus();
}

function checkSource(event) {
  event.preventDefault();
  if (pending !== undefined) return;
  const value = source.value.trim();
  const candidate = parseSource(value);
  if (!candidate) {
    let message = '请输入本地 ZIP 的完整路径，或不含账号密码和片段标识的 HTTPS 下载链接。';
    if (/^http:\/\//i.test(value)) {
      message = '下载链接需要 HTTPS。请获取 HTTPS 下载链接，或选取本地 ZIP 安装包。';
    } else if (value.startsWith('\\\\') || value.startsWith('//')) {
      message = '请先将 ZIP 保存到本机，再用右侧图标选取。此入口不支持网络共享或设备路径。';
    }
    showSourceError(message, true);
    source.focus();
    return;
  }
  showSourceError('');
  source.readOnly = true;
  element('continue').disabled = true;
  element('pick-file').disabled = true;
  element('cancel-source').textContent = '停止检查';
  element('source-status').textContent = '正在读取安装包…';
  element('cancel-source').focus({preventScroll: true});
  pending = setTimeout(() => {
    stopPending();
    if (installedApps.has(candidate.app?.id)) {
      showSourceError(candidate.app.name + '已安装。可从「菜单配置 → 管理本地应用」检查更新。');
      source.focus();
      return;
    }
    if (!candidate.app) {
      if (candidate.full === unavailableLink) {
        showSourceError('无法读取这个 ZIP。请核对链接或换一个来源。', false, 'link');
      } else if (candidate.local) {
        showSourceError('此 ZIP 没有模拟数据。可使用本地 ZIP 样例继续。', false, scenario === 'windows' ? 'windows' : 'local');
      } else {
        showSourceError('此来源没有模拟数据。可填入示例链接继续。', false, 'link');
      }
      source.focus();
      return;
    }
    reviewedApp = candidate.app;
    element('prompt-app-icon').hidden = reviewedApp === timerApp;
    element('timer-app-icon').hidden = reviewedApp !== timerApp;
    element('review-name').textContent = reviewedApp.name;
    element('review-version').textContent = reviewedApp.version;
    element('review-app-id').textContent = reviewedApp.id;
    element('review-source').textContent = candidate.label;
    element('review-full-label').textContent = candidate.local ? '文件路径或名称' : '来源域名与路径';
    element('review-full-source').textContent = candidate.full;
    element('query-omitted').hidden = !candidate.queryOmitted;
    element('redirect-row').hidden = !candidate.redirect;
    element('full-redirect-row').hidden = !candidate.redirect;
    element('review-redirect').textContent = candidate.redirect ? new URL(candidate.redirect).origin : '';
    element('review-full-redirect').textContent = candidate.redirect;
    showNotice('save-error', '');
    element('install').textContent = '安装应用';
    setDetails(false);
    showStage(1);
    element('review').querySelector('.stage-body').scrollTop = 0;
    focusStageHeading(element('review').querySelector('h3'));
  }, 550);
}

function install() {
  if (pending !== undefined) return;
  element('install').disabled = true;
  element('back').disabled = true;
  element('close-window').disabled = true;
  showNotice('save-error', '');
  element('install-status').textContent = '正在安装并更新菜单…';
  pending = setTimeout(() => {
    stopPending();
    if (scenario === 'save' && !saveFailed) {
      saveFailed = true;
      showNotice('save-error', '存储空间不足。释放空间后重试安装。');
      element('install').textContent = '重试安装';
      element('install').focus();
      return;
    }
    installedApps.add(reviewedApp.id);
    const refreshFailed = scenario === 'refresh';
    element('result-heading').textContent = '应用已安装';
    element('result-identity').textContent = reviewedApp.name + ' · ' + reviewedApp.version;
    element('menu-app-name').textContent = reviewedApp.name;
    element('result-icon').textContent = '✓';
    element('menu-path').hidden = refreshFailed;
    element('refresh-error').hidden = !refreshFailed;
    element('retry-menu').hidden = !refreshFailed;
    showStage(2);
    focusStageHeading(element('result-heading'));
  }, 620);
}

function launch() {
  if (pending !== undefined || launchRequested) return;
  launchButton.disabled = true;
  element('done').disabled = true;
  element('close-window').disabled = true;
  launchStatus.className = 'notice neutral';
  launchStatus.textContent = '正在请求打开' + reviewedApp.name + '…';
  pending = setTimeout(() => {
    stopPending();
    if (scenario === 'launch' && !launchFailed) {
      launchFailed = true;
      launchStatus.className = 'notice error';
      launchStatus.textContent = '未能打开' + reviewedApp.name + '。可以重试，或稍后从 OpenDesk 菜单打开。';
      element('launch-label').textContent = '重试打开';
      launchButton.focus();
      return;
    }
    launchRequested = true;
    launchButton.disabled = true;
    launchStatus.textContent = '已请求打开' + reviewedApp.name + '。';
    element('done').focus();
  }, 580);
}

source.addEventListener('input', () => {
  selectedFile = '';
  showSourceError('');
});
element('pick-file').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  chooseFile(fileInput.files);
  fileInput.value = '';
});
dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (pending === undefined) dropZone.classList.add('is-over');
});
dropZone.addEventListener('dragleave', (event) => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('is-over');
});
dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dropZone.classList.remove('is-over');
  chooseFile(event.dataTransfer.files);
});

element('source-form').addEventListener('submit', checkSource);
element('use-sample').addEventListener('click', (event) => reset(event.currentTarget.dataset.scenario, source));
element('toggle-details').addEventListener('click', ({ currentTarget }) => {
  setDetails(currentTarget.getAttribute('aria-expanded') !== 'true');
  currentTarget.scrollIntoView({ block: 'nearest' });
});
element('back').addEventListener('click', () => {
  showStage(0);
  source.focus();
});
element('install').addEventListener('click', install);
element('retry-menu').addEventListener('click', () => {
  if (pending !== undefined) return;
  element('retry-menu').hidden = true;
  element('refresh-error').hidden = true;
  element('menu-path').hidden = false;
  focusStageHeading(element('result-heading'));
});
launchButton.addEventListener('click', launch);
for (const id of ['close-window', 'done']) element(id).addEventListener('click', closeWindow);
element('cancel-source').addEventListener('click', cancelSource);
element('restart').addEventListener('click', () => resetDemo(scenario));
element('reopen').addEventListener('click', () => reset(scenario, source));
sceneButtons.forEach((button) => button.addEventListener('click', () => resetDemo(button.dataset.scenario)));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && element('window').contains(document.activeElement) && !element('window').hidden) {
    event.preventDefault();
    if (stage === 0) cancelSource();
    else closeWindow();
  }
});

reset(scenario);
