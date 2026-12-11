import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { AUTH_COOKIE_NAME, AuthError, createAuth } from './auth.mjs';
import { minuteMs } from './calendar.mjs';
import { createDeviceReminders } from './device-reminders.mjs';
import { sessionCalendar } from './session-calendar.mjs';
import { maxSuggestedMinutes, maxSuggestionBlocks } from './suggestions.mjs';
import {
  acceptStudySuggestions,
  addSession,
  checkIn,
  claimLegacyPlan,
  createGoal,
  db,
  editGoal,
  hasLegacyPlan,
  readAvailability,
  readDashboard,
  readGoals,
  readHistory,
  readProfile,
  readReminders,
  readSessionForCalendar,
  readStudySuggestions,
  RequestError,
  rescheduleSession,
  saveAvailability,
  saveProfile,
  saveReminders,
} from './store.mjs';

const hostedOrigin = process.env.TRACKER_ORIGIN ? new URL(process.env.TRACKER_ORIGIN) : null;
if (hostedOrigin && (hostedOrigin.protocol !== 'https:' || hostedOrigin.href !== `${hostedOrigin.origin}/`)) {
  throw new Error('TRACKER_ORIGIN must be an HTTPS origin without a path, query, or credentials.');
}
const port = Number(process.env.TRACKER_PORT ?? (hostedOrigin ? process.env.PORT : undefined) ?? 4174);
const listenAddress = hostedOrigin ? process.env.TRACKER_BIND_HOST || '0.0.0.0' : '127.0.0.1';
const codespaceName = process.env.CODESPACE_NAME;
const forwardingDomain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN;
const previewHost = process.env.CODESPACES === 'true' && codespaceName && forwardingDomain
  ? `${codespaceName}-${port}.${forwardingDomain}`
  : null;
const previewOrigin = previewHost ? `https://${previewHost}` : null;

const app = express();
const auth = createAuth({ db, hasLegacyPlan, claimLegacyPlan });
const deviceReminders = createDeviceReminders(db);
app.disable('x-powered-by');
app.use('/api', (request, response, next) => {
  response.set('Cache-Control', 'no-store');
  const host = request.get('host');
  const isLocalHost = Boolean(host && /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host));
  const localHealthCheck = isLocalHost && request.path === '/health' &&
    ['GET', 'HEAD'].includes(request.method);
  const allowedHost = hostedOrigin
    ? host === hostedOrigin.host || localHealthCheck
    : isLocalHost || host === previewHost;
  if (!allowedHost) {
    return next(new RequestError(403, 'Open Stride from its configured address.'));
  }
  const origin = request.get('origin');
  // Codespaces can rewrite Origin. The browser must preflight a cross-origin
  // request with this custom header, and Stride does not allow CORS.
  const forwardedPreview = previewOrigin && request.get('X-Stride-Request') === '1';
  const allowedOrigin = hostedOrigin ? origin === hostedOrigin.origin :
    origin === previewOrigin || forwardedPreview || (isLocalHost && origin === `${request.protocol}://${host}`);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && !allowedOrigin) {
    return next(new RequestError(403, 'Open Stride to make changes to your account.'));
  }
  next();
});
app.use(express.json({ limit: '64kb' }));

function sessionToken(request) {
  const prefix = `${AUTH_COOKIE_NAME}=`;
  return request.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length);
}

function cookieOptions(request) {
  return { httpOnly: true, sameSite: 'strict', secure: request.secure || Boolean(hostedOrigin || previewOrigin), path: '/' };
}

function authState(account, sessionExpiresAt = account?.sessionExpiresAt) {
  const user = account ? { id: account.id, username: account.username } : null;
  return { user, canImport: hasLegacyPlan(), sessionExpiresAt };
}

function requireAccount(request, _response, next) {
  const account = auth.getSession(sessionToken(request));
  const expected = request.get('X-Stride-Account');
  if (!account || (expected !== undefined && expected !== String(account.id))) {
    return next(new RequestError(401, 'Sign in to open your study plan.'));
  }
  request.account = account;
  next();
}

const authAttemptWindow = 60_000;
let authAttempts = { end: 0, count: 0 };

function limitAuthAttempts(_request, response, next) {
  const now = Date.now();
  if (now >= authAttempts.end) authAttempts = { end: now + authAttemptWindow, count: 0 };
  const window = authAttempts;
  if (window.count >= 16) {
    response.set('Retry-After', String(Math.ceil((window.end - now) / 1000)));
    return next(new RequestError(429, 'Too many attempts. Wait a minute and try again.'));
  }
  window.count++;
  response.on('finish', () => {
    if (response.statusCode < 400) window.count--;
  });
  next();
}

