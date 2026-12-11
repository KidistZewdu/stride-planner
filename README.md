# Stride

Stride is a local student planner with a React, TypeScript, and Vite frontend, an Express API, and SQLite storage. Sign in with a username and password to open your own plan. New accounts start with a blank workspace.

## Run locally

Use Node.js 24 or later. In PowerShell, from this folder:

```powershell
npm.cmd ci
npm.cmd run dev
```

Open [the development app](http://127.0.0.1:5173). For a built preview, run `npm.cmd run build` followed by `npm.cmd start` and open [the local preview](http://127.0.0.1:4174). Stop either server with Ctrl+C. The server listens on this computer only.

Your data lives in `data/tracker.sqlite`. `TRACKER_DB` can point the API at a separate database, and `TRACKER_PORT` can change its port. The Vite proxy reads the same `TRACKER_PORT` setting in development.

Before updating the preview, run `npm.cmd run check`. It builds Stride and verifies account isolation, scheduling gaps, calendar alarms, check-in retries, and backup recovery against temporary databases with fictional data.

## Private phone preview in GitHub Codespaces

Open this branch in GitHub Codespaces. It builds Stride and starts the app on port **4174**. In **Ports**, open the forwarded address for **Stride private demo** and keep its visibility set to **Private**. On your phone, open the same address in your browser and sign in to the GitHub account that started the codespace.

Create a Stride demo account and use fictional data. For a quick gap check, add a 90-minute task due next week and schedule a 60-minute session before the deadline. Both devices should show a 30-minute scheduling gap. The codespace saves its own plan in `data/codespaces-demo.sqlite`. Resume the same codespace whenever you need to use the preview again.

## Host Stride outside Codespaces

Run one Node.js 24 or later web service behind HTTPS with a persistent disk. Use `npm ci && npm run build` to build, `npm start` to start the service, and `/api/health` as the host's health check.

- Set `TRACKER_ORIGIN` to the service's full HTTPS origin, such as `https://stride.example.com`. Visit Stride at that address.
- Set `TRACKER_DB` to an absolute file path on the mounted disk where the service can write.
- The service listens on the host's `PORT` when `TRACKER_ORIGIN` is set. `TRACKER_PORT` overrides it when needed.

Use a single service instance with this SQLite setup. The same disk stores accounts, study plans, and the device reminder keys across restarts.

On a paid Render service, mount a [persistent disk](https://render.com/docs/disks) at `/opt/render/project/src/storage`, use `/opt/render/project/src/storage/tracker.sqlite` for `TRACKER_DB`, and set `TRACKER_ORIGIN` to the service's HTTPS address.

### Free student demo on alwaysdata

The free plan supports a non-commercial site at `<account>.alwaysdata.net` with persistent storage. In the alwaysdata dashboard, create a **Node.js** site and select Node.js 24. Enable HTTPS for the public address. The registration form can require card verification. [Registration](https://www.alwaysdata.com/en/register/) · [Plan limits](https://help.alwaysdata.com/en/admin-billing/billing/public-cloud-prices/) · [Node.js site setup](https://help.alwaysdata.com/en/docs/web-hosting/languages/nodejs/configuration/)

- Build the app once from the project folder with `npm ci && npm run build`.
- Set the site command to `node /home/<account>/stride/server/index.mjs` if you uploaded the app to `/home/<account>/stride`.
- Set `TRACKER_ORIGIN` to `https://<account>.alwaysdata.net`, `TRACKER_DB` to `/home/<account>/stride-data/tracker.sqlite`, and `TRACKER_BIND_HOST` to the IP assigned to the Node.js site. Use the site's assigned `PORT`.
- Start with a fresh database and fictional accounts. Visit the public URL, create a plan, then restart the site and confirm the plan is still there.

The free site can restart or pause when idle. Use **Add to calendar** for reminders that must work while Stride is closed. [How site processes start and stop](https://help.alwaysdata.com/en/docs/web-hosting/sites/misc/#idle-time)

## Back up and restore your database

Run the backup with the same `TRACKER_DB` setting as the app. SQLite captures committed changes while Stride is running. Choose a new filename in an existing folder and keep the backup private on separate storage. It contains account records, study plans, and device reminder keys.

```powershell
npm.cmd run db:backup -- "E:\StrideBackups\stride-backup.sqlite"
npm.cmd run db:restore -- "E:\StrideBackups\stride-backup.sqlite" "E:\StrideBackups\stride-restored.sqlite"
```

Test the restored database with a separate Stride instance. Set `TRACKER_DB` to the restored file and use a free `TRACKER_PORT`. Verify you can sign in and see the expected plans and check-ins. To switch the main instance to the restored database, stop it, update `TRACKER_DB`, and restart it. The restore command requires a new destination file. Users sign in again and re-enable device reminders after a restore.

## Install Stride on Android

Open the Stride preview in Chrome while connected and wait for your study plan to load. Open Chrome’s **More** menu and choose **Install and create shortcut**, then **Install**. On some Chrome versions, the menu says **Install app** or **Add to Home screen**.

Open **Stride** from your home screen. The installed app uses the same saved plan as Chrome on that phone. When offline, you can view the plan and log check-ins. Leave Stride open when you reconnect so the check-ins can sync.

## Open your plan offline

Open the built preview and sign in while connected. Once your study plan has loaded, the browser saves a copy on that device. Use the same browser and preview address to reopen it offline.

You can review a saved plan and log a full or partial check-in for a scheduled session. The progress and scheduling gap update immediately. Check-ins wait on the device and sync when Stride is open and can reach the server again. If a session was already checked in or changed on another device, Stride shows the unsynced entry and its notes so you can review it.

Sign-in, other plan edits, study time suggestions, and calendar downloads need a connection. Use offline mode on a device you trust. Sign out online to remove the account's saved copy from that browser.

## Bring your existing plan into an account

If you used Stride before sign-in, your previous goals, sessions, check-ins, and settings are still in SQLite. Import them once into the account you want to use.

1. In PowerShell from the Stride folder, run `npm.cmd run owner-code`. Use the same `TRACKER_DB` setting as the preview if you changed the database path.
2. In Stride, choose **Create account**, open **Keep an existing study plan**, and paste the printed code into **Owner setup code**. If you already made your account, sign in and go to **My profile → Import plan** instead.
3. The code expires after 24 hours and can be used once. Run the command again for a fresh code if needed. Generating a new code replaces any unused one.

Importing adds the previous goals, sessions, and check-ins to the account. The earlier profile, reminders, and availability carry over if you have yet to save those settings in the account.

## Try a check-in

1. Create a goal with a deadline and a 60-minute task.
2. Add two 30-minute sessions for that task before the deadline. Put the first one a minute or two ahead and the second one later.
3. Set an allowed window in **Reminder settings** and keep the app open. When the first session comes due, choose **Check in**, select **Partial progress**, and enter 15 minutes.
4. Refresh the goal. The goal shows 15 minutes logged, 45 minutes left, 30 minutes scheduled, and a 15-minute gap. Its check-in history includes the partial entry.

Session timestamps are stored as absolute times. The dashboard evaluates date-only deadlines in the browser's time zone. Scheduled time covers the unworked portion of open sessions inside the deadline, up to the amount of work left on each task. A partial check-in closes its scheduled slot and keeps the work you logged. You can reschedule that slot or add a new one.

## Receive reminders while Stride is closed

In the built preview, open **Reminder settings**, enable and save reminders, then choose **Enable on this device** and allow the browser notification prompt. Use **Send test notification** to confirm that the device receives an alert. Repeat device setup on each browser that should receive reminders.

With the tab closed, Stride can send a reminder when a scheduled session starts within the allowed hours for that device. The device needs internet access and the server must be running. If Codespaces goes to sleep, scheduled notifications pause. Notifications use a generic message on the lock screen. Sign out or choose **Disable on this device** to stop delivery to that browser.

To update an existing Codespace for this feature, pull the preview branch, run `npm ci` and `npm run build`, then restart Stride.
A calendar event remains an option for a phone that needs reminders without a connection.

## Add a study session to your calendar

Choose **Add to calendar** beside an upcoming session. Open or import the `.ics` file in your calendar app. The file includes a reminder at the session start. Check that the reminder is enabled in the imported event so your calendar can alert you while Stride is closed.

If you reschedule a session in Stride, update the imported event in your calendar too. Calendar notifications follow your calendar app’s settings.

## Review your study week

Open **Weekly plan** to see how much time was scheduled and logged, and which sessions ended without a check-in. **Open goal** jumps to the next deadline that still has a scheduling gap.

## Suggest study times

1. Open **My profile**, select **Edit availability**, and save the days and time ranges when you can study. You can add multiple ranges on the same day.
2. Open a goal with a **Scheduling gap** and select **Suggest study times**. Stride uses your recurring availability, unfinished tasks, deadline, and scheduled sessions across all your goals to find open time.
3. Review the suggested blocks and the minutes that still need planning. Keep the blocks you want and select **Add selected sessions**. The goal's progress updates as soon as those sessions are saved.

Suggestions are calculated locally. They usually use 30-minute blocks and can use a shorter block to fit an open window or finish covering a task. Stride checks your latest plan again before it adds any of the selected sessions.

## API

The JSON API shares the same data across clients. Goal, task, session, and check-in records have stable IDs, and the planning records work independently of the student profile fields. `GET /api/dashboard` returns the profile, reminder settings, weekly availability, goals with tasks and sessions, calculated progress, and check-in history. Goal and suggestion requests accept an optional IANA `timeZone` query parameter for availability and deadline calculations.

Sign in to use the planning routes and calendar downloads. The API keeps the session in an HTTP-only cookie and scopes the planner and `.ics` exports to the signed-in account. A calendar event you have already imported is managed by your calendar app.

- `GET /api/health`, `GET /api/goals`, `GET /api/goals/:id`, `GET /api/availability`
- `GET /api/auth/session`, `POST /api/auth/signup`, `POST /api/auth/signin`, `POST /api/auth/signout`, `POST /api/auth/import`
- `PUT /api/profile`, `PUT /api/reminders`, `PUT /api/availability`
- `POST /api/goals`, `PUT /api/goals/:id`
- `POST /api/goals/:id/sessions`, `PATCH /api/sessions/:id`
- `POST /api/sessions/:id/check-ins`
- `GET /api/sessions/:id/calendar.ics` downloads an upcoming session
- `GET /api/goals/:id/suggestions`, `POST /api/goals/:id/suggestions/accept`

Stride supports separate accounts and an installable web app. Future milestones can add a native mobile client, AI-assisted task breakdowns, and teacher and athlete templates.
