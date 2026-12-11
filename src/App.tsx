import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bell, CalendarDays, ChevronRight, KeyRound, LayoutDashboard, LogOut, Plus, Route, Target, UserRound } from 'lucide-react'
import { AuthPage, ImportPlanDialog } from './AuthPage'
import { ConnectionError, request, RequestError } from './client'
import { DashboardView, GoalCard } from './Dashboard'
import { TrackerDialog, type DialogActions, type DialogState } from './Dialogs'
import { EditButton, GoalDetail, initials, ProfilePage, WeeklyPlan } from './Pages'
import { forgetSignIn, offlinePlan, queueCheckIn, readSavedPlan, readSavedSignIn, rememberSignIn, savePlan, type QueuedCheckIn } from './offline'
import { dateKey, formatDate, type PlannedSession } from './planner'
import { ReminderBanner } from './reminders'
import { StudyAvailabilityDialog, StudySuggestionsDialog } from './StudyPlanning'
import type { Account, AuthState, AvailabilityRange, Credentials, Dashboard, Goal, Session, StudySuggestions, SuggestionBlock } from './types'

const navigation = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'goals', label: 'My goals', icon: Target },
  { id: 'plan', label: 'Weekly plan', icon: CalendarDays },
  { id: 'profile', label: 'My profile', icon: UserRound },
] as const

type Page = typeof navigation[number]['id'] | `goal-${number}`
type PlanningDialog = { kind: 'suggestions'; goalId: number } | { kind: 'availability'; returnToGoalId?: number }

interface SuggestionLoad {
  loading: boolean
  suggestion?: StudySuggestions
  error?: string
}

function readPage(): Page {
  const hash = window.location.hash.slice(1)
  if (/^goal-\d+$/.test(hash)) return hash as Page
  return navigation.find(({ id }) => id === hash)?.id ?? 'overview'
}

function App() {
  const [auth, setAuth] = useState<AuthState | null>(null)
  const [authError, setAuthError] = useState('')
  const changeVersion = useRef(0)
  const channel = useRef<BroadcastChannel | null>(null)

  const readAuth = useCallback(async () => {
    const version = ++changeVersion.current
    try {
      const state = await request<AuthState>('auth/session')
      if (version !== changeVersion.current) return
      await rememberSignIn(state).catch(() => undefined)
      if (version === changeVersion.current) {
        setAuth(state)
        setAuthError('')
      }
    } catch (reason) {
      const saved = reason instanceof ConnectionError ? await readSavedSignIn().catch(() => null) : null
      if (version === changeVersion.current) {
        setAuth(saved)
        setAuthError(saved ? '' : reason instanceof ConnectionError
          ? 'Connect to the internet and sign in before opening Stride offline.'
          : reason instanceof Error ? reason.message : 'Could not open Stride.')
      }
    }
  }, [])

  useEffect(() => {
    void readAuth()
    const reconnect = () => void readAuth()
    window.addEventListener('online', reconnect)
    if (typeof BroadcastChannel === 'undefined') return () => window.removeEventListener('online', reconnect)
    const sync = new BroadcastChannel('stride-account')
    sync.onmessage = () => {
      setAuth(null)
      void readAuth()
    }
    channel.current = sync
    return () => {
      window.removeEventListener('online', reconnect)
      sync.close()
      channel.current = null
    }
  }, [readAuth])

  const changeAuth = useCallback(async (state: AuthState) => {
    const version = ++changeVersion.current
    await rememberSignIn(state).catch(() => undefined)
    if (version !== changeVersion.current) return
    setAuth(state)
    setAuthError('')
    channel.current?.postMessage('changed')
  }, [])

  const recoverAuth = useCallback(() => {
    setAuth(null)
    void rememberSignIn({ user: null, canImport: false }).catch(() => undefined).then(readAuth)
  }, [readAuth])

  async function authenticate(mode: 'signin' | 'signup', credentials: Credentials) {
    await changeAuth(await request<AuthState>(`auth/${mode}`, 'POST', credentials))
  }

  async function signOut(accountId: number) {
    try {
      await request<void>('auth/signout', 'POST', undefined, undefined, accountId)
      if (auth?.user) await forgetSignIn(auth.user).catch(() => undefined)
      window.history.replaceState(window.history.state, '', '#overview')
      await changeAuth({ user: null, canImport: auth?.canImport ?? false })
      void readAuth()
    } catch (reason) {
      if (reason instanceof RequestError && reason.status === 401) recoverAuth()
      else throw reason
    }
  }

  if (!auth) return <main className="auth-feedback">
    <h1>Stride</h1>
    <p role={authError ? 'alert' : 'status'}>{authError || 'Loading Stride…'}</p>
    {authError && <button type="button" className="button button-outline" onClick={() => void readAuth()}>Try again</button>}
  </main>
  if (!auth.user) return <AuthPage canImport={auth.canImport} onAuthenticate={authenticate} />
  return <Workspace key={auth.user.id} account={auth.user} canImport={auth.canImport} onAuthChange={changeAuth} onSessionExpired={recoverAuth} onSignOut={signOut} />
}

interface WorkspaceProps {
  account: Account
  canImport: boolean
  onAuthChange: (status: AuthState) => Promise<void>
  onSessionExpired: () => void
  onSignOut: (accountId: number) => Promise<void>
}

function Workspace({ account, canImport, onAuthChange, onSessionExpired, onSignOut }: WorkspaceProps) {
  const [page, setPage] = useState<Page>(readPage)
  const [data, setData] = useState<Dashboard | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [planningDialog, setPlanningDialog] = useState<PlanningDialog | null>(null)
  const [suggestionLoad, setSuggestionLoad] = useState<SuggestionLoad>({ loading: true })
  const [selectedDate, setSelectedDate] = useState(() => new Date())
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [offline, setOffline] = useState(false)
  const [queued, setQueued] = useState<QueuedCheckIn[]>([])
  const refreshInFlight = useRef<Promise<void> | null>(null)
  const planRevision = useRef(0)

  const planRequest = useCallback(async <T,>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal) => {
    try {
      return await request<T>(path, method, body, signal, account.id)
    } catch (reason) {
      if (reason instanceof RequestError && reason.status === 401) onSessionExpired()
      throw reason
    }
  }, [account.id, onSessionExpired])

  const refresh = useCallback(() => {
    if (refreshInFlight.current) return refreshInFlight.current
    const refreshPlan = async () => {
      const saved = await readSavedPlan(account).catch(() => undefined)
      const revision = planRevision.current
      const synced = new Set<string>()
      const rejected = new Map<string, string>()
      try {
        for (const { sessionId, taskTitle: _title, rejected: previousError, ...entry } of saved?.queue ?? []) {
          if (previousError) continue
          try {
            await planRequest(`sessions/${sessionId}/check-ins`, 'POST', entry)
            synced.add(entry.requestId)
          } catch (reason) {
            if (reason instanceof RequestError && [400, 404, 409].includes(reason.status)) {
              rejected.set(entry.requestId, reason.message)
              continue
            }
            throw reason
          }
        }
        const current = await planRequest<Dashboard>('dashboard')
        const updated = await savePlan(account, current, synced, rejected).catch(() => undefined)
        if (revision !== planRevision.current) return
        setData(updated?.queue.some((entry) => !entry.rejected) ? offlinePlan(updated) ?? current : current)
        setQueued(updated?.queue ?? saved?.queue ?? [])
        setOffline(false)
        setError('')
      } catch (reason) {
        if (!(reason instanceof ConnectionError)) throw reason
        const latest = await readSavedPlan(account).catch(() => undefined)
        if (revision !== planRevision.current) return
        const snapshot = latest && offlinePlan(latest)
        setData(snapshot ?? null)
        if (!snapshot) throw new Error('Reconnect to load a saved study plan.')
        setQueued(latest.queue)
        setOffline(true)
        setError('')
      }
    }
    const operation = refreshPlan().finally(() => { refreshInFlight.current = null })
    refreshInFlight.current = operation
    return operation
  }, [account, planRequest])

  useEffect(() => {
    const sync = () => void refresh().catch((failure: Error) => setError(failure.message))
    sync()
    const interval = window.setInterval(sync, 20_000)
    window.addEventListener('focus', sync)
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [refresh])

  useEffect(() => {
    const change = () => {
      setPage(readPage())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4_000)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (planningDialog?.kind !== 'suggestions') return
    const controller = new AbortController()
    void planRequest<StudySuggestions>(`goals/${planningDialog.goalId}/suggestions`, 'GET', undefined, controller.signal)
      .then((suggestion) => {
        if (!controller.signal.aborted) setSuggestionLoad({ loading: false, suggestion })
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setSuggestionLoad({ loading: false, error: failure.message })
      })
    return () => controller.abort()
  }, [planningDialog, planRequest])

  function go(next: Page) {
    if (readPage() !== next) window.location.hash = next
  }

  function showGoal(goal: Goal) {
    go(`goal-${goal.id}`)
  }

  function showDay(date: Date) {
    setSelectedDate(date)
    go('plan')
  }

  function showNewGoal() {
    setDialog({ kind: 'goal' })
  }

  function editReminders() {
    if (data) setDialog({ kind: 'reminders', reminders: data.reminders })
  }

  function addSession(goal: Goal) {
    setDialog({ kind: 'session', goal, date: page === 'plan' ? dateKey(selectedDate) : undefined })
  }

  function showSuggestions(goalId: number) {
    setSuggestionLoad({ loading: true })
    setPlanningDialog({ kind: 'suggestions', goalId })
  }

  function closeAvailability() {
    if (planningDialog?.kind === 'availability' && planningDialog.returnToGoalId !== undefined) {
      showSuggestions(planningDialog.returnToGoalId)
    } else {
      setPlanningDialog(null)
    }
  }

  function checkIn(goal: Goal, session: Session) {
    setDialog({ kind: 'check-in', goal, session })
  }

  function reschedule(goal: Goal, session: Session) {
    setDialog({ kind: 'session', goal, session })
  }

  const sessionActions = {
    onCheckIn: ({ goal, session }: PlannedSession) => checkIn(goal, session),
    onReschedule: ({ goal, session }: PlannedSession) => reschedule(goal, session),
  }

  async function afterSave(message: string) {
    try {
      await refreshInFlight.current?.catch(() => undefined)
      await refresh()
      setNotice(message)
    } catch {
      setError('Your change was saved. The latest data could not load yet.')
    }
  }

  async function saveAvailability(ranges: AvailabilityRange[]) {
    await planRequest('availability', 'PUT', ranges)
    await afterSave('Study availability saved')
    closeAvailability()
  }

  async function acceptSuggestions(goalId: number, selected: SuggestionBlock[]) {
    const blocks = selected.map(({ taskId, startAt, durationMinutes }) => ({ taskId, startAt, durationMinutes }))
    await planRequest(`goals/${goalId}/suggestions/accept`, 'POST', { blocks })
    await afterSave(selected.length === 1 ? 'Study session added' : 'Study sessions added')
    setPlanningDialog(null)
  }

  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    try {
      if (queued.some((entry) => !entry.rejected)) {
        await refresh()
        const saved = await readSavedPlan(account)
        if (saved?.queue.some((entry) => !entry.rejected)) {
          throw new Error('Reconnect to sync your check-ins before signing out.')
        }
      }
      await onSignOut(account.id)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not sign out. Try again.')
    } finally {
      setSigningOut(false)
    }
  }

  async function importPlan(ownerCode: string) {
    const state = await planRequest<AuthState>('auth/import', 'POST', { ownerCode })
    await onAuthChange(state)
    setImportOpen(false)
    await afterSave('Existing study plan imported')
  }

  const actions: DialogActions = {
    async saveGoal(input, goalId) {
      const goal = await planRequest<Goal>(goalId ? `goals/${goalId}` : 'goals', goalId ? 'PUT' : 'POST', input)
      await afterSave(goalId ? 'Goal updated' : 'Goal created')
      showGoal(goal)
    },
    async saveSession(goalId, input, sessionId) {
      await planRequest<Session>(sessionId ? `sessions/${sessionId}` : `goals/${goalId}/sessions`, sessionId ? 'PATCH' : 'POST', input)
      await afterSave(sessionId ? 'Session rescheduled' : 'Session added')
    },
    async checkIn(sessionId, input) {
      const selected = data?.goals.flatMap((goal) => goal.sessions.map((session) => ({ goal, session })))
        .find(({ session }) => session.id === sessionId)
      if (!selected) throw new Error('Open the session again to log progress.')
      const { goal, session } = selected
      const { startAt, durationMinutes, loggedMinutes } = session
      const payload = {
        ...input,
        requestId: crypto.randomUUID(),
        recordedAt: new Date().toISOString(),
        expected: { startAt, durationMinutes, loggedMinutes },
      }
      try {
        await planRequest(`sessions/${sessionId}/check-ins`, 'POST', payload)
      } catch (reason) {
        if (!(reason instanceof ConnectionError)) throw reason
        const taskTitle = goal.tasks.find(({ id }) => id === session.taskId)?.title ?? goal.title
        const saved = await queueCheckIn(account, { ...payload, sessionId, taskTitle }).catch((failure) => {
          if (failure instanceof DOMException) throw new Error('Browser storage is unavailable. Reconnect to save this check-in.')
          throw failure
        })
        planRevision.current++
        setData(offlinePlan(saved) ?? null)
        setQueued(saved.queue)
        setOffline(true)
        setError('')
        setNotice('Check-in saved on this device')
        if (navigator.onLine) {
          void (refreshInFlight.current ?? Promise.resolve()).catch(() => undefined).then(refresh).catch(() => undefined)
        }
        return
      }
      await afterSave('Progress saved')
    },
    async saveProfile(profile) {
      await planRequest('profile', 'PUT', profile)
      await afterSave('Profile updated')
    },
    async saveReminders(settings) {
      await planRequest('reminders', 'PUT', settings)
      await afterSave('Reminder settings saved')
    },
  }

  const now = new Date()
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const name = data?.profile.name.trim().split(/\s+/)[0] || account.username
  const goalPage = page.startsWith('goal-')
  const goal = goalPage ? data?.goals.find((item) => `goal-${item.id}` === page) : undefined
  const suggestionGoal = planningDialog?.kind === 'suggestions' ? data?.goals.find((item) => item.id === planningDialog.goalId) : undefined
  const profile = data?.profile
  const availability = data?.availability ?? []
  const activeNav = goalPage ? 'goals' : page
  const breadcrumb = navigation.find(({ id }) => id === activeNav)?.label
  const pending = queued.filter((entry) => !entry.rejected)
  const conflicted = queued.filter((entry) => entry.rejected)

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview" aria-label="Stride overview"><span className="brand-mark"><Route size={23} strokeWidth={2.5} /></span><span>stride<span className="brand-period">.</span></span></a>
        <nav className="main-nav" aria-label="Workspace">
          <p className="nav-label">Workspace</p>
          {navigation.map(({ id, label, icon: Icon }) => <a href={`#${id}`} className={`nav-link${activeNav === id ? ' active' : ''}`} aria-current={activeNav === id ? 'page' : undefined} key={id}><Icon size={19} strokeWidth={1.85} /><span>{label}</span>{activeNav === id && <span className="nav-indicator" />}</a>)}
        </nav>
        <div className="sidebar-bottom">
          <button className="nav-link reminder-navigation" type="button" onClick={editReminders} disabled={!data}><Bell size={19} strokeWidth={1.85} /><span>Reminder settings</span></button>
          <a className="sidebar-profile" href="#profile"><span className="avatar" aria-hidden="true">{initials(profile?.name || account.username)}</span><span><strong>{profile?.name || account.username}</strong><small>Student workspace</small></span><ChevronRight size={15} /></a>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{breadcrumb}</strong></div>
          <div className="topbar-actions"><span className="date-chip"><CalendarDays size={16} />{formatDate(now, { weekday: 'short', month: 'short', day: 'numeric' })}</span><button className="icon-button header-bell" type="button" aria-label="Reminder settings" onClick={editReminders} disabled={!data}><Bell size={19} />{data?.reminders.enabled && <span />}</button><button className="button button-small button-outline account-action" type="button" aria-label="Sign out" onClick={() => void signOut()} disabled={signingOut}><LogOut size={16} /><span>{signingOut ? 'Signing out…' : 'Sign out'}</span></button></div>
        </header>
        <main className="workspace-content" id="main">
          {(offline || pending.length > 0) && <div className="offline-status" role="status">
            <strong>{offline ? 'Using your saved plan' : 'Check-ins waiting to sync'}</strong>
            <span>{pending.length > 0
              ? `${pending.length} check-in${pending.length === 1 ? '' : 's'} saved on this device. Stride will sync when it can connect.`
              : 'You can check in now. Reconnect to edit or reschedule your plan.'}</span>
          </div>}
          {conflicted.length > 0 && <section className="offline-status" aria-label="Check-ins that could not sync">
            <strong>Some check-ins couldn’t sync</strong>
            <ul>{conflicted.map(({ requestId, taskTitle, recordedAt, expected, minutes, notes, rejected }) => <li key={requestId}>
              <strong>{taskTitle}</strong> · {minutes ?? expected.durationMinutes} min · {formatDate(recordedAt)}. {rejected}
              {notes && <p>{notes}</p>}
            </li>)}</ul>
          </section>}
          {error && <div className="load-error" role="alert"><span>{error}</span><button className="button button-small button-outline" type="button" onClick={() => void refresh().catch((failure: Error) => setError(failure.message))}>Try again</button></div>}
          {!data && !error && <p className="initial-loading" role="status">Loading your study plan…</p>}
          {data && <>
            <ReminderBanner goals={data.goals} settings={data.reminders} onCheckIn={checkIn} onReschedule={reschedule} />
            {page === 'overview' && <>
              <div className="page-heading"><div><h1>{name ? `${greeting}, ${name}.` : `${greeting}.`}</h1><p>Here’s what’s on your study plan.</p></div><button className="button button-primary" type="button" onClick={showNewGoal}><Plus size={19} />New goal</button></div>
              <DashboardView data={data} onGoal={showGoal} onAllGoals={() => go('goals')} onPlan={() => showDay(new Date())} onDay={showDay} onSchedule={addSession} onSuggest={(item) => showSuggestions(item.id)} onCheckIn={sessionActions.onCheckIn} onCreate={showNewGoal} />
            </>}
            {page === 'goals' && <>
              <div className="page-heading"><div><h1>My goals</h1><p>Open a goal to plan sessions and see your progress.</p></div><button className="button button-primary" type="button" onClick={showNewGoal}><Plus size={19} />New goal</button></div>
              {data.goals.length ? <div className="goal-grid all-goals">{data.goals.map((item) => <GoalCard goal={item} key={item.id} onClick={() => showGoal(item)} />)}</div> : <section className="panel empty-state"><Target size={24} /><strong>No goals yet</strong><p>Start with something you’d like to finish.</p></section>}
            </>}
            {goalPage && <>
              <a className="back-link text-button" href="#goals"><ArrowLeft size={16} />All goals</a>
              {goal ? <>
                <div className="page-heading detail-heading"><div><h1>{goal.title}</h1><p>{goal.subject ? `${goal.subject} · ` : ''}Due {formatDate(goal.deadline, { month: 'long', day: 'numeric', year: 'numeric' })}</p>{goal.description && <p className="goal-description">{goal.description}</p>}</div><div className="heading-actions"><EditButton onClick={() => setDialog({ kind: 'goal', goal })}>Edit goal</EditButton><button className="button button-primary" type="button" onClick={() => addSession(goal)}><Plus size={18} />Add session</button></div></div>
                <GoalDetail data={data} goal={goal} onSchedule={() => addSession(goal)} onSuggest={() => showSuggestions(goal.id)} {...sessionActions} />
              </> : <div className="page-heading"><h1>Goal not found</h1></div>}
            </>}
            {page === 'plan' && <>
              <div className="page-heading"><div><h1>Weekly plan</h1><p>Schedule study time and check in on your sessions.</p></div></div>
              <WeeklyPlan data={data} selected={selectedDate} onDay={setSelectedDate} onAdd={addSession} onGoal={showGoal} {...sessionActions} />
            </>}
            {page === 'profile' && <>
              <div className="page-heading"><div><h1>My profile</h1><p>Keep your subjects, interests, and availability in one place.</p></div><EditButton onClick={() => setDialog({ kind: 'profile', profile: data.profile })}>Edit profile</EditButton></div>
              <ProfilePage profile={data.profile} availability={availability} onEditAvailability={() => setPlanningDialog({ kind: 'availability' })} />
              {canImport && <section className="panel profile-panel account-import" aria-labelledby="legacy-plan-title"><div className="panel-title"><div className="panel-title-main"><KeyRound size={19} /><h2 id="legacy-plan-title">Existing study plan</h2></div><button className="button button-small button-outline" type="button" onClick={() => setImportOpen(true)}>Import plan</button></div><p className="muted">Bring the goals and check-ins from before sign-in into this account with an owner setup code.</p></section>}
            </>}
          </>}
        </main>
      </div>
      {notice && <div className="toast" role="status">{notice}</div>}
      <TrackerDialog dialog={dialog} accountId={account.id} onClose={() => setDialog(null)} actions={actions} />
      {data && planningDialog?.kind === 'availability' && <StudyAvailabilityDialog ranges={availability} onSave={saveAvailability} onClose={closeAvailability} />}
      {suggestionGoal && <StudySuggestionsDialog goal={suggestionGoal} {...suggestionLoad} onRetry={() => showSuggestions(suggestionGoal.id)} onEditAvailability={() => setPlanningDialog({ kind: 'availability', returnToGoalId: suggestionGoal.id })} onAccept={(selected) => acceptSuggestions(suggestionGoal.id, selected)} onClose={() => setPlanningDialog(null)} />}
      {importOpen && <ImportPlanDialog onImport={importPlan} onClose={() => setImportOpen(false)} />}
    </div>
  )
}

export default App
