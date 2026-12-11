import { ArrowDownRight, ArrowRight, ArrowUpRight, BookOpen, CalendarDays, CalendarPlus, Check, ChevronLeft, ChevronRight, CircleAlert, Clock3, FlaskConical, PenLine, Plus, Sigma, Target, TrendingUp } from 'lucide-react'
import { NotebookArt } from './NotebookArt'
import type { Dashboard, Goal } from './types'
import { dateKey, formatDate, formatMinutes, formatTime, gapText, goalColor, goalPercent, plannedSessions, shiftDate, weekStart, type PlannedSession } from './planner'

interface DashboardViewProps {
  data: Dashboard
  onGoal: (goal: Goal) => void
  onAllGoals: () => void
  onPlan: () => void
  onSchedule: (goal: Goal) => void
  onSuggest: (goal: Goal) => void
  onCheckIn: (entry: PlannedSession) => void
  onCreate: () => void
  onDay: (date: Date) => void
}

export function SubjectIcon({ goal }: { goal: Goal }) {
  const color = goalColor(goal)
  const Icon = { mint: FlaskConical, lilac: PenLine, peach: Sigma, blue: BookOpen }[color]
  return <span className={`subject-icon subject-${color}`}><Icon size={18} strokeWidth={1.8} /></span>
}

export function GoalCard({ goal, onClick }: { goal: Goal; onClick: () => void }) {
  const percentage = goalPercent(goal)
  return (
    <button className="goal-card" type="button" onClick={onClick}>
      <div className="goal-card-head"><SubjectIcon goal={goal} /><ArrowUpRight size={17} className="goal-card-arrow" /></div>
      <span className="goal-card-title">{goal.title}</span>
      <span className="muted goal-date"><CalendarDays size={13} /> Due {formatDate(goal.deadline)}</span>
      <span className={`progress-track progress-${goalColor(goal)}`} aria-hidden="true"><span style={{ width: `${percentage}%` }} /></span>
      <span className="goal-card-meta"><span>{formatMinutes(goal.progress.loggedMinutes)} logged</span><b>{percentage}%</b></span>
    </button>
  )
}

export function SessionRow({ entry, onCheckIn, onReschedule }: { entry: PlannedSession; onCheckIn: () => void; onReschedule?: () => void }) {
  const { goal, session, taskTitle } = entry
  const isDue = Date.parse(session.startAt) <= Date.now()
  const canExport = session.status === 'scheduled' && !isDue
  const label = session.status === 'done' ? 'Done' : session.status === 'partial' ? 'Partial' : isDue ? 'Due' : 'Scheduled'
  return (
    <div className="session-row">
      <SubjectIcon goal={goal} />
      <div className="session-title"><strong>{taskTitle}</strong><span>{goal.subject || goal.title}</span></div>
      <div className="session-time"><strong>{formatTime(session.startAt)}</strong><span>{session.durationMinutes} min</span></div>
      {onReschedule && <span className={`session-tag tag-${label.toLowerCase()}`}>{label}</span>}
      <div className="session-actions">
        {session.status === 'scheduled' && <button className="button button-small button-outline" type="button" onClick={onCheckIn}>Check in</button>}
        {onReschedule && session.status !== 'done' && <button className="button button-small button-plain" type="button" onClick={onReschedule}>Reschedule</button>}
        {canExport && <a
          className="button button-small button-plain session-calendar"
          href={`/api/sessions/${session.id}/calendar.ics`}
          download
          aria-label={`Add to calendar for ${taskTitle}`}
          title="Download a calendar event with a reminder at the start"
        ><CalendarPlus size={14} aria-hidden="true" />Add to calendar</a>}
      </div>
    </div>
  )
}

