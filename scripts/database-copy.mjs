import { closeSync, existsSync, openSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { configuredDatabasePath } from '../server/database-path.mjs';

async function copyDatabase(sourcePath, outputPath, { restoring = false } = {}) {
  if (sourcePath === ':memory:') {
    throw new Error('An in-memory database cannot be backed up from a separate process.');
  }

  const destination = resolve(outputPath);
  if (['-wal', '-shm', '-journal'].some(suffix => existsSync(destination + suffix))) {
    throw new Error('The destination has SQLite journal files. Choose a new destination.');
  }

  const source = new DatabaseSync(resolve(sourcePath), { readOnly: true });
  let reservedDestination = false;
  try {
    const { total } = source.prepare(`
      SELECT count(*) AS total FROM sqlite_schema
      WHERE type = 'table' AND name IN ('users', 'auth_sessions', 'auth_legacy_code', 'goals', 'tasks', 'sessions', 'check_ins')
    `).get();
    if (total !== 7) {
      throw new Error('The source is missing required Stride tables.');
    }

    // Reserve the path exclusively before SQLite opens it.
    const file = openSync(destination, 'wx', 0o600);
    reservedDestination = true;
    closeSync(file);
    await backup(source, destination);

    const restored = new DatabaseSync(destination);
    try {
      const { journal_mode: journalMode } = restored.prepare('PRAGMA journal_mode = DELETE').get();
      if (restoring) {
        // Restoring data must not reactivate old browser sessions or setup codes.
        restored.exec(`
          BEGIN;
          DELETE FROM auth_sessions;
          DELETE FROM auth_legacy_code;
          COMMIT;
        `);
      }
      const checks = restored.prepare('PRAGMA quick_check').all();
      if (journalMode !== 'delete' || checks.length !== 1 || checks[0].quick_check !== 'ok') {
        throw new Error('The database copy failed verification.');
      }
    } finally {
      restored.close();
    }
    return destination;
  } catch (error) {
    if (reservedDestination) {
      rmSync(destination, { force: true });
    }
    if (error.code === 'EEXIST') {
      throw new Error('The destination already exists. Choose a new file.');
    }
    throw error;
  } finally {
    source.close();
  }
}

const [operation, ...paths] = process.argv.slice(2);
try {
  if (operation === 'backup' && paths.length === 1) {
    const destination = await copyDatabase(configuredDatabasePath(), paths[0]);
    console.log(`Stride backup saved to ${destination}`);
  } else if (operation === 'restore' && paths.length === 2) {
    const destination = await copyDatabase(paths[0], paths[1], { restoring: true });
    console.log(`Stride database restored to ${destination}`);
  } else {
    throw new Error('Use npm run db:backup -- <new-file> or npm run db:restore -- <backup> <new-file>.');
  }
} catch (error) {
  console.error(`Stride database copy failed. ${error.message}`);
  process.exitCode = 1;
}
