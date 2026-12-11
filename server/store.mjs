import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { configuredDatabasePath } from './database-path.mjs';
import { initializeUserTable } from './auth.mjs';
import { endOfDeadline, minuteMs as minute } from './calendar.mjs';
import { progressForGoal } from './progress.mjs';
import { previewStudyTimes, validateStudyTimes } from './suggestions.mjs';

const databasePath = configuredDatabasePath();

if (databasePath !== ':memory:') {
  mkdirSync(dirname(resolve(databasePath)), { recursive: true });
}

export const db = new DatabaseSync(databasePath);

db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
`);

transaction(() => {
  initializeUserTable(db);
  db.exec(`
  -- The original singleton tables are kept for the one-time plan import.
  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL DEFAULT '',
    subjects TEXT NOT NULL DEFAULT '[]',
    interests TEXT NOT NULL DEFAULT '[]',
    study_hours TEXT NOT NULL DEFAULT '',
    commitments TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS reminder_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    start TEXT NOT NULL,
    end TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS weekly_availability (
    day INTEGER NOT NULL CHECK (day BETWEEN 0 AND 6),
    start TEXT NOT NULL,
    end TEXT NOT NULL,
    PRIMARY KEY (day, start),
    CHECK (start < end)
  );

  CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY,
    owner_id INTEGER REFERENCES users (id),
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    deadline TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY,
    goal_id INTEGER NOT NULL REFERENCES goals (id),
    title TEXT NOT NULL,
    estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes > 0),
    position INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks (id),
    start_at TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    status TEXT NOT NULL DEFAULT 'scheduled'
      CHECK (status IN ('scheduled', 'done', 'partial'))
  );

  CREATE TABLE IF NOT EXISTS check_ins (
    id INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions (id),
    minutes INTEGER NOT NULL CHECK (minutes > 0),
    status TEXT NOT NULL CHECK (status IN ('done', 'partial')),
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS account_profiles (
    owner_id INTEGER PRIMARY KEY REFERENCES users (id),
    name TEXT NOT NULL,
    subjects TEXT NOT NULL,
    interests TEXT NOT NULL,
    study_hours TEXT NOT NULL,
    commitments TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS account_reminders (
    owner_id INTEGER PRIMARY KEY REFERENCES users (id),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    start TEXT NOT NULL,
    end TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS account_availability (
    owner_id INTEGER PRIMARY KEY REFERENCES users (id),
    ranges TEXT NOT NULL CHECK (json_valid(ranges))
  );

  CREATE TABLE IF NOT EXISTS legacy_plan_claim (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    owner_id INTEGER NOT NULL REFERENCES users (id),
    claimed_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS tasks_goal_id ON tasks (goal_id);
  CREATE INDEX IF NOT EXISTS sessions_task_id ON sessions (task_id);
  CREATE INDEX IF NOT EXISTS check_ins_session_id ON check_ins (session_id);
  `);
  const existingColumns = db.prepare('PRAGMA table_info(goals)').all();
  if (!existingColumns.some((column) => column.name === 'owner_id')) {
    db.exec('ALTER TABLE goals ADD COLUMN owner_id INTEGER REFERENCES users (id)');
  }
  db.exec('CREATE INDEX IF NOT EXISTS goals_owner_id ON goals (owner_id)');
  const checkInColumns = db.prepare('PRAGMA table_info(check_ins)').all();
  if (!checkInColumns.some((column) => column.name === 'request_id')) {
    db.exec('ALTER TABLE check_ins ADD COLUMN request_id TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS check_ins_request_id ON check_ins (session_id, request_id) WHERE request_id IS NOT NULL');
});

const queries = {
  accountExists: db.prepare('SELECT 1 FROM users WHERE id = ?'),
  legacyAvailable: db.prepare(`
    SELECT NOT EXISTS (SELECT 1 FROM legacy_plan_claim)
      AND (
        EXISTS (SELECT 1 FROM profile)
        OR EXISTS (SELECT 1 FROM reminder_settings)
        OR EXISTS (SELECT 1 FROM weekly_availability)
        OR EXISTS (SELECT 1 FROM goals WHERE owner_id IS NULL)
      ) AS available
  `),
  recordLegacyClaim: db.prepare('INSERT INTO legacy_plan_claim (id, owner_id, claimed_at) VALUES (1, ?, ?)'),
  claimGoals: db.prepare('UPDATE goals SET owner_id = ? WHERE owner_id IS NULL'),
  claimProfile: db.prepare(`
    INSERT INTO account_profiles (owner_id, name, subjects, interests, study_hours, commitments)
    SELECT ?, name, subjects, interests, study_hours, commitments FROM profile WHERE id = 1
    ON CONFLICT (owner_id) DO NOTHING
  `),
  claimReminders: db.prepare(`
    INSERT INTO account_reminders (owner_id, enabled, start, end)
    SELECT ?, enabled, start, end FROM reminder_settings WHERE id = 1
    ON CONFLICT (owner_id) DO NOTHING
  `),
  legacyAvailability: db.prepare('SELECT day, start, end FROM weekly_availability ORDER BY day, start'),
  claimAvailability: db.prepare(`
    INSERT INTO account_availability (owner_id, ranges) VALUES (?, ?)
    ON CONFLICT (owner_id) DO NOTHING
  `),
  profile: db.prepare(`
    SELECT name, subjects, interests, study_hours AS studyHours, commitments
    FROM account_profiles WHERE owner_id = ?
  `),
  saveProfile: db.prepare(`
    INSERT INTO account_profiles (owner_id, name, subjects, interests, study_hours, commitments)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (owner_id) DO UPDATE SET
      name = excluded.name, subjects = excluded.subjects, interests = excluded.interests,
      study_hours = excluded.study_hours, commitments = excluded.commitments
  `),
  reminders: db.prepare('SELECT enabled, start, end FROM account_reminders WHERE owner_id = ?'),
  saveReminders: db.prepare(`
    INSERT INTO account_reminders (owner_id, enabled, start, end) VALUES (?, ?, ?, ?)
    ON CONFLICT (owner_id) DO UPDATE SET
      enabled = excluded.enabled, start = excluded.start, end = excluded.end
  `),
  availability: db.prepare('SELECT ranges FROM account_availability WHERE owner_id = ?'),
  saveAvailability: db.prepare(`
    INSERT INTO account_availability (owner_id, ranges) VALUES (?, ?)
    ON CONFLICT (owner_id) DO UPDATE SET ranges = excluded.ranges
  `),
  goals: db.prepare('SELECT id, title, subject, deadline, description FROM goals WHERE owner_id = ? ORDER BY id'),
  findGoal: db.prepare('SELECT id, deadline FROM goals WHERE owner_id = ? AND id = ?'),
  addGoal: db.prepare(`
    INSERT INTO goals (owner_id, title, subject, deadline, description, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `),
  editGoal: db.prepare(`
    UPDATE goals SET title = ?, subject = ?, deadline = ?, description = ? WHERE owner_id = ? AND id = ?
  `),
  tasks: db.prepare(`
    SELECT tasks.id, tasks.goal_id AS goalId, tasks.title, tasks.estimated_minutes AS estimatedMinutes
    FROM tasks JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ? AND tasks.active = 1 ORDER BY tasks.goal_id, tasks.position
  `),
  goalTasks: db.prepare(`
    SELECT tasks.id, tasks.title, tasks.estimated_minutes AS estimatedMinutes
    FROM tasks JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ? AND tasks.goal_id = ? AND tasks.active = 1 ORDER BY tasks.position
  `),
  findTask: db.prepare(`
    SELECT tasks.id FROM tasks JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ? AND tasks.id = ? AND tasks.goal_id = ? AND tasks.active = 1
  `),
  addTask: db.prepare('INSERT INTO tasks (goal_id, title, estimated_minutes, position) VALUES (?, ?, ?, ?)'),
  editTask: db.prepare('UPDATE tasks SET title = ?, estimated_minutes = ?, position = ? WHERE id = ?'),
  hideTask: db.prepare('UPDATE tasks SET active = 0 WHERE id = ?'),
  sessions: db.prepare(`
    SELECT sessions.id, tasks.goal_id AS goalId, sessions.task_id AS taskId,
      sessions.start_at AS startAt, sessions.duration_minutes AS durationMinutes,
      sessions.status, tasks.title AS taskTitle
    FROM sessions JOIN tasks ON tasks.id = sessions.task_id JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ? AND tasks.active = 1
    ORDER BY sessions.start_at, sessions.id
  `),
  findSession: db.prepare(`
    SELECT sessions.id, tasks.goal_id AS goalId, sessions.task_id AS taskId,
      sessions.start_at AS startAt, sessions.duration_minutes AS durationMinutes, sessions.status
    FROM sessions JOIN tasks ON tasks.id = sessions.task_id JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ? AND sessions.id = ? AND tasks.active = 1
  `),
  sessionForCalendar: db.prepare(`
    SELECT sessions.id, sessions.start_at AS startAt, sessions.duration_minutes AS durationMinutes,
      sessions.status, tasks.title AS taskTitle
    FROM sessions JOIN tasks ON tasks.id = sessions.task_id JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ? AND sessions.id = ? AND tasks.active = 1
  `),
  conflictingSession: db.prepare(`
    SELECT sessions.id FROM sessions JOIN tasks ON tasks.id = sessions.task_id JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ? AND tasks.goal_id = ? AND tasks.active = 1
      AND sessions.status = 'scheduled' AND sessions.id <> ?
      AND unixepoch(sessions.start_at, 'subsec') < ?
      AND unixepoch(sessions.start_at, 'subsec') + sessions.duration_minutes * 60 > ?
    LIMIT 1
  `),
  addSession: db.prepare('INSERT INTO sessions (task_id, start_at, duration_minutes) VALUES (?, ?, ?)'),
  moveSession: db.prepare(`
    UPDATE sessions SET start_at = ?, duration_minutes = ?, status = 'scheduled' WHERE id = ?
  `),
  updateSessionStatus: db.prepare('UPDATE sessions SET status = ? WHERE id = ?'),
  history: db.prepare(`
    SELECT check_ins.id, sessions.id AS sessionId, tasks.id AS taskId, goals.id AS goalId,
      tasks.title AS taskTitle, goals.title AS goalTitle, check_ins.minutes, check_ins.status,
      check_ins.notes, check_ins.created_at AS createdAt
    FROM check_ins
      JOIN sessions ON sessions.id = check_ins.session_id
      JOIN tasks ON tasks.id = sessions.task_id
      JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ?
    ORDER BY check_ins.created_at DESC, check_ins.id DESC
  `),
  findCheckInRequest: db.prepare(`
    SELECT check_ins.id, sessions.id AS sessionId, tasks.id AS taskId, goals.id AS goalId,
      check_ins.status, check_ins.minutes, check_ins.notes, check_ins.created_at AS createdAt
    FROM check_ins JOIN sessions ON sessions.id = check_ins.session_id
      JOIN tasks ON tasks.id = sessions.task_id JOIN goals ON goals.id = tasks.goal_id
    WHERE goals.owner_id = ? AND check_ins.session_id = ? AND check_ins.request_id = ?
  `),
  loggedForSession: db.prepare('SELECT COALESCE(SUM(minutes), 0) AS minutes FROM check_ins WHERE session_id = ?'),
  addCheckIn: db.prepare(`
    INSERT INTO check_ins (session_id, minutes, status, notes, created_at, request_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `),
};

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function transaction(operation, mode = 'IMMEDIATE') {
  db.exec(`BEGIN ${mode}`);
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function requireOwnerId(userId) {
  if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new RequestError(401, 'Sign in to continue.');
  }
}

export function hasLegacyPlan() {
  return Boolean(queries.legacyAvailable.get().available);
}

export function claimLegacyPlan(userId) {
  if (!db.isTransaction) throw new Error('A legacy plan claim requires a database transaction.');
  if (!queries.accountExists.get(userId)) throw new RequestError(404, 'Account not found.');
  if (!hasLegacyPlan()) throw new RequestError(409, 'There is no unclaimed local plan.');

  queries.recordLegacyClaim.run(userId, new Date().toISOString());
  queries.claimGoals.run(userId);
  queries.claimProfile.run(userId);
  queries.claimReminders.run(userId);
  const ranges = queries.legacyAvailability.all();
  if (ranges.length) queries.claimAvailability.run(userId, JSON.stringify(ranges));
}

export function readProfile(userId) {
  const profile = queries.profile.get(userId);
  if (!profile) {
    return { name: '', subjects: [], interests: [], studyHours: '', commitments: '' };
  }
  return {
    ...profile,
    subjects: JSON.parse(profile.subjects),
    interests: JSON.parse(profile.interests),
  };
}

export function saveProfile(userId, profile) {
  requireOwnerId(userId);
  queries.saveProfile.run(
    userId,
    profile.name,
    JSON.stringify(profile.subjects),
    JSON.stringify(profile.interests),
    profile.studyHours,
    profile.commitments,
  );
  return readProfile(userId);
}

export function readReminders(userId) {
  const settings = queries.reminders.get(userId);
  if (!settings) return { enabled: true, start: '00:00', end: '00:00' };
  return { ...settings, enabled: Boolean(settings.enabled) };
}

export function saveReminders(userId, settings) {
  requireOwnerId(userId);
  queries.saveReminders.run(userId, Number(settings.enabled), settings.start, settings.end);
  return readReminders(userId);
}

export function readAvailability(userId) {
  const availability = queries.availability.get(userId);
  return availability ? JSON.parse(availability.ranges) : [];
}

export function saveAvailability(userId, ranges) {
  requireOwnerId(userId);
  queries.saveAvailability.run(userId, JSON.stringify(ranges));
  return readAvailability(userId);
}

export function readHistory(userId) {
  return queries.history.all(userId);
}

function addToList(map, id, value) {
  if (!map.has(id)) map.set(id, []);
  map.get(id).push(value);
}

export function readGoals(userId, formatter, history = readHistory(userId), now = Date.now()) {
  const tasksByGoal = new Map();
  const sessionsByGoal = new Map();
  const historyByGoal = new Map();
  const historyBySession = new Map();

  for (const entry of history) {
    addToList(historyByGoal, entry.goalId, entry);
    addToList(historyBySession, entry.sessionId, entry);
  }

  for (const { goalId, ...task } of queries.tasks.all(userId)) {
    addToList(tasksByGoal, goalId, task);
  }

  for (const { goalId, ...session } of queries.sessions.all(userId)) {
    const sessionHistory = historyBySession.get(session.id) ?? [];
    addToList(sessionsByGoal, goalId, {
      ...session,
      loggedMinutes: sessionHistory.reduce((minutes, entry) => minutes + entry.minutes, 0),
      notes: sessionHistory[0]?.notes ?? '',
    });
  }

  return queries.goals.all(userId).map((goal) => {
    const tasks = tasksByGoal.get(goal.id) ?? [];
    const sessions = sessionsByGoal.get(goal.id) ?? [];
    const goalHistory = historyByGoal.get(goal.id) ?? [];
    const { progress } = progressForGoal(tasks, sessions, goalHistory, endOfDeadline(goal.deadline, formatter), now);
    return { ...goal, tasks, sessions, progress };
  });
}

export function readDashboard(userId, formatter) {
  const history = readHistory(userId);
  return {
    profile: readProfile(userId),
    reminders: readReminders(userId),
    availability: readAvailability(userId),
    goals: readGoals(userId, formatter, history),
    history,
  };
}

function suggestionPlan(userId, goalId, formatter, now) {
  const goal = queries.findGoal.get(userId, goalId);
  if (!goal) throw new RequestError(404, 'Goal not found.');

  const tasks = queries.goalTasks.all(userId, goalId);
  const sessions = queries.sessions.all(userId);
  const goalSessions = sessions.filter((session) => session.goalId === goalId);
  const goalHistory = readHistory(userId).filter((entry) => entry.goalId === goalId);
  const deadlineEnd = endOfDeadline(goal.deadline, formatter);
  const { progress, gaps } = progressForGoal(tasks, goalSessions, goalHistory, deadlineEnd, now);

  return {
    tasks,
    sessions,
    availability: readAvailability(userId),
    gaps,
    gapMinutes: progress.gapMinutes,
    deadline: goal.deadline,
    deadlineEnd,
    formatter,
    now,
  };
}

export function readStudySuggestions(userId, goalId, formatter, now = Date.now()) {
  return transaction(() => previewStudyTimes(suggestionPlan(userId, goalId, formatter, now)), 'DEFERRED');
}

export function acceptStudySuggestions(userId, goalId, formatter, blocks) {
  return transaction(() => {
    const now = Date.now();
    const plan = suggestionPlan(userId, goalId, formatter, now);
    const problem = validateStudyTimes(plan, blocks);
    if (problem) throw new RequestError(409, problem);

    const sessions = blocks.map((block) => {
      const result = queries.addSession.run(block.taskId, block.startAt, block.durationMinutes);
      return queries.findSession.get(userId, result.lastInsertRowid);
    });
    const goal = readGoals(userId, formatter, readHistory(userId), now).find((entry) => entry.id === goalId);
    return { sessions, goal };
  });
}

export function createGoal(userId, goal) {
  requireOwnerId(userId);
  return transaction(() => {
    const createdAt = new Date().toISOString();
    const result = queries.addGoal.run(userId, goal.title, goal.subject, goal.deadline, goal.description, createdAt);
    const goalId = Number(result.lastInsertRowid);
    goal.tasks.forEach((task, position) => {
      queries.addTask.run(goalId, task.title, task.estimatedMinutes, position);
    });
    return goalId;
  });
}

export function editGoal(userId, goalId, goal) {
  return transaction(() => {
    if (!queries.findGoal.get(userId, goalId)) throw new RequestError(404, 'Goal not found.');
    const existingTaskIds = new Set(queries.goalTasks.all(userId, goalId).map((task) => task.id));
    const retainedTaskIds = new Set(goal.tasks.flatMap((task) => task.id ? [task.id] : []));

    for (const taskId of retainedTaskIds) {
      if (!existingTaskIds.has(taskId)) {
        throw new RequestError(400, 'An edited task does not belong to this goal.');
      }
    }

    queries.editGoal.run(goal.title, goal.subject, goal.deadline, goal.description, userId, goalId);
    goal.tasks.forEach((task, position) => {
      if (task.id) {
        queries.editTask.run(task.title, task.estimatedMinutes, position, task.id);
      } else {
        queries.addTask.run(goalId, task.title, task.estimatedMinutes, position);
      }
    });

    for (const taskId of existingTaskIds) {
      if (!retainedTaskIds.has(taskId)) queries.hideTask.run(taskId);
    }
  });
}

export function readSessionForCalendar(userId, sessionId) {
  const session = queries.sessionForCalendar.get(userId, sessionId);
  if (!session) throw new RequestError(404, 'Session not found.');
  return session;
}

export function addSession(userId, goalId, session) {
  return transaction(() => {
    if (!queries.findGoal.get(userId, goalId)) throw new RequestError(404, 'Goal not found.');
    if (!queries.findTask.get(userId, session.taskId, goalId)) {
      throw new RequestError(400, 'Choose a task from this goal.');
    }

    ensureSlotIsFree(userId, goalId, session.startAt, session.durationMinutes);
    const result = queries.addSession.run(session.taskId, session.startAt, session.durationMinutes);
    return queries.findSession.get(userId, result.lastInsertRowid);
  });
}

function getSession(userId, sessionId) {
  const session = queries.findSession.get(userId, sessionId);
  if (!session) throw new RequestError(404, 'Session not found.');
  return session;
}

function ensureSlotIsFree(userId, goalId, startAt, durationMinutes, sessionId = -1) {
  const startSecond = Date.parse(startAt) / 1_000;
  const endSecond = startSecond + durationMinutes * 60;
  if (queries.conflictingSession.get(userId, goalId, sessionId, endSecond, startSecond)) {
    throw new RequestError(409, 'This time overlaps with another scheduled session for this goal.');
  }
}

export function rescheduleSession(userId, sessionId, schedule) {
  return transaction(() => {
    const session = getSession(userId, sessionId);
    if (session.status === 'done') {
      throw new RequestError(409, 'Completed sessions cannot be rescheduled.');
    }

    const duration = schedule.durationMinutes ?? session.durationMinutes;
    ensureSlotIsFree(userId, session.goalId, schedule.startAt, duration, sessionId);
    queries.moveSession.run(schedule.startAt, duration, sessionId);
    return queries.findSession.get(userId, sessionId);
  });
}

export function checkIn(userId, sessionId, checkInDetails) {
  return transaction(() => {
    requireOwnerId(userId);
    const { status, notes, recordedAt, requestId, expected } = checkInDetails;
    if (requestId) {
      const previous = queries.findCheckInRequest.get(userId, sessionId, requestId);
      if (previous) {
        if (previous.status !== status || previous.notes !== notes ||
          (checkInDetails.minutes !== undefined && previous.minutes !== checkInDetails.minutes) ||
          (recordedAt && previous.createdAt !== recordedAt)) {
          throw new RequestError(409, 'This check-in was already submitted with different details.');
        }
        return previous;
      }
    }

    const session = getSession(userId, sessionId);
    if (session.status !== 'scheduled') {
      throw new RequestError(409, 'This session already has a check-in. Reschedule it to log another.');
    }
    if (expected && (session.startAt !== expected.startAt || session.durationMinutes !== expected.durationMinutes ||
      queries.loggedForSession.get(sessionId).minutes !== expected.loggedMinutes)) {
      throw new RequestError(409, 'This session changed before your check-in could sync.');
    }
    const minutes = checkInDetails.minutes ?? session.durationMinutes;
    if (status === 'partial' && minutes >= session.durationMinutes) {
      throw new RequestError(400, 'Partial progress must be less than the planned session length.');
    }

    const createdAt = recordedAt ?? new Date().toISOString();
    const result = queries.addCheckIn.run(sessionId, minutes, status, notes, createdAt, requestId ?? null);
    queries.updateSessionStatus.run(status, sessionId);
    return {
      id: Number(result.lastInsertRowid),
      sessionId,
      taskId: session.taskId,
      goalId: session.goalId,
      status,
      minutes,
      notes,
      createdAt,
    };
  });
}
