export interface Profile {
  name: string
  subjects: string[]
  interests: string[]
  studyHours: string
  commitments: string
}

export interface ReminderSettings {
  enabled: boolean
  start: string
  end: string
}

export interface Account {
  id: number
  username: string
}

export interface AuthState {
  user: Account | null
  canImport: boolean
  sessionExpiresAt?: string
}

export interface Credentials {
  username: string
  password: string
  ownerCode?: string
}

export interface AvailabilityRange {
  day: number
  start: string
  end: string
}

export interface SuggestionBlock {
  taskId: number
  taskTitle?: string
  startAt: string
  durationMinutes: number
}

export interface StudySuggestions {
  gapMinutes: number
  coveredMinutes: number
  unplannedMinutes: number
  blocks: SuggestionBlock[]
  reason?: 'no-gap' | 'deadline-passed' | 'no-availability' | 'no-free-time' | 'preview-limit'
}

export interface Task {
  id: number
  title: string
  estimatedMinutes: number
}

export interface Session {
  id: number
  taskId: number
  startAt: string
  durationMinutes: number
  status: 'scheduled' | 'done' | 'partial'
  loggedMinutes: number
  notes: string
}

export interface Progress {
  estimatedMinutes: number
  loggedMinutes: number
  remainingMinutes: number
  scheduledMinutes: number
  gapMinutes: number
}

export interface Goal {
  id: number
  title: string
  subject: string
  deadline: string
  description: string
  tasks: Task[]
  sessions: Session[]
  progress: Progress
}

export interface HistoryEntry {
  id: number
  goalId: number
  sessionId: number
  taskId: number
  minutes: number
  status: 'done' | 'partial'
  notes: string
  createdAt: string
  taskTitle?: string
  goalTitle?: string
}

export interface Dashboard {
  profile: Profile
  reminders: ReminderSettings
  availability: AvailabilityRange[]
  goals: Goal[]
  history: HistoryEntry[]
}

export interface GoalInput {
  title: string
  subject: string
  deadline: string
  description: string
  tasks: Array<Omit<Task, 'id'> & { id?: number }>
}