function openSession(request, response, result, status) {
  auth.signOut(sessionToken(request));
  response.cookie(AUTH_COOKIE_NAME, result.token, { ...cookieOptions(request), expires: new Date(result.expiresAt) });
  response.status(status).json(authState(result.user, result.expiresAt));
}

function badRequest(message) {
  throw new RequestError(400, message);
}

function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    badRequest('Send an object in the request body.');
  }
  return value;
}

function text(value, label, { required = false, limit = 160 } = {}) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') badRequest(`${label} must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) badRequest(`${label} is required.`);
  if (trimmed.length > limit) badRequest(`${label} must be at most ${limit} characters.`);
  return trimmed;
}

function textList(value, label) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 40) {
    badRequest(`${label} must be a list of up to 40 entries.`);
  }
  const entries = value.map((entry) => text(entry, label, { limit: 80 })).filter(Boolean);
  return [...new Set(entries)];
}

function number(value, label, limit) {
  if (!Number.isSafeInteger(value) || value < 1 || value > limit) {
    badRequest(`${label} must be a whole number from 1 to ${limit}.`);
  }
  return value;
}

function id(value, label) {
  const int = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return number(int, label, Number.MAX_SAFE_INTEGER);
}

function isoDate(value, label) {
  const formatted = text(value, label, { required: true });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(formatted) || !Number.isFinite(Date.parse(formatted)) ||
      new Date(formatted).toISOString().slice(0, 10) !== formatted || formatted.startsWith('0000')) {
    badRequest(`${label} must be a valid calendar date.`);
  }
  return formatted;
}

function startTime(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value)) {
    badRequest('Choose a valid session date and start time.');
  }
  isoDate(value.slice(0, 10), 'Session date');
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime()) || value.slice(11, 13) === '24') {
    badRequest('Choose a valid session date and start time.');
  }
  return instant.toISOString();
}

function clockTime(value, label) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    badRequest(`${label} must use hours and minutes.`);
  }
  return value;
}

function timeZoneFormatter(request) {
  const timeZone = request.query.timeZone;
  if (timeZone != null && typeof timeZone !== 'string') {
    badRequest('Choose a valid time zone.');
  }

  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      era: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    badRequest('Choose a valid time zone.');
  }
}

function goalInput(body, includeTaskIds = false) {
  const data = object(body);
  const title = text(data.title, 'Goal title', { required: true });
  const deadline = isoDate(data.deadline, 'Deadline');
  const taskList = data.tasks ?? [];

  if (!Array.isArray(taskList) || taskList.length > 100) {
    badRequest('A goal can include up to 100 tasks.');
  }

  const seenTaskIds = new Set();
  const tasks = taskList.map((value) => {
    const task = object(value);
    const taskId = includeTaskIds && task.id != null ? id(task.id, 'Task ID') : undefined;
    if (taskId && seenTaskIds.has(taskId)) badRequest('Each task can only be included once.');
    if (taskId) seenTaskIds.add(taskId);
    return {
      id: taskId,
      title: text(task.title, 'Task title', { required: true }),
      estimatedMinutes: number(task.estimatedMinutes, 'Estimated minutes', 100_000),
    };
  });

  return {
    title,
    deadline,
    subject: text(data.subject, 'Subject', { limit: 80 }),
    description: text(data.description, 'Description', { limit: 2_000 }),
    tasks,
  };
}

function availabilityInput(body) {
  if (!Array.isArray(body) || body.length > 70) {
    badRequest('Enter up to 70 weekly availability ranges.');
  }
  const ranges = body.map((value) => {
    const range = object(value);
    if (!Number.isInteger(range.day) || range.day < 0 || range.day > 6) {
      badRequest('Choose a weekday for each availability range.');
    }
    const start = clockTime(range.start, 'Availability start');
    const end = clockTime(range.end, 'Availability end');
    if (start >= end) badRequest('Choose an end time later on the same day.');
    return { day: range.day, start, end };
  }).sort((left, right) => left.day - right.day || left.start.localeCompare(right.start));

  for (let index = 1; index < ranges.length; index++) {
    const previous = ranges[index - 1];
    const current = ranges[index];
    if (previous.day === current.day && previous.end > current.start) {
      badRequest('Availability ranges on the same day cannot overlap.');
    }
  }
  return ranges;
}

function selectedSuggestionsInput(body) {
  const { blocks } = object(body);
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > maxSuggestionBlocks) {
    badRequest(`Select between 1 and ${maxSuggestionBlocks} suggested sessions.`);
  }
  return blocks.map((value) => {
    const block = object(value);
    const startAt = startTime(block.startAt);
    if (Date.parse(startAt) % minuteMs !== 0) {
      badRequest('Suggested sessions must start on a whole minute.');
    }
    return {
      taskId: id(block.taskId, 'Task ID'),
      startAt,
      durationMinutes: number(block.durationMinutes, 'Suggested session minutes', maxSuggestedMinutes),
    };
  });
}

