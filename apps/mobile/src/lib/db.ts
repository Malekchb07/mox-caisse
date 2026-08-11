import * as SQLite from 'expo-sqlite';

const db = SQLite.openDatabaseSync('caisse.db');

export function initDatabase(): void {
  db.execSync(`CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY NOT NULL,
    payload TEXT NOT NULL,
    synced INTEGER DEFAULT 0,
    createdAt TEXT NOT NULL
  );`);
}

export function saveSaleLocally(id: string, payload: string): void {
  const statement = db.prepareSync(
    'INSERT INTO sales (id, payload, synced, createdAt) VALUES (?, ?, 0, datetime("now"))',
  );

  statement.executeSync([id, payload]);
}
