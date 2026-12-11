import { useEffect, useState } from 'react'
import { BellRing, X } from 'lucide-react'
import type { Goal, ReminderSettings, Session } from './types'
import { isReminderMinute } from '../shared/reminder-window.mjs'
import './dialogs.css'

type ReminderBannerProps = {
  goals: Goal[]
  settings: ReminderSettings
  onCheckIn: (goal: Goal, session: Session) => void
  onReschedule: (goal: Goal, session: Session) => void
}

export function isReminderTime(settings: ReminderSettings, now: Date) {
  return settings.enabled && isReminderMinute(settings.start, settings.end, now.getHours() * 60 + now.getMinutes())
}

export function ReminderBanner({ goals, settings, onCheckIn, onReschedule }: ReminderBannerProps) {
  const [now, setNow] = useState(() => Date.now())
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  const hasScheduledSessions = goals.some((goal) => goal.sessions.some((session) => session.status === 'scheduled'))

  useEffect(() => {
    if (!settings.enabled || !hasScheduledSessions) return

    const refresh = () => setNow(Date.now())
    refresh()
    const timer = window.setInterval(refresh, 1_000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)

    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [hasScheduledSessions, settings.enabled])

  const due = isReminderTime(settings, new Date(now))
    ? goals.flatMap((goal) => goal.sessions
      .filter((session) => session.status === 'scheduled' && Date.parse(session.startAt) <= now)
      .map((session) => ({ goal, session, key: `${session.id}:${session.startAt}` })))
      .filter(({ key }) => !dismissed.has(key))
      .sort((left, right) => Date.parse(left.session.startAt) - Date.parse(right.session.startAt))[0]
    : undefined
  const task = due?.goal.tasks.find((entry) => entry.id === due.session.taskId)

  return (
    <div className={due ? 'tracker-reminder-banner' : undefined} aria-label={due ? 'Due session reminder' : undefined} role={due ? 'region' : undefined}>
      <div className={due ? 'tracker-reminder-message' : undefined} role="status" aria-atomic="true">
        {due && (
          <>
            <div className="tracker-reminder-icon" aria-hidden="true"><BellRing size={22} /></div>
            <div>
              <h2 className="tracker-reminder-heading">Session due</h2>
              <p>{task?.title ?? due.goal.title} <span>· {due.session.durationMinutes} min</span></p>
            </div>
          </>
        )}
      </div>
      {due && (
        <div className="tracker-reminder-actions">
          <button type="button" className="tracker-dialog-secondary" onClick={() => onReschedule(due.goal, due.session)}>Reschedule</button>
          <button type="button" className="tracker-dialog-primary" onClick={() => onCheckIn(due.goal, due.session)}>Check in</button>
          <button type="button" className="tracker-icon-button" aria-label="Dismiss reminder" onClick={() => setDismissed((previous) => new Set([...previous, due.key]))}>
            <X size={19} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
