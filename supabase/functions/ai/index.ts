// Edge Function "ai": KI-Einsortierung und Einkaufsinbox über OpenRouter.
//
// Secrets (Supabase Dashboard → Edge Functions → Secrets):
//   OPENROUTER_API_KEY  (Pflicht)
//   OPENROUTER_MODEL    (optional, Standard: anthropic/claude-haiku-5.5)
//
// Alle Datenbankzugriffe laufen mit dem Token des angemeldeten Nutzers,
// d. h. Row Level Security prüft die Workspace-Mitgliedschaft.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const MODEL = Deno.env.get('OPENROUTER_MODEL') ?? 'anthropic/claude-haiku-5.5'
const MAX_TEXT = 6000
const MAX_IMAGE_CHARS = 8_000_000 // ~6 MB Bild als Data-URL
const REVIEW_BELOW = 0.7

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

type Category = { id: string; name: string; position: number }

/** Muss identisch zu normalizeKey() in src/lib/ai.ts sein */
function normalizeKey(text: string) {
  return text
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(
      /^\s*(ca\.?\s*)?\d+([.,]\d+)?\s*(x|×|stk\.?|stück|g|gr|kg|ml|l|liter|pck\.?|packung(en)?|dose(n)?|flasche(n)?|bund|becher|glas|gläser|tüte(n)?)?\.?\s+/i,
      '',
    )
    .replace(/\s+\d+([.,]\d+)?\s*(x|×|stk\.?|stück|g|gr|kg|ml|l|liter)?\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Mengen zusammenführen: "2" + "1" → "3", "500 g" + "250 g" → "750 g", sonst "a + b" */
function mergeQuantity(a: string | null, b: string | null): string | null {
  const x = a?.trim() || null
  const y = b?.trim() || null
  if (!x) return y
  if (!y || x === y && !/^\d/.test(x)) return x
  const parse = (q: string) => {
    const m = q.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/)
    return m ? { n: parseFloat(m[1].replace(',', '.')), unit: m[2].trim().toLowerCase() } : null
  }
  const px = parse(x)
  const py = parse(y)
  if (px && py && px.unit === py.unit) {
    const sum = Math.round((px.n + py.n) * 100) / 100
    const unit = x.match(/^\d+(?:[.,]\d+)?\s*(.*)$/)![1]
    return `${String(sum).replace('.', ',')}${unit ? ' ' + unit : ''}`
  }
  return `${x} + ${y}`
}

async function llm<T>(messages: unknown[], schemaName: string, schema: Record<string, unknown>): Promise<T> {
  const key = Deno.env.get('OPENROUTER_API_KEY')
  if (!key) throw new Error('OPENROUTER_API_KEY fehlt (Supabase → Edge Functions → Secrets)')
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Einkauf' },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      messages,
      response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } },
    }),
  })
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const content: string = data.choices?.[0]?.message?.content ?? ''
  try {
    return JSON.parse(content) as T
  } catch {
    const m = content.match(/\{[\s\S]*\}/)
    if (m) return JSON.parse(m[0]) as T
    throw new Error('KI-Antwort war kein JSON')
  }
}

const categoryList = (cats: Category[]) => cats.map((c, i) => `${i + 1}. ${c.name}`).join('\n')
const pickCategory = (cats: Category[], n: number) => cats[Math.round(n) - 1] ?? cats.find((c) => c.name === 'Sonstiges') ?? null

/** Kategorien eines Listentyps; listTypeId null = Einkauf (Supermarkt-Abteilungen) */
async function loadCategories(db: SupabaseClient, workspaceId: string, listTypeId: string | null = null) {
  let q = db.from('categories').select('id, name, position').eq('workspace_id', workspaceId)
  q = listTypeId ? q.eq('list_type_id', listTypeId) : q.is('list_type_id', null)
  const { data, error } = await q.order('position')
  if (error) throw error
  return (data ?? []) as Category[]
}

/** Gedächtnis-Schlüssel: Einkauf ohne Präfix, eigene Typen mit "<typ-id>:" */
const memKey = (listTypeId: string | null, key: string) => (listTypeId && key ? `${listTypeId}:${key}` : key)

