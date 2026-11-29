(() => {
  'use strict';

  // Remote presentation can override only the two introductory strings.
  const strings = {
    language: ['Language', '语言'], help: ['Help', '帮助'],
    helpDetails: ['Help and version details', '帮助与版本详情'],
    keyboardHelp: ['Use Tab to move between controls and Enter to select a prompt. In the editor, press Command+S or Control+S to save. Escape closes a confirmation dialog.', '按 Tab 在控件之间移动，按 Enter 选择提示词。在编辑区按 Command+S 或 Control+S 保存。按 Escape 关闭确认对话框。'],
    heading: ['Prompt Shortcuts', '提示词快捷栏'],
    subtitle: ['Manage the prompts on your OpenDesk shortcut bar.', '管理 OpenDesk 快捷栏中显示的提示词。'],
    locked: ['Access is locked', '访问已锁定'],
    applyHelp: ['OpenDesk must approve this tab before it can see your prompt library.', '在 OpenDesk 中批准此标签页后，才能查看提示词库。'],
    apply: ['Request access', '申请访问'], check: ['Check availability', '检查可用性'], stopPairing: ['Cancel request', '取消申请'],
    pairHeading: ['Approve in Prompt Shortcuts', '在提示词快捷栏中批准'],
    pairRound: ['Pairing round', '配对轮次'],
    pairHelp: ['In Finder, reopen the Prompt Shortcuts app. In its Browser Access window, verify the address and library, enter this code, and choose read-only or read and write. Approve, then return to this tab.', '在 Finder 中重新双击「提示词快捷栏」应用。在「浏览器访问」窗口核对地址和库，输入下方代码，选择只读或读写。批准后回到此标签页。'],
    reloadLibrary: ['Reload library', '重新读取库'], export: ['Download backup', '下载备份'], import: ['Import backup…', '导入备份…'], lock: ['Lock tab', '锁定标签页'],
    pendingHeading: ['Save outcome needs verification', '提交结果待核对'],
    pendingHelp: ['Check the previous operation before making another change. Checking will not submit it again.', '继续修改前请先核对上次提交。核对不会再次提交。'],
    reconcile: ['Check previous operation', '核对上次提交'], draftRecovery: ['Draft recovery', '草稿恢复'],
    checkReceipt: ['Check latest operation result', '查看最近一次提交结果'],
    restoreLocal: ['Restore edits from this tab', '恢复本页的编辑'], restore: ['Restore checkpoint', '恢复检查点'], discardDraft: ['Discard checkpoint…', '丢弃检查点…'],
    prompts: ['Prompts', '提示词'], newPrompt: ['New prompt', '新增提示词'], empty: ['No prompts yet. Add one or import a backup.', '还没有提示词。可以新增或导入备份。'],
    up: ['Move up', '上移'], down: ['Move down', '下移'], editor: ['Prompt details', '提示词详情'],
    noSelection: ['Select a prompt to see its details.', '选择一条提示词即可查看详情。'],
    name: ['Name', '名称'], label: ['Bar label', '竖栏短标签'], labelHelp: ['1–2 visible characters', '1–2 个可见字素'],
    body: ['Prompt text', '提示词正文'], enabled: ['Show on shortcut bar', '在竖栏显示'],
    conflictHeading: ['The library changed', '库已发生变化'],
    conflictHelp: ['Compare the latest saved prompt with your edits above. Load the saved version, explicitly base your edits on it, or save your edits as a new prompt.', '将上面的草稿与下方的磁盘版本比较。你可以载入磁盘版本、确认基于最新版本保留编辑，或将草稿另存为新提示词。'],
    acceptDisk: ['Use saved version', '使用磁盘版本'], merge: ['Keep edits on latest version', '基于最新版本保留编辑'], saveCopy: ['Edit as new prompt', '另存为新提示词'],
    save: ['Save prompt', '保存提示词'], checkpoint: ['Keep draft', '保留草稿'], disablePrompt: ['Disable', '停用'], enablePrompt: ['Enable', '启用'], deletePrompt: ['Delete…', '删除…'],
    cancelEdit: ['Cancel edits', '取消编辑'], libraryTools: ['Backup, updates and operation history', '备份、更新与提交记录'],
    presentation: ['Display updates', '展示更新'], refreshPresentation: ['Check for updates', '检查更新'],
    read: ['Read only', '只读'], write: ['Read and write', '读写'], tabLabel: ['Tab', '标签'], revision: ['Revision', '库版本'], build: ['Page build', '页面版本'],
    count: ['Total:', '共'], on: ['Enabled', '已启用'], off: ['Disabled', '已停用'],
    clean: ['Saved', '已保存'], unsaved: ['Unsaved edits', '未保存编辑'], kept: ['Draft recoverable', '草稿可恢复'],
    localDraft: ['Unsaved edits from this tab are available. Restoring them does not write to the library.', '本页保留了未保存的编辑。恢复编辑不会写入库。'],
    canRecover: ['OpenDesk has a verified checkpoint in the selected recovery slot.', 'OpenDesk 已读回核对所选恢复槽中的草稿。'],
    generation: ['Checkpoint', '检查点世代'], bundled: ['Bundled display', '随包展示'], displayVersion: ['Display version', '展示版本'],
    displayFallback: ['Last available display retained; the library was not changed.', '已保留可用展示；提示词库未改动。'],
    displaying: ['Checking display updates…', '正在检查展示更新…'], displayUnavailable: ['Display updates are unavailable in this version.', '当前版本无法检查展示更新。'],
    checking: ['Checking OpenDesk…', '正在连接 OpenDesk…'],
    openFromBar: ['Open a locked tab from the OpenDesk icon at the top of the shortcut bar, then request access.', '请从快捷栏顶部的 OpenDesk 图标重新打开锁定页，然后申请访问。'],
    incompatible: ['This page and OpenDesk use different protocols. Reopen the manager from OpenDesk; if this persists, update OpenDesk.', '此页面与 OpenDesk 的协议不兼容。请从 OpenDesk 重开管理器；若仍出现此提示，请升级 OpenDesk。'],
    newerBuild: ['A new editor build is available. Check any pending save, then keep or discard your edits and lock this tab. After the update is active, refresh and pair again. To recover a checkpoint, choose the same recovery slot in OpenDesk.', '编辑器有新版本。请先核对待确认提交，保留或丢弃草稿，再锁定此页。更新生效后，刷新并重新配对。要恢复检查点，请在 OpenDesk 中选择同一个恢复槽。'],
    refreshEditor: ['Refresh editor', '刷新编辑器'],
    waiting: ['Waiting for approval in OpenDesk.', '正在等待 OpenDesk 原生批准。'],
    pairingEnded: ['Pairing stopped or expired. To make another request, start a new attempt from the OpenDesk icon.', '配对已取消或过期。若要重试，请从快捷栏的 OpenDesk 图标重新发起。'],
    pairingUncertain: ['The pairing reply was lost. Reopen Prompt Shortcuts in Finder. In Browser Access, cancel the request or revoke access from that attempt before pairing again.', '配对响应未能确认。请在 Finder 重新双击「提示词快捷栏」，在「浏览器访问」中取消申请或撤销该轮访问，再重新配对。'],
    ready: ['Access approved. The library is ready.', '访问已批准，提示词库已就绪。'],
    lockedDone: ['This tab is locked. Request access again from OpenDesk.', '本页已锁定。要再次访问，请从 OpenDesk 发起新的配对。'],
    endUncertain: ['This tab is locked. Reopen Prompt Shortcuts in Finder and revoke its old authorization in Browser Access before pairing again.', '本页已锁定。请在 Finder 重新双击「提示词快捷栏」，在「浏览器访问」中撤销旧授权，再重新配对。'],
    revoked: ['Access ended. The library is hidden. Open the manager from OpenDesk to pair again.', '访问已结束，库已隐藏。请从 OpenDesk 重新打开管理器并配对。'],
    disconnected: ['Connection lost. The library is hidden. To resume, reopen from OpenDesk and pair again. Uncheckpointed edits can only be recovered in this tab while it stays open.', '连接中断，已隐藏库。请从 OpenDesk 重开并配对。未创建检查点的编辑仅在此标签仍打开时可恢复。'],
    disconnectedPending: ['Connection lost before the save could be verified. The library is hidden. Pair again with the same recovery slot and check the previous operation. Do not submit it again.', '连接在确认保存前中断，已隐藏库。请使用同一恢复槽重新配对并核对上次操作，不要重复提交。'],
    unavailable: ['Could not reach OpenDesk. If the service has stopped or changed ports, reopen from the shortcut bar icon.', '无法连接 OpenDesk。若服务停止或端口变化，请从快捷栏图标重新打开。'],
    failed: ['OpenDesk rejected the request. Check the library and try again only after reviewing your edits.', 'OpenDesk 拒绝了请求。请核对库和编辑内容后再操作。'],
    invalid: ['Check the name, bar label and prompt text. A prompt can contain at most 8192 UTF-16 units.', '请检查名称、竖栏短标签和正文。正文最多 8192 个 UTF-16 单元。'],
    noChange: ['No library changes were needed.', '提示词库无需变更。'],
    saved: ['Saved to the library.', '已保存到提示词库。'],
    savedNewEdits: ['Saved the submitted version. New typing is still an unsaved draft.', '已保存提交时的版本。随后输入的内容仍是未保存草稿。'],
    projectionFailed: ['Saved to the library, but the shortcut bar did not refresh. Check the bar in OpenDesk; do not submit again.', '已保存，但快捷栏未同步。请在 OpenDesk 核对竖栏，不要再次提交。'],
    storageBlocked: ['The write was verified, but storage needs attention. Further saves are blocked; check storage in OpenDesk.', '写入已核对，但存储需要检查。已停止后续保存，请在 OpenDesk 核对存储。'],
    libraryBlocked: ['Further saves are blocked. Recover the library in OpenDesk, then reload it here.', '已暂停保存。请在 OpenDesk 恢复提示词库，再在此处重新读取。'],
    barUnavailable: ['The shortcut bar needs to be recovered in OpenDesk.', '请在 OpenDesk 恢复快捷栏。'],
    notSaved: ['OpenDesk confirmed that the previous operation did not save. Review your edits before submitting again.', 'OpenDesk 已确认上次操作未保存。请核对编辑后再提交。'],
    unknown: ['OpenDesk could not confirm the save. Check the previous operation; do not submit it again.', 'OpenDesk 未能确认保存结果。请核对上次操作，不要重复提交。'],
    pendingReceiptUnknown: ['OpenDesk has no matching receipt in this recovery slot. The operation may never have reached OpenDesk or its receipt may no longer be available. Use the original recovery slot and do not submit the operation again.', 'OpenDesk 在此恢复槽没有匹配的回执。操作可能未到达 OpenDesk，也可能已无可用回执。请使用原恢复槽，不要重复提交。'],
    outcomeUnavailable: ['The earlier submission is closed and cannot run again. Its result is unavailable. Review the current library and your edits before choosing what to do next.', '先前的提交已关闭，不会再次执行，且结果无法核实。请检查当前库和编辑内容，再决定下一步。'],
    receiptUnknown: ['OpenDesk could not verify that operation in this recovery slot. This does not tell you whether it saved.', 'OpenDesk 无法在此恢复槽核实该操作。这并不表示操作未保存。'],
    nativeReconcile: ['Check the unresolved operation in OpenDesk, using the same recovery slot. This tab cannot identify the operation.', '请在 OpenDesk 中使用原恢复槽核对待确认提交。此页无法识别该操作。'],
    conflictStatus: ['The library changed. Your changes were not applied. Review the current version before saving.', '库已发生变化，你的修改未写入。请核对当前版本后再保存。'],
    conflictLoad: ['The latest version could not be read. Reload the library before continuing.', '未能读取最新版本。请重新读取库后再继续。'],
    missing: ['There is no saved prompt for this draft in the latest revision.', '最新库版本中已没有与此草稿对应的提示词。'],
    reviewEdits: ['Review your edits, then save them explicitly.', '请检查草稿后明确点击保存。'],
    checkpointed: ['OpenDesk verified the draft checkpoint. The library has not changed.', 'OpenDesk 已核对草稿检查点，提示词库未改动。'],
    checkpointUncertain: ['The latest checkpoint could not be verified. Keep this tab open; the latest edits might not be recoverable.', '无法确认最新检查点。请保留此标签页；最后的编辑可能无法恢复。'],
    draftDiscarded: ['The draft checkpoint was discarded.', '已丢弃草稿检查点。'],
    draftUnavailable: ['Draft checkpoints are unavailable in this version.', '当前版本不支持草稿检查点。'],
    leaveTitle: ['What should happen to your edits?', '如何处理当前编辑？'],
    leaveText: ['Keep a verified draft in OpenDesk, discard these edits, or continue editing. Closing the browser can only preserve the most recent verified checkpoint.', '可在 OpenDesk 保留经核对的草稿、丢弃当前编辑，或继续编辑。关闭浏览器时，只能恢复最后已核对的检查点。'],
    replaceDraft: ['Keeping this draft replaces the checkpoint currently in the selected recovery slot.', '保留此草稿将替换所选恢复槽的现有检查点。'],
    continueEdit: ['Continue editing', '继续编辑'], discardEdits: ['Discard edits', '丢弃编辑'], keepAndContinue: ['Keep draft and continue', '保留草稿并继续'],
    closePending: ['Lock with an unresolved operation?', '仍有待核对操作，是否锁定？'],
    closePendingText: ['After pairing again, select the same recovery slot in OpenDesk to check the pending operation. Closing does not retry it.', '重新配对时请在 OpenDesk 选择原恢复槽，再核对待确认操作。锁定不会重新提交。'],
    confirmDiscardDraft: ['Discard the checkpoint?', '丢弃检查点？'], discardDraftHelp: ['The saved recovery checkpoint will be removed. Current edits stay on this page.', '将删除已确认的恢复检查点，当前编辑仍保留在此页。'],
    cancel: ['Cancel', '取消'], discard: ['Discard', '丢弃'], confirm: ['Confirm', '确认'],
    deleteTitle: ['Delete this prompt?', '删除此提示词？'], deleteHelp: ['The selected prompt will be removed from this library when you confirm.', '确认后将从提示词库删除所选提示词。'],
    importTitle: ['Import preview', '导入预览'], importCounts: ['New / duplicates / images converted to text:', '新增 / 重复 / 图片降级为文本：'],
    importHelp: ['Only new prompts will be appended.', '仅追加新的提示词。'], badBackup: ['Choose a valid JSON backup of at most 256 KiB.', '请选择不超过 256 KiB 的有效 JSON 备份。'],
    emptyBackup: ['An empty library cannot be exported.', '空库无法导出。'], exportRejected: ['OpenDesk could not export a valid backup for this library.', 'OpenDesk 无法为此库导出有效备份。'],
    download: ['Backup download requested.', '已请求下载备份。'], busy: ['Waiting for OpenDesk…', '正在等待 OpenDesk…'],
    unavailableFeature: ['This operation is unavailable in the current OpenDesk version.', '当前 OpenDesk 版本不支持此操作。'],
  };

  const $ = (id) => document.getElementById(id);
  const names = ['body', 'label', 'name', 'enabled'];
  const disabled = (id, value) => { $(id).disabled = !!value; };
  const hidden = (id, value) => { $(id).hidden = !!value; };
  const setText = (id, value) => { if ($(id).textContent !== value) $(id).textContent = value; };
  const VALID_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  const VALID_BUILD = /^[a-f0-9]{64}$/;
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isRevision = (v) => Number.isSafeInteger(v) && v >= 0;
  const isToken = (v) => typeof v === 'string' && /^[A-Za-z0-9_+/=-]{22,256}$/.test(v);
  const isDisplayLabel = (v) => typeof v === 'string' && /^[0-9A-F]{6}$/.test(v);
  const isID = (v) => typeof v === 'string' && VALID_ID.test(v);
  const isBuild = (v) => typeof v === 'string' && VALID_BUILD.test(v);
  const basisOf = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) ? v : null;
  const fieldsOf = ({ body, label, name, enabled }) => ({ body, label, name, enabled });
  const validFields = (p) => isObject(p) && typeof p.body === 'string' && p.body.length <= 8192 &&
    typeof p.name === 'string' && p.name.length <= 256 && typeof p.label === 'string' && p.label.length <= 64 && typeof p.enabled === 'boolean';
  const sameFields = (a, b) => !!a && !!b && names.every((key) => a[key] === b[key]);
  const accessCodes = new Set(['UNAUTHORIZED', 'REVOKED', 'EXPIRED', 'INVALID_GRANT', 'SESSION_EXPIRED', 'SESSION_REVOKED', 'ACCESS_REVOKED', 'SESSION_ENDED', 'GRANT_REQUIRED', 'AUTH_REQUIRED', 'STALE_GRANT', 'SELECTION_CHANGED']);
  const protocolCodes = new Set(['PROTOCOL', 'BAD_PROTOCOL', 'INCOMPATIBLE_PROTOCOL', 'PROTOCOL_MISMATCH', 'EDITOR_BUILD_MISMATCH']);
  const writeRejected = new Set(['PRECOMMIT_FAILED', 'NOT_SAVED', 'NOT_COMMITTED', 'VALIDATION', 'INVALID', 'INVALID_LABEL', 'INVALID_BACKUP', 'UNSUPPORTED_GRAPHEME', 'BAD_REQUEST', 'INVALID_REQUEST', 'PREVIEW_EXPIRED', 'PREVIEW_INVALID', 'NOT_FOUND', 'FORBIDDEN', 'READ_ONLY', 'TOO_LARGE', 'LIMIT', 'CAPACITY', 'DUPLICATE', 'BUSY', 'RATE_LIMIT', 'LOCKED', 'STORAGE_BLOCKED', 'UNSUPPORTED', 'UNSUPPORTED_OPERATION']);
  const opList = new Set(['hello', 'apply', 'redeem', 'cancelPairing', 'status', 'end', 'snapshot', 'export', 'mutate', 'preview', 'draft', 'checkpoint', 'discard', 'reconcile', 'presentation', 'refreshPresentation']);
  const requiredOps = ['hello', 'apply', 'redeem', 'cancelPairing', 'status', 'end', 'snapshot'];
  const editorProtocol = '1', editorChannel = '';
  const { protocol: markupProtocol, build: editorBuild } = $('editor-contract').dataset;
  const bundledContractOK = markupProtocol === editorProtocol && isBuild(editorBuild);
  const STALE = Symbol('stale');
  const requests = new Set();
  const blobURLs = new Set();
  const state = {
    epoch: 0, grant: '', permission: '', displayLabel: '', hello: null, pairing: null, cancelCandidate: null, pairTimer: null, statusTimer: null,
    snapshot: null, edit: null, localDraft: null, checkpoint: null, pending: null, receiptId: null, confirmedWrite: null, conflict: false,
    busy: '', updating: false, statusRunning: false, message: '', tone: '', needsSnapshot: false,
    storageBlocked: false, cannotApply: false, remote: null, displayFailed: false, modal: null, nextBuild: false,
    locale: (navigator.languages || [navigator.language]).find((lang) => /^(zh|en)(-|$)/i.test(lang || ''))?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US',
  };

  const t = (key) => strings[key][state.locale === 'zh-CN' ? 1 : 0];
  const localText = (key) => state.remote?.locales?.[state.locale]?.[key] ?? t(key);
  const can = (op) => state.hello?.capabilities.has(op) === true;
  const prompt = (id) => state.snapshot?.prompts.find((p) => p.id === id);
  const dirty = (edit = state.edit) => !!edit && !sameFields(edit.fields, edit.baseline);
  const checked = (edit = state.edit) => !!edit && !!state.checkpoint && edit.id === state.checkpoint.id &&
    edit.revision === state.checkpoint.revision && edit.basis === state.checkpoint.basis && sameFields(edit.fields, state.checkpoint);
  const hasUnsynced = () => (dirty() && !checked()) || !!state.localDraft || !!state.pending;
  const writeAccess = () => !!state.grant && !!state.snapshot && state.permission === 'write';
  const canChange = () => writeAccess() && !state.pending && !state.storageBlocked && !state.conflict && !state.busy && !state.needsSnapshot;

  async function api(op, payload = {}, grant = state.grant, timeout = 8000, negotiated = state.hello?.capabilities) {
    if (!opList.has(op)) throw new TypeError('Unsupported operation');
    if (!bundledContractOK || (op !== 'hello' && !negotiated?.has(op))) return { ok: false, code: 'UNSUPPORTED_OPERATION' };
    const epoch = state.epoch;
    const controller = new AbortController();
    requests.add(controller);
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch('/api/' + op, fetchOptions(payload, grant, { signal: controller.signal }));
      const value = await response.json();
      if (epoch !== state.epoch) return STALE;
      if (response.status === 401 && !isObject(value)) return { ok: false, code: 'UNAUTHORIZED' };
      if (!isObject(value) || typeof value.ok !== 'boolean' || (!response.ok && value.ok)) throw new TypeError('Invalid reply');
      return value;
    } catch {
      return epoch === state.epoch ? { ok: false, code: 'CLIENT_TRANSPORT' } : STALE;
    } finally {
      clearTimeout(timer);
      requests.delete(controller);
    }
  }

  function fetchOptions(payload, grant, extra) {
    const headers = { 'Content-Type': 'application/json', 'X-OpenDesk-Protocol': editorProtocol, 'X-OpenDesk-Editor': editorBuild };
    if (grant) headers.Authorization = 'Bearer ' + grant;
    return { method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store',
      referrerPolicy: 'no-referrer', headers, body: JSON.stringify(payload), ...extra };
  }

  function negotiatedCapabilities(reply) {
    if (!reply?.ok || reply.protocol !== Number(editorProtocol) || reply.build !== editorBuild ||
        typeof reply.canApply !== 'boolean' || !Array.isArray(reply.capabilities) ||
        !reply.capabilities.every((op) => opList.has(op))) return null;
    const allowed = new Set(reply.capabilities);
    return allowed.size === reply.capabilities.length && requiredOps.every((op) => allowed.has(op)) ? allowed : null;
  }

  function snapshotOf(reply) {
    if (!reply?.ok || !isRevision(reply.revision) || !Array.isArray(reply.prompts) || reply.prompts.length > 80) return null;
    const ids = new Set();
    const prompts = [];
    for (const p of reply.prompts) {
      if (!validFields(p) || !isID(p.id) || ids.has(p.id) || !isRevision(p.order)) return null;
      ids.add(p.id);
      prompts.push({ id: p.id, order: p.order, ...fieldsOf(p), basis: basisOf(p.basis) });
    }
    return { revision: reply.revision, prompts: prompts.sort((a, b) => a.order - b.order) };
  }

  function parseCheckpoint(reply) {
    const d = reply.draft ?? reply.checkpoint ?? (Object.hasOwn(reply, 'id') ? reply : null);
    if (!validFields(d) || !isRevision(d.revision) || !(d.id === null || isID(d.id))) return null;
    const generation = d.generation ?? reply.generation;
    return { id: d.id, revision: d.revision, ...fieldsOf(d), basis: basisOf(d.basis), generation: isRevision(generation) ? generation : undefined };
  }

  function presentationOf(reply) {
    if (!reply?.ok || !isRevision(reply.version) || !isObject(reply.locales) ||
        !(reply.notice === null || (isObject(reply.notice) && typeof reply.notice.title === 'string' && reply.notice.title.length <= 160 &&
        typeof reply.notice.text === 'string' && reply.notice.text.length <= 2048))) return null;
    const locales = Object.create(null);
    for (const [locale, values] of Object.entries(reply.locales)) {
      if (!['en-US', 'zh-CN'].includes(locale) || !isObject(values)) return null;
      locales[locale] = Object.create(null);
      for (const [key, value] of Object.entries(values)) {
        if (!['heading', 'subtitle'].includes(key) || typeof value !== 'string' || !value.trim() || value.length > (key === 'heading' ? 100 : 300)) return null;
        locales[locale][key] = value;
      }
    }
    const notice = reply.notice && { title: reply.notice.title, text: reply.notice.text };
    return { version: reply.version, notice, locales };
  }

  function notify(key, warning = false, snapshotMissing = false, detail = '') {
    state.message = key;
    state.tone = warning ? 'warning' : '';
    state.snapshotMissing = snapshotMissing;
    state.messageDetail = detail;
    renderStatus();
  }

  function renderStatus() {
    setText('message', [state.message && t(state.message), state.messageDetail && t(state.messageDetail),
      state.snapshotMissing && t('conflictLoad')].filter(Boolean).join(' '));
    $('message').dataset.tone = state.tone;
    if (hasUnsynced()) window.addEventListener('beforeunload', beforeUnload);
    else window.removeEventListener('beforeunload', beforeUnload);
  }

  function renderPresentation() {
    setText('heading', localText('heading'));
    setText('subtitle', localText('subtitle'));
    const parts = [state.remote?.version ? t('displayVersion') + ' ' + state.remote.version : t('bundled')];
    if (state.updating) parts.push(t('displaying'));
    else if (state.displayFailed) parts.push(t('displayFallback'));
    else if (state.hello && !can('refreshPresentation')) parts.push(t('displayUnavailable'));
    if (state.nextBuild) parts.push(t('newerBuild'));
    setText('presentation-state', parts.join(' · '));
    hidden('notice', !state.remote?.notice);
    setText('notice-title', state.remote?.notice?.title || '');
    setText('notice-text', state.remote?.notice?.text || '');
    hidden('refresh-presentation', !state.grant);
    disabled('refresh-presentation', state.updating || !state.grant || !can('refreshPresentation'));
  }

  function renderControls() {
    const open = !!state.grant && (!!state.snapshot || !!state.pending || state.needsSnapshot && !state.busy);
    hidden('locked', open);
    hidden('workspace', !open);
    hidden('library-grid', !state.snapshot);
    const busy = !!state.busy;
    hidden('pairing', !state.pairing);
    hidden('stop-pairing', !state.pairing);
    setText('pair-code', state.pairing?.code || '');
    setText('pair-round', state.pairing ? t('pairRound') + ': ' + state.pairing.roundId : '');
    disabled('apply', busy || !!state.pairing || state.cannotApply || (state.nextBuild && !hasUnsynced()) ||
      state.hello?.canApply !== true || !can('apply') || !can('redeem'));
    disabled('check', busy || !!state.pairing);
    hidden('refresh-editor', open || (!state.nextBuild && state.message !== 'incompatible'));
    disabled('refresh-editor', !!state.grant || !!state.pairing || busy || state.cannotApply || hasUnsynced());
    hidden('build', !bundledContractOK);
    setText('build', bundledContractOK ? [t('build') + ' ' + editorBuild, 'v' + editorProtocol, editorChannel].filter(Boolean).join(' · ') : '');
    setText('permission', open ? t(state.permission) : '');
    setText('tab-label', open ? t('tabLabel') + ' ' + state.displayLabel : '');
    setText('revision', state.snapshot ? t('revision') + ' ' + state.snapshot.revision : '');
    const writable = writeAccess();
    const change = canChange() && can('mutate');
    const selected = state.edit && prompt(state.edit.id);
    const index = selected ? state.snapshot.prompts.indexOf(selected) : -1;
    const canKeep = writable && !busy && !state.pending && !state.storageBlocked && can('checkpoint') && can('draft');
    hidden('pending', !open || !state.pending || state.pending.inFlight);
    hidden('reconcile', !state.pending?.operationId || state.permission !== 'write');
    disabled('reconcile', !state.pending?.operationId || busy || !can('reconcile'));
    const canCheckReceipt = open && state.permission === 'write' && !state.pending && !!state.receiptId && can('reconcile');
    hidden('check-receipt', !canCheckReceipt);
    disabled('check-receipt', !canCheckReceipt || busy);
    hidden('recovery', !writable || (!state.checkpoint && !state.localDraft));
    hidden('restore', !state.checkpoint);
    hidden('discard-draft', !state.checkpoint);
    hidden('restore-local', !state.localDraft || !writable);
    disabled('restore-local', busy || !writable);
    disabled('restore', busy || !writable);
    disabled('discard-draft', busy || !!state.pending || !writable || !can('discard'));
    const draftText = [];
    if (state.checkpoint) draftText.push(t('canRecover') + (state.checkpoint.generation === undefined ? '' : ' ' + t('generation') + ' ' + state.checkpoint.generation + '.'));
    if (state.localDraft && writable) draftText.push(t('localDraft'));
    setText('draft-detail', draftText.join(' '));
    disabled('reload-library', !open || busy || !can('snapshot'));
    disabled('export', !state.snapshot || !!state.pending || busy || !can('export'));
    hidden('import', !writable);
    disabled('import', !change || !can('preview'));
    disabled('lock', !open);
    hidden('new', !writable);
    disabled('new', !writable || busy || !!state.pending);
    hidden('row-actions', !writable || !selected);
    disabled('move-up', !change || index <= 0);
    disabled('move-down', !change || index < 0 || index >= state.snapshot.prompts.length - 1);
    hidden('empty', !!state.snapshot?.prompts.length);
    setText('prompt-count', state.snapshot ? t('count') + ' ' + state.snapshot.prompts.length : '');
    hidden('fields', !state.edit || !open);
    hidden('no-selection', !!state.edit);
    hidden('edit-actions', !writable);
    hidden('edit-state', !state.edit || !open);
    setText('edit-state', !state.edit ? '' : dirty() ? t(checked() ? 'kept' : 'unsaved') : selected ? t('clean') : t('unsaved'));
    setText('body-limit', state.edit ? state.edit.fields.body.length + ' / 8192' : '');
    for (const key of names) disabled(key, !writable);
    disabled('save', !change || !state.edit || (selected && !dirty()));
    disabled('checkpoint', !canKeep || !dirty() || checked());
    hidden('cancel-edit', !state.edit || (!dirty() && state.edit.id !== null));
    disabled('cancel-edit', busy || !!state.pending);
    hidden('toggle', !selected);
    hidden('delete', !selected);
    disabled('toggle', !change || !selected || dirty());
    disabled('delete', !change || !selected);
    setText('toggle', t(selected?.enabled ? 'disablePrompt' : 'enablePrompt'));
    hidden('conflict', !state.conflict || !state.edit);
    disabled('accept-disk', busy || !state.snapshot || state.needsSnapshot);
    disabled('merge', busy || state.needsSnapshot || !selected && state.edit?.id !== null);
    disabled('save-copy', busy || state.needsSnapshot);
    for (const item of $('prompt-list').querySelectorAll('button')) {
      item.disabled = busy;
      item.setAttribute('aria-pressed', String(item.dataset.promptId === state.edit?.id));
    }
    renderStatus();
  }

  function renderList() {
    const list = $('prompt-list');
    const focusId = document.activeElement?.dataset?.promptId;
    const rows = (state.snapshot?.prompts || []).map((p) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'item';
      button.dataset.promptId = p.id;
      const label = document.createElement('span');
      label.className = 'item-label';
      label.textContent = p.label;
      const detail = document.createElement('span');
      const title = document.createElement('span');
      title.className = 'item-name';
      title.textContent = p.name || p.body.trim().slice(0, 64);
      const status = document.createElement('span');
      status.className = 'item-status';
      status.textContent = t(p.enabled ? 'on' : 'off');
      detail.append(title, status);
      button.append(label, detail);
      li.append(button);
      return li;
    });
    list.replaceChildren(...rows);
    renderControls();
    if (focusId && state.grant && !state.busy) {
      const replacement = [...list.querySelectorAll('button')].find((button) => button.dataset.promptId === focusId);
      (replacement || $('list-heading')).focus();
    }
  }

  function renderEditor() {
    for (const field of names) {
      if (field === 'enabled') $(field).checked = state.edit?.fields.enabled ?? false;
      else $(field).value = state.edit?.fields[field] ?? '';
    }
    renderConflict();
    renderControls();
  }

  function renderConflict() {
    const latest = state.conflict && state.edit && prompt(state.edit.id);
    setText('disk-version', !state.conflict ? '' : latest
      ? latest.name + ' · ' + latest.label + ' · ' + t(latest.enabled ? 'on' : 'off') + '\n\n' + latest.body
      : t('missing'));
  }

  function translate() {
    document.documentElement.lang = state.locale;
    document.title = t('heading') + ' · OpenDesk';
    $('language').value = state.locale;
    for (const element of document.querySelectorAll('[data-t]')) element.textContent = t(element.dataset.t);
    renderPresentation();
    renderConflict();
    renderList();
    if (state.modal) renderDialog();
  }

  function beforeUnload(event) {
    if (!hasUnsynced()) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function closeDialog(result) {
    if (!state.modal) return;
    const { resolve, trigger } = state.modal;
    state.modal = null;
    if ($('dialog').open) $('dialog').close();
    $('dialog-actions').replaceChildren();
    setText('dialog-heading', '');
    setText('dialog-text', '');
    if (result !== 'stale' && trigger?.isConnected && !trigger.disabled) trigger.focus();
    resolve(result);
  }

  function renderDialog() {
    const { title, detail, choices } = state.modal;
    setText('dialog-heading', t(title));
    setText('dialog-text', typeof detail === 'function' ? detail() : t(detail));
    const buttons = choices.map(([value, key, className]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t(key);
      if (className) button.className = className;
      button.addEventListener('click', () => closeDialog(value));
      return button;
    });
    $('dialog-actions').replaceChildren(...buttons);
    return buttons[0];
  }

  function ask(title, detail, choices) {
    if (state.modal || !state.grant) return Promise.resolve('stale');
    return new Promise((resolve) => {
      state.modal = { title, detail, choices, resolve, trigger: document.activeElement };
      const safeChoice = renderDialog();
      $('dialog').showModal();
      safeChoice.focus();
    });
  }

  function stopPair() {
    clearTimeout(state.pairTimer);
    state.pairTimer = null;
    state.pairing = null;
    renderControls();
  }

  function forgetCandidate(candidate) {
    if (state.cancelCandidate === candidate) state.cancelCandidate = null;
  }

  function endDetached(grant, negotiated = state.hello?.capabilities) {
    if (grant && bundledContractOK && negotiated?.has('end')) void fetch('/api/end', fetchOptions({}, grant, { keepalive: true })).catch(() => {});
  }

  function seal(reason, { keepDraft = false, keepPending = keepDraft, notifyHost = false, focus = false } = {}) {
    const grant = state.grant;
    const negotiated = state.hello?.capabilities;
    const candidate = state.cancelCandidate;
    const savedLocal = keepDraft && dirty() && !checked() ? draftPayload(state.edit) : keepDraft ? state.localDraft : null;
    const pending = keepPending && state.pending ? { operationId: state.pending.operationId } : null;
    state.epoch++;
    // Redact the DOM and invalidate every pending response before releasing control.
    for (const request of requests) request.abort();
    for (const url of blobURLs) URL.revokeObjectURL(url);
    blobURLs.clear();
    clearTimeout(state.statusTimer);
    clearTimeout(state.pairTimer);
    Object.assign(state, {
      grant: '', permission: '', displayLabel: '', snapshot: null, edit: null, checkpoint: null, pending, receiptId: null, confirmedWrite: null, localDraft: savedLocal,
      busy: '', needsSnapshot: false, hello: null, pairing: null, conflict: false, updating: false,
      statusTimer: null, statusRunning: false, pairTimer: null, storageBlocked: false, cannotApply: false,
      remote: null, displayFailed: false, nextBuild: false,
    });
    closeDialog('stale');
    $('import-file').value = '';
    renderList();
    renderEditor();
    renderPresentation();
    notify(reason || '');
    if (focus && !document.hidden) $('check').focus();
    if (notifyHost) {
      endDetached(grant, negotiated);
      // The host also cancels a grant whose redeem succeeded before the
      // response arrived. Page exit delivery is best effort; grants still expire.
      if (candidate && bundledContractOK && candidate.capabilities.has('cancelPairing')) {
        forgetCandidate(candidate);
        void fetch('/api/cancelPairing', fetchOptions({ challenge: candidate.challenge }, '', { keepalive: true })).catch(() => {});
      }
    }
  }

  function failedSession(reply, { optional = false } = {}) {
    if (reply === STALE) return true;
    if (accessCodes.has(reply?.code) || protocolCodes.has(reply?.code)) {
      const incompatible = protocolCodes.has(reply.code);
      seal(incompatible ? 'incompatible' : 'revoked', { keepDraft: incompatible, keepPending: true, focus: true });
      return true;
    }
    if (!optional && reply?.code === 'CLIENT_TRANSPORT') {
      seal(state.pending ? 'disconnectedPending' : 'disconnected', { keepDraft: true, focus: true, notifyHost: true });
      return true;
    }
    return false;
  }

  async function work(label, fn) {
    if (state.busy) return false;
    const epoch = state.epoch;
    state.busy = label;
    renderControls();
    try {
      return await fn(epoch);
    } finally {
      if (epoch === state.epoch) {
        state.busy = '';
        renderControls();
      }
    }
  }

  async function hello() {
    if (state.busy || state.pairing || state.grant) return;
    await work('hello', async () => {
      notify('checking');
      const reply = await api('hello', {}, '');
      if (reply === STALE) return;
      const capabilities = negotiatedCapabilities(reply);
      if (!capabilities) {
        state.hello = null;
        notify(!bundledContractOK || reply.ok || protocolCodes.has(reply.code) ? 'incompatible' : 'unavailable', true);
        return;
      }
      state.hello = { canApply: reply.canApply, capabilities };
      state.nextBuild = isBuild(reply.availableBuild) && reply.availableBuild !== editorBuild;
      renderPresentation();
      notify(state.cannotApply ? 'pairingUncertain' : state.nextBuild ? 'newerBuild' : reply.canApply ? '' : 'openFromBar');
    });
  }

  async function apply() {
    if ($('apply').disabled || state.grant) return;
    await work('apply', async () => {
      state.hello.canApply = false;
      const reply = await api('apply', {}, '');
      if (reply === STALE) return;
      if (protocolCodes.has(reply.code)) { failedSession(reply); return; }
      if (!reply.ok || !isToken(reply.challenge) || !/^\d{6}$/.test(reply.code) || !/^[0-9A-F]{12}$/.test(reply.roundId)) {
        state.cannotApply = reply.ok || reply.code === 'CLIENT_TRANSPORT';
        notify(state.cannotApply ? 'pairingUncertain' : 'pairingEnded', true);
        return;
      }
      state.pairing = { challenge: reply.challenge, code: reply.code, roundId: reply.roundId, deadline: Date.now() + 120000, polls: 0 };
      state.cancelCandidate = { challenge: reply.challenge, capabilities: state.hello.capabilities };
      notify('waiting');
      renderControls();
      $('pair-heading').focus();
      state.pairTimer = setTimeout(redeem, 900);
    });
  }

  async function redeem() {
    const pair = state.pairing;
    if (!pair || pair.redeeming) return;
    const candidate = state.cancelCandidate;
    if (Date.now() >= pair.deadline || pair.polls >= 120) {
      stopPair();
      state.cannotApply = true;
      notify('pairingUncertain', true);
      return;
    }
    pair.polls++;
    pair.redeeming = true;
    const reply = await api('redeem', { challenge: pair.challenge }, '', 5000);
    pair.redeeming = false;
    if (state.pairing !== pair) {
      // A successful late exchange after Cancel must not unlock this document.
      if (reply !== STALE && reply.ok && isToken(reply.grant)) endDetached(reply.grant);
      return;
    }
    if (reply === STALE) return;
    if (protocolCodes.has(reply.code)) { failedSession(reply); return; }
    if (!reply.ok && reply.code === 'PENDING') {
      state.pairTimer = setTimeout(redeem, 1000);
      return;
    }
    stopPair();
    if (!reply.ok || !isToken(reply.grant) || !['read', 'write'].includes(reply.permission) || !isDisplayLabel(reply.displayLabel)) {
      if (reply.ok && isToken(reply.grant)) endDetached(reply.grant);
      state.cannotApply = reply.ok || !['PAIRING_INVALID', 'PAIRING_CLOSED', 'FORBIDDEN', 'EXPIRED'].includes(reply.code);
      if (!state.cannotApply) forgetCandidate(candidate);
      notify(state.cannotApply ? 'pairingUncertain' : 'pairingEnded', true);
      renderControls();
      $('check').focus();
      return;
    }
    forgetCandidate(candidate);
    state.grant = reply.grant;
    state.permission = reply.permission;
    state.displayLabel = reply.displayLabel;
    await work('opening', async (epoch) => {
      if (!can('snapshot')) { seal('unavailableFeature', { keepDraft: true, notifyHost: true, focus: true }); return; }
      const loaded = await loadSnapshot();
      if (epoch !== state.epoch) return;
      if (reply.permission === 'write') await loadDraft();
      if (epoch !== state.epoch) return;
      if (state.pending) notify('unknown', true);
      else if (loaded && !readinessNotice()) notify('ready');
      $('heading').focus();
      scheduleStatus();
      void updatePresentation(false);
    });
  }

  function scheduleStatus() {
    clearTimeout(state.statusTimer);
    if (state.grant && !document.hidden && !state.statusRunning) state.statusTimer = setTimeout(status, 4000);
  }

  async function status() {
    if (!state.grant || !can('status') || document.hidden || state.statusRunning) return;
    const epoch = state.epoch;
    clearTimeout(state.statusTimer);
    state.statusRunning = true;
    const reply = await api('status', {}, state.grant, 4500);
    if (epoch !== state.epoch || failedSession(reply)) return;
    state.statusRunning = false;
    if ((!reply.ok && !['BUSY', 'RATE_LIMIT'].includes(reply.code)) || (reply.permission && reply.permission !== state.permission)) {
      seal('revoked', { keepPending: true, notifyHost: true, focus: true });
      return;
    }
    if (reply.ok) {
      state.nextBuild = isBuild(reply.availableBuild) && reply.availableBuild !== editorBuild;
      renderPresentation();
      renderControls();
    }
    scheduleStatus();
  }

  async function updatePresentation(refresh) {
    const op = refresh ? 'refreshPresentation' : 'presentation';
    if (!state.grant || state.updating || !can(op)) return;
    const epoch = state.epoch;
    state.updating = true;
    renderPresentation();
    const reply = await api(op, {}, state.grant, 10000);
    if (epoch !== state.epoch || failedSession(reply, { optional: true })) return;
    const remote = presentationOf(reply);
    const sameVersion = remote && remote.version === state.remote?.version;
    const older = remote && typeof remote.version === 'number' && typeof state.remote?.version === 'number' && remote.version < state.remote.version;
    const changedInPlace = sameVersion && JSON.stringify(remote) !== JSON.stringify(state.remote);
    if (remote && !older && !changedInPlace) state.remote = remote;
    state.displayFailed = !remote || !!older || !!changedInPlace || !['bundled', 'cached', 'updated', 'unchanged', 'current', 'applied', 'ok'].includes(reply.status);
    state.updating = false;
    renderPresentation();
  }

  function setSnapshot(next) {
    state.snapshot = next;
    state.needsSnapshot = false;
    renderList();
  }

  async function loadSnapshot() {
    const reply = await api('snapshot');
    if (failedSession(reply)) return false;
    const next = snapshotOf(reply);
    if (!next) {
      state.needsSnapshot = true;
      notify(reply.code === 'UNKNOWN' ? 'nativeReconcile' : 'conflictLoad', true);
      return false;
    }
    setSnapshot(next);
    const notice = applyAvailability(reply, false);
    if (notice) notify(notice, true);
    else if (readinessNotice()) notify('');
    return true;
  }

  function applyDraftReply(reply) {
    if (!reply.ok || typeof reply.pending !== 'boolean' ||
        !(isID(reply.operationId) || reply.operationId === null && !reply.pending)) return false;
    state.checkpoint = parseCheckpoint(reply);
    // The slot summary is not evidence about a particular submission. Keep the
    // operation this document dispatched, even when its receipt is missing or older.
    if (state.pending) {
      state.receiptId = null;
    } else if (reply.pending) {
      state.receiptId = null;
      state.pending = { operationId: reply.operationId };
    } else {
      state.receiptId = reply.operationId;
    }
    return true;
  }

  async function loadDraft() {
    if (!can('draft') || !state.grant || state.permission !== 'write') return;
    const reply = await api('draft');
    if (failedSession(reply)) return;
    applyDraftReply(reply);
    renderControls();
  }

  const blankFields = () => ({ body: '', label: '', name: '', enabled: true });

  function selectPrompt(id) {
    const saved = prompt(id);
    const baseline = saved ? fieldsOf(saved) : blankFields();
    state.edit = (saved || id === null) ? { id, revision: state.snapshot.revision, basis: saved?.basis ?? null, baseline, fields: { ...baseline } } : null;
    state.conflict = false;
    renderEditor();
  }

  function fieldChange(key) {
    if (!state.edit || !writeAccess()) return;
    let value = key === 'enabled' ? $(key).checked : $(key).value;
    if (key === 'body' && value === state.edit.baseline.body.replace(/\r\n?/g, '\n')) value = state.edit.baseline.body;
    state.edit.fields[key] = value;
    renderControls();
  }

  function draftPayload(edit) {
    return { revision: edit.revision, id: edit.id, ...edit.fields, basis: edit.basis };
  }

  async function saveCheckpoint({ confirmed = false } = {}) {
    if (!writeAccess() || !dirty() || state.busy || state.pending || state.storageBlocked || !can('checkpoint') || !can('draft')) return false;
    if (checked()) return true;
    if (state.checkpoint && !confirmed) {
      const result = await ask('checkpoint', 'replaceDraft', [['cancel', 'cancel'], ['keep', 'checkpoint', 'primary']]);
      if (result !== 'keep' || !writeAccess()) return false;
    }
    const submitted = draftPayload(state.edit);
    const succeeded = await work('checkpoint', async () => {
      const reply = await api('checkpoint', submitted);
      if (failedSession(reply)) return false;
      if (!reply.ok) {
        notify(['INVALID', 'BAD_REQUEST', 'TOO_LARGE'].includes(reply.code) ? 'invalid' : 'checkpointUncertain', true);
        return false;
      }
      const readBack = await api('draft');
      if (failedSession(readBack)) return false;
      const checkpoint = applyDraftReply(readBack) ? state.checkpoint : null;
      if (!checkpoint || !isRevision(reply.generation) || reply.generation === 0 || checkpoint.generation !== reply.generation ||
          checkpoint.id !== submitted.id || checkpoint.revision !== submitted.revision ||
          checkpoint.basis !== submitted.basis || !sameFields(checkpoint, submitted)) {
        notify('checkpointUncertain', true);
        return false;
      }
      if (state.pending) { notify('unknown', true); return false; }
      const latest = checked();
      notify(latest ? 'checkpointed' : 'checkpointUncertain', !latest);
      return latest;
    });
    return succeeded;
  }

  async function leavingEdit() {
    if (!dirty() || checked()) return true;
    const choices = [['cancel', 'continueEdit'], ['discard', 'discardEdits', 'danger']];
    if (can('checkpoint') && can('draft') && !state.pending && !state.storageBlocked) choices.push(['keep', 'keepAndContinue', 'primary']);
    const result = await ask('leaveTitle', () => t('leaveText') + (state.checkpoint ? '\n\n' + t('replaceDraft') : ''), choices);
    if (result === 'discard') return true;
    if (result === 'keep') return saveCheckpoint({ confirmed: true });
    return false;
  }

  function restoreDraft(draft) {
    const baseline = prompt(draft.id);
    state.edit = { id: draft.id, revision: draft.revision, basis: draft.basis, fields: fieldsOf(draft), baseline: baseline ? fieldsOf(baseline) : blankFields() };
    state.conflict = draft.revision !== state.snapshot.revision ||
      (draft.id !== null && (!draft.basis || baseline?.basis !== draft.basis));
    renderEditor();
    notify(state.conflict ? 'conflictStatus' : 'reviewEdits', state.conflict);
    $('editor-heading').focus();
  }

  async function beginSelection(id) {
    if (!state.grant || !state.snapshot || state.busy || (id !== null && id === state.edit?.id)) return;
    if (!await leavingEdit() || !state.grant) return;
    selectPrompt(id);
    notify('');
    (id === null ? $('name') : $('editor-heading')).focus();
  }

  async function cancelEdit() {
    const edit = state.edit;
    if (!edit || $('cancel-edit').disabled || !await leavingEdit() || !writeAccess() || state.edit !== edit) return;
    selectPrompt(edit.id ?? undefined);
    notify('');
    $(state.edit ? 'editor-heading' : 'list-heading').focus();
  }

  async function lock() {
    if (!state.grant) return;
    if (state.pending) {
      const outcome = await ask('closePending', 'closePendingText', [['cancel', 'cancel'], ['lock', 'lock']]);
      if (outcome !== 'lock') return;
    } else if (state.busy) {
      notify('busy');
      return;
    }
    if (!state.grant || !await leavingEdit()) return;
    const grant = state.grant;
    if (!grant) return;
    const pending = state.pending;
    const nextBuild = state.nextBuild;
    const negotiated = state.hello.capabilities;
    seal(nextBuild && !pending ? 'newerBuild' : 'lockedDone', { focus: true });
    state.nextBuild = nextBuild;
    if (pending) state.pending = { operationId: pending.operationId };
    await work('end', async () => {
      const reply = await api('end', {}, grant, 4500, negotiated);
      if (reply === STALE) return;
      if (!reply.ok && !accessCodes.has(reply.code)) {
        state.cannotApply = true;
        notify('endUncertain', true);
      }
    });
  }

  async function inspectConflict() {
    state.needsSnapshot = true;
    state.conflict = !!state.edit;
    const epoch = state.epoch;
    const latest = await loadSnapshot();
    if (epoch !== state.epoch) return;
    renderConflict();
    if (latest && !readinessNotice()) notify('conflictStatus', true);
  }

  async function reloadLibrary() {
    await work('reload', async () => {
      if (state.confirmedWrite) return refreshConfirmedWrite();
      if (!await loadSnapshot()) return;
      preserveEditorAtSnapshot();
      if (!readinessNotice()) notify(state.conflict ? 'conflictStatus' : '', state.conflict);
    });
  }

  function preserveEditorAtSnapshot() {
    const edit = state.edit;
    if (!edit) return;
    if (!state.conflict && !dirty(edit)) {
      selectPrompt(edit.id);
      return;
    }
    state.conflict ||= edit.revision !== state.snapshot.revision ||
      (edit.id !== null && !sameFields(edit.baseline, prompt(edit.id)));
    renderEditor();
  }

  function acceptConflict(choice) {
    if (!writeAccess() || !state.conflict || !state.edit || state.needsSnapshot || state.busy) return;
    const current = prompt(state.edit.id);
    const fields = state.edit.fields;
    if (choice === 'disk') selectPrompt(state.edit.id);
    if (choice === 'merge') {
      if (state.edit.id !== null && !current) return;
      state.edit = { id: state.edit.id, revision: state.snapshot.revision, basis: current?.basis ?? null, fields, baseline: current ? fieldsOf(current) : blankFields() };
    }
    if (choice === 'copy') state.edit = { id: null, revision: state.snapshot.revision, basis: null, fields, baseline: blankFields() };
    state.conflict = false;
    renderEditor();
    notify(choice === 'disk' ? '' : 'reviewEdits');
    $('editor-heading').focus();
  }

  function updateAfterWrite(next, context) {
    const current = state.edit;
    const typedDuringSave = context?.submitted && current === context.editor && !sameFields(current.fields, context.submitted);
    const prior = current && prompt(current.id);
    let selected = current?.id;
    if (context?.action === 'create' && current === context.editor) {
      const newRows = next.prompts.filter((p) => !context.ids.has(p.id));
      selected = newRows.length === 1 ? newRows[0].id : null;
    }
    state.needsSnapshot = false;
    state.conflict = false;
    state.snapshot = next;
    if (current) {
      const record = prompt(selected);
      const preserve = typedDuringSave || (!context?.submitted && dirty());
      if (preserve) {
        const externalChange = !context && current.id !== null && (!prior || !sameFields(prior, record));
        state.conflict = !!externalChange;
        state.edit = { id: selected, revision: externalChange ? current.revision : next.revision,
          basis: externalChange ? current.basis : record?.basis ?? null,
          baseline: record ? fieldsOf(record) : blankFields(), fields: { ...current.fields } };
      } else if (record || selected === null && context?.action !== 'create') {
        const baseline = record ? fieldsOf(record) : blankFields();
        state.edit = { id: record?.id ?? null, revision: next.revision, basis: record?.basis ?? null, baseline, fields: { ...baseline } };
      } else state.edit = null;
    }
    renderList();
    renderEditor();
    return typedDuringSave;
  }

  function readinessNotice() {
    return ['storageBlocked', 'projectionFailed', 'libraryBlocked', 'barUnavailable'].includes(state.message);
  }

  function applyAvailability(reply, committed = false) {
    state.storageBlocked = reply.availability === 'storage_blocked';
    if (state.storageBlocked) return committed ? 'storageBlocked' : 'libraryBlocked';
    if (reply.availability === 'projection_failed') return committed ? 'projectionFailed' : 'barUnavailable';
    return '';
  }

  function writeNotice(outcome, current, newEdits = false, snapshotMissing = false) {
    const notice = applyAvailability(current, outcome.code !== 'UNCHANGED');
    notify(notice || (outcome.code === 'UNCHANGED' ? 'noChange' : newEdits ? 'savedNewEdits' : 'saved'),
      snapshotMissing || !!notice, snapshotMissing);
  }

  function receiptOf(reply, operationId) {
    if (reply.operationId !== operationId) return null;
    if (!reply.ok && reply.code === 'NOT_COMMITTED') return { rejected: true, availability: reply.availability };
    if (reply.ok && isRevision(reply.revision) &&
        (reply.code === undefined || ['UNCHANGED', 'SAVED_STORAGE_BLOCKED', 'SAVED_PROJECTION_FAILED'].includes(reply.code))) {
      return { revision: reply.revision, code: reply.code, availability: reply.availability };
    }
    return null;
  }

  async function refreshConfirmedWrite() {
    const outcome = state.confirmedWrite;
    state.needsSnapshot = true;
    const reply = await api('snapshot');
    if (failedSession(reply)) return false;
    const latest = snapshotOf(reply);
    if (!latest || (!outcome.rejected && latest.revision < outcome.revision)) {
      if (outcome.rejected) notify('notSaved', true, true);
      else writeNotice(outcome, outcome, false, true);
      return false;
    }
    state.confirmedWrite = null;
    if (!outcome.rejected && outcome.context && outcome.revision === latest.revision) {
      const changed = updateAfterWrite(latest, outcome.context);
      writeNotice(outcome, reply, changed);
    } else {
      setSnapshot(latest);
      preserveEditorAtSnapshot();
      if (outcome.rejected) notify('notSaved', true, false, applyAvailability(reply));
      else writeNotice(outcome, reply);
    }
    return true;
  }

  function refreshFromReceipt(operationId, outcome, context) {
    state.pending = null;
    state.receiptId = operationId;
    state.confirmedWrite = { ...outcome, context };
    return refreshConfirmedWrite();
  }

  async function mutate(action, fields, revision) {
    if (!canChange() || !can('mutate') || revision !== state.snapshot.revision) return false;
    const context = { action, editor: state.edit, ids: new Set(state.snapshot.prompts.map((p) => p.id)),
      submitted: ['create', 'edit'].includes(action) ? fieldsOf(fields) : null };
    return work('mutate', async () => {
      const prepared = await api('mutate', { action: 'prepare' });
      if (failedSession(prepared)) return false;
      if (!prepared.ok || !isID(prepared.operationId)) {
        if (prepared.code === 'STORAGE_BLOCKED') state.storageBlocked = true;
        notify(prepared.code === 'UNKNOWN' ? 'nativeReconcile' : 'failed', true);
        return false;
      }
      const { operationId } = prepared;
      // Remember the operation before dispatch: a revoke may race the reply.
      state.pending = { operationId, context, inFlight: true };
      notify('busy');
      renderControls();
      const reply = await api('mutate', { operationId, revision, action, ...fields });
      if (failedSession(reply)) return false;
      const next = snapshotOf(reply);
      if (next && ((!reply.code || ['SAVED_STORAGE_BLOCKED', 'SAVED_PROJECTION_FAILED'].includes(reply.code)) && next.revision === revision + 1 ||
          reply.code === 'UNCHANGED' && next.revision === revision)) {
        state.pending = null;
        state.receiptId = operationId;
        const newEdits = updateAfterWrite(next, context);
        writeNotice(reply, reply, newEdits);
        return true;
      }
      const outcome = receiptOf(reply, operationId);
      if (outcome && !Object.hasOwn(reply, 'prompts')) {
        const refreshed = await refreshFromReceipt(operationId, outcome, context);
        return refreshed && !outcome.rejected;
      }
      if (!reply.ok && reply.code === 'CONFLICT') {
        state.pending = null;
        await inspectConflict();
      } else if (!reply.ok && writeRejected.has(reply.code)) {
        state.pending = null;
        if (reply.code === 'STORAGE_BLOCKED') state.storageBlocked = true;
        notify(reply.code === 'NOT_COMMITTED' ? 'notSaved' : reply.code === 'INVALID_LABEL' ? 'invalid' :
          reply.code === 'PREVIEW_EXPIRED' ? 'badBackup' : 'failed', true);
      } else {
        state.pending.inFlight = false;
        notify('unknown', true);
      }
      return false;
    });
  }

  async function reconcile(terminal = false) {
    const operationId = terminal ? state.receiptId : state.pending?.operationId;
    if ($(terminal ? 'check-receipt' : 'reconcile').disabled || !operationId || state.permission !== 'write') return;
    const context = state.pending?.context;
    await work('reconcile', async () => {
      const reply = await api('reconcile', { operationId });
      if (failedSession(reply)) return;
      if (!terminal && !reply.ok && reply.code === 'OUTCOME_UNAVAILABLE' && reply.operationId === operationId) {
        // Keep pending across disconnects until a verified snapshot is available.
        // There is no receipt and no inference about the old write's outcome.
        if (!await loadSnapshot()) return;
        state.pending = null;
        state.receiptId = null;
        preserveEditorAtSnapshot();
        renderList();
        renderEditor();
        notify('outcomeUnavailable', true);
        return;
      }
      const outcome = receiptOf(reply, operationId);
      if (!outcome) {
        notify(terminal ? 'receiptUnknown' : reply.code === 'UNKNOWN' ? 'pendingReceiptUnknown' : 'unknown', true);
        return;
      }
      await refreshFromReceipt(operationId, outcome, terminal ? undefined : context);
    });
  }

  async function save() {
    const edit = state.edit;
    if (!edit || $('save').disabled) return;
    if (!validFields(edit.fields) || !edit.fields.body.trim() || names.slice(0, 3).some((key) => edit.fields[key].includes('\0')) ||
        edit.fields.name.length > 60 || edit.fields.label.length > 16) {
      notify('invalid', true);
      $('body').focus();
      return;
    }
    const restoreFocus = document.activeElement === $('save');
    await mutate(edit.id === null ? 'create' : 'edit', { ...edit.fields, ...(edit.id === null ? {} : { id: edit.id }) }, edit.revision);
    if (restoreFocus && state.grant && state.edit && (document.activeElement === document.body || $('save').disabled && document.activeElement === $('save'))) {
      $(state.conflict ? 'conflict-heading' : 'editor-heading').focus();
    }
  }

  async function move(offset) {
    const current = state.edit && prompt(state.edit.id);
    if (!current || !canChange()) return;
    const ids = state.snapshot.prompts.map((p) => p.id);
    const from = ids.indexOf(current.id);
    const to = from + offset;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    if (await mutate('order', { ids }, state.snapshot.revision) && $(offset > 0 ? 'move-down' : 'move-up').disabled) {
      $(offset > 0 ? 'move-up' : 'move-down').focus();
    }
  }

  async function toggle() {
    const current = state.edit && prompt(state.edit.id);
    if (!current || $('toggle').disabled) return;
    await mutate('enable', { id: current.id, enabled: !current.enabled }, state.snapshot.revision);
  }

  async function removePrompt() {
    if ($('delete').disabled) return;
    const edit = state.edit;
    const revision = state.snapshot.revision;
    if (!await leavingEdit() || state.edit !== edit || !canChange()) return;
    const confirmed = await ask('deleteTitle', 'deleteHelp', [['cancel', 'cancel'], ['delete', 'confirm', 'danger']]);
    if (confirmed !== 'delete' || state.edit !== edit || !canChange()) return;
    selectPrompt(edit.id);
    const succeeded = await mutate('delete', { id: edit.id, confirmed: true }, revision);
    if (succeeded && !state.edit) $('list-heading').focus();
  }

  async function importFile() {
    const file = $('import-file').files[0];
    $('import-file').value = '';
    if (!file || $('import').disabled) return;
    if (!file.size || file.size > 262144) {
      notify('badBackup', true);
      return;
    }
    const revision = state.snapshot.revision;
    const preview = await work('preview', async (epoch) => {
      let content;
      try { content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
      catch {
        if (state.epoch === epoch) notify('badBackup', true);
        return;
      }
      if (state.epoch !== epoch) return;
      const reply = await api('preview', { revision, text: content });
      if (failedSession(reply)) return;
      if (!reply.ok && reply.code === 'CONFLICT') {
        await inspectConflict();
        return;
      }
      if (!reply.ok || !isID(reply.previewId) || ![reply.added, reply.duplicates, reply.downgraded].every((v) => isRevision(v) && v <= 80)) {
        notify('badBackup', true);
        return;
      }
      return { previewId: reply.previewId, added: reply.added, duplicates: reply.duplicates, downgraded: reply.downgraded };
    });
    if (!preview || !canChange()) return;
    const choices = [['cancel', 'cancel']];
    if (preview.added) choices.push(['import', 'confirm', 'primary']);
    const outcome = await ask('importTitle', () => t('importCounts') + ' ' +
      [preview.added, preview.duplicates, preview.downgraded].join(' / ') + '\n\n' + t('importHelp'), choices);
    if (outcome === 'import') await mutate('import', { previewId: preview.previewId }, revision);
  }

  async function download() {
    if ($('export').disabled) return;
    if (!state.snapshot.prompts.length) {
      notify('emptyBackup', true);
      return;
    }
    await work('export', async () => {
      const reply = await api('export');
      if (failedSession(reply)) return;
      if (!reply.ok) { notify('exportRejected', true); return; }
      let backup;
      try { backup = typeof reply.backup === 'string' ? JSON.parse(reply.backup) : reply.backup; }
      catch { notify('exportRejected', true); return; }
      if (!isObject(backup) || backup.format !== 'opendesk.prompt-shortcuts' || backup.version !== 2 || !Array.isArray(backup.items) || !backup.items.length) {
        notify('exportRejected', true);
        return;
      }
      const content = typeof reply.backup === 'string' ? reply.backup : JSON.stringify(backup, null, 2) + '\n';
      const file = new Blob([content], { type: 'application/json' });
      if (file.size > 262144) { notify('exportRejected', true); return; }
      const url = URL.createObjectURL(file);
      blobURLs.add(url);
      const anchor = document.createElement('a');
      anchor.download = 'opendesk-prompt-shortcuts.json';
      anchor.href = url;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => { if (blobURLs.delete(url)) URL.revokeObjectURL(url); }, 30000);
      notify('download');
    });
  }

  async function discardCheckpoint() {
    if ($('discard-draft').disabled || !state.checkpoint) return;
    const outcome = await ask('confirmDiscardDraft', 'discardDraftHelp', [['cancel', 'cancel'], ['discard', 'discard', 'danger']]);
    if (outcome !== 'discard' || !writeAccess() || state.busy) return;
    await work('discard', async () => {
      const reply = await api('discard');
      if (failedSession(reply)) return;
      if (!reply.ok) { notify('failed', true); return; }
      state.checkpoint = null;
      notify('draftDiscarded');
      $('editor-heading').focus();
    });
  }

  async function recover(fromPage) {
    const draft = fromPage ? state.localDraft : state.checkpoint;
    if (!draft || !writeAccess() || state.busy || !await leavingEdit() || !writeAccess()) return;
    if (fromPage) state.localDraft = null;
    restoreDraft(draft);
  }

  function onClick(id, fn) { $(id).addEventListener('click', fn); }
  for (const field of names) $(field).addEventListener(field === 'enabled' ? 'change' : 'input', () => fieldChange(field));
  $('language').addEventListener('change', () => {
    state.locale = $('language').value === 'zh-CN' ? 'zh-CN' : 'en-US';
    translate();
  });
  $('dialog').addEventListener('cancel', (event) => { event.preventDefault(); closeDialog('cancel'); });
  $('open-help').addEventListener('click', (event) => {
    event.preventDefault();
    $('help').open = true;
    $('help-summary').focus();
  });
  $('fields').addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 's' || event.metaKey === event.ctrlKey || event.altKey || event.shiftKey || event.isComposing || !writeAccess()) return;
    event.preventDefault();
    if (!event.repeat) void save();
  });
  $('prompt-list').addEventListener('click', (event) => {
    const id = event.target.closest('button[data-prompt-id]')?.dataset.promptId;
    if (id && prompt(id)) void beginSelection(id);
  });
  onClick('check', hello);
  onClick('refresh-editor', () => {
    if (!$('refresh-editor').hidden && !$('refresh-editor').disabled) window.location.reload();
  });
  onClick('apply', apply);
  onClick('stop-pairing', () => work('cancelPairing', async (epoch) => {
    const pair = state.pairing;
    if (!pair) return;
    const candidate = state.cancelCandidate;
    stopPair();
    const reply = await api('cancelPairing', { challenge: pair.challenge }, '');
    if (epoch !== state.epoch) return;
    if (reply.ok || reply.code === 'CLOSED') forgetCandidate(candidate);
    state.cannotApply = !reply.ok;
    notify(state.cannotApply ? 'pairingUncertain' : 'pairingEnded', true);
    $('check').focus();
  }));
  onClick('refresh-presentation', () => updatePresentation(true));
  onClick('reload-library', reloadLibrary);
  onClick('lock', lock);
  onClick('new', () => beginSelection(null));
  onClick('save', save);
  onClick('cancel-edit', cancelEdit);
  onClick('checkpoint', () => saveCheckpoint());
  onClick('toggle', toggle);
  onClick('delete', removePrompt);
  onClick('move-up', () => move(-1));
  onClick('move-down', () => move(1));
  onClick('export', download);
  onClick('import', () => { if (!$('import').disabled) $('import-file').click(); });
  $('import-file').addEventListener('change', importFile);
  onClick('reconcile', () => reconcile());
  onClick('check-receipt', () => reconcile(true));
  onClick('restore', () => recover(false));
  onClick('restore-local', () => recover(true));
  onClick('discard-draft', discardCheckpoint);
  onClick('accept-disk', () => acceptConflict('disk'));
  onClick('merge', () => acceptConflict('merge'));
  onClick('save-copy', () => acceptConflict('copy'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(state.statusTimer);
    else void status();
  });
  window.addEventListener('pagehide', (event) => seal('', { keepPending: event.persisted === true, notifyHost: true }));
  window.addEventListener('pageshow', (event) => {
    seal('', { keepPending: event.persisted === true, notifyHost: true });
    void hello();
  });
  translate();
})();
