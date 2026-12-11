import { useEffect, useState } from 'react'
import { RequestError, request } from './client'

interface DeviceSettings {
  publicKey: string
  endpoint: string | null
}

function applicationServerKey(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), (char) => char.charCodeAt(0))
}

export function DeviceReminders({ accountId, scheduledEnabled }: { accountId: number; scheduledEnabled: boolean }) {
  const supported = window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null)
  const [settings, setSettings] = useState<DeviceSettings | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [loading, setLoading] = useState(supported)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!supported) return
    let expired = false
    const controller = new AbortController()

    async function load() {
      try {
        let active = await navigator.serviceWorker.getRegistration()
        if (active && !active.active) {
          const giveUp = new Promise<undefined>((resolve) => window.setTimeout(resolve, 5_000))
          active = await Promise.race([navigator.serviceWorker.ready, giveUp])
        }
        if (!active?.active) throw new Error('Open the built Stride preview and reload to enable device reminders.')
        const [config, subscription] = await Promise.all([
          request<DeviceSettings>('device-reminders', 'GET', undefined, controller.signal, accountId),
          active.pushManager.getSubscription(),
        ])
        if (expired) return
        setRegistration(active)
        setSettings(config)
        setEnabled(Boolean(config.endpoint && config.endpoint === subscription?.endpoint && Notification.permission === 'granted'))
      } catch (reason) {
        if (!expired) setError(reason instanceof Error ? reason.message : 'Could not load device reminders.')
      } finally {
        if (!expired) setLoading(false)
      }
    }

    void load()
    return () => { expired = true; controller.abort() }
  }, [accountId, supported, retry])

  async function update(action: 'enable' | 'disable' | 'test') {
    if (!registration || !settings || busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (action === 'enable') {
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') throw new Error(permission === 'denied'
          ? 'Allow notifications for Stride in your browser settings, then try again.'
          : 'Notification permission was dismissed.')
        const key = applicationServerKey(settings.publicKey)
        let subscription = await registration.pushManager.getSubscription()
        if (subscription) {
          const previous = new Uint8Array(subscription.options.applicationServerKey ?? new ArrayBuffer(0))
          if (previous.length !== key.length || previous.some((byte, index) => byte !== key[index])) {
            await subscription.unsubscribe()
            subscription = null
          }
        }
        subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
        await request('device-reminders', 'PUT', subscription.toJSON(), undefined, accountId)
        setSettings({ ...settings, endpoint: subscription.endpoint })
        setEnabled(true)
        setMessage('Device notifications enabled.')
      } else if (action === 'disable') {
        await request('device-reminders', 'DELETE', undefined, undefined, accountId)
        setSettings({ ...settings, endpoint: null })
        setEnabled(false)
        const subscription = await registration.pushManager.getSubscription()
        await subscription?.unsubscribe().catch(() => undefined)
        setMessage('Device notifications disabled.')
      } else {
        await request('device-reminders/test', 'POST', undefined, undefined, accountId)
        setMessage('Test sent. Check your device notifications.')
      }
    } catch (reason) {
      if (reason instanceof RequestError && reason.status === 410) {
        setEnabled(false)
        setSettings({ ...settings, endpoint: null })
        try {
          const subscription = await registration.pushManager.getSubscription()
          await subscription?.unsubscribe()
        } catch {}
      }
      setError(reason instanceof Error ? reason.message : 'Could not update device reminders.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="tracker-device-reminders" aria-label="Device notifications">
    <strong>Device notifications</strong>
    <p className="tracker-field-hint">Get a Stride reminder when a study session starts, even when the tab is closed. Your device and the Stride server need internet access.</p>
    {!supported && <p className="tracker-field-hint">This browser can use Add to calendar for alerts while Stride is closed.</p>}
    {loading && <p className="tracker-field-hint" role="status">Checking device notifications…</p>}
    {settings && <>
      {enabled && !scheduledEnabled && <p className="tracker-field-hint">Turn on and save reminders above to receive scheduled alerts.</p>}
      <div className="tracker-device-actions">
        <button type="button" className="tracker-dialog-secondary" disabled={busy} onClick={() => void update(enabled ? 'disable' : 'enable')}>
          {enabled ? 'Disable on this device' : 'Enable on this device'}
        </button>
        {enabled && <button type="button" className="tracker-dialog-secondary" disabled={busy} onClick={() => void update('test')}>Send test notification</button>}
        {settings.endpoint && !enabled && <button type="button" className="tracker-dialog-secondary" disabled={busy} onClick={() => void update('disable')}>Remove device subscription</button>}
      </div>
    </>}
    {error && <p className="tracker-field-hint" role="alert">{error}</p>}
    {error && !settings && <button type="button" className="tracker-dialog-secondary" onClick={() => {
      setError('')
      setLoading(true)
      setRetry((count) => count + 1)
    }}>Retry device setup</button>}
    {message && <p className="tracker-field-hint" role="status">{message}</p>}
  </section>
}
