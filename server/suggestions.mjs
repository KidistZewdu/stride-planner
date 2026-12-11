import { availabilityOnDate, dayMs, localClockFor, localDayStamp, minuteMs } from './calendar.mjs';

export const maxSuggestedMinutes = 30;
export const maxSuggestionBlocks = 120;

function occupiedTime(sessions, now) {
  return sessions
    .filter((session) => session.status === 'scheduled')
    .map((session) => {
      const start = Date.parse(session.startAt);
      return { start, end: start + session.durationMinutes * minuteMs };
    })
    .filter((window) => window.end > now)
    .sort((left, right) => left.start - right.start);
}

function* freeTime(start, end, occupied) {
  let cursor = start;
  for (const window of occupied) {
    if (window.end <= cursor) continue;
    if (window.start >= end) break;
    if (cursor < window.start) yield { start: cursor, end: window.start };
    cursor = Math.max(cursor, window.end);
    if (cursor >= end) return;
  }
  if (cursor < end) yield { start: cursor, end };
}

export function previewStudyTimes(plan) {
  const { tasks, gaps, gapMinutes, sessions, availability, formatter, now, deadline, deadlineEnd } = plan;
  const blocks = [];
  let coveredMinutes = 0;
  const result = (reason) => ({
    gapMinutes,
    coveredMinutes,
    unplannedMinutes: gapMinutes - coveredMinutes,
    blocks,
    ...(reason && { reason }),
  });

  if (!gapMinutes) return result('no-gap');
  if (deadlineEnd <= now) return result('deadline-passed');
  if (!availability.length) return result('no-availability');

  const clock = localClockFor(formatter);
  const occupied = occupiedTime(sessions, now);
  const unfinished = tasks.filter((task) => gaps.get(task.id) > 0);
  let taskIndex = 0;
  let outstanding = gaps.get(unfinished[taskIndex].id);
  const firstAvailableMinute = Math.ceil(now / minuteMs) * minuteMs;
  const finalLocalDay = Date.parse(deadline);

  for (let day = localDayStamp(formatter, now); day <= finalLocalDay; day += dayMs) {
    for (const window of availabilityOnDate(clock, day, availability)) {
      const start = Math.max(firstAvailableMinute, window.start);
      const end = Math.min(deadlineEnd, window.end);
      if (end <= start) continue;

      for (const free of freeTime(start, end, occupied)) {
        let cursor = Math.ceil(free.start / minuteMs) * minuteMs;
        while (free.end - cursor >= minuteMs) {
          const task = unfinished[taskIndex];
          const freeMinutes = Math.floor((free.end - cursor) / minuteMs);
          const durationMinutes = Math.min(maxSuggestedMinutes, outstanding, freeMinutes);
          blocks.push({
            taskId: task.id,
            taskTitle: task.title,
            startAt: new Date(cursor).toISOString(),
            durationMinutes,
          });
          coveredMinutes += durationMinutes;
          if (coveredMinutes === gapMinutes) return result();
          if (blocks.length === maxSuggestionBlocks) return result('preview-limit');

          cursor += durationMinutes * minuteMs;
          outstanding -= durationMinutes;
          if (!outstanding) {
            taskIndex += 1;
            outstanding = gaps.get(unfinished[taskIndex].id);
          }
        }
      }
    }
  }

  return result(blocks.length ? undefined : 'no-free-time');
}

export function validateStudyTimes(plan, selected) {
  const { gaps, sessions, availability, formatter, now, deadlineEnd } = plan;
  const occupied = occupiedTime(sessions, now);
  const clock = localClockFor(formatter);
  const windowsByDate = new Map();
  const remaining = new Map(gaps);
  const ordered = selected
    .map((block) => ({ ...block, time: Date.parse(block.startAt) }))
    .sort((left, right) => left.time - right.time);
  let previousEnd = now;

  for (const block of ordered) {
    const start = block.time;
    const end = start + block.durationMinutes * minuteMs;
    if (start < now || end > deadlineEnd) {
      return 'A selected time has passed or falls after the deadline. Get fresh suggestions and try again.';
    }
    if (start < previousEnd || occupied.some((window) => window.start < end && window.end > start)) {
      return 'A selected time overlaps another session. Get fresh suggestions and try again.';
    }

    const day = localDayStamp(formatter, start);
    if (!windowsByDate.has(day)) windowsByDate.set(day, availabilityOnDate(clock, day, availability));
    if (!windowsByDate.get(day).some((window) => start >= window.start && end <= window.end)) {
      return 'A selected time is outside your weekly availability. Get fresh suggestions and try again.';
    }

    const taskGap = remaining.get(block.taskId) ?? 0;
    if (block.durationMinutes > taskGap) {
      return 'The selected time exceeds the work still unplanned for a task. Get fresh suggestions and try again.';
    }
    remaining.set(block.taskId, taskGap - block.durationMinutes);
    previousEnd = end;
  }
  return undefined;
}
