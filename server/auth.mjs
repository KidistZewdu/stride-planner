import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export const AUTH_COOKIE_NAME = 'stride_session';
export const AUTH_SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const ownerCodeMaxAge = 24 * 60 * 60 * 1000;
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,31}$/i;
const sessionTokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const ownerCodePattern = /^[a-zA-Z0-9_-]{32}$/;
const deriveKey = promisify(scrypt);
const scryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const dummyKey = randomBytes(32);

export class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function initializeUserTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_salt BLOB NOT NULL CHECK (length(password_salt) = 16),
      password_hash BLOB NOT NULL CHECK (length(password_hash) = 32),
      created_at INTEGER NOT NULL
    ) STRICT;
  `);
}

export function createAuth({ db, hasLegacyPlan, claimLegacyPlan }) {
  initializeUserTable(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash BLOB PRIMARY KEY CHECK (length(token_hash) = 32),
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK (expires_at > created_at)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions (expires_at);

    CREATE TABLE IF NOT EXISTS auth_legacy_code (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      code_hash BLOB NOT NULL CHECK (length(code_hash) = 32),
      expires_at INTEGER NOT NULL
    ) STRICT;
  `);

  const queries = {
    addUser: db.prepare(`
      INSERT INTO users (username, password_salt, password_hash, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (username) DO NOTHING
      RETURNING id, username
    `),
    findCredentials: db.prepare(`
      SELECT id, username, password_salt AS salt, password_hash AS passwordHash
      FROM users WHERE username = ?
    `),
    findUser: db.prepare('SELECT id FROM users WHERE id = ?'),
    addSession: db.prepare(`
      INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at)
      VALUES (?, ?, ?, ?)
    `),
    findSession: db.prepare(`
      SELECT users.id, users.username, auth_sessions.expires_at AS expiresAt
      FROM auth_sessions JOIN users ON users.id = auth_sessions.user_id
      WHERE auth_sessions.token_hash = ? AND auth_sessions.expires_at > ?
    `),
    revokeSession: db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?'),
    clearExpired: db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?'),
    findOwnerCode: db.prepare('SELECT code_hash AS codeHash, expires_at AS expiresAt FROM auth_legacy_code WHERE id = 1'),
    saveOwnerCode: db.prepare(`
      INSERT INTO auth_legacy_code (id, code_hash, expires_at)
      VALUES (1, ?, ?)
      ON CONFLICT (id) DO UPDATE SET
        code_hash = excluded.code_hash, expires_at = excluded.expires_at
    `),
    deleteOwnerCode: db.prepare('DELETE FROM auth_legacy_code WHERE id = 1'),
  };

  function transaction(write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function startSession(row, now) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now + AUTH_SESSION_MAX_AGE_MS;
    queries.clearExpired.run(now);
    queries.addSession.run(hashSecret(token), row.id, now, expiresAt);
    return { user: publicUser(row), token, expiresAt: new Date(expiresAt).toISOString() };
  }

  function checkOwnerCode(code, now) {
    if (!ownerCodePattern.test(code)) throw invalidOwnerCode();
    const current = queries.findOwnerCode.get();
    if (!current || current.expiresAt <= now || !timingSafeEqual(hashSecret(code), current.codeHash)) {
      throw invalidOwnerCode();
    }
    if (!hasLegacyPlan()) throw new AuthError(409, 'There is no saved local plan to import.');
  }

  function attachLegacyPlan(userId) {
    claimLegacyPlan(userId);
    queries.deleteOwnerCode.run();
  }

  async function signUp(input) {
    const username = typeof input?.username === 'string' ? input.username.trim() : '';
    const password = input?.password;
    if (!usernamePattern.test(username)) {
      throw new AuthError(400, 'Use 3 to 32 characters for your username. Start with a letter or number, then use letters, numbers, dots, dashes, or underscores.');
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new AuthError(400, 'Use 8 to 128 characters for your password.');
    }
    if (input?.ownerCode != null && typeof input.ownerCode !== 'string') throw invalidOwnerCode();
    const ownerCode = input.ownerCode?.trim();
    if (ownerCode) checkOwnerCode(ownerCode, Date.now());

    const salt = randomBytes(16);
    const passwordHash = await deriveKey(password, salt, 32, scryptOptions);
    return transaction(() => {
      const now = Date.now();
      if (ownerCode) checkOwnerCode(ownerCode, now);
      const user = queries.addUser.get(username, salt, passwordHash, now);
      if (!user) throw new AuthError(409, 'That username is already in use.');
      if (ownerCode) attachLegacyPlan(user.id);
      return startSession(user, now);
    });
  }

  async function signIn(input) {
    const username = typeof input?.username === 'string' ? input.username.trim() : '';
    const password = input?.password;
    if (!usernamePattern.test(username) || typeof password !== 'string' || !password.length || password.length > 128) {
      throw new AuthError(401, 'The username or password is incorrect.');
    }

    const row = queries.findCredentials.get(username);
    const passwordHash = await deriveKey(password, row?.salt ?? dummySalt, 32, scryptOptions);
    if (!timingSafeEqual(passwordHash, row?.passwordHash ?? dummyKey) || !row) {
      throw new AuthError(401, 'The username or password is incorrect.');
    }
    return transaction(() => startSession(row, Date.now()));
  }

  function getSession(token) {
    if (typeof token !== 'string' || !sessionTokenPattern.test(token)) return null;
    const row = queries.findSession.get(hashSecret(token), Date.now());
    return row ? { ...publicUser(row), sessionExpiresAt: new Date(row.expiresAt).toISOString() } : null;
  }

  function signOut(token) {
    if (typeof token === 'string' && sessionTokenPattern.test(token)) {
      queries.revokeSession.run(hashSecret(token));
    }
  }

  function generateOwnerCode() {
    return transaction(() => {
      if (!hasLegacyPlan()) throw new AuthError(409, 'There is no saved local plan to import.');
      const code = randomBytes(24).toString('base64url');
      const expiresAt = Date.now() + ownerCodeMaxAge;
      queries.saveOwnerCode.run(hashSecret(code), expiresAt);
      return { code, expiresAt: new Date(expiresAt).toISOString() };
    });
  }

  function importLegacyPlan(userId, ownerCode) {
    if (!Number.isSafeInteger(userId) || userId < 1) throw new AuthError(401, 'Sign in to import a saved plan.');
    const code = typeof ownerCode === 'string' ? ownerCode.trim() : '';
    transaction(() => {
      if (!queries.findUser.get(userId)) throw new AuthError(401, 'Sign in to import a saved plan.');
      checkOwnerCode(code, Date.now());
      attachLegacyPlan(userId);
    });
  }

  return { signUp, signIn, getSession, signOut, generateOwnerCode, importLegacyPlan };
}

export function hashSecret(value) {
  return createHash('sha256').update(value).digest();
}

function publicUser(row) {
  return { id: row.id, username: row.username };
}

function invalidOwnerCode() {
  return new AuthError(403, 'That setup code is invalid or has expired. Generate a new code on this computer.');
}
