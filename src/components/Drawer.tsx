import { useState } from 'react'
import { disablePush, enablePush, testPush, usePushState, type PushDevice } from '../lib/push'
import type { Workspace } from '../lib/types'
import { Icon, type IconName } from './icons'

export type View = 'notes' | 'archive'

export function Drawer({
  open,
  onClose,
  workspaces,
  activeId,
  onSelect,
  onCreate,
  view,
  onView,
  onShare,
  onCategories,
  onSignOut,
}: {
  open: boolean
  onClose: () => void
  workspaces: Workspace[]
  activeId: string | null
  onSelect: (id: string) => void
  onCreate: (name: string) => void
  view: View
  onView: (v: View) => void
  onShare: () => void
  onCategories: () => void
  onSignOut: () => void
}) {
  const [newName, setNewName] = useState<string | null>(null)
  const push = usePushState()
  const [pushBusy, setPushBusy] = useState(false)

  const [test, setTest] = useState<{ busy?: boolean; lines?: string[]; error?: string } | null>(null)

  async function runTest() {
    if (!activeId) return
    setTest({ busy: true })
    try {
      let r = await testPush(activeId)
      let repaired = false
      // Gerät hat ein Abo, das auf dem Server fehlt → neu eintragen und nochmal testen
      if (r.thisSubscribed && !r.thisRegistered) {
        await enablePush()
        r = await testPush(activeId)
        repaired = true
      }
      const line = (d: PushDevice) =>
        `${d.ok ? '✅' : '❌'} ${d.name}${d.thisDevice ? ' (dieses Gerät)' : ''}${d.ok ? '' : `: ${d.status ?? ''} ${d.error ?? ''}`}`
      const lines = r.devices.length ? r.devices.map(line) : ['Keine Geräte angemeldet.']
      if (repaired) lines.unshift('Dieses Gerät war nicht mehr angemeldet und wurde neu eingetragen.')
      else if (!r.thisSubscribed) lines.unshift('Dieses Gerät ist nicht angemeldet: Benachrichtigungen einschalten.')
      setTest({ lines })
    } catch (e) {
      setTest({ error: (e as Error).message })
    }
  }

  async function togglePush() {
    setPushBusy(true)
    try {
      if (push === 'on') await disablePush()
      else await enablePush()
    } catch (e) {
      alert((e as Error).message)
    } finally {
      setPushBusy(false)
    }
  }

  return (
    <>
      <div
        className={`fixed inset-0 z-30 bg-black/30 transition-opacity ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        onClick={onClose}
      />
      <nav
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col overflow-y-auto bg-white py-2 shadow-xl transition-transform ${open ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="px-6 pb-2 pt-3 text-xl text-ink-2">Einkauf</div>

        <Entry icon="bulb" label="Notizen" active={view === 'notes'} onClick={() => (onView('notes'), onClose())} />
        <Entry icon="archive" label="Archiv" active={view === 'archive'} onClick={() => (onView('archive'), onClose())} />

        <div className="mx-6 mt-4 mb-1 text-xs font-medium uppercase tracking-wide text-ink-3">Workspaces</div>
        {workspaces.map((w) => (
          <Entry key={w.id} icon="group" label={w.name} active={w.id === activeId} onClick={() => (onSelect(w.id), onClose())} />
        ))}
        {newName === null ? (
          <Entry icon="add" label="Neuer Workspace" onClick={() => setNewName('')} />
        ) : (
          <form
            className="mx-3 my-1 flex items-center gap-2 rounded-full bg-[#f1f3f4] py-1 pl-4 pr-1"
            onSubmit={(e) => {
              e.preventDefault()
              if (newName.trim()) onCreate(newName.trim())
              setNewName(null)
              onClose()
            }}
          >
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onBlur={() => !newName.trim() && setNewName(null)}
              placeholder="Name, z. B. Zuhause"
              className="min-w-0 flex-1 bg-transparent py-2"
            />
            <button className="rounded-full px-3 py-2 text-sm font-medium text-link">Anlegen</button>
          </form>
        )}

        <div className="my-2 border-t border-line" />
        {activeId && <Entry icon="label" label="Listentypen & Kategorien" onClick={() => (onCategories(), onClose())} />}
        {activeId && <Entry icon="personAdd" label="Workspace teilen" onClick={() => (onShare(), onClose())} />}
        {push !== 'unsupported' && (
          <Entry
            icon={push === 'on' ? 'bell' : 'bellOff'}
            label={
              pushBusy
                ? 'Benachrichtigungen …'
                : push === 'on'
                  ? 'Benachrichtigungen: an'
                  : push === 'denied'
                    ? 'Benachrichtigungen: blockiert'
                    : 'Benachrichtigungen: aus'
            }
            onClick={() =>
              push === 'denied' ? alert('Benachrichtigungen sind in den Browser-/App-Einstellungen blockiert.') : void togglePush()
            }
          />
        )}
        {push !== 'unsupported' && activeId && (
          <Entry icon="bell" label={test?.busy ? 'Test läuft …' : 'Test-Benachrichtigung senden'} onClick={() => void runTest()} />
        )}
        {test && !test.busy && (
          <div className="mx-6 mb-2 rounded-lg bg-[#f1f3f4] p-3 text-xs text-ink-2">
            {test.error ? <div className="text-red-700">Fehler: {test.error}</div> : test.lines?.map((l, i) => <div key={i}>{l}</div>)}
            <div className="mt-1 text-ink-3">Geht an alle angemeldeten Geräte im Workspace.</div>
          </div>
        )}
        <Entry icon="logout" label="Abmelden" onClick={onSignOut} />
      </nav>
    </>
  )
}

function Entry({ icon, label, active, onClick }: { icon: IconName; label: string; active?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`mr-3 flex h-12 items-center gap-6 rounded-r-full pl-6 text-left text-sm font-medium ${
        active ? 'bg-accent-soft text-ink' : 'text-ink hover:bg-[#f1f3f4]'
      }`}
    >
      <Icon name={icon} className={active ? 'text-ink' : 'text-ink-2'} />
      <span className="truncate">{label}</span>
    </button>
  )
}
