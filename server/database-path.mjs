import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export function configuredDatabasePath() {
  const configuredPath = process.env.TRACKER_DB;
  if (process.env.TRACKER_ORIGIN && !isAbsolute(configuredPath ?? '')) {
    throw new Error('Hosted Stride requires TRACKER_DB to be an absolute path on a persistent disk.');
  }

  const defaultDatabase = process.env.CODESPACES === 'true' ? 'codespaces-demo.sqlite' : 'tracker.sqlite';
  return configuredPath || fileURLToPath(new URL(`../data/${defaultDatabase}`, import.meta.url));
}