export function ProgressCard({ goal, onGoal, onSchedule, onSuggest }: { goal: Goal; onGoal?: () => void; onSchedule: () => void; onSuggest: () => void }) {
  const percentage = goalPercent(goal)
  const { progress } = goal
  const complete = progress.remainingMinutes === 0
  const offset = 2 * Math.PI * 42 * (1 - percentage / 100)
  const GapIcon = progress.gapMinutes ? CircleAlert : Check
  return (
    <section className="panel progress-card" aria-label={`Progress for ${goal.title}`}>
      <div className="panel-title"><div className="panel-title-main"><TrendingUp size={19} /><h2>Progress overview</h2></div>{onGoal && <button className="icon-button quiet-icon" type="button" aria-label="View goal progress" onClick={onGoal}><ArrowUpRight size={17} /></button>}</div>
      <div className="progress-focus">
        <div className="progress-ring" aria-label={`${percentage}% complete`}>
          <svg viewBox="0 0 100 100" aria-hidden="true"><circle className="ring-track" cx="50" cy="50" r="42" /><circle className="ring-value" cx="50" cy="50" r="42" strokeDasharray={2 * Math.PI * 42} strokeDashoffset={offset} /></svg>
          <div><strong>{percentage}%</strong><span>complete</span></div>
        </div>
        <div className="progress-focus-text"><strong>{goal.title}</strong><span>Due {formatDate(goal.deadline)}</span></div>
      </div>
      <div className="progress-metrics">
        <div><strong>{progress.loggedMinutes}<small>min</small></strong><span>Logged</span></div>
        <div><strong>{progress.remainingMinutes}<small>min</small></strong><span>Left</span></div>
        <div><strong>{progress.scheduledMinutes}<small>min</small></strong><span>Scheduled</span></div>
      </div>
      <div className={`gap-note${progress.gapMinutes ? '' : ' gap-covered'}`}>
        <GapIcon size={17} />
        <div><strong>{complete ? 'Goal complete' : progress.gapMinutes ? 'Scheduling gap' : 'Schedule covered'}</strong><p>{gapText(goal)}</p>
          {progress.gapMinutes > 0 && <div className="gap-actions">
            <button className="button button-small suggest-study-button" type="button" onClick={onSuggest}><CalendarPlus size={14} />Suggest study times</button>
            <button className="text-button gap-action" type="button" onClick={onSchedule}>Schedule time <ArrowRight size={14} /></button>
          </div>}
        </div>
      </div>
    </section>
  )
}

