import webPush from 'web-push';
import { hashSecret } from './auth.mjs';
import { RequestError } from './store.mjs';
import { isReminderMinute } from '../shared/reminder-window.mjs';

const windowMs = 120_000;
const vapidSubject = 'https://github.com/KidistZewdu/personal-tracker';
const pushHosts = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);
const keyPattern = /^[A-Za-z0-9_-]+$/;

export function createDeviceReminders(db, send = webPush.sendNotification.bind(webPush)) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notification_keys (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_devices (
      endpoint TEXT PRIMARY KEY,
      session_hash BLOB NOT NULL UNIQUE REFERENCES auth_sessions(token_hash) ON DELETE CASCADE,
      public_key TEXT NOT NULL,
      auth_key TEXT NOT NULL,
      time_zone TEXT NOT NULL,
      last_test INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS notification_deliveries (
      endpoint TEXT NOT NULL REFERENCES notification_devices(endpoint) ON DELETE CASCADE,
      session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      start_at TEXT NOT NULL,
      PRIMARY KEY (endpoint, session_id, start_at)
    );
    CREATE INDEX IF NOT EXISTS notification_deliveries_start ON notification_deliveries(start_at);
  `);
  const findKeys = db.prepare('SELECT public_key AS publicKey, private_key AS privateKey FROM notification_keys WHERE id = 1');
  let keys = findKeys.get();
  if (!keys) {
    const generated = webPush.generateVAPIDKeys();
    db.prepare('INSERT OR IGNORE INTO notification_keys VALUES (1, ?, ?)').run(generated.publicKey, generated.privateKey);
    keys = findKeys.get();
  }

  const findDevice = db.prepare('SELECT * FROM notification_devices WHERE session_hash = ?');
  const eraseDevice = db.prepare('DELETE FROM notification_devices WHERE session_hash = ?');
  const eraseExpired = db.prepare('DELETE FROM notification_devices WHERE endpoint = ? AND session_hash = ?');
  const enable = db.prepare(`
    INSERT INTO notification_devices (endpoint, session_hash, public_key, auth_key, time_zone)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET session_hash = excluded.session_hash, time_zone = excluded.time_zone
    WHERE notification_devices.public_key = excluded.public_key AND notification_devices.auth_key = excluded.auth_key
  `);
  const reserveTest = db.prepare('UPDATE notification_devices SET last_test = ? WHERE session_hash = ? AND last_test <= ?');
  const due = db.prepare(`
    SELECT device.*, sessions.id AS study_id, sessions.start_at, goals.id AS goal_id,
      COALESCE(settings.start, '00:00') AS allowed_from,
      COALESCE(settings.end, '00:00') AS allowed_until
    FROM sessions
    JOIN tasks ON tasks.id = sessions.task_id
    JOIN goals ON goals.id = tasks.goal_id
    LEFT JOIN account_reminders AS settings ON settings.owner_id = goals.owner_id
    JOIN auth_sessions AS auth ON auth.user_id = goals.owner_id AND auth.expires_at > ?
    JOIN notification_devices AS device ON device.session_hash = auth.token_hash
    WHERE sessions.status = 'scheduled' AND tasks.active = 1 AND COALESCE(settings.enabled, 1) = 1
      AND sessions.start_at > ? AND sessions.start_at <= ?
      AND NOT EXISTS (
        SELECT 1 FROM notification_deliveries AS delivered
        WHERE delivered.endpoint = device.endpoint
          AND delivered.session_id = sessions.id AND delivered.start_at = sessions.start_at
      )
  `);
  const claim = db.prepare(`
    INSERT OR IGNORE INTO notification_deliveries (endpoint, session_id, start_at)
    SELECT d.endpoint, s.id, s.start_at
    FROM notification_devices d
    JOIN auth_sessions a ON a.token_hash = d.session_hash AND a.expires_at > ?
    JOIN goals g ON g.owner_id = a.user_id
    JOIN tasks t ON t.goal_id = g.id AND t.active = 1
    JOIN sessions s ON s.task_id = t.id AND s.status = 'scheduled' AND s.start_at = ?
    LEFT JOIN account_reminders r ON r.owner_id = g.owner_id
    WHERE COALESCE(r.enabled, 1) = 1 AND COALESCE(r.start, '00:00') = ? AND COALESCE(r.end, '00:00') = ?
      AND d.endpoint = ? AND d.session_hash = ? AND s.id = ? AND d.time_zone = ?
  `);
  const release = db.prepare(`
    DELETE FROM notification_deliveries WHERE session_id = ? AND start_at = ?
      AND endpoint IN (SELECT endpoint FROM notification_devices WHERE endpoint = ? AND session_hash = ?)
  `);
  const prune = db.prepare('DELETE FROM notification_deliveries WHERE start_at < ?');

  async function deliver(device, message) {
    const subscription = { endpoint: device.endpoint, keys: { p256dh: device.public_key, auth: device.auth_key } };
    try {
      await send(subscription, JSON.stringify(message), {
        vapidDetails: { ...keys, subject: vapidSubject },
        timeout: 5_000,
        TTL: message.test ? 60 : 120,
        urgency: 'high',
      });
      return true;
    } catch (error) {
      if (error.statusCode !== 404 && error.statusCode !== 410) throw error;
      eraseExpired.run(device.endpoint, device.session_hash);
      return false;
    }
  }

  let running = false;
  let lastPruned = 0;
  async function dispatch(now = Date.now()) {
    if (running) return;
    running = true;
    try {
      if (now - lastPruned >= 3_600_000) {
        prune.run(new Date(now - 7 * 86_400_000).toISOString());
        lastPruned = now;
      }
      const candidates = due.all(now, new Date(now - windowMs).toISOString(), new Date(now).toISOString());
      const clocks = new Map();
      for (const item of candidates) {
        let clock = clocks.get(item.time_zone);
        if (!clock) {
          clock = new Intl.DateTimeFormat('en', { timeZone: item.time_zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
          clocks.set(item.time_zone, clock);
        }
        const allowed = (instant) => {
          const parts = clock.formatToParts(instant);
          const minute = Number(parts.find(({ type }) => type === 'hour').value) * 60
            + Number(parts.find(({ type }) => type === 'minute').value);
          return isReminderMinute(item.allowed_from, item.allowed_until, minute);
        };
        if (!allowed(Date.parse(item.start_at)) || !allowed(now)) continue;
        const { endpoint, session_hash, study_id, start_at, goal_id } = item;
        if (!claim.run(now, start_at, item.allowed_from, item.allowed_until, endpoint, session_hash, study_id, item.time_zone).changes) continue;
        try {
          await deliver(item, { goalId: goal_id, tag: `stride-${study_id}-${Date.parse(start_at)}` });
        } catch (error) {
          // Retry explicit throttling or provider outages, but not ambiguous deliveries.
          if (error.statusCode === 429 || error.statusCode >= 500) release.run(study_id, start_at, endpoint, session_hash);
          console.warn('Stride could not send a device reminder.');
        }
      }
    } finally {
      running = false;
    }
  }

  return {
    settings(token) {
      return { publicKey: keys.publicKey, endpoint: findDevice.get(hashSecret(token))?.endpoint ?? null };
    },
    subscribe(token, body, timeZone) {
      const { endpoint, keys: subscriptionKeys } = validateSubscription(body);
      const hash = hashSecret(token);
      const before = findDevice.get(hash);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (before && before.endpoint !== endpoint) eraseDevice.run(hash);
        if (!enable.run(endpoint, hash, subscriptionKeys.p256dh, subscriptionKeys.auth, timeZone).changes) {
          throw new RequestError(409, 'This browser subscription changed. Disable device reminders and try again.');
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    unsubscribe(token) {
      eraseDevice.run(hashSecret(token));
    },
    async test(token) {
      const hash = hashSecret(token);
      const device = findDevice.get(hash);
      if (!device) throw new RequestError(409, 'Enable reminders on this device first.');
      const now = Date.now();
      if (!reserveTest.run(now, hash, now - 30_000).changes) {
        throw new RequestError(429, 'Wait 30 seconds before sending another test.');
      }
      try {
        if (await deliver(device, { test: true })) return;
      } catch {
        throw new RequestError(502, 'The notification service could not send the test. Try again shortly.');
      }
      throw new RequestError(410, 'This device subscription expired. Enable device reminders again.');
    },
    dispatch,
    start() {
      const tick = () => void dispatch().catch(() => console.warn('Stride could not check for due device reminders.'));
      tick();
      return setInterval(tick, 15_000).unref();
    },
  };
}

function validateSubscription(body) {
  let url;
  if (typeof body?.endpoint === 'string' && body.endpoint.length <= 2_048) {
    try { url = new URL(body.endpoint); } catch {}
  }
  if (url?.protocol !== 'https:' || !pushHosts.has(url.hostname) ||
    url.port || url.username || url.password || url.hash || url.pathname === '/') {
    throw new RequestError(400, 'This browser notification service is not supported.');
  }
  const keys = body.keys;
  if (!validKey(keys?.p256dh, 65) || !validKey(keys?.auth, 16)) {
    throw new RequestError(400, 'The browser notification keys are invalid.');
  }
  return { endpoint: url.href, keys };
}

function validKey(value, length) {
  if (typeof value !== 'string' || value.length !== Math.ceil(length * 4 / 3) || !keyPattern.test(value)) return false;
  const decoded = Buffer.from(value, 'base64url');
  return decoded.length === length && (length !== 65 || decoded[0] === 4);
}