// ---------------------------------------------------------------------------
// Modus "categorize": einzelne Einträge einer Abteilung zuordnen
// ---------------------------------------------------------------------------
async function categorize(
  db: SupabaseClient,
  workspaceId: string,
  items: { id: string; text: string }[],
  listTypeId: string | null,
) {
  let typeName: string | null = null
  if (listTypeId) {
    const { data: lt } = await db.from('list_types').select('name').eq('id', listTypeId).eq('workspace_id', workspaceId).maybeSingle()
    if (!lt) return json({ error: 'Kein Zugriff auf diesen Listentyp' }, 403)
    typeName = lt.name as string
  }
  const cats = await loadCategories(db, workspaceId, listTypeId)
  if (cats.length === 0) {
    if (listTypeId) return json({ categorized: {} }) // Typ ohne Kategorien: nichts zu tun
    return json({ error: 'Kein Zugriff auf diesen Workspace' }, 403)
  }

  const withKey = items
    .filter((i) => typeof i.id === 'string' && typeof i.text === 'string' && i.text.trim())
    .slice(0, 50)
    .map((i) => ({ ...i, key: memKey(listTypeId, normalizeKey(i.text)) }))

  const { data: mem } = await db
    .from('item_memory')
    .select('key, category_id')
    .eq('workspace_id', workspaceId)
    .in('key', [...new Set(withKey.map((i) => i.key))])
  const known = new Map((mem ?? []).map((m) => [m.key as string, m.category_id as string]))

  const result: Record<string, string> = {}
  const unknown = withKey.filter((i) => {
    const c = known.get(i.key)
    if (c) result[i.id] = c
    return !c
  })

  if (unknown.length > 0) {
    const out = await llm<{ results: { id: string; category: number }[] }>(
      [
        {
          role: 'system',
          content: typeName
            ? `Du ordnest Einträge einer Liste vom Typ „${typeName}“ den Kategorien dieser Liste zu. ` +
              'Antworte für jeden Eintrag mit der Nummer der passendsten Kategorie.\n\nKategorien:\n' +
              categoryList(cats)
            : 'Du ordnest Einkaufsartikel den Abteilungen eines deutschen Supermarkts zu. ' +
              'Antworte für jeden Artikel mit der Nummer der passendsten Abteilung.\n\nAbteilungen:\n' +
              categoryList(cats),
        },
        { role: 'user', content: JSON.stringify(unknown.map((i) => ({ id: i.id, artikel: i.text }))) },
      ],
      'categorize',
      {
        type: 'object',
        additionalProperties: false,
        required: ['results'],
        properties: {
          results: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'category'],
              properties: { id: { type: 'string' }, category: { type: 'integer' } },
            },
          },
        },
      },
    )
    const memRows: { workspace_id: string; key: string; category_id: string }[] = []
    for (const r of out.results ?? []) {
      const item = unknown.find((i) => i.id === r.id)
      const cat = pickCategory(cats, r.category)
      if (!item || !cat) continue
      result[item.id] = cat.id
      if (item.key) memRows.push({ workspace_id: workspaceId, key: item.key, category_id: cat.id })
    }
    if (memRows.length) {
      await db.from('item_memory').upsert(memRows, { onConflict: 'workspace_id,key', ignoreDuplicates: true })
    }
  }

  // Nur setzen, wenn noch keine Abteilung gewählt wurde (manuelle Wahl gewinnt)
  await Promise.all(
    Object.entries(result).map(([id, category_id]) =>
      db.from('items').update({ category_id }).eq('id', id).is('category_id', null),
    ),
  )
  return json({ categorized: result })
}

// ---------------------------------------------------------------------------
// Modus "suggest_categories": Kategorien für einen neuen Listentyp vorschlagen
// ---------------------------------------------------------------------------
async function suggestCategories(name: string) {
  const n = name.trim().slice(0, 60)
  if (!n) return json({ error: 'Name fehlt' }, 400)
  const out = await llm<{ categories: string[] }>(
    [
      {
        role: 'system',
        content:
          'Schlage für eine wiederkehrende Liste in einem deutschen Haushalt 4 bis 8 kurze Kategorien vor, ' +
          'nach denen man die Einträge gruppiert (je 1–2 Wörter, Deutsch, sinnvolle Reihenfolge, letzte Kategorie „Sonstiges“).',
      },
      { role: 'user', content: `Listentyp: ${n}` },
    ],
    'suggest_categories',
    {
      type: 'object',
      additionalProperties: false,
      required: ['categories'],
      properties: { categories: { type: 'array', items: { type: 'string' } } },
    },
  )
  const cats = [...new Set((out.categories ?? []).map((c) => String(c).trim().slice(0, 40)).filter(Boolean))].slice(0, 10)
  return json({ categories: cats })
}

