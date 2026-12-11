import { endOfDeadline } from '../server/calendar.mjs'
import { progressForGoal } from '../server/progress.mjs'
import type { Account, AuthState, Dashboard, HistoryEntry } from './types'

export interface CheckInInput {
  status: 'done' | 'partial'
  minutes?: number
  notes: string
}

export interface QueuedCheckIn extends CheckInInput {
  requestId: string
  sessionId: number
  taskTitle: string
  recordedAt: string
  expected: { startAt: string; durationMinutes: number; loggedMinutes: number }
  rejected?: string
}

interface SavedPlan {
  account: Account
  dashboard?: Dashboard
  queue: QueuedCheckIn[]
}

interface SavedSession {
  user: Account
  expiresAt: number
}

type Store = IDBObjectStore
let opening: Promise<IDBDatabase> | undefined

function database(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('stride-offline', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('plans')
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => { db.close(); opening = undefined }
        resolve(db)
      }
      request.onerror = () => reject(request.error)
    }).catch((failure) => { opening = undefined; throw failure })
  }
  return opening
}

function read<T>(store: Store, key: number | string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const request = store.get(key)
    request.onsuccess = () => resolve(request.result as T | undefined)
    request.onerror = () => reject(request.error)
  })
}

async function useStore<T>(mode: IDBTransactionMode, operation: (store: Store) => Promise<T>): Promise<T> {
  const tx = (await database()).transaction('plans', mode)
  const finished = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('Browser storage did not save the change.'))
  })
  const [result] = await Promise.all([operation(tx.objectStore('plans')), finished])
  return result
}

function sameAccount(left: Account | undefined, right: Account) {
  return left?.id === right.id && left.username === right.username
}

export async function rememberSignIn(auth: AuthState) {
  await useStore('readwrite', async (store) => {
    const { user, sessionExpiresAt } = auth
    if (!user || !sessionExpiresAt) {
      store.delete('active')
      return
    }
    const previous = await read<SavedPlan>(store, user.id)
    if (previous && !sameAccount(previous.account, user)) store.delete(user.id)
    store.put({ user, expiresAt: Date.parse(sessionExpiresAt) } satisfies SavedSession, 'active')
  })
}

export async function forgetSignIn(account: Account) {
  await useStore('readwrite', async (store) => {
    const active = await read<SavedSession>(store, 'active')
    if (sameAccount(active?.user, account)) store.delete('active')
    const plan = await read<SavedPlan>(store, account.id)
    if (sameAccount(plan?.account, account)) store.delete(account.id)
  })
}

export async function readSavedSignIn(): Promise<AuthState | null> {
  return useStore('readonly', async (store) => {
    const active = await read<SavedSession>(store, 'active')
    if (!active || !(active.expiresAt > Date.now())) return null
    const plan = await read<SavedPlan>(store, active.user.id)
    if (!plan?.dashboard || !sameAccount(plan.account, active.user)) return null
    return { user: active.user, canImport: false }
  })
}

export async function readSavedPlan(account: Account) {
  return useStore('readonly', async (store) => {
    const active = await read<SavedSession>(store, 'active')
    if (!active || !(active.expiresAt > Date.now()) || !sameAccount(active.user, account)) return undefined
    const plan = await read<SavedPlan>(store, account.id)
    return sameAccount(plan?.account, account) ? plan : undefined
  })
}

async function activePlan(store: Store, account: Account) {
  const active = await read<SavedSession>(store, 'active')
  if (!active || !sameAccount(active.user, account) || !(active.expiresAt > Date.now())) {
    throw new Error('Reconnect and sign in again to save progress.')
  }
  const previous = await read<SavedPlan>(store, account.id)
  return previous && sameAccount(previous.account, account) ? previous : { account, queue: [] }
}

export async function savePlan(account: Account, dashboard: Dashboard, synced: Set<string>, rejected: Map<string, string>) {
  return useStore('readwrite', async (store) => {
    const plan = await activePlan(store, account)
    const queue = plan.queue.filter(({ requestId }) => !synced.has(requestId)).map((entry) => {
      const reason = rejected.get(entry.requestId)
      return reason ? { ...entry, rejected: reason } : entry
    })
    const updated = { account, dashboard, queue }
    store.put(updated, account.id)
    return updated
  })
}

export async function queueCheckIn(account: Account, entry: QueuedCheckIn) {
  return useStore('readwrite', async (store) => {
    const plan = await activePlan(store, account)
    if (!plan.dashboard) throw new Error('Open your study plan online before saving check-ins offline.')
    if (plan.queue.some((item) => item.sessionId === entry.sessionId && !item.rejected)) {
      throw new Error('This session already has a check-in waiting to sync.')
    }
    const updated = { ...plan, queue: [...plan.queue, entry] }
    store.put(updated, account.id)
    return updated
  })
}

export function offlinePlan(plan: SavedPlan, now = Date.now()): Dashboard | undefined {
  if (!plan.dashboard) return undefined
  const { history, goals } = plan.dashboard
  const formatter = new Intl.DateTimeFormat('en-CA', {
    calendar: 'iso8601', numberingSystem: 'latn', era: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit',
  })
  const pending = new Map(plan.queue.filter((entry) => !entry.rejected).map((entry) => [entry.sessionId, entry]))
  const added: HistoryEntry[] = []
  const historyByGoal = new Map<number, HistoryEntry[]>()
  for (const entry of history) {
    const entries = historyByGoal.get(entry.goalId) ?? []
    entries.push(entry)
    historyByGoal.set(entry.goalId, entries)
  }
  const updatedGoals = goals.map((goal) => {
    const goalHistory = historyByGoal.get(goal.id) ?? []
    const sessions = goal.sessions.map((session) => {
      const local = pending.get(session.id)
      if (!local || session.status !== 'scheduled' ||
        local.expected.startAt !== session.startAt || local.expected.durationMinutes !== session.durationMinutes ||
        local.expected.loggedMinutes !== session.loggedMinutes) return session
      const minutes = local.minutes ?? session.durationMinutes
      const entry = {
        id: -1 - added.length, goalId: goal.id, sessionId: session.id,
        taskId: session.taskId, minutes, status: local.status,
        notes: local.notes, createdAt: local.recordedAt,
      }
      added.push(entry)
      goalHistory.push(entry)
      return { ...session, status: local.status, loggedMinutes: session.loggedMinutes + minutes, notes: local.notes }
    })
    const deadline = endOfDeadline(goal.deadline, formatter)
    const { progress } = progressForGoal(goal.tasks, sessions, goalHistory, deadline, now)
    return { ...goal, sessions, progress }
  })
  return {
    ...plan.dashboard,
    goals: updatedGoals,
    history: [...added, ...history].sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
  }
}