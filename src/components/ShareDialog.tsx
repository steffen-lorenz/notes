import { useEffect, useState } from 'react'
import { createInviteLink, fetchMembers, leaveWorkspace, renameWorkspace } from '../lib/session'
import type { Member, Workspace } from '../lib/types'
import { IconButton } from './icons'

export function ShareDialog({
  workspace,
  userId,
  onClose,
  onChanged,
}: {
  workspace: Workspace
  userId: string
  onClose: () => void
  onChanged: () => void
}) {
  const [members, setMembers] = useState<Member[] | null>(null)
  const [link, setLink] = useState<string | null>(null)
  const [name, setName] = useState(workspace.name)
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    fetchMembers(workspace.id).then(setMembers, (e: Error) => setStatus(e.message))
  }, [workspace.id])

  async function invite() {
    try {
      const url = await createInviteLink(workspace.id)
      setLink(url)
      if (navigator.share) {
        await navigator.share({ title: `Einladung: ${workspace.name}`, url }).catch(() => {})
      } else {
        await navigator.clipboard.writeText(url)
        setStatus('Link kopiert, 7 Tage gültig.')
      }
    } catch (e) {
      setStatus((e as Error).message)
    }
  }

  async function saveName() {
    if (name.trim() && name !== workspace.name) {
      await renameWorkspace(workspace.id, name.trim())
      onChanged()
    }
  }

  async function leave() {
    if (!confirm(`„${workspace.name}“ wirklich verlassen?`)) return
    await leaveWorkspace(workspace.id, userId)
    onChanged()
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-medium">Workspace teilen</h2>
          <IconButton name="close" label="Schließen" onClick={onClose} />
        </div>

        <label className="mb-4 block">
          <span className="mb-1 block text-sm text-ink-2">Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            className="w-full rounded-md border border-line px-3 py-2 focus:border-link"
          />
        </label>

        <div className="mb-1 text-sm text-ink-2">Mitglieder</div>
        <ul className="mb-4 divide-y divide-line rounded-md border border-line">
          {members?.map((m) => (
            <li key={m.user_id} className="flex items-center gap-3 px-3 py-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-link text-sm font-medium text-white">
                {m.display_name.slice(0, 1).toUpperCase()}
              </span>
              <span className="flex-1">
                {m.display_name}
                {m.user_id === userId && <span className="text-ink-3"> (du)</span>}
              </span>
              <span className="text-xs text-ink-3">{m.role === 'owner' ? 'Inhaber' : 'Mitglied'}</span>
            </li>
          )) ?? <li className="px-3 py-2 text-ink-3">Lädt …</li>}
        </ul>

        <button onClick={invite} className="w-full rounded-md bg-link px-4 py-2.5 font-medium text-white hover:brightness-110">
          Einladungslink erstellen
        </button>
        {link && <input readOnly value={link} onFocus={(e) => e.target.select()} className="mt-2 w-full rounded-md bg-[#f1f3f4] px-3 py-2 text-sm" />}
        {status && <p className="mt-2 text-sm text-ink-2">{status}</p>}

        <button onClick={leave} className="mt-5 text-sm text-red-700 hover:underline">
          Workspace verlassen
        </button>
      </div>
    </div>
  )
}
