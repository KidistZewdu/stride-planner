import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { CalendarClock, CalendarDays, Clock3, LoaderCircle, Plus, X } from 'lucide-react'
import { formatDate, formatTime } from './planner'
import type { AvailabilityRange, Goal, StudySuggestions, SuggestionBlock } from './types'
import './dialogs.css'
import './study-planning.css'

type StudyDialogProps = {
  title: string
  description: string
  icon: ReactNode
  busy: boolean
  onClose: () => void
  children: ReactNode
}

function StudyDialog({ title, description, icon, busy, onClose, children }: StudyDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const descriptionId = useId()

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    const trigger = document.activeElement
    if (!dialog) return

    dialog.showModal()
    titleRef.current?.focus()
    return () => {
      dialog.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  function close() {
    if (!busy) onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      className="tracker-dialog study-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}
    >
      <div className="tracker-dialog-inner">
        <header className="tracker-dialog-header">
          <div className="tracker-dialog-emblem" aria-hidden="true">{icon}</div>
          <button type="button" className="tracker-icon-button tracker-dialog-close" onClick={close} aria-label="Close dialog" disabled={busy}>
            <X size={20} aria-hidden="true" />
          </button>
          <h2 ref={titleRef} id={titleId} tabIndex={-1}>{title}</h2>
          <p id={descriptionId}>{description}</p>
        </header>
        {children}
      </div>
    </dialog>
  )
}

const weekdays = [
  { value: 1, name: 'Monday' },
  { value: 2, name: 'Tuesday' },
  { value: 3, name: 'Wednesday' },
  { value: 4, name: 'Thursday' },
  { value: 5, name: 'Friday' },
  { value: 6, name: 'Saturday' },
  { value: 0, name: 'Sunday' },
]

type AvailabilityDraft = AvailabilityRange & { id: number }

type StudyAvailabilityProps = {
  ranges: AvailabilityRange[]
  onSave: (ranges: AvailabilityRange[]) => Promise<void>
  onClose: () => void
}

export function StudyAvailabilityDialog({ ranges, onSave, onClose }: StudyAvailabilityProps) {
  const [drafts, setDrafts] = useState<AvailabilityDraft[]>(() => ranges.map((range, id) => ({ ...range, id })))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nextId = useRef(ranges.length)
  const rangeEditor = useRef<HTMLDivElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const focusAfterChange = useRef<number | 'add' | null>(null)

  useLayoutEffect(() => {
    const target = focusAfterChange.current
    if (target === 'add') addButton.current?.focus()
    if (typeof target === 'number') rangeEditor.current?.querySelector<HTMLSelectElement>(`[data-range-id="${target}"]`)?.focus()
    focusAfterChange.current = null
  }, [drafts])

  function updateRange(id: number, update: Partial<AvailabilityRange>) {
    setDrafts((current) => current.map((item) => item.id === id ? { ...item, ...update } : item))
    setError('')
  }

  function addRange() {
    const id = nextId.current++
    const firstFreeDay = weekdays.find(({ value }) => drafts.every((range) => range.day !== value))
    const day = firstFreeDay?.value ?? drafts.at(-1)?.day ?? 1
    focusAfterChange.current = id
    setDrafts((current) => [...current, { id, day, start: '16:00', end: '18:00' }])
    setError('')
  }

  function removeRange(index: number) {
    focusAfterChange.current = drafts[index + 1]?.id ?? drafts[index - 1]?.id ?? 'add'
    setDrafts((current) => current.filter((_, position) => position !== index))
    setError('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    const ranges = drafts.map(({ day, start, end }) => ({ day, start, end }))
    const problem = availabilityError(ranges)
    if (problem) {
      setError(problem)
      return
    }

    setBusy(true)
    setError('')
    try {
      await onSave(ranges)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your availability. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <StudyDialog
      icon={<CalendarDays size={22} />}
      title="Study availability"
      description="Add the times you’re usually free to study each week. Times use your device’s clock."
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={save} aria-busy={busy}>
        <fieldset className="tracker-dialog-fields" disabled={busy}>
          <div ref={rangeEditor} className="study-ranges">
            {drafts.length === 0 && <p className="study-empty">No availability set. Add a time range to get study suggestions.</p>}
            {drafts.map((range, index) => (
              <fieldset className="study-range" key={range.id}>
                <legend className="study-screen-reader-only">Time range {index + 1}</legend>
                <label className="tracker-field">
                  Day
                  <select value={range.day} data-range-id={range.id} onChange={(event) => updateRange(range.id, { day: Number(event.target.value) })}>
                    {weekdays.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
                  </select>
                </label>
                <label className="tracker-field">
                  Start time
                  <input type="time" value={range.start} required onChange={(event) => updateRange(range.id, { start: event.target.value })} />
                </label>
                <label className="tracker-field">
                  End time
                  <input type="time" value={range.end} required onChange={(event) => updateRange(range.id, { end: event.target.value })} />
                </label>
                <button type="button" className="tracker-icon-button study-remove-range" aria-label="Remove time range" onClick={() => removeRange(index)}>
                  <X size={18} aria-hidden="true" />
                </button>
              </fieldset>
            ))}
          </div>
          <button ref={addButton} type="button" className="tracker-dialog-small study-add-range" onClick={addRange} disabled={drafts.length >= 70}>
            <Plus size={16} aria-hidden="true" /> Add time range
          </button>
        </fieldset>
        {error && <p className="tracker-dialog-error" role="alert">{error}</p>}
        <footer className="tracker-dialog-actions">
          <button type="button" className="tracker-dialog-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="tracker-dialog-primary" disabled={busy}>{busy ? 'Saving…' : 'Save availability'}</button>
        </footer>
      </form>
    </StudyDialog>
  )
}

function availabilityError(ranges: AvailabilityRange[]) {
  const sorted = [...ranges].sort((left, right) => left.day - right.day || left.start.localeCompare(right.start))
  for (const [index, range] of sorted.entries()) {
    const day = weekdays.find(({ value }) => value === range.day)?.name ?? 'this day'
    if (range.end <= range.start) return `The end time on ${day} must be later than the start time.`
    const previous = sorted[index - 1]
    if (previous?.day === range.day && previous.end > range.start) {
      return `The time ranges on ${day} overlap. Adjust their start or end times.`
    }
  }
  return ''
}

type StudySuggestionsProps = {
  goal: Goal
  suggestion?: StudySuggestions | null
  loading: boolean
  error?: string
  onRetry: () => void
  onEditAvailability: () => void
  onAccept: (selected: SuggestionBlock[]) => Promise<void>
  onClose: () => void
}

export function StudySuggestionsDialog({
  goal, suggestion, loading, error, onRetry, onEditAvailability, onAccept, onClose,
}: StudySuggestionsProps) {
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')

  async function accept(blocks: SuggestionBlock[]) {
    if (!blocks.length || saving) return

    setSaving(true)
    setSaveError('')
    try {
      await onAccept(blocks)
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : 'Could not add the selected sessions. Try again.')
    } finally {
      setSaving(false)
    }
  }

  function retry() {
    setSaveError('')
    onRetry()
  }

  return (
    <StudyDialog
      icon={<CalendarClock size={22} />}
      title="Suggested study times"
      description={goal.title}
      busy={saving}
      onClose={onClose}
    >
      {loading ? (
        <p className="study-loading study-empty" role="status"><LoaderCircle size={18} aria-hidden="true" /> Finding study times…</p>
      ) : error || !suggestion ? (
        <>
          <p className="tracker-dialog-error" role="alert">{error || 'Could not find study times. Try again.'}</p>
          <footer className="tracker-dialog-actions study-review-actions">
            <button type="button" className="tracker-dialog-secondary" onClick={onEditAvailability}>Edit availability</button>
            <button type="button" className="tracker-dialog-primary" onClick={retry}>Try again</button>
          </footer>
        </>
      ) : (
        <SuggestionReview
          key={suggestion.blocks.map(blockKey).join('|')}
          goal={goal}
          suggestion={suggestion}
          saving={saving}
          error={saveError}
          onAccept={accept}
          onRetry={retry}
          onEditAvailability={onEditAvailability}
          onClose={onClose}
        />
      )}
    </StudyDialog>
  )
}

type SuggestionReviewProps = {
  goal: Goal
  suggestion: StudySuggestions
  saving: boolean
  error: string
  onAccept: (blocks: SuggestionBlock[]) => void
  onRetry: () => void
  onEditAvailability: () => void
  onClose: () => void
}

function SuggestionReview({
  goal, suggestion, saving, error, onAccept, onRetry, onEditAvailability, onClose,
}: SuggestionReviewProps) {
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  const selected = suggestion.blocks.filter((block) => !excluded.has(blockKey(block)))
  const selectedMinutes = selected.reduce((minutes, block) => minutes + block.durationMinutes, 0)
  const unplannedMinutes = Math.max(suggestion.unplannedMinutes, suggestion.gapMinutes - selectedMinutes)

  function toggle(block: SuggestionBlock) {
    const key = blockKey(block)
    setExcluded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onAccept(selected)
  }

  return (
    <form onSubmit={submit} aria-busy={saving}>
      <dl className="study-suggestion-summary">
        <div><dt>Time needed</dt><dd>{suggestion.gapMinutes} min</dd></div>
        <div><dt>Found time</dt><dd>{suggestion.coveredMinutes} min</dd></div>
        <div className={unplannedMinutes > 0 ? 'study-unplanned' : undefined}><dt>Still to plan</dt><dd>{unplannedMinutes} min</dd></div>
      </dl>
      {suggestion.blocks.length > 0 ? (
        <fieldset className="study-suggestion-list" disabled={saving}>
          <legend>Choose sessions to add</legend>
          <p className="study-selection-count" role="status">{selected.length} of {suggestion.blocks.length} selected · {selectedMinutes} min selected</p>
          <div className="study-suggestion-rows">
            {suggestion.blocks.map((block) => (
              <SuggestedSession key={blockKey(block)} goal={goal} block={block} checked={!excluded.has(blockKey(block))} onToggle={() => toggle(block)} />
            ))}
          </div>
          {suggestion.reason === 'preview-limit' && <p className="study-preview-limit">Add these sessions, then check for more study times if you still have time to plan.</p>}
        </fieldset>
      ) : (
        <p className="study-empty">{emptySuggestionMessage(suggestion)}</p>
      )}
      {error && (
        <div className="study-save-error">
          <p className="tracker-dialog-error" role="alert">{error}</p>
          <button type="button" className="tracker-dialog-small" onClick={onRetry}>Try again</button>
        </div>
      )}
      <footer className="tracker-dialog-actions study-review-actions">
        <button type="button" className="tracker-dialog-secondary" onClick={onEditAvailability} disabled={saving}>Edit availability</button>
        {suggestion.blocks.length > 0 ? (
          <button type="submit" className="tracker-dialog-primary" disabled={saving || !selected.length}>{saving ? 'Adding…' : 'Add selected sessions'}</button>
        ) : (
          <button type="button" className="tracker-dialog-primary" onClick={onClose}>Done</button>
        )}
      </footer>
    </form>
  )
}

function emptySuggestionMessage(suggestion: StudySuggestions) {
  if (!suggestion.gapMinutes) return 'Your scheduled sessions cover the work left for this goal.'
  if (suggestion.reason === 'no-availability') return 'Add at least one time range to get study suggestions.'
  if (suggestion.reason === 'deadline-passed') return 'The deadline has passed. Update the goal deadline to plan more study time.'
  return 'No study time fits before the deadline. You can edit your availability to look for more options.'
}

function SuggestedSession({
  goal, block, checked, onToggle,
}: { goal: Goal; block: SuggestionBlock; checked: boolean; onToggle: () => void }) {
  const start = block.startAt
  const end = new Date(Date.parse(start) + block.durationMinutes * 60_000).toISOString()
  const title = goal.tasks.find((task) => task.id === block.taskId)?.title ?? block.taskTitle ?? goal.title
  return (
    <label className="study-suggestion-option">
      <input type="checkbox" checked={checked} onChange={onToggle} />
      <span className="study-suggestion-copy">
        <strong>{title}</strong>
        <small>{formatDate(start, { weekday: 'short', month: 'short', day: 'numeric' })} · {formatTime(start)}–{formatTime(end)}</small>
      </span>
      <span className="study-time-chip"><Clock3 size={14} aria-hidden="true" /> {block.durationMinutes} min</span>
    </label>
  )
}

function blockKey(block: SuggestionBlock) {
  return `${block.taskId}:${block.startAt}:${block.durationMinutes}`
}
