export function isReminderMinute(start, end, current) {
  const minutes = (time) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  const from = minutes(start);
  const until = minutes(end);
  if (from === until) return true;
  if (from < until) return current >= from && current <= until;
  return current >= from || current <= until;
}