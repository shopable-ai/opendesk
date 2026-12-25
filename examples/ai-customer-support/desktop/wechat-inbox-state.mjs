import { DatabaseSync } from 'node:sqlite';

export function openWechatReviewCheckpoint(path) {
  const database = new DatabaseSync(path);
  try {
    database.exec('PRAGMA busy_timeout = 3000; PRAGMA synchronous = FULL;');
    database.exec(
      'CREATE TABLE IF NOT EXISTS claims (' +
      ' account TEXT NOT NULL, thread TEXT NOT NULL, message TEXT NOT NULL, sequence INTEGER NOT NULL,' +
      ' PRIMARY KEY (account, thread, message), UNIQUE (account, thread, sequence)' +
      ') STRICT',
    );
    // Claim and check the thread's high-water mark in one SQLite statement.
    // Keep IDs only. A crash or uncertain query after a claim requires human review.
    const insert = database.prepare(
      'INSERT INTO claims (account, thread, message, sequence) SELECT ?, ?, ?, ? ' +
      'WHERE NOT EXISTS (SELECT 1 FROM claims WHERE account = ? AND thread = ? AND sequence >= ?) ' +
      'ON CONFLICT DO NOTHING',
    );
    return {
      claim: ({ accountId, threadId, messageId, sequence }) =>
        insert.run(accountId, threadId, messageId, sequence, accountId, threadId, sequence).changes === 1,
      close: () => database.close(),
    };
  } catch (error) {
    database.close();
    throw error;
  }
}
