import { useState } from 'react'
import { Icon } from '../components/icons'
import { configured, supabase } from '../lib/supabase'

export function Login() {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    const res =
      mode === 'login'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password, options: { data: { display_name: name } } })
    setBusy(false)
    if (res.error) setMessage(res.error.message)
    else if (mode === 'signup' && !res.data.session) setMessage('Fast geschafft: Bitte bestätige deine E-Mail-Adresse.')
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-[#f1f3f4] p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-line bg-white p-6 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-accent text-white">
            <Icon name="bulb" />
          </span>
          <div>
            <h1 className="text-xl font-medium">Einkauf</h1>
            <p className="text-sm text-ink-2">{mode === 'login' ? 'Anmelden' : 'Konto erstellen'}</p>
          </div>
        </div>

        {!configured && (
          <p className="mb-4 rounded-md bg-accent-soft p-3 text-sm">
            Supabase ist noch nicht eingerichtet: Lege eine <code>.env.local</code> mit <code>VITE_SUPABASE_URL</code> und{' '}
            <code>VITE_SUPABASE_ANON_KEY</code> an (siehe README).
          </p>
        )}

        {mode === 'signup' && (
          <Field label="Name" value={name} onChange={setName} autoComplete="name" required />
        )}
        <Field label="E-Mail" type="email" value={email} onChange={setEmail} autoComplete="email" required />
        <Field
          label="Passwort"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          minLength={6}
        />

        {message && <p className="mb-3 text-sm text-ink-2">{message}</p>}

        <button
          disabled={busy}
          className="mt-2 w-full rounded-md bg-link px-4 py-2.5 font-medium text-white hover:brightness-110 disabled:opacity-60"
        >
          {mode === 'login' ? 'Anmelden' : 'Registrieren'}
        </button>
        <button
          type="button"
          onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
          className="mt-3 w-full text-sm text-link hover:underline"
        >
          {mode === 'login' ? 'Noch kein Konto? Registrieren' : 'Schon ein Konto? Anmelden'}
        </button>
      </form>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  ...rest
}: { label: string; value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-sm text-ink-2">{label}</span>
      <input
        {...rest}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-line px-3 py-2 focus:border-link"
      />
    </label>
  )
}