function goalById(userId, goalId, formatter) {
  const goal = readGoals(userId, formatter).find((entry) => entry.id === goalId);
  if (!goal) throw new RequestError(404, 'Goal not found.');
  return goal;
}

app.get('/api/health', (_request, response) => response.json({ status: 'ok' }));
app.get('/api/auth/session', (request, response) => response.json(authState(auth.getSession(sessionToken(request)))));

app.post('/api/auth/signup', limitAuthAttempts, async (request, response) => {
  const { username, password, ownerCode } = object(request.body);
  openSession(request, response, await auth.signUp({ username, password, ownerCode }), 201);
});

app.post('/api/auth/signin', limitAuthAttempts, async (request, response) => {
  const { username, password } = object(request.body);
  openSession(request, response, await auth.signIn({ username, password }), 200);
});

app.post('/api/auth/signout', (request, response) => {
  const token = sessionToken(request);
  const expected = request.get('X-Stride-Account');
  const account = auth.getSession(token);
  if (account && expected !== undefined && expected !== String(account.id)) {
    throw new RequestError(401, 'The active account has changed.');
  }
  auth.signOut(token);
  response.clearCookie(AUTH_COOKIE_NAME, cookieOptions(request)).status(204).end();
});

app.use('/api', requireAccount);

app.get('/api/device-reminders', (request, response) => {
  response.json(deviceReminders.settings(sessionToken(request)));
});

app.put('/api/device-reminders', (request, response) => {
  const zone = timeZoneFormatter(request).resolvedOptions().timeZone;
  deviceReminders.subscribe(sessionToken(request), object(request.body), zone);
  response.status(204).end();
});

app.delete('/api/device-reminders', (request, response) => {
  deviceReminders.unsubscribe(sessionToken(request));
  response.status(204).end();
});

app.post('/api/device-reminders/test', async (request, response) => {
  await deviceReminders.test(sessionToken(request));
  response.status(204).end();
});

app.post('/api/auth/import', limitAuthAttempts, (request, response) => {
  auth.importLegacyPlan(request.account.id, object(request.body).ownerCode);
  response.json(authState(request.account));
});

app.get('/api/dashboard', (request, response) => response.json(readDashboard(request.account.id, timeZoneFormatter(request))));
app.get('/api/profile', (request, response) => response.json(readProfile(request.account.id)));
app.get('/api/reminders', (request, response) => response.json(readReminders(request.account.id)));
app.get('/api/availability', (request, response) => response.json(readAvailability(request.account.id)));
app.get('/api/history', (request, response) => response.json(readHistory(request.account.id)));
app.get('/api/goals', (request, response) => response.json(readGoals(request.account.id, timeZoneFormatter(request))));

app.get('/api/goals/:id', (request, response) => {
  response.json(goalById(request.account.id, id(request.params.id, 'Goal ID'), timeZoneFormatter(request)));
});

app.get('/api/goals/:id/suggestions', (request, response) => {
  response.json(readStudySuggestions(request.account.id, id(request.params.id, 'Goal ID'), timeZoneFormatter(request)));
});

app.post('/api/goals/:id/suggestions/accept', (request, response) => {
  const goalId = id(request.params.id, 'Goal ID');
  const formatter = timeZoneFormatter(request);
  response.status(201).json(acceptStudySuggestions(request.account.id, goalId, formatter, selectedSuggestionsInput(request.body)));
});

app.put('/api/profile', (request, response) => {
  const data = object(request.body);
  response.json(saveProfile(request.account.id, {
    name: text(data.name, 'Name', { limit: 120 }),
    subjects: textList(data.subjects, 'Subjects'),
    interests: textList(data.interests, 'Interests'),
    studyHours: text(data.studyHours, 'Preferred study hours', { limit: 2_000 }),
    commitments: text(data.commitments, 'Regular commitments', { limit: 2_000 }),
  }));
});

app.put('/api/reminders', (request, response) => {
  const data = object(request.body);
  if (typeof data.enabled !== 'boolean') badRequest('Choose whether reminders are enabled.');
  response.json(saveReminders(request.account.id, {
    enabled: data.enabled,
    start: clockTime(data.start, 'Reminder start'),
    end: clockTime(data.end, 'Reminder end'),
  }));
});

app.put('/api/availability', (request, response) => {
  response.json(saveAvailability(request.account.id, availabilityInput(request.body)));
});

