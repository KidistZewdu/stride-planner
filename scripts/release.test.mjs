import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);

function isolatedEnvironment(database) {
  const env = { ...process.env, TRACKER_DB: database, TRACKER_PORT: '0' };
  delete env.TRACKER_ORIGIN;
  delete env.CODESPACES;
  return env;
}

async function withServer(database, verify) {
  const server = spawn(process.execPath, ['server/index.mjs'], {
    env: isolatedEnvironment(database),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const exited = once(server, 'close');
  const output = createInterface({ input: server.stdout });
  let errors = '';
  server.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });

  try {
    const [line] = await Promise.race([
      once(output, 'line', { signal: AbortSignal.timeout(10_000) }),
      exited.then(([code]) => { throw new Error(`Stride exited during startup (${code}). ${errors}`); }),
    ]);
    const [, base] = /^Personal Tracker API is listening on (http:\/\/127\.0\.0\.1:\d+)$/.exec(line) ?? [];
    assert.ok(base, line);
    await verify(base);
  } finally {
    output.close();
    server.kill();
    await exited;
  }
}

async function request(base, path, { method = 'GET', data, cookie, expect = 200 } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(5_000),
  });
  const body = await response.text();
  assert.equal(response.status, expect, `${method} ${path}: ${body}`);
  return { body, headers: response.headers, json: () => JSON.parse(body) };
}

function sessionCookie(response) {
  const header = response.headers.get('set-cookie');
  assert.match(header ?? '', /HttpOnly/i);
  return header.split(';')[0];
}

const dashboardPath = '/api/dashboard?timeZone=UTC';
const demo = { username: 'stride-release-check', password: 'Fictional account for release checks' };

test('student plan, calendar alarm, offline retry, and database recovery work together', async () => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(join(temporaryRoot, 'stride-release-'));
  const database = join(directory, 'stride.sqlite');
  const backup = join(directory, 'backup.sqlite');
  const restored = join(directory, 'restored.sqlite');
  const verifyCopy = (operation, ...paths) =>
    run(process.execPath, ['scripts/database-copy.mjs', operation, ...paths], {
      env: isolatedEnvironment(database),
      timeout: 10_000,
    });

  try {
    let originalCookie;
    let expectedDashboard;
    await withServer(database, async base => {
      assert.match((await request(base, '/s')).body, /stride\.webmanifest/);
      assert.equal((await request(base, '/stride.webmanifest')).json().display, 'standalone');
      assert.match((await request(base, '/stride-worker.js')).headers.get('content-type'), /javascript/);
      await request(base, dashboardPath, { expect: 401 });

      const signup = data => request(base, '/api/auth/signup', { method: 'POST', data, expect: 201 });
      originalCookie = sessionCookie(await signup(demo));
      const otherCookie = sessionCookie(await signup({ ...demo, username: 'second-release-check' }));
      const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      const goal = (await request(base, '/api/goals?timeZone=UTC', {
        method: 'POST', cookie: originalCookie, expect: 201,
        data: {
          title: 'Review for biology',
          deadline: tomorrow,
          tasks: [{ title: 'Read the notes', estimatedMinutes: 90 }],
        },
      })).json();
      assert.equal((await request(base, dashboardPath, { cookie: otherCookie })).json().goals.length, 0);

      const addSession = async hour => (await request(base, `/api/goals/${goal.id}/sessions`, {
        method: 'POST', cookie: originalCookie, expect: 201,
        data: { taskId: goal.tasks[0].id, startAt: `${tomorrow}T${hour}:00:00.000Z`, durationMinutes: 30 },
      })).json();
      const first = await addSession('10');
      await addSession('12');
      const calendar = await request(base, `/api/sessions/${first.id}/calendar.ics`, { cookie: originalCookie });
      assert.match(calendar.headers.get('content-type'), /^text\/calendar/);
      assert.match(calendar.body, /BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:PT0M/);

      const checkIn = { status: 'partial', minutes: 15, notes: 'Read the first section', requestId: randomUUID() };
      const saveCheckIn = async () => (await request(base, `/api/sessions/${first.id}/check-ins`, {
        method: 'POST', cookie: originalCookie, data: checkIn, expect: 201,
      })).json();
      const firstSave = await saveCheckIn();
      assert.equal((await saveCheckIn()).id, firstSave.id);
      expectedDashboard = (await request(base, dashboardPath, { cookie: originalCookie })).json();
      const progress = expectedDashboard.goals[0].progress;
      assert.equal(progress.loggedMinutes, 15);
      assert.equal(progress.remainingMinutes, 75);
      assert.equal(progress.scheduledMinutes, 30);
      assert.equal(progress.gapMinutes, 45);
      assert.equal(expectedDashboard.history.length, 1);

      await verifyCopy('backup', backup);
    });

    await verifyCopy('restore', backup, restored);
    await assert.rejects(verifyCopy('restore', backup, restored), /destination already exists/i);
    await withServer(restored, async base => {
      await request(base, dashboardPath, { cookie: originalCookie, expect: 401 });
      const signedIn = await request(base, '/api/auth/signin', { method: 'POST', data: demo });
      const recovered = (await request(base, dashboardPath, { cookie: sessionCookie(signedIn) })).json();
      assert.deepEqual(recovered.goals, expectedDashboard.goals);
      assert.deepEqual(recovered.history, expectedDashboard.history);
    });
  } finally {
    const cleanupPath = await realpath(directory);
    assert.equal(dirname(cleanupPath), temporaryRoot);
    assert.equal(cleanupPath, directory);
    await rm(cleanupPath, { recursive: true, force: true });
  }
});
