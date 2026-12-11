import type { HistoryEntry, Progress, Session, Task } from '../src/types'

export function progressForGoal(tasks: Task[], sessions: Session[], history: HistoryEntry[], deadlineEnd: number, now: number): {
  progress: Progress
  gaps: Map<number, number>
}