// ---------------------------------------------------------------------------
// Modus "inbox": Freitext / Foto / Screenshot → Einträge in einer Liste
// ---------------------------------------------------------------------------
type Extracted = { name: string; quantity: string | null; category: number; confidence: number; duplicate_of: string | null }

async function inbox(db: SupabaseClient, workspaceId: string, noteId: string, text: string, image: string | null) {
  if (!text.trim() && !image) return json({ error: 'Kein Text und kein Bild' }, 400)
  if (text.length > MAX_TEXT) return json({ error: `Text zu lang (max. ${MAX_TEXT} Zeichen)` }, 400)
  if (image && (!image.startsWith('data:image/') || image.length > MAX_IMAGE_CHARS)) return json({ error: 'Bild ungültig oder zu groß' }, 400)

  const cats = await loadCategories(db, workspaceId)
  if (cats.length === 0) return json({ error: 'Kein Zugriff auf diesen Workspace' }, 403)

  const { data: note } = await db.from('notes').select('id').eq('id', noteId).eq('workspace_id', workspaceId).maybeSingle()
  if (!note) return json({ error: 'Liste nicht gefunden' }, 404)

  const { data: existingRows } = await db.from('items').select('id, text, quantity, checked, position').eq('note_id', noteId)
  const existing = (existingRows ?? []) as { id: string; text: string; quantity: string | null; checked: boolean; position: number }[]
  const openRows = existing.filter((e) => !e.checked && e.text.trim())
  const open = openRows.map((e) => e.text)

  // Gelerntes Vokabular als Orientierung (eigene Begriffe des Haushalts)
  const { data: mem } = await db
    .from('item_memory')
    .select('key, category_id')
    .eq('workspace_id', workspaceId)
    .order('updated_at', { ascending: false })
    .limit(150)
  const catIndex = new Map(cats.map((c, i) => [c.id, i + 1]))
  const vocab = (mem ?? []).map((m) => `${m.key} → ${catIndex.get(m.category_id as string)}`).join('\n')

  const system =
    'Du extrahierst Einkaufsartikel aus Nachrichten, Notizen, Fotos von Einkaufszetteln oder Screenshots (meist Deutsch).\n' +
    'Regeln:\n' +
    '- Nur Dinge, die eingekauft werden sollen. Grüße, Smalltalk, Rezepte-Text, bereits Erledigtes/Durchgestrichenes ignorieren.\n' +
    '- name: kurzer, üblicher Artikelname, großgeschrieben, ohne Menge (z. B. "Milch", "Bananen", "Spülmittel").\n' +
    '- quantity: Menge mit Einheit wie angegeben ("2", "500 g", "1 l", "2 Packungen") oder null.\n' +
    '- category: Nummer der passendsten Abteilung.\n' +
    '- confidence: 0 bis 1, wie sicher du bist, dass der Artikel gemeint und richtig gelesen ist (unleserlich/mehrdeutig → niedrig).\n' +
    '- duplicate_of: Wenn der Artikel inhaltlich schon auf der aktuellen Liste steht, exakt der Text des vorhandenen Eintrags, sonst null.\n\n' +
    `Abteilungen:\n${categoryList(cats)}\n\n` +
    `Aktuelle Liste:\n${open.length ? open.map((o) => `- ${o}`).join('\n') : '(leer)'}` +
    (vocab ? `\n\nBisherige Zuordnungen dieses Haushalts (Artikel → Abteilung):\n${vocab}` : '')

  const userContent: unknown[] = []
  if (text.trim()) userContent.push({ type: 'text', text: text.trim() })
  if (image) userContent.push({ type: 'image_url', image_url: { url: image } })
  if (!text.trim()) userContent.unshift({ type: 'text', text: 'Welche Einkaufsartikel sind auf diesem Bild?' })

  const out = await llm<{ items: Extracted[] }>(
    [
      { role: 'system', content: system },
      { role: 'user', content: userContent },
    ],
    'inbox',
    {
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'quantity', 'category', 'confidence', 'duplicate_of'],
            properties: {
              name: { type: 'string' },
              quantity: { type: ['string', 'null'] },
              category: { type: 'integer' },
              confidence: { type: 'number' },
              duplicate_of: { type: ['string', 'null'] },
            },
          },
        },
      },
    },
  )

  const openKeys = new Set(open.map(normalizeKey))
  const seen = new Set<string>()
  let pos = Math.max(0, ...existing.map((e) => e.position))
  const rows: Record<string, unknown>[] = []
  const duplicates: { text: string; existing: string; quantity: string | null }[] = []
  const qtyUpdates = new Map<string, string | null>()
  const findOpen = (name: string, dup: string | null) =>
    openRows.find((r) => dup && r.text.trim().toLowerCase() === dup.trim().toLowerCase()) ??
    openRows.find((r) => normalizeKey(r.text) === normalizeKey(dup ?? name))
  const memRows: { workspace_id: string; key: string; category_id: string }[] = []

  for (const it of out.items ?? []) {
    const name = (it.name ?? '').trim()
    if (!name) continue
    const key = normalizeKey(name)
    if (seen.has(key)) continue
    seen.add(key)
    if (it.duplicate_of || openKeys.has(key)) {
      // Schon auf der Liste: Menge ergänzen statt doppelt anlegen
      const row = findOpen(name, it.duplicate_of)
      let quantity: string | null = null
      if (row && it.quantity?.trim()) {
        const current = qtyUpdates.has(row.id) ? qtyUpdates.get(row.id)! : row.quantity
        quantity = mergeQuantity(current, it.quantity)
        qtyUpdates.set(row.id, quantity)
      }
      duplicates.push({ text: name, existing: row?.text ?? it.duplicate_of ?? name, quantity })
      continue
    }
    const cat = pickCategory(cats, it.category)
    rows.push({
      id: crypto.randomUUID(),
      note_id: noteId,
      workspace_id: workspaceId,
      text: name,
      quantity: it.quantity?.trim() || null,
      category_id: cat?.id ?? null,
      position: ++pos,
      source: 'inbox',
      needs_review: (it.confidence ?? 0) < REVIEW_BELOW,
    })
    if (cat && key) memRows.push({ workspace_id: workspaceId, key, category_id: cat.id })
  }

  if (rows.length) {
    const { error } = await db.from('items').insert(rows)
    if (error) throw error
    await db.from('notes').update({ updated_at: new Date().toISOString() }).eq('id', noteId)
  }
  if (memRows.length) {
    await db.from('item_memory').upsert(memRows, { onConflict: 'workspace_id,key', ignoreDuplicates: true })
  }
  await Promise.all(
    [...qtyUpdates].map(([id, quantity]) =>
      db.from('items').update({ quantity, updated_at: new Date().toISOString() }).eq('id', id),
    ),
  )

  return json({
    added: rows.map((r) => ({ text: r.text, quantity: r.quantity, category_id: r.category_id, needs_review: r.needs_review })),
    duplicates,
  })
}

// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Nur POST' }, 405)

  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Nicht angemeldet' }, 401)

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })
  const { data: user } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ''))
  if (!user?.user) return json({ error: 'Nicht angemeldet' }, 401)

  try {
    const body = await req.json()
    if (typeof body.workspace_id !== 'string') return json({ error: 'workspace_id fehlt' }, 400)
    if (body.mode === 'categorize') {
      const lt = typeof body.list_type_id === 'string' ? body.list_type_id : null
      return await categorize(db, body.workspace_id, Array.isArray(body.items) ? body.items : [], lt)
    }
    if (body.mode === 'suggest_categories') return await suggestCategories(String(body.name ?? ''))
    if (body.mode === 'inbox') {
      if (typeof body.note_id !== 'string') return json({ error: 'note_id fehlt' }, 400)
      return await inbox(db, body.workspace_id, body.note_id, String(body.text ?? ''), body.image ?? null)
    }
    return json({ error: 'Unbekannter Modus' }, 400)
  } catch (e) {
    console.error(e)
    return json({ error: (e as Error).message ?? String(e) }, 500)
  }
})
