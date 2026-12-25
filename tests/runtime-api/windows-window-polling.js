// The Windows harness owns the fixture. Exercise both enumeration paths past
// Go's process-wide callback limit, including on a non-interactive desktop.
const title = System.getEnv('OPENDESK_WINDOW_FIXTURE_TITLE');
const pid = Number(System.getEnv('OPENDESK_WINDOW_FIXTURE_PID'));
if (!title || !title.startsWith('OpenDesk-Window-Fixture-') || !Number.isInteger(pid) || pid <= 0) {
  throw new Error('Expected a repository-owned window fixture');
}
const initial = await window.getWindowByTitle(title);
if (!initial || initial.pid !== pid || initial.title !== title) throw new Error('Wrong fixture');
for (let i = 0; i < 2100; i++) {
  const rows = window.list({ pid, title });
  if (rows.length > 1 || (rows.length && rows[0].id !== initial.id)) {
    throw new Error('Window identity changed while polling');
  }
  const content = window.getContent(title);
  if (!content.includes('OpenDesk Focus Target')) throw new Error('Missing fixture child content');
}
console.log('WINDOW_MANAGER_POLLING_PASS iterations=2100');
