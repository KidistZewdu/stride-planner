export const minuteMs = 60_000;
export const dayMs = 1_440 * minuteMs;

function calendarParts(formatter, instant) {
  const fields = Object.fromEntries(
    formatter.formatToParts(instant).map(({ type, value }) => [type, value]),
  );
  return {
    ...fields,
    year: fields.era === 'BC' ? 1 - Number(fields.year) : Number(fields.year),
  };
}

function partsAsUtc({ year, month, day, hour = 0, minute = 0 }) {
  const instant = new Date(0);
  instant.setUTCFullYear(year, Number(month) - 1, Number(day));
  instant.setUTCHours(Number(hour), Number(minute), 0, 0);
  return instant.valueOf();
}

export function localDayStamp(formatter, instant) {
  return partsAsUtc(calendarParts(formatter, instant));
}

export function endOfDeadline(deadline, formatter) {
  const date = Date.parse(deadline);
  let lowerMinute = (date - dayMs) / minuteMs;
  let upperMinute = (date + 2 * dayMs) / minuteMs;

  // Find the first minute after the deadline's calendar date in the planner's time zone.
  while (lowerMinute < upperMinute) {
    const midpoint = Math.floor((lowerMinute + upperMinute) / 2);
    if (localDayStamp(formatter, midpoint * minuteMs) > date) {
      upperMinute = midpoint;
    } else {
      lowerMinute = midpoint + 1;
    }
  }

  return lowerMinute * minuteMs;
}

export function localClockFor(formatter) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: formatter.resolvedOptions().timeZone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    era: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

function offsetAt(clock, instant) {
  return partsAsUtc(calendarParts(clock, instant)) - instant;
}

function transitionTime(clock, start, end, oldOffset) {
  let lowerMinute = start / minuteMs;
  let upperMinute = end / minuteMs;
  while (lowerMinute + 1 < upperMinute) {
    const midpoint = Math.floor((lowerMinute + upperMinute) / 2);
    if (offsetAt(clock, midpoint * minuteMs) === oldOffset) {
      lowerMinute = midpoint;
    } else {
      upperMinute = midpoint;
    }
  }
  return upperMinute * minuteMs;
}

function clockSegments(clock, localDay) {
  const segments = [];
  const horizonStart = localDay - dayMs;
  const horizonEnd = localDay + 2 * dayMs;
  const step = dayMs / 2;
  let segmentStart = horizonStart;
  let offset = offsetAt(clock, horizonStart);

  for (let probe = horizonStart + step; probe <= horizonEnd; probe += step) {
    const nextOffset = offsetAt(clock, probe);
    if (nextOffset !== offset) {
      const change = transitionTime(clock, probe - step, probe, offset);
      segments.push({ start: segmentStart, end: change, offset });
      segmentStart = change;
      offset = nextOffset;
    }
  }
  segments.push({ start: segmentStart, end: horizonEnd, offset });
  return segments;
}

function clockMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return 60 * hours + minutes;
}

export function availabilityOnDate(clock, localDay, availability) {
  const weekday = new Date(localDay).getUTCDay();
  const ranges = availability.filter((range) => range.day === weekday);
  if (!ranges.length) return [];

  // Adjacent local ranges are continuous availability.
  const localWindows = [];
  for (const range of ranges) {
    const start = localDay + clockMinutes(range.start) * minuteMs;
    const end = localDay + clockMinutes(range.end) * minuteMs;
    const last = localWindows.at(-1);
    if (last && last.end === start) {
      last.end = end;
    } else {
      localWindows.push({ start, end });
    }
  }

  // Intersect with each UTC-offset segment. Skipped times provide no capacity,
  // and repeated times stay in chronological order as distinct study windows.
  const windows = [];
  for (const segment of clockSegments(clock, localDay)) {
    for (const window of localWindows) {
      const start = Math.max(segment.start, window.start - segment.offset);
      const end = Math.min(segment.end, window.end - segment.offset);
      if (start < end) windows.push({ start, end });
    }
  }
  return windows;
}
