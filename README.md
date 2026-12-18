# Einkauf

Gemeinsame Einkaufslisten im Stil von Google Keep, mit geteilten Workspaces.
PWA (React + Vite) mit Supabase als Backend; funktioniert offline und synchronisiert in Echtzeit.

## Stand: Stufe 1 (MVP)

- Login mit E-Mail und Passwort
- Workspaces anlegen, umbenennen, verlassen; per Einladungslink teilen (7 Tage gültig)
- Checklisten-Notizen wie in Keep: „Liste erstellen …“, Enter = neues Element, Rücktaste auf leerem Element = löschen,
  abhaken direkt auf der Karte, erledigte Elemente einklappbar und löschbar
- Farben, Anheften, Archiv, Suche
- Echtzeit: Änderungen anderer Mitglieder erscheinen sofort
- Offline: Notizen liegen in IndexedDB, Änderungen gehen in eine Warteschlange und werden gesendet, sobald wieder online
  (Wolken-Symbol oben rechts: blau = Änderungen ausstehend, durchgestrichen = offline)
- Installierbar als App (PWA) auf Android und Desktop

## Einrichten

1. Auf [supabase.com](https://supabase.com) ein Projekt anlegen (Region z. B. Frankfurt).
2. Im SQL-Editor den Inhalt von `supabase/migrations/20261213000000_init.sql` ausführen
   (oder mit der Supabase-CLI: `supabase link` und `supabase db push`).
3. Unter *Project Settings → API* die Project URL und den `anon`-Key kopieren und in `.env.local` eintragen
   (Vorlage: `.env.example`).
4. Unter *Authentication → URL Configuration* die Site URL auf die spätere Adresse der App setzen
   (lokal: `http://localhost:5173`).
5. Optional für den Haushalt: unter *Authentication → Providers → Email* „Confirm email“ ausschalten,
   dann ist man nach der Registrierung direkt angemeldet.

```powershell
npm install
npm run dev
```

## Veröffentlichen auf Vercel

`vercel.json` ist fertig: Build mit Vite, alle Pfade auf `index.html` (damit Einladungslinks `/invite/…` funktionieren),
Service Worker und Manifest werden nie gecacht (Updates kommen sofort an), `assets/` dauerhaft.

1. Repo auf GitHub pushen (privat).
2. Auf [vercel.com](https://vercel.com) → *Add New → Project* → das Repo importieren. Vercel erkennt Vite selbst.
3. Unter *Environment Variables* eintragen (Werte wie in `.env.local`):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY` (der Publishable Key)
4. *Deploy*. Danach in Supabase unter *Authentication → URL Configuration* die Vercel-Adresse
   (z. B. `https://einkauf-xyz.vercel.app`) als Site URL eintragen.
5. Am Handy die Adresse in Chrome öffnen → Menü → *App installieren* bzw. *Zum Startbildschirm hinzufügen*.

Ändert man die Umgebungsvariablen später, muss man neu deployen (Vite baut sie beim Build ein).

Andere Hoster (eigener Server, Cloudflare Pages, Netlify) gehen genauso: `npm run build`, `dist/` ausliefern,
alle unbekannten Pfade auf `index.html` umleiten, HTTPS ist Pflicht für die Installation als App.

## Aufbau

| Datei | Inhalt |
|---|---|
| `supabase/migrations/…_init.sql` | Tabellen, Row-Level-Security, RPCs (`create_workspace`, `accept_invite`, `invite_info`), Realtime |
| `src/lib/sync.ts` | Offline-first Store pro Workspace: lokaler Cache, Outbox, Realtime-Abgleich |
| `src/lib/session.ts` | Login-Status, Workspaces, Einladungen, Mitglieder |
| `src/pages/Home.tsx` | Kopfzeile, Suche, Notizraster |
| `src/components/NoteEditor.tsx` | Notiz bearbeiten (Checkliste, Farbe, Archiv, Löschen) |
| `src/components/TakeNote.tsx` | „Liste erstellen …“-Leiste |

### Synchronisation

IDs werden im Client erzeugt, alle Schreibvorgänge sind idempotente `upsert`s oder `delete`s.
Lokal gilt: Solange für eine Zeile noch eine Änderung aussteht, werden Echtzeit-Events für diese Zeile ignoriert.
Danach gewinnt der letzte Schreiber. Bei Wiederverbindung wird der Workspace komplett neu geladen.

## Stufe 2: KI-Einsortierung und Einkaufsinbox

- **Automatische Abteilung:** Neue Einträge ohne Abteilung werden nach kurzer Pause im Hintergrund einsortiert.
  Bekannte Artikel kommen aus der Lerntabelle `item_memory` (ohne KI-Aufruf), nur Unbekanntes geht an das Modell.
- **Ansicht nach Abteilung:** Sortier-Symbol oben im Editor. Über das Etikett-Symbol an jedem Eintrag lässt sich die
  Abteilung von Hand ändern; das wird gemerkt und gilt künftig für den ganzen Workspace.
- **Abteilungen verwalten:** Menü → Abteilungen (umbenennen, Reihenfolge der Gänge, hinzufügen, löschen).
- **Einkaufsinbox:** Inbox-Symbol oben rechts. Text, WhatsApp-Nachricht, Foto vom Zettel oder Screenshot → die KI
  liest die Artikel heraus, überspringt Doppelte und legt den Rest einsortiert in die gewählte Liste.
  Unsichere Treffer werden mit „prüfen“ markiert.
- **Android-Teilen:** Ist die App installiert, erscheint „Einkauf“ im Teilen-Menü (z. B. aus WhatsApp) und öffnet die
  Inbox mit dem geteilten Text. Bilder teilen kommt später (braucht einen eigenen Service Worker).

### Einrichten

1. SQL-Editor: `supabase/migrations/20261214000000_stufe2_ki.sql` ausführen.
2. [openrouter.ai](https://openrouter.ai) → API-Key erstellen (am besten mit Ausgabenlimit, z. B. 5 $).
3. Supabase → *Edge Functions → Secrets*: `OPENROUTER_API_KEY` eintragen.
   Optional `OPENROUTER_MODEL` (Standard: `anthropic/claude-haiku-5.5`, kann Bilder lesen und ist günstig).
4. Supabase → *Edge Functions → Deploy a new function → Via Editor*: Name `ai`, Inhalt von
   `supabase/functions/ai/index.ts` einfügen, *Deploy*. „Verify JWT“ eingeschaltet lassen.
   Alternativ mit der CLI: `npx supabase login`, dann `npx supabase functions deploy ai --project-ref <ref>`.

Die Function läuft mit dem Token des angemeldeten Nutzers; RLS prüft also auch hier die Workspace-Mitgliedschaft.
Der OpenRouter-Key liegt nur in Supabase, nie in der App.

## Bilder an Einträgen

Im Editor erscheint beim Antippen eines Eintrags ein Kamera-Symbol: Foto aufnehmen oder aus der Galerie wählen.
Das Bild wird auf 1280 px verkleinert und im privaten Storage-Bucket `item-images` abgelegt
(`<workspace_id>/<item_id>/<zufall>.jpg`); nur Mitglieder des Workspaces können es sehen.
Ein Tipp auf das Vorschaubild öffnet es groß, dort lässt es sich ersetzen oder entfernen.

Bilder offener Einträge werden vorab auf jedes Gerät geladen und in IndexedDB gespeichert, damit sie im Laden
auch ohne Empfang angezeigt werden. Wird ein Eintrag gelöscht, wird das Bild mit gelöscht.

Einrichten: im SQL-Editor `supabase/migrations/20261215000000_item_images.sql` ausführen
(legt die Spalte `image_path`, den Bucket und die Zugriffsregeln an).

## Einkaufsmodus, Läden, Vorschläge, Push

- **Einkaufsmodus** (Einkaufswagen-Symbol in einer Liste): nach Abteilungen des gewählten Ladens sortiert, große Tippflächen,
  Bildschirm bleibt an. Abgehakte Einträge rutschen nach kurzer Pause in „Im Wagen“.
- **Läden** (Menü → Abteilungen → Laden): jeder Laden hat eine eigene Reihenfolge der Abteilungen (`stores.category_order`).
  Die Auswahl merkt sich jedes Gerät selbst.
- **Vorschläge beim Tippen**: aus bisher gekauften Artikeln (`item_memory.label`/`uses`, gezählt beim Abhaken über `note_bought`).
  Ein Vorschlag setzt gleich die Abteilung.
- **Mengen zusammenführen**: Bringt die Inbox einen Artikel, der schon offen auf der Liste steht, wird die Menge ergänzt
  („2 l“ + „1 l“ → „3 l“, sonst „2 + 1 Packung“).
- **Push** (Menü → Benachrichtigungen): Edge Function `notify` meldet den anderen Mitgliedern neue Listen (Titel + Einträge, sobald die Liste Inhalt hat), neue Einträge
  (gebündelt nach 1 Minute Ruhe oder wenn die App in den Hintergrund geht) und „Ich bin im Laden“.

### Einrichten

1. Migration `supabase/migrations/20261216000000_laeden_vorschlaege_push.sql` ausführen.
2. Edge Function `notify` deployen (Verify JWT an) und `ai` neu deployen.
3. VAPID-Schlüsselpaar als Secrets `VAPID_PUBLIC_KEY` und `VAPID_PRIVATE_KEY` hinterlegen. Der öffentliche Schlüssel
   muss zu `VAPID_PUBLIC_KEY` in `src/lib/push.ts` passen. Neues Paar erzeugen: `npx web-push generate-vapid-keys`
   (dann auch den öffentlichen Schlüssel in `push.ts` ersetzen; bestehende Abos müssen neu eingeschaltet werden).

## Listentypen

Jede Liste hat einen Typ (Chip unten links im Editor):

- **Einkauf** (eingebaut): Supermarkt-Abteilungen, Läden, Einkaufsmodus, Vorschläge, Inbox. Kategorien ohne `list_type_id`.
- **Checkliste**: nur abhaken, „Alle Haken entfernen“ statt Besen.
- **Eigene Typen** (Tabelle `list_types`, z. B. „Packliste“): eigene Kategorien (`categories.list_type_id`), beim Anlegen
  schlägt die KI Kategorien vor (`ai` Modus `suggest_categories`); KI-Einsortierung je Typ abschaltbar.
  Das Gedächtnis (`item_memory`) nutzt für eigene Typen Schlüssel mit Präfix `<typ-id>:`.

Migrationen: `20261217000000_listentyp.sql`, `20261218000000_listentypen.sql`; danach Edge Function `ai` neu deployen.
