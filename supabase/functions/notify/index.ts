// Edge Function "notify": Web-Push an die anderen Mitglieder eines Workspace.
//
// Secrets (Supabase Dashboard → Edge Functions → Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  (Pflicht, Schlüsselpaar passend zu src/lib/push.ts)
//
// Mitgliedschaft wird mit dem Token des Aufrufers geprüft (RLS). Die Abos der anderen
// Mitglieder liest die Function mit dem Service-Role-Schlüssel, damit sie sonst niemand sieht.
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

function message(kind: string, who: string, items: string[], title: string) {
  if (kind === 'test') return { title: 'Test-Benachrichtigung 🔔', body: `Von ${who}. Wenn du das liest, kommen Benachrichtigungen an.` }
  if (kind === 'new_list') {
    const body = items.join(', ')
    return {
      title: `${who} hat eine neue Liste angelegt: „${title || 'Liste'}“`,
      body: body ? (body.length > 160 ? body.slice(0, 157) + '…' : body) : 'Noch ohne Einträge',
    }
  }
  if (kind === 'shopping') {
    const list = items[0] ? `„${items[0]}“` : 'die Liste'
    return { title: `${who} ist im Laden 🛒`, body: `Fehlt noch was auf ${list}? Jetzt eintragen.` }
  }
  const body = items.join(', ')
  return {
    title: items.length === 1 ? `${who} hat etwas auf die Liste gesetzt` : `${who} hat ${items.length} Artikel hinzugefügt`,
    body: body.length > 160 ? body.slice(0, 157) + '…' : body,
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Nur POST' }, 405)

  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Nicht angemeldet' }, 401)
  const url = Deno.env.get('SUPABASE_URL')!
  const db = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })
  const { data: u } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ''))
  const me = u?.user?.id
  if (!me) return json({ error: 'Nicht angemeldet' }, 401)

  try {
    const body = await req.json()
    const ws = body.workspace_id
    const kind = ['shopping', 'new_list', 'test'].includes(body.kind) ? body.kind : 'added'
    const myEndpoint = typeof body.endpoint === 'string' ? body.endpoint : ''
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : ''
    const items = (Array.isArray(body.items) ? body.items : [])
      .filter((t: unknown): t is string => typeof t === 'string' && !!t.trim())
      .slice(0, 30)
      .map((t: string) => t.trim().slice(0, 80))
    if (typeof ws !== 'string') return json({ error: 'workspace_id fehlt' }, 400)
    if (kind === 'added' && items.length === 0) return json({ sent: 0 })

    // Ist der Aufrufer Mitglied? (RLS)
    const { data: mine } = await db.from('workspace_members').select('user_id').eq('workspace_id', ws).eq('user_id', me).maybeSingle()
    if (!mine) return json({ error: 'Kein Zugriff auf diesen Workspace' }, 403)
    const { data: profile } = await db.from('profiles').select('display_name').eq('id', me).maybeSingle()
    const who = profile?.display_name || 'Jemand'

    const pub = Deno.env.get('VAPID_PUBLIC_KEY')
    const priv = Deno.env.get('VAPID_PRIVATE_KEY')
    if (!pub || !priv) return json({ error: 'VAPID-Schlüssel fehlen (Supabase → Edge Functions → Secrets)' }, 500)
    webpush.setVapidDetails('https://einkauf-lorenz.vercel.app', pub, priv)

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    // Test: an alle Geräte aller Mitglieder (auch die eigenen), sonst nur an die anderen
    let mq = admin.from('workspace_members').select('user_id').eq('workspace_id', ws)
    if (kind !== 'test') mq = mq.neq('user_id', me)
    const { data: members, error: me1 } = await mq
    if (me1) throw new Error('Mitglieder lesen: ' + me1.message)
    const ids = (members ?? []).map((m) => m.user_id as string)
    if (ids.length === 0) return json({ sent: 0, devices: [] })
    const { data: subs, error: se } = await admin.from('push_subscriptions').select('endpoint, p256dh, auth, user_id').in('user_id', ids)
    if (se) throw new Error('Abos lesen: ' + se.message)
    const { data: names } = await admin.from('profiles').select('id, display_name').in('id', ids)
    const nameOf = (id: string) => names?.find((n) => n.id === id)?.display_name || 'Jemand'
    const devices: { name: string; thisDevice: boolean; ok: boolean; status?: number; error?: string }[] = []

    const payload = JSON.stringify({ ...message(kind, who, items, title), tag: `${kind}:${ws}`, url: '/' })
    let sent = 0
    await Promise.all(
      (subs ?? []).map(async (s) => {
        const d = { name: nameOf(s.user_id), thisDevice: s.endpoint === myEndpoint, ok: false } as (typeof devices)[number]
        devices.push(d)
        try {
          const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
            TTL: 6 * 3600,
            urgency: 'high',
          })
          d.ok = true
          d.status = r.statusCode
          sent++
        } catch (e) {
          const code = (e as { statusCode?: number; body?: string }).statusCode
          d.status = code
          d.error = ((e as { body?: string }).body || (e as Error).message || '').slice(0, 200)
          // Abo abgelaufen oder abgemeldet → entfernen
          if (code === 404 || code === 410) await admin.from('push_subscriptions').delete().eq('endpoint', s.endpoint)
          console.error('push', code, d.error)
        }
      }),
    )
    console.log(`notify ${kind} von ${who}: ${sent}/${devices.length} gesendet`)
    return json({ sent, devices })
  } catch (e) {
    console.error(e)
    return json({ error: (e as Error).message ?? String(e) }, 500)
  }
})
