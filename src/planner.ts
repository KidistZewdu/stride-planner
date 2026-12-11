import { minuteMs } from '../server/calendar.mjs'
import type { Dashboard, Goal, Session } from './types'

export interface PlannedSession {
  goal: Goal
  session: Session
  taskTitle: string
}

export function plannedSessions(goals: Goal[]): PlannedSession[] {
  return goals.flatMap((goal) => goal.sessions.map((session) => ({
    goal,
    session,
    taskTitle: goal.tasks.find((task) => task.id === session.taskId)?.title ?? goal.title,
  }))).sort((left, right) => left.session.startAt.localeCompare(right.session.startAt))
}

export function dateKey(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-')
}

export function shiftDate(date: Date, days: number): Date {
  const shifted = new Date(date)
  shifted.setDate(shifted.getDate() + days)
  return shifted
}

export function weekStart(date: Date): Date {
  return shiftDate(date, -((date.getDay() + 6) % 7))
}

export function weeklyReview(data: Pick<Dashboard, 'goals' | 'history'>, sessions: PlannedSession[], first: Date, last: Date, now: Date) {
  const firstDay = dateKey(first)
  const lastDay = dateKey(last)
  const today = dateKey(now)
  let plannedMinutes = 0
  let uncheckedSessions = 0
  let loggedMinutes = 0

  for (const { session } of sessions) {
    plannedMinutes += session.durationMinutes
    const endsAt = Date.parse(session.startAt) + session.durationMinutes * minuteMs
    if (session.status === 'scheduled' && endsAt <= now.getTime()) uncheckedSessions += 1
  }
  for (const entry of data.history) {
    const day = dateKey(entry.createdAt)
    if (day >= firstDay && day <= lastDay) loggedMinutes += entry.minutes
  }
  const nextGoal = data.goals
    .filter(({ deadline, progress }) => deadline >= today && progress.gapMinutes > 0)
    .sort((left, right) => left.deadline.localeCompare(right.deadline) || right.progress.gapMinutes - left.progress.gapMinutes)[0]

  return { plannedMinutes, loggedMinutes, uncheckedSessions, nextGoal }
}

export function formatDate(value: string | Date, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }): string {
  const date = typeof value === 'string' ? new Date(value.length === 10 ? `${value}T12:00:00` : value) : value
  return new Intl.DateTimeFormat(undefined, options).format(date)
}

export function formatTime(value: string): string {
  return formatDate(value, { hour: 'numeric', minute: '2-digit' })
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`
}

export function goalPercent(goal: Goal): number {
  const { remainingMinutes, estimatedMinutes } = goal.progress
  if (!estimatedMinutes) return 0
  if (!remainingMinutes) return 100
  return Math.floor(100 * (estimatedMinutes - remainingMinutes) / estimatedMinutes)
}

export function goalColor(goal: Goal): 'mint' | 'lilac' | 'peach' | 'blue' {
  const subject = goal.subject.toLowerCase()
  if (/bio|science/.test(subject)) return 'mint'
  if (/english|literature|language/.test(subject)) return 'lilac'
  if (/math|calcul/.test(subject)) return 'peach'
  return 'blue'
}

export function gapText(goal: Goal): string {
  const { remainingMinutes, scheduledMinutes, gapMinutes } = goal.progress
  if (!remainingMinutes) return 'All planned work is logged.'
  const updated = `${remainingMinutes} minutes left. ${scheduledMinutes} minutes scheduled.`
  if (!gapMinutes) return `${updated} Your plan covers the remaining work.`
  if (gapMinutes === 30) return `${updated} Add one more 30-minute session.`
  return `${updated} Schedule ${gapMinutes} more minutes before the deadline.`
}
