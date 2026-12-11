import { minuteMs as minute } from './calendar.mjs';

export function progressForGoal(tasks, sessions, history, deadlineEnd, now) {
  const taskMinutes = new Map();
  const upcomingMinutes = new Map();
  let loggedMinutes = 0;

  for (const entry of history) {
    taskMinutes.set(entry.taskId, (taskMinutes.get(entry.taskId) ?? 0) + entry.minutes);
    loggedMinutes += entry.minutes;
  }

  for (const session of sessions) {
    if (session.status !== 'scheduled') continue;
    const start = Date.parse(session.startAt);
    const end = start + session.durationMinutes * minute;
    const remainingSlot = Math.min(end, deadlineEnd) - Math.max(start, now);
    if (remainingSlot <= 0) continue;
    const usableMinutes = Math.ceil(remainingSlot / minute);
    upcomingMinutes.set(session.taskId, (upcomingMinutes.get(session.taskId) ?? 0) + usableMinutes);
  }

  let estimatedMinutes = 0;
  let remainingMinutes = 0;
  let scheduledMinutes = 0;
  const gaps = new Map();

  for (const task of tasks) {
    const taskRemaining = Math.max(0, task.estimatedMinutes - (taskMinutes.get(task.id) ?? 0));
    const taskScheduled = Math.min(taskRemaining, upcomingMinutes.get(task.id) ?? 0);
    estimatedMinutes += task.estimatedMinutes;
    remainingMinutes += taskRemaining;
    scheduledMinutes += taskScheduled;
    gaps.set(task.id, taskRemaining - taskScheduled);
  }

  return {
    progress: {
      estimatedMinutes,
      loggedMinutes,
      remainingMinutes,
      scheduledMinutes,
      gapMinutes: remainingMinutes - scheduledMinutes,
    },
    gaps,
  };
}
