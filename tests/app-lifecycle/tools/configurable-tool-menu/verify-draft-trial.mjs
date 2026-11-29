import { readFileSync } from 'node:fs';

// Checks draft evidence only. Native action attribution and absence of sends
// must be established separately from the receipts and the actual window.
const stages = ['beforeMenu', 'afterMenu', 'beforeButton', 'afterButton'];
const positiveInt = n => Number.isSafeInteger(n) && n > 0;

function verify(trial) {
  const target = trial?.target;
  const expected = trial?.expected;
  const actions = trial?.actions;
  const s = trial?.samples;
  const invalid = reason => ({ status: 'invalid-evidence', reason });
  if (!positiveInt(target?.pid) || !positiveInt(target?.windowID) || !positiveInt(target?.launchEpochUs)
      || typeof target?.editorToken !== 'string' || !target.editorToken.trim()) {
    return invalid('missing target PID, window ID, process launch or editor identity');
  }
  if (typeof expected?.before !== 'string' || typeof expected?.afterButton !== 'string'
      || expected.afterButton === expected.before || expected.afterButton === '') {
    return invalid('predeclared initial and changed nonempty final drafts are required');
  }
  if (!positiveInt(actions?.menuUs) || !positiveInt(actions?.buttonUs)) {
    return invalid('missing separately timed menu and button actions');
  }
  for (const stage of stages) {
    const x = s?.[stage];
    if (x?.source !== 'independent-exact-editor' || typeof x.draft !== 'string'
        || !positiveInt(x.startedUs) || !positiveInt(x.endedUs) || x.endedUs < x.startedUs) {
      return invalid(stage + ': missing exact independent editor capture or capture interval');
    }
    if (x.pid !== target.pid || x.frontPID !== target.pid || x.launchEpochUs !== target.launchEpochUs
        || x.windowID !== target.windowID || x.focusedWindowID !== target.windowID || x.editorToken !== target.editorToken) {
      return invalid(stage + ': target process, foreground, focused window or editor differs');
    }
  }
  if (!(s.beforeMenu.endedUs < actions.menuUs && actions.menuUs < s.afterMenu.startedUs
      && s.afterMenu.endedUs <= s.beforeButton.startedUs && s.beforeButton.endedUs < actions.buttonUs
      && actions.buttonUs < s.afterButton.startedUs)) {
    return invalid('capture intervals do not separate the two actions');
  }

  // JS string equality is exact over UTF-16 code units; no case folding,
  // Unicode normalization, trimming or stripping an apparent trailing LF.
  const state = {
    menuBaselineMatches: s.beforeMenu.draft === expected.before,
    menuDraftUnchanged: s.afterMenu.draft === s.beforeMenu.draft,
    buttonBaselineMatches: s.beforeButton.draft === expected.before,
    buttonDraftMatches: s.afterButton.draft === expected.afterButton,
  };
  const result = {
    menuDraft: state.menuBaselineMatches && state.menuDraftUnchanged ? 'match' : 'mismatch',
    buttonDraft: state.buttonBaselineMatches && state.buttonDraftMatches ? 'match' : 'mismatch',
  };
  const status = Object.values(result).every(x => x === 'match') ? 'draft-checks-match' : 'draft-checks-mismatch';
  return { status, ...result, ...state };
}

const [file, ...extra] = process.argv.slice(2);
let report;
if (!file || extra.length) {
  report = { status: 'invalid-evidence', reason: 'usage: node verify-draft-trial.mjs TRIAL.json' };
} else {
  try {
    report = verify(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    report = { status: 'invalid-evidence', reason: 'trial receipt could not be read or parsed' };
  }
}
console.log(JSON.stringify({ scope: 'draft-and-capture-order-only', ...report }));
process.exitCode = report.status === 'draft-checks-match' ? 0 : report.status === 'invalid-evidence' ? 2 : 1;
