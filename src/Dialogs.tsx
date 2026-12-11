import { DeviceReminders } from './DeviceReminders'
import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  Bell, CalendarClock, Check, CircleCheck, Clock3, Plus, Target, UserRound, X,
} from 'lucide-react'
import type { Goal, GoalInput, Profile, ReminderSettings, Session, Task } from './types'
import './dialogs.css'

type CheckInStatus = 'done' | 'partial'

export type DialogState =
  | { kind: 'goal'; goal?: Goal }
  | { kind: 'session'; goal: Goal; session?: Session; date?: string }
  | { kind: 'check-in'; goal: Goal; session: Session; status?: CheckInStatus }
  | { kind: 'profile'; profile: Profile }
  | { kind: 'reminders'; reminders: ReminderSettings }
  | null

export type SessionInput = {
  taskId: Task['id']
  startAt: string
  durationMinutes: number
}

export type CheckInInput = {
  status: CheckInStatus
  minutes?: number
  notes: string
}

export type DialogActions = {
  saveGoal: (input: GoalInput, goalId?: Goal['id']) => Promise<void>
  saveSession: (goalId: Goal['id'], input: SessionInput, sessionId?: Session['id']) => Promise<void>
  checkIn: (sessionId: Session['id'], input: CheckInInput) => Promise<void>
  saveProfile: (profile: Profile) => Promise<void>
  saveReminders: (settings: ReminderSettings) => Promise<void>
}

type DialogFrameProps = {
  icon: ReactNode
  title: string
  description: string
  submitLabel: string
  onClose: () => void
  onSave: (form: FormData) => Promise<void>
  children: ReactNode
}

