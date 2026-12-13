import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

export function Invite() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const [name, setName] = useState<string | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void supabase.rpc('invite_info', { invite_token: token }).then(({ data }) => setName((data as string | null) ?? null))
  }, [token])

  async function accept() {
    setBusy(true)
    const { data, error } = await supabase.rpc('accept_invite', { invite_token: token })
    setBusy(false)
    if (error) return setError(error.message)
    localStorage.setItem('activeWorkspace', data as string)
    navigate('/', { replace: true })
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-[#f1f3f4] p-4">
      <div className="w-full max-w-sm rounded-xl border border-line bg-white p-6 text-center shadow-sm">
        {name === undefined ? (
          <p className="text-ink-2">Einladung wird geladen …</p>
        ) : name === null ? (
          <>
            <h1 className="mb-2 text-lg font-medium">Einladung ungültig</h1>
            <p className="mb-4 text-sm text-ink-2">Der Link ist abgelaufen oder wurde schon gelöscht.</p>
            <button onClick={() => navigate('/')} className="text-link hover:underline">
              Zur Übersicht
            </button>
          </>
        ) : (
          <>
            <p className="text-sm text-ink-2">Du wurdest eingeladen zu</p>
            <h1 className="mb-5 mt-1 text-xl font-medium">{name}</h1>
            {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
            <button
              onClick={accept}
              disabled={busy}
              className="w-full rounded-md bg-link px-4 py-2.5 font-medium text-white hover:brightness-110 disabled:opacity-60"
            >
              Beitreten
            </button>
          </>
        )}
      </div>
    </div>
  )
}