app.post('/api/goals', (request, response) => {
  const formatter = timeZoneFormatter(request);
  const goalId = createGoal(request.account.id, goalInput(request.body));
  response.status(201).json(goalById(request.account.id, goalId, formatter));
});

app.put('/api/goals/:id', (request, response) => {
  const formatter = timeZoneFormatter(request);
  const goalId = id(request.params.id, 'Goal ID');
  editGoal(request.account.id, goalId, goalInput(request.body, true));
  response.json(goalById(request.account.id, goalId, formatter));
});

app.post('/api/goals/:id/sessions', (request, response) => {
  const data = object(request.body);
  const session = addSession(request.account.id, id(request.params.id, 'Goal ID'), {
    taskId: id(data.taskId, 'Task ID'),
    startAt: startTime(data.startAt),
    durationMinutes: number(data.durationMinutes, 'Session minutes', 1_440),
  });
  response.status(201).json(session);
});

app.get('/api/sessions/:id/calendar.ics', (request, response) => {
  const sessionId = id(request.params.id, 'Session ID');
  const now = Date.now();
  const session = readSessionForCalendar(request.account.id, sessionId);
  if (session.status !== 'scheduled' || Date.parse(session.startAt) <= now) {
    throw new RequestError(409, 'Choose an upcoming session to add to your calendar.');
  }

  response
    .attachment('stride-session-' + sessionId + '.ics')
    .type('text/calendar')
    .set('Cache-Control', 'no-store')
    .send(sessionCalendar(session, now));
});

app.patch('/api/sessions/:id', (request, response) => {
  const data = object(request.body);
  response.json(rescheduleSession(request.account.id, id(request.params.id, 'Session ID'), {
    startAt: startTime(data.startAt),
    durationMinutes: data.durationMinutes == null
      ? undefined
      : number(data.durationMinutes, 'Session minutes', 1_440),
  }));
});

app.post('/api/sessions/:id/check-ins', (request, response) => {
  const data = object(request.body);
  if (!['done', 'partial'].includes(data.status)) badRequest('Choose done or partial progress.');
  const minutes = data.minutes == null && data.status === 'done'
    ? undefined
    : number(data.minutes, 'Logged minutes', 1_440);
  const requestId = data.requestId;
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId))) {
    badRequest('The check-in reference is invalid.');
  }
  const expected = data.expected === undefined ? undefined : object(data.expected);
  if (expected && (!Number.isSafeInteger(expected.loggedMinutes) || expected.loggedMinutes < 0)) {
    badRequest('The previous check-in total is invalid.');
  }
  const entry = checkIn(request.account.id, id(request.params.id, 'Session ID'), {
    status: data.status,
    minutes,
    notes: text(data.notes, 'Notes', { limit: 2_000 }),
    requestId,
    recordedAt: data.recordedAt === undefined ? undefined : startTime(data.recordedAt),
    expected: expected && {
      startAt: startTime(expected.startAt),
      durationMinutes: number(expected.durationMinutes, 'Previous session minutes', 1_440),
      loggedMinutes: expected.loggedMinutes,
    },
  });
  response.status(201).json(entry);
});

app.use('/api', (_request, response) => response.status(404).json({ error: 'API route not found.' }));

const frontend = fileURLToPath(new URL('../dist/', import.meta.url));
const frontendIndex = fileURLToPath(new URL('../dist/index.html', import.meta.url));
const hasFrontend = existsSync(frontendIndex);
if (hostedOrigin && !hasFrontend) throw new Error('Run npm run build before starting hosted Stride.');
if (hasFrontend) {
  app.use(express.static(frontend, {
    setHeaders(response, path) {
      if (path.endsWith('stride-worker.js')) response.set('Cache-Control', 'no-cache');
    },
  }));
  app.use((request, response, next) => {
    if (request.method !== 'GET' || !request.accepts('html')) return next();
    return response.sendFile('index.html', { root: frontend });
  });
}

app.use((error, _request, response, _next) => {
  if (error instanceof RequestError || error instanceof AuthError) {
    return response.status(error.status).json({ error: error.message });
  }
  if (error.type === 'entity.parse.failed') {
    return response.status(400).json({ error: 'Send a valid JSON request body.' });
  }
  if (error.type === 'entity.too.large') {
    return response.status(413).json({ error: 'The request is too large.' });
  }

  console.error(error);
  return response.status(500).json({ error: 'The tracker could not save or load this request.' });
});

const server = app.listen(port, listenAddress, () => {
  deviceReminders.start();
  const { address, family, port: assignedPort } = server.address();
  const host = family === 'IPv6' ? `[${address}]` : address;
  console.log(`Personal Tracker API is listening on http://${host}:${assignedPort}`);
});
