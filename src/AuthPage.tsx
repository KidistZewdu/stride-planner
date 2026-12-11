import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, KeyRound, Route, X } from 'lucide-react'
import type { Credentials } from './types'
import { NotebookArt } from './NotebookArt'
import './auth.css'

type AuthMode = 'signin' | 'signup'

export function AuthPage({ canImport, onAuthenticate }: { canImport: boolean; onAuthenticate: (mode: AuthMode, credentials: Credentials) => Promise<void> }) {
  const [mode, setMode] = useState<AuthMode>('signin')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const usernameField = useRef<HTMLInputElement>(null)
  const creating = mode === 'signup'

  function switchMode() {
    setError('')
    setMode(creating ? 'signin' : 'signup')
    usernameField.current?.focus()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const credentials = {
      username: String(fields.get('username')),
      password: String(fields.get('password')),
      ownerCode: String(fields.get('ownerCode') ?? '').trim() || undefined,
    }
    setBusy(true)
    setError('')
    try {
      await onAuthenticate(mode, credentials)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not sign in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-shell">
      <div className="auth-main">
        <div className="auth-brand" aria-label="Stride"><span className="brand-mark"><Route size={23} strokeWidth={2.5} /></span><span>stride<span className="brand-period">.</span></span></div>
        <section className="auth-content" aria-labelledby="auth-title">
          <h1 id="auth-title">{creating ? 'Create your account' : 'Sign in to Stride'}</h1>
          <p>{creating ? 'Use a username and password for your own study workspace.' : 'Open your study plan and calendar downloads.'}</p>
          <form className="auth-form" onSubmit={submit} aria-busy={busy}>
            <fieldset disabled={busy}>
              <label className="tracker-field">Username<input ref={usernameField} name="username" autoComplete="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,31}" autoCapitalize="none" spellCheck={false} /></label>
              {creating && <p className="tracker-field-hint">Use 3–32 letters, numbers, dots, hyphens, or underscores. Start with a letter or number.</p>}
              <label className="tracker-field" key={mode}>Password<input type="password" name="password" autoComplete={creating ? 'new-password' : 'current-password'} required minLength={creating ? 8 : undefined} maxLength={128} /></label>
              {creating && <p className="tracker-field-hint">Use at least 8 characters.</p>}
              {creating && canImport && <details className="auth-legacy"><summary><KeyRound size={16} /> Keep an existing study plan</summary><SetupCodeField /></details>}
              {error && <p className="tracker-dialog-error" role="alert">{error}</p>}
              <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : creating ? 'Create account' : 'Sign in'}<ArrowRight size={17} /></button>
            </fieldset>
          </form>
          <p className="auth-switch">{creating ? 'Already have an account?' : 'New to sign-in?'} <button type="button" className="text-button" onClick={switchMode} disabled={busy}>{creating ? 'Sign in' : 'Create account'}</button></p>
        </section>
      </div>
      <aside className="auth-art" aria-hidden="true"><div className="auth-orbit" /><div className="auth-orbit auth-orbit-middle" /><div className="auth-orbit auth-orbit-outer" /><NotebookArt /></aside>
    </main>
  )
}

function SetupCodeField({ required = false }: { required?: boolean }) {
  return <div className="owner-code-field">
    <label className="tracker-field">Owner setup code<input name="ownerCode" type="password" autoComplete="off" placeholder="Paste your setup code" maxLength={48} required={required} /></label>
    <p className="tracker-field-hint">Get your one-time code by running <code>npm.cmd run owner-code</code> in your Stride project folder.</p>
  </div>
}

export function ImportPlanDialog({ onImport, onClose }: { onImport: (ownerCode: string) => Promise<void>; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    const trigger = document.activeElement
    dialog?.showModal()
    return () => {
      dialog?.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const ownerCode = String(new FormData(event.currentTarget).get('ownerCode')).trim()
    setBusy(true)
    setError('')
    try {
      await onImport(ownerCode)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not import your plan. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialogRef} className="tracker-dialog" aria-labelledby="import-plan-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="tracker-dialog-inner">
      <header className="tracker-dialog-header"><div className="tracker-dialog-emblem"><KeyRound size={22} /></div><button type="button" className="tracker-icon-button tracker-dialog-close" onClick={onClose} aria-label="Close dialog" disabled={busy}><X size={20} /></button><h2 id="import-plan-title">Import existing study plan</h2><p>Add your earlier goals, sessions, and check-ins to this account. Your saved profile and preferences take priority.</p></header>
      <form onSubmit={submit} aria-busy={busy}>
        <fieldset className="tracker-dialog-fields" disabled={busy}><SetupCodeField required /></fieldset>
        {error && <p className="tracker-dialog-error" role="alert">{error}</p>}
        <footer className="tracker-dialog-actions"><button type="button" className="tracker-dialog-secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="tracker-dialog-primary" disabled={busy}>{busy ? 'Importing…' : 'Import plan'}</button></footer>
      </form>
    </div>
  </dialog>
}
