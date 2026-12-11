import { CalendarClock, CalendarDays, CheckCircle2, ChevronDown, Clock3, History, Pencil, Plus, Target, TrendingUp } from 'lucide-react'
import { ProgressCard, SessionRow, WeekStrip } from './Dashboard'
import { dateKey, formatDate, formatMinutes, plannedSessions, shiftDate, weekStart, weeklyReview, type PlannedSession } from './planner'
import type { AvailabilityRange, Dashboard, Goal, Profile } from './types'

interface SessionActions {
  onCheckIn: (entry: PlannedSession) => void
  onReschedule: (entry: PlannedSession) => void
}

export function GoalDetail({ data, goal, onSchedule, onSuggest, onCheckIn, onReschedule }: SessionActions & { data: Dashboard; goal: Goal; onSchedule: () => void; onSuggest: () => void }) {
  const sessions = plannedSessions([goal])
  const history = data.history.filter((entry) => entry.goalId === goal.id)
  const loggedByTask = new Map<number, number>()
  for (const entry of history) loggedByTask.set(entry.taskId, (loggedByTask.get(entry.taskId) ?? 0) + entry.minutes)

  return (
    <div className="dashboard-grid detail-grid">
      <div className="dashboard-primary">
        <section className="panel task-panel">
          <div className="panel-title"><div className="panel-title-main"><Target size={19} /><h2>Tasks</h2></div><span className="muted">{formatMinutes(goal.progress.estimatedMinutes)} estimated</span></div>
          <div className="task-list">{goal.tasks.map((task) => {
            const logged = loggedByTask.get(task.id) ?? 0
            return <div className="task-row" key={task.id}><span className={`task-check${logged >= task.estimatedMinutes ? ' task-finished' : ''}`}><CheckCircle2 size={18} /></span><strong>{task.title}</strong><span>{logged} / {task.estimatedMinutes} min</span></div>
          })}</div>
        </section>
        <section className="panel goal-sessions">
          <div className="panel-title"><div className="panel-title-main"><CalendarDays size={19} /><h2>Work sessions</h2></div><button className="button button-small button-outline" type="button" onClick={onSchedule}><Plus size={16} /> Add session</button></div>
          {sessions.length ? sessions.map((entry) => <div className="dated-session" key={entry.session.id}><p>{formatDate(entry.session.startAt, { weekday: 'long', month: 'short', day: 'numeric' })}</p><SessionRow entry={entry} onCheckIn={() => onCheckIn(entry)} onReschedule={() => onReschedule(entry)} /></div>) : <div className="empty-state"><Clock3 size={22} /><strong>No sessions scheduled</strong><p>Add a time to work on one of your tasks.</p></div>}
        </section>
        <section className="panel history-panel">
          <div className="panel-title"><div className="panel-title-main"><History size={19} /><h2>Check-in history</h2></div></div>
          {history.length ? <ul className="history-list">{history.map((entry) => <li key={entry.id}><span className={`session-tag tag-${entry.status}`}>{entry.status === 'done' ? 'Done' : 'Partial'}</span><div><strong>{goal.tasks.find((task) => task.id === entry.taskId)?.title ?? entry.taskTitle ?? 'Work session'}</strong>{entry.notes && <p>{entry.notes}</p>}<small>{formatDate(entry.createdAt)} · {formatMinutes(entry.minutes)} logged</small></div></li>)}</ul> : <p className="muted empty-inline">Your check-ins will appear here.</p>}
        </section>
      </div>
      <div className="dashboard-secondary"><ProgressCard goal={goal} onSchedule={onSchedule} onSuggest={onSuggest} /></div>
    </div>
  )
}

export function WeeklyPlan({ data, selected, onDay, onAdd, onGoal, onCheckIn, onReschedule }: SessionActions & { data: Dashboard; selected: Date; onDay: (date: Date) => void; onAdd: (goal: Goal) => void; onGoal: (goal: Goal) => void }) {
  const { goals } = data
  const first = weekStart(selected)
  const last = shiftDate(first, 6)
  const day = dateKey(selected)
  const entries = plannedSessions(goals)
  const selectedSessions = entries.filter(({ session }) => dateKey(session.startAt) === day)
  const firstDay = dateKey(first)
  const lastDay = dateKey(last)
  const weekSessions = entries.filter(({ session }) => {
    const sessionDay = dateKey(session.startAt)
    return sessionDay >= firstDay && sessionDay <= lastDay
  })
  const { plannedMinutes, loggedMinutes, uncheckedSessions, nextGoal } = weeklyReview(data, weekSessions, first, last, new Date())
  return (
    <div className="weekly-page">
      <section className="panel calendar-panel">
        <div className="panel-title"><div className="panel-title-main"><CalendarDays size={19} /><h2>{formatDate(first)} – {formatDate(last, { month: 'short', day: 'numeric', year: 'numeric' })}</h2></div><button className="button button-small button-outline" type="button" onClick={() => onDay(new Date())}>Today</button></div>
        <WeekStrip goals={goals} selected={selected} onDay={onDay} onPrevious={() => onDay(shiftDate(selected, -7))} onNext={() => onDay(shiftDate(selected, 7))} />
      </section>
      <section className="panel weekly-review" aria-labelledby="weekly-review-title">
        <div className="panel-title">
          <div className="panel-title-main">
            <TrendingUp size={19} aria-hidden="true" />
            <h2 id="weekly-review-title">Weekly review</h2>
          </div>
        </div>
        <dl className="weekly-review-stats">
          <div><dt>Time on the calendar</dt><dd>{formatMinutes(plannedMinutes)}</dd></div>
          <div><dt>Time logged this week</dt><dd>{formatMinutes(loggedMinutes)}</dd></div>
          <div><dt>Ended without a check-in</dt><dd>{uncheckedSessions}</dd></div>
        </dl>
        {nextGoal && <div className="weekly-review-priority">
          <div>
            <p className="muted">Next deadline with a gap</p>
            <h3>{nextGoal.title}</h3>
            <p>Due {formatDate(nextGoal.deadline)} · {formatMinutes(nextGoal.progress.gapMinutes)} still to schedule</p>
          </div>
          <button className="button button-small button-outline" type="button" onClick={() => onGoal(nextGoal)}>Open goal</button>
        </div>}
      </section>
      <section className="panel day-panel">
        <div className="panel-title"><div className="panel-title-main"><Clock3 size={19} /><h2>{formatDate(selected, { weekday: 'long', month: 'long', day: 'numeric' })}</h2></div>
          {goals.length > 0 && <label className="add-session-select button button-primary button-small"><Plus size={16} /><span>Add session</span><ChevronDown size={14} /><select aria-label="Add session to goal" value="" onChange={(event) => {
            const goal = goals.find((item) => String(item.id) === event.target.value)
            if (goal) onAdd(goal)
          }}><option value="" disabled>Choose a goal</option>{goals.map((goal) => <option value={goal.id} key={goal.id}>{goal.title}</option>)}</select></label>}
        </div>
        {selectedSessions.length ? selectedSessions.map((entry) => <SessionRow entry={entry} key={entry.session.id} onCheckIn={() => onCheckIn(entry)} onReschedule={() => onReschedule(entry)} />) : <div className="empty-state"><CalendarDays size={24} /><strong>No sessions on this day</strong><p>{goals.length ? 'Pick a different day or add a session to a goal.' : 'Create a goal to start planning sessions.'}</p></div>}
      </section>
      <section className="panel week-agenda">
        <div className="panel-title"><div className="panel-title-main"><CalendarDays size={19} /><h2>Week at a glance</h2></div><span className="muted">{weekSessions.length} {weekSessions.length === 1 ? 'session' : 'sessions'}</span></div>
        {weekSessions.length ? <ul>{weekSessions.map(({ goal, session, taskTitle }) => <li key={session.id}><button className="agenda-row" type="button" onClick={() => onDay(new Date(session.startAt))}><strong>{taskTitle}</strong><span>{goal.subject || goal.title}</span><span>{formatDate(session.startAt, { weekday: 'short', month: 'short', day: 'numeric' })}</span></button></li>)}</ul> : <p className="muted empty-inline">This week is open.</p>}
      </section>
    </div>
  )
}

export function ProfilePage({ profile, availability, onEditAvailability }: { profile: Profile; availability: AvailabilityRange[]; onEditAvailability: () => void }) {
  const availableDays = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
    day,
    label: formatDate(new Date(2024, 0, 7 + day), { weekday: 'long' }),
    ranges: availability.filter((entry) => entry.day === day),
  })).filter(({ ranges }) => ranges.length > 0)

  return <div className="profile-stack">
    <section className="panel profile-panel">
      <div className="profile-intro"><span className="avatar large-avatar" aria-hidden="true">{initials(profile.name)}</span><div><h2>{profile.name || 'My profile'}</h2><p className="muted">Student workspace</p></div></div>
      <div className="profile-grid">
        <ProfileList label="Subjects" entries={profile.subjects} />
        <ProfileList label="Interests" entries={profile.interests} />
        <div><h3>Preferred study hours</h3><p>{profile.studyHours || 'Add your preferred study hours.'}</p></div>
        <div><h3>Regular commitments</h3><p>{profile.commitments || 'Add any regular commitments.'}</p></div>
      </div>
    </section>
    <section className="panel profile-panel" aria-labelledby="profile-availability-title">
      <div className="panel-title"><div className="panel-title-main"><CalendarClock size={19} /><h2 id="profile-availability-title">Study availability</h2></div><button type="button" className="button button-outline button-small" onClick={onEditAvailability}><Pencil size={14} />Edit availability</button></div>
      <p className="muted availability-description">{availableDays.length ? 'These time ranges repeat each week.' : 'Set the days and times you can study so Stride can suggest sessions.'}</p>
      {availableDays.length > 0 && <ul className="availability-summary">{availableDays.map(({ day, label, ranges }) => <li key={day}><strong>{label}</strong><div>{ranges.map(({ start, end }) => <span key={`${start}-${end}`}>{start}–{end}</span>)}</div></li>)}</ul>}
    </section>
  </div>
}

function ProfileList({ label, entries }: { label: string; entries: string[] }) {
  return <div><h3>{label}</h3>{entries.length ? <ul className="profile-chips">{entries.map((entry, index) => <li key={`${entry}-${index}`}>{entry}</li>)}</ul> : <p>Add {label.toLowerCase()} when you’re ready.</p>}</div>
}

export function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'S'
}

export function EditButton({ onClick, children }: { onClick: () => void; children: string }) {
  return <button className="button button-outline" type="button" onClick={onClick}><Pencil size={16} />{children}</button>
}
