import type { Session } from '@supabase/supabase-js'
import { del, get, set } from 'idb-keyval'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Member, Workspace } from './types'

export function useSession() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  return session
}

export async function signOut() {
  await supabase.auth.signOut()
  await del('workspaces')
  localStorage.removeItem('activeWorkspace')
}

/** Workspaces des Nutzers, offline aus dem Cache */
export function useWorkspaces(userId: string) {
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null)

  const reload = useCallback(async () => {
    const { data, error } = await supabase
      .from('workspace_members')
      .select('role, workspaces(id, name)')
      .eq('user_id', userId)
    if (error) return
    const list = (data as unknown as { role: Workspace['role']; workspaces: { id: string; name: string } }[])
      .filter((r) => r.workspaces)
      .map((r) => ({ id: r.workspaces.id, name: r.workspaces.name, role: r.role }))
      .sort((a, b) => a.name.localeCompare(b.name))
    setWorkspaces(list)
    void set('workspaces', list)
  }, [userId])

  useEffect(() => {
    void get<Workspace[]>('workspaces').then((c) => c && setWorkspaces((cur) => cur ?? c))
    void reload()
    const ch = supabase
      .channel('my-memberships')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'workspace_members', filter: `user_id=eq.${userId}` }, () => void reload())
      .subscribe()
    window.addEventListener('online', reload)
    return () => {
      window.removeEventListener('online', reload)
      void supabase.removeChannel(ch)
    }
  }, [userId, reload])

  return { workspaces, reload }
}

export async function createWorkspace(name: string) {
  const { data, error } = await supabase.rpc('create_workspace', { ws_name: name })
  if (error) throw error
  return data as string
}

export async function renameWorkspace(id: string, name: string) {
  const { error } = await supabase.from('workspaces').update({ name }).eq('id', id)
  if (error) throw error
}

export async function leaveWorkspace(id: string, userId: string) {
  const { error } = await supabase.from('workspace_members').delete().eq('workspace_id', id).eq('user_id', userId)
  if (error) throw error
}

export async function createInviteLink(workspaceId: string) {
  const { data, error } = await supabase.from('workspace_invites').insert({ workspace_id: workspaceId }).select('token').single()
  if (error) throw error
  return `${location.origin}/invite/${data.token}`
}

export async function fetchMembers(workspaceId: string): Promise<Member[]> {
  const { data, error } = await supabase
    .from('workspace_members')
    .select('user_id, role, profiles(display_name)')
    .eq('workspace_id', workspaceId)
  if (error) throw error
  return (data as unknown as { user_id: string; role: string; profiles: { display_name: string } | null }[]).map((m) => ({
    user_id: m.user_id,
    role: m.role,
    display_name: m.profiles?.display_name ?? '?',
  }))
}