function DialogFrame({ icon, title, description, submitLabel, onClose, onSave, children }: DialogFrameProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const dialog = ref.current
    const trigger = document.activeElement
    if (!dialog) return

    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    return () => {
      dialog.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  function close() {
    if (!saving) onClose()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return

    const data = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    try {
      await onSave(data)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your changes. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog
      className="tracker-dialog"
      ref={ref}
      aria-labelledby="tracker-dialog-title"
      aria-describedby="tracker-dialog-description"
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}
    >
      <div className="tracker-dialog-inner">
        <header className="tracker-dialog-header">
          <div className="tracker-dialog-emblem" aria-hidden="true">{icon}</div>
          <button className="tracker-icon-button tracker-dialog-close" type="button" onClick={close} aria-label="Close dialog" disabled={saving}>
            <X size={20} />
          </button>
          <h2 id="tracker-dialog-title">{title}</h2>
          <p id="tracker-dialog-description">{description}</p>
        </header>
        <form onSubmit={submit} aria-busy={saving}>
          <fieldset className="tracker-dialog-fields" disabled={saving}>
            {children}
          </fieldset>
          {error && <p className="tracker-dialog-error" role="alert">{error}</p>}
          <footer className="tracker-dialog-actions">
            <button type="button" className="tracker-dialog-secondary" onClick={close} disabled={saving}>Cancel</button>
            <button type="submit" className="tracker-dialog-primary" disabled={saving}>{saving ? 'Saving…' : submitLabel}</button>
          </footer>
        </form>
      </div>
    </dialog>
  )
}

type TaskDraft = { key: number; id?: Task['id']; title: string; estimatedMinutes: string }

function GoalDialog({ goal, onSave, onClose }: { goal?: Goal; onSave: DialogActions['saveGoal']; onClose: () => void }) {
  const [tasks, setTasks] = useState<TaskDraft[]>(() => {
    if (!goal?.tasks.length) return [{ key: 0, title: '', estimatedMinutes: '30' }]
    return goal.tasks.map((task, key) => ({
      key, id: task.id, title: task.title, estimatedMinutes: String(task.estimatedMinutes),
    }))
  })
  const nextKey = useRef(tasks.length)
  const removesScheduledTasks = goal?.sessions.some((session) => session.status === 'scheduled'
    && !tasks.some((task) => task.id === session.taskId))

  function updateTask(key: number, update: Partial<Pick<TaskDraft, 'title' | 'estimatedMinutes'>>) {
    setTasks((current) => current.map((task) => task.key === key ? { ...task, ...update } : task))
  }

  function addTask() {
    const key = nextKey.current++
    setTasks((current) => [...current, { key, title: '', estimatedMinutes: '30' }])
  }

  async function save(data: FormData) {
    await onSave({
      title: field(data, 'title'),
      subject: field(data, 'subject'),
      deadline: field(data, 'deadline'),
      description: field(data, 'description'),
      tasks: tasks.map((task) => ({
        ...(task.id === undefined ? {} : { id: task.id }),
        title: task.title.trim(),
        estimatedMinutes: Number(task.estimatedMinutes),
      })),
    }, goal?.id)
  }

  return (
    <DialogFrame
      icon={<Target size={22} />}
      title={goal ? 'Edit goal' : 'New goal'}
      description="Set a deadline and estimate the work it will take to get there."
      submitLabel={goal ? 'Save goal' : 'Create goal'}
      onClose={onClose}
      onSave={save}
    >
      <label className="tracker-field">
        Goal name
        <input name="title" defaultValue={goal?.title} placeholder="e.g. Prepare for the biology midterm" maxLength={120} required data-initial-focus />
      </label>
      <div className="tracker-field-row">
        <label className="tracker-field">
          Subject or category
          <input name="subject" defaultValue={goal?.subject} placeholder="e.g. Biology" maxLength={100} />
        </label>
        <label className="tracker-field">
          Deadline
          <input type="date" name="deadline" defaultValue={goal?.deadline} required />
        </label>
      </div>
      <label className="tracker-field">
        Description
        <textarea name="description" defaultValue={goal?.description} rows={2} placeholder="What would you like to achieve?" maxLength={1000} />
      </label>
      <section className="tracker-task-editor" aria-labelledby="tracker-task-editor-title">
        <div className="tracker-task-editor-heading">
          <div>
            <h3 id="tracker-task-editor-title">Tasks</h3>
            <p>Give each task a time estimate in minutes.</p>
          </div>
          <button type="button" className="tracker-dialog-small" onClick={addTask}>
            <Plus size={16} aria-hidden="true" /> Add task
          </button>
        </div>
        <div className="tracker-task-rows">
          {tasks.map((task, index) => (
            <div className="tracker-task-row" key={task.key}>
              <input
                aria-label={`Task ${index + 1}`}
                value={task.title}
                onChange={(event) => updateTask(task.key, { title: event.target.value })}
                placeholder="e.g. Review chapter notes"
                maxLength={140}
                required
              />
              <div className="tracker-task-duration">
                <input
                  aria-label={`Task ${index + 1} minutes`}
                  type="number"
                  value={task.estimatedMinutes}
                  onChange={(event) => updateTask(task.key, { estimatedMinutes: event.target.value })}
                  min={1}
                  max={100_000}
                  step={1}
                  required
                />
                <span aria-hidden="true">min</span>
              </div>
              <button
                type="button"
                className="tracker-icon-button"
                disabled={tasks.length === 1}
                aria-label={`Remove task ${index + 1}`}
                onClick={() => setTasks((current) => current.filter((entry) => entry.key !== task.key))}
              >
                <X size={17} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
        {removesScheduledTasks && <p className="tracker-field-hint">Saving also removes the scheduled sessions for those tasks.</p>}
      </section>
    </DialogFrame>
  )
}

function SessionDialog({
  goal, session, date, onSave, onClose,
}: { goal: Goal; session?: Session; date?: string; onSave: DialogActions['saveSession']; onClose: () => void }) {
  const defaultTask = session ? goal.tasks.find((task) => task.id === session.taskId) : goal.tasks[0]

  async function save(data: FormData) {
    const taskId = session?.taskId ?? goal.tasks.find((task) => String(task.id) === field(data, 'taskId'))?.id
    if (taskId === undefined) throw new Error('Choose a task to work on.')

    const start = new Date(field(data, 'startAt'))
    if (Number.isNaN(start.getTime())) throw new Error('Enter a valid start time.')
    await onSave(goal.id, { taskId, startAt: start.toISOString(), durationMinutes: Number(data.get('duration')) }, session?.id)
  }

  return (
    <DialogFrame
      icon={<CalendarClock size={22} />}
      title={session ? 'Reschedule session' : 'Schedule a session'}
      description={goal.title}
      submitLabel={session ? 'Save new time' : 'Schedule session'}
      onClose={onClose}
      onSave={save}
    >
      <label className="tracker-field">
        Task
        <select name="taskId" defaultValue={defaultTask?.id} disabled={Boolean(session)} required data-initial-focus={session ? undefined : true}>
          {goal.tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
        </select>
      </label>
      <div className="tracker-field-row">
        <label className="tracker-field">
          Start time
          <input
            name="startAt"
            type="datetime-local"
            defaultValue={session?.startAt ? dateTimeInput(new Date(session.startAt)) : defaultStartTime(date)}
            required
            data-initial-focus={session ? true : undefined}
          />
        </label>
        <label className="tracker-field">
          Duration (minutes)
          <input name="duration" type="number" min={1} max={1_440} step={1} defaultValue={session?.durationMinutes ?? 30} required />
        </label>
      </div>
    </DialogFrame>
  )
}

function CheckInDialog({
  goal, session, initialStatus, onClose, onSave,
}: { goal: Goal; session: Session; initialStatus?: CheckInStatus; onClose: () => void; onSave: DialogActions['checkIn'] }) {
  const canLogPartial = session.durationMinutes > 1
  const [status, setStatus] = useState<CheckInStatus>(canLogPartial ? initialStatus ?? 'done' : 'done')
  const task = goal.tasks.find((item) => item.id === session.taskId)

  async function save(data: FormData) {
    const minutes = status === 'partial' ? Number(data.get('minutes')) : undefined
    await onSave(session.id, { status, minutes, notes: field(data, 'notes') })
  }

  return (
    <DialogFrame
      icon={<CircleCheck size={22} />}
      title="Session check-in"
      description={task?.title ?? goal.title}
      submitLabel="Save check-in"
      onClose={onClose}
      onSave={save}
    >
      <fieldset className="tracker-check-in">
        <legend>How did the session go?</legend>
        <div className="tracker-check-in-options">
          <label className="tracker-check-in-option">
            <input type="radio" name="status" value="done" checked={status === 'done'} onChange={() => setStatus('done')} data-initial-focus={status === 'done' ? true : undefined} />
            <span><Check size={19} aria-hidden="true" /> Done</span>
          </label>
          <label className="tracker-check-in-option">
            <input type="radio" name="status" value="partial" checked={status === 'partial'} onChange={() => setStatus('partial')} disabled={!canLogPartial} data-initial-focus={status === 'partial' ? true : undefined} />
            <span><Clock3 size={18} aria-hidden="true" /> Partial progress</span>
          </label>
        </div>
      </fieldset>
      {status === 'partial' && (
        <div className="tracker-field">
          <label htmlFor="tracker-check-in-minutes">Minutes worked</label>
          <input id="tracker-check-in-minutes" name="minutes" type="number" min={1} max={session.durationMinutes - 1} step={1} required aria-describedby="tracker-check-in-minutes-hint" />
          <small id="tracker-check-in-minutes-hint">Enter the time you worked in this check-in.</small>
        </div>
      )}
      <label className="tracker-field">
        Notes
        <textarea name="notes" rows={3} placeholder="Optional notes on what you worked on" maxLength={1000} />
      </label>
    </DialogFrame>
  )
}

function ProfileDialog({ profile, onClose, onSave }: { profile: Profile; onClose: () => void; onSave: DialogActions['saveProfile'] }) {
  async function save(data: FormData) {
    await onSave({
      name: field(data, 'name'),
      subjects: listField(data, 'subjects'),
      interests: listField(data, 'interests'),
      studyHours: field(data, 'studyHours'),
      commitments: field(data, 'commitments'),
    })
  }

  return (
    <DialogFrame
      icon={<UserRound size={22} />}
      title="Edit profile"
      description="Everything here is optional. Update your details whenever you like."
      submitLabel="Save profile"
      onClose={onClose}
      onSave={save}
    >
      <label className="tracker-field">
        Name
        <input name="name" defaultValue={profile.name} placeholder="What should we call you?" maxLength={100} data-initial-focus />
      </label>
      <div className="tracker-field-row">
        <div className="tracker-field">
          <label htmlFor="tracker-profile-subjects">Subjects</label>
          <input id="tracker-profile-subjects" name="subjects" defaultValue={profile.subjects.join(', ')} placeholder="Biology, Mathematics" aria-describedby="tracker-profile-subjects-hint" />
          <small id="tracker-profile-subjects-hint">Separate with commas.</small>
        </div>
        <div className="tracker-field">
          <label htmlFor="tracker-profile-interests">Interests</label>
          <input id="tracker-profile-interests" name="interests" defaultValue={profile.interests.join(', ')} placeholder="Reading, Running" aria-describedby="tracker-profile-interests-hint" />
          <small id="tracker-profile-interests-hint">Separate with commas.</small>
        </div>
      </div>
      <label className="tracker-field">
        Preferred study hours
        <input name="studyHours" defaultValue={profile.studyHours} placeholder="e.g. Weekdays, 4–6 p.m." maxLength={300} />
      </label>
      <label className="tracker-field">
        Regular commitments
        <textarea name="commitments" defaultValue={profile.commitments} rows={3} placeholder="e.g. Debate club on Thursdays" maxLength={1000} />
      </label>
    </DialogFrame>
  )
}

function RemindersDialog({
  reminders, accountId, onClose, onSave,
}: { reminders: ReminderSettings; accountId: number; onClose: () => void; onSave: DialogActions['saveReminders'] }) {
  const [enabled, setEnabled] = useState(reminders.enabled)

  async function save(data: FormData) {
    await onSave({
      enabled,
      start: field(data, 'start') || reminders.start,
      end: field(data, 'end') || reminders.end,
    })
  }

  return (
    <DialogFrame
      icon={<Bell size={22} />}
      title="Reminder settings"
      description="Choose when Stride can remind you about study sessions."
      submitLabel="Save reminders"
      onClose={onClose}
      onSave={save}
    >
      <label className="tracker-reminder-toggle">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} data-initial-focus />
        <span>Enable reminders</span>
      </label>
      <div className="tracker-field-row">
        <label className="tracker-field">
          Allowed from
          <input type="time" name="start" defaultValue={reminders.start} required={enabled} readOnly={!enabled} />
        </label>
        <label className="tracker-field">
          Allowed until
          <input type="time" name="end" defaultValue={reminders.end} required={enabled} readOnly={!enabled} />
        </label>
      </div>
      <p className="tracker-field-hint">Times use your device clock. Set both to the same time to allow reminders all day.</p>
      <DeviceReminders accountId={accountId} scheduledEnabled={reminders.enabled} />
    </DialogFrame>
  )
}

export function TrackerDialog({ dialog, accountId, onClose, actions }: { dialog: DialogState; accountId: number; onClose: () => void; actions: DialogActions }) {
  if (!dialog) return null

  switch (dialog.kind) {
    case 'goal':
      return <GoalDialog key={dialog.goal?.id ?? 'new'} goal={dialog.goal} onSave={actions.saveGoal} onClose={onClose} />
    case 'session':
      return <SessionDialog key={`${dialog.goal.id}:${dialog.session?.id ?? dialog.date ?? 'new'}`} goal={dialog.goal} session={dialog.session} date={dialog.date} onSave={actions.saveSession} onClose={onClose} />
    case 'check-in':
      return <CheckInDialog key={dialog.session.id} goal={dialog.goal} session={dialog.session} initialStatus={dialog.status} onSave={actions.checkIn} onClose={onClose} />
    case 'profile':
      return <ProfileDialog profile={dialog.profile} onSave={actions.saveProfile} onClose={onClose} />
    case 'reminders':
      return <RemindersDialog reminders={dialog.reminders} accountId={accountId} onSave={actions.saveReminders} onClose={onClose} />
  }
}

function field(data: FormData, name: string) {
  return String(data.get(name) ?? '').trim()
}

function listField(data: FormData, name: string) {
  return [...new Set(field(data, name).split(',').map((item) => item.trim()).filter(Boolean))]
}

function defaultStartTime(date?: string) {
  const now = new Date()
  const nowInput = dateTimeInput(now)
  if (date && date !== nowInput.slice(0, 10)) return `${date}T16:00`

  now.setMinutes(now.getMinutes() + (30 - now.getMinutes() % 30), 0, 0)
  const nextStart = dateTimeInput(now)
  return date && !nextStart.startsWith(date) ? nowInput : nextStart
}

function dateTimeInput(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}