export function WeekStrip({ goals, selected, onDay, onPrevious, onNext }: { goals: Goal[]; selected: Date; onDay: (date: Date) => void; onPrevious?: () => void; onNext?: () => void }) {
  const start = weekStart(selected)
  const today = dateKey(new Date())
  const sessionDays = new Set(plannedSessions(goals).map((entry) => dateKey(entry.session.startAt)))
  return (
    <div className="week-strip">
      {onPrevious && <button className="icon-button quiet-icon week-step" type="button" aria-label="Previous week" onClick={onPrevious}><ChevronLeft size={18} /></button>}
      {Array.from({ length: 7 }, (_, index) => shiftDate(start, index)).map((date) => {
        const key = dateKey(date)
        const active = key === dateKey(selected)
        return <button className={`week-day${active ? ' selected' : ''}${key === today ? ' today' : ''}`} key={key} type="button" aria-label={formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' })} aria-pressed={active} onClick={() => onDay(date)}>
          <span>{formatDate(date, { weekday: 'short' })}</span><strong>{date.getDate()}</strong><i className={sessionDays.has(key) ? 'has-session' : ''} />
        </button>
      })}
      {onNext && <button className="icon-button quiet-icon week-step" type="button" aria-label="Next week" onClick={onNext}><ChevronRight size={18} /></button>}
    </div>
  )
}

export function DashboardView({ data, onGoal, onAllGoals, onPlan, onSchedule, onSuggest, onCheckIn, onCreate, onDay }: DashboardViewProps) {
  const now = new Date()
  const sessions = plannedSessions(data.goals).filter(({ session }) => session.status === 'scheduled')
  const upcoming = sessions.filter(({ session }) => dateKey(session.startAt) >= dateKey(now)).slice(0, 3)
  const focus = data.goals.find((goal) => goal.progress.remainingMinutes > 0) ?? data.goals[0]
  const week = weekStart(now)
  const weekEnd = shiftDate(week, 6)
  const upcomingThisWeek = sessions.filter(({ session }) => Date.parse(session.startAt) >= now.getTime() && dateKey(session.startAt) <= dateKey(weekEnd)).length

  return (
    <>
      <section className="study-hero">
        <div className="hero-copy"><div className="hero-kicker"><span />{formatDate(week)} – {formatDate(weekEnd)}</div><h2>Your weekly study plan</h2><p>{upcomingThisWeek ? `${upcomingThisWeek} upcoming ${upcomingThisWeek === 1 ? 'session' : 'sessions'} this week.` : 'There’s room for another study session this week.'}</p><button className="button button-lime" type="button" onClick={onPlan}>View weekly plan <ArrowRight size={17} /></button></div>
        <div className="hero-orbit hero-orbit-one" /><div className="hero-orbit hero-orbit-two" /><div className="hero-orbit hero-orbit-three" />
        <NotebookArt className="hero-notebook" />
      </section>
      <div className="dashboard-grid overview-grid">
        <div className="dashboard-primary">
          <section className="panel upcoming-panel">
            <div className="panel-title"><div className="panel-title-main"><CalendarDays size={19} /><h2>Upcoming sessions</h2></div><button className="text-button" type="button" onClick={onPlan}>View schedule <ChevronRight size={16} /></button></div>
            {upcoming.length > 0 ? <div className="dashboard-sessions">{upcoming.map((entry, index) => {
              const start = entry.session.startAt
              const key = dateKey(start)
              const firstOfDay = index === 0 || dateKey(upcoming[index - 1].session.startAt) !== key
              const day = key === dateKey(now) ? 'Today' : key === dateKey(shiftDate(now, 1)) ? 'Tomorrow' : formatDate(start, { weekday: 'long' })
              return <div className="dashboard-session" key={entry.session.id}>
                {firstOfDay && <div className="session-day"><span>{day}</span><small>{formatDate(start, { month: 'short', day: 'numeric' })}</small></div>}
                <SessionRow entry={entry} onCheckIn={() => onCheckIn(entry)} />
              </div>
            })}</div> : <div className="empty-state"><Clock3 size={23} /><strong>No upcoming sessions</strong><p>Add study time to one of your goals.</p><button className="button button-outline" onClick={focus ? () => onSchedule(focus) : onCreate} type="button"><Plus size={16} />{focus ? 'Add session' : 'New goal'}</button></div>}
          </section>
          <section className="dashboard-goals">
            <div className="section-heading"><div className="panel-title-main"><Target size={19} /><h2>My goals</h2></div><button className="text-button" type="button" onClick={onAllGoals}>All goals <ChevronRight size={16} /></button></div>
            {data.goals.length ? <div className="goal-grid">{data.goals.slice(0, 3).map((goal) => <GoalCard key={goal.id} goal={goal} onClick={() => onGoal(goal)} />)}</div> : <div className="panel empty-state"><Target size={23} /><strong>Start with a goal</strong><button className="button button-outline" type="button" onClick={onCreate}><Plus size={16} />New goal</button></div>}
          </section>
        </div>
        <div className="dashboard-secondary">
          {focus && <ProgressCard goal={focus} onGoal={() => onGoal(focus)} onSchedule={() => onSchedule(focus)} onSuggest={() => onSuggest(focus)} />}
          <section className="panel week-card">
            <div className="panel-title"><div className="panel-title-main"><CalendarDays size={19} /><h2>This week</h2></div><button className="icon-button quiet-icon" type="button" aria-label="Open weekly plan" onClick={onPlan}><ArrowDownRight size={17} /></button></div>
            <p className="week-period">{formatDate(week)} – {formatDate(weekEnd)}</p>
            <WeekStrip goals={data.goals} selected={now} onDay={onDay} />
          </section>
        </div>
      </div>
    </>
  )
}
