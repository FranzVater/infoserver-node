# CLAUDE.md — infoserver-node

HTTP-Server des Infoservers (Fastify). Eine Installation bedient genau eine Instanz.

---

## Überblick

Der Server läuft auf **Port 3001** (nur 127.0.0.1); Apache leitet `/coop/`, `/node/` und `/ajax/`
per Reverse Proxy weiter. Den früheren Tcl-Server (Port 9080) gibt es nicht mehr.

Dieses Repo enthält nur `server.js` und `mailer-router.js`. `lib/`, `ct/`,
`processors/` und `routes/` sind Symlinks auf `../infoserver-base/`; Code dort gehört zu infoserver-base.
Die Routen stehen in `routes/*.js` (je Bereich eine Datei, registrieren sich beim Import auf der
Fastify-Instanz aus `lib/app.js`); `server.js` importiert sie und enthält selbst nur noch das
Laden der Modul-Routen und den Start. Gemeinsame Helfer:
`lib/http.js` (Session, ajaxGate, serveFile, …) und `lib/fileAccess.js` (Freigaben, Dateizugriff).
Module (z.B. infoserver-mod-buchhaltung, infoserver-mod-events) verlinkt ihr `install.sh` in
`infoserver-base/`; ihre Routen (`lib/routes/*.js`) registriert `server.js` beim Start, Abschnitt
„Module routes“.

`tools/` ist nicht im Repo. Die Kanal-Skripte der Terminverwaltung
(`tools/publish_*`) sind Symlinks, die `install.sh` von infoserver-mod-events anlegt (aus dem Modul
und aus `{Instanz}/tools/`, in .gitignore); sie laufen mit
`node --preserve-symlinks --preserve-symlinks-main tools/publish_….mjs`, damit sie `node_modules`
von hier benutzen und `../instance.conf` finden.

Welche Instanz bedient wird, steht in `instance.conf` (nicht in git) oder in der
Umgebungsvariablen `INSTANCE_DIR`; fehlt beides, startet der Server nicht:
```
INSTANCE_DIR=/home/portal/coop.zfs
```
`config.workbase` ist dann `/home/portal/coop.zfs/works/content/`. Die allgemeinen Werkzeuge
(Crawler, `caldav_fetch.js` usw.) liegen in `../infoserver-base/tools/` und laufen aus diesem
Verzeichnis: `node --preserve-symlinks ../infoserver-base/tools/<skript>`.

---

## Server-Start

Produktiv als systemd-Service `infoserver-node` (Unit-Kopie in `{Instanz}/siteadmin/server/systemd/`):
```sh
sudo systemctl restart infoserver-node
```
Manuell, als portal-User (niemals als root!), immer mit `--preserve-symlinks`
(sonst folgt Node den Symlinks der Module, und deren `../lib/...` zeigt ins Modul-Repo):
```sh
cd /home/portal/infoserver-node && sudo -u portal node --preserve-symlinks server.js
```

Logs schreibt die Unit nach `{Instanz}/log/instance.{Instanz}_msg` und `_err`, nicht ins Journal.

---

## Architektur

### Request-Routing (routes/*.js)

| Route | Handler |
|---|---|
| `GET /coop/works/:lang/wikipage/:docdir/:docfile` | `ct/wikipage.js` |
| `GET /coop/works/:lang/wikipage/:docdir/sessioncontrol.html` | Session-Var-Handler (`routes/auth.js`) |
| `GET /coop/works/:lang/wikipage/photostock/control.html` | Photostock-Session-Handler (`routes/static.js`) |
| `GET /coop/nc/:lang/share/:sharename/*` | NC-Share-Datei-Handler (`routes/files.js`) |
| `GET /coop/members/:lang/temp/*` | Temp-Datei-Handler (`routes/files.js`) |
| `GET /coop/public/:lang/pages/:docdir/:docfile` | `ct/sitepage.js` |
| `POST /node/login` | Login-Handler (`routes/auth.js`) |
| `GET/POST /node/logout` | Logout-Handler |
| `GET/PUT/PATCH/DELETE /ajax/v1.0/minutes/*` | `lib/ajax/minutes.js` |
| `GET/PUT/PATCH/DELETE /ajax/v1.0/issues/*` | `lib/ajax/issues.js` |
| `GET/PUT/PATCH/DELETE /ajax/v1.0/threads/*` | `lib/ajax/threads.js` |
| `GET/PUT/PATCH/DELETE /ajax/v1.0/comlogs/*` | `lib/ajax/comlogs.js` |

### Content-Templates (`ct/`)

| Datei | Zweck |
|---|---|
| `ct/wikipage.js` | Hauptseiten (`/coop/works/.../wikipage/...`) |
| `ct/sitepage.js` | Public-Seiten (`/coop/public/.../pages/...`) |

**`init(ctx)`** → prüft Zugriffsrechte, lädt Metadaten aus `is_docs`  
**`create(ctx)`** → rendert Seite: lädt Page-Template, expandiert `#[Processor]#`-Platzhalter

Wichtig: `skin || 'skin.site'` (nicht `??`) wegen leerer String-Werte in der DB.

### Processor-System (`processors/`)

- Prozessoren sind ES-Module mit `export default async function Name(ctx, argsStr)`
- Werden on-demand per Dateiname geladen (`lib/expand.js`)
- `argsStr` enthält die rohen Argumente aus `#[Prozessor -arg1 val1 -arg2 val2]#`
- `parseArgs(argsStr, ctx.params)` parst sie; `$(urlparam)` wird durch URL-Parameter ersetzt

### Hilfs-Bibliotheken (`lib/`)

| Datei | Inhalt |
|---|---|
| `lib/db.js` | `query(sql, vals)`, `queryOne(sql, vals)` — PostgreSQL via `pg` |
| `lib/session.js` | `checkAccess(path, session)`, `checkLogin`, `readSession` |
| `lib/parseArgs.js` | Parst `-key value`-Argumente aus Processor-Aufrufen |
| `lib/expand.js` | `expandCommands(html, ctx)` — ersetzt alle `#[...]#`-Platzhalter |
| `lib/config.js` | `config.workbase`, `config.instanceDir` aus `instance.conf` |
| `lib/context.js` | Lädt `context.*`-Dateien aus dem Dokument-Ordner |
| `lib/namedQuery.js` | Führt named queries aus `is_queries` aus |

---

## Datenbank

PostgreSQL, `localhost:5432`, DB `infoserver`, User `infoserver`.

```sh
isql -Atc "select 1"   # /root/bin/isql liest das Passwort aus server.ini [PortalDatabase]
```

Das Passwort nie in Befehle, Ausgaben oder Dateien schreiben.

### Wichtige Tabellen

| Tabelle | Zweck |
|---|---|
| `is_docs` | Metadaten pro Dokument: `path`, `title`, `pagetemplate`, `skin`, `audience`, `contribute`, `publisher`, `owner`, `observer`, `uuid` |
| `is_users` | User: `pid`, `nickname`, `login` |
| `is_usergroups` | Usergruppen: `ugid`, `name`, `nickname` |
| `is_peergroups` | Peergruppen: `pgid`, `name`, `nickname` |
| `is_sessions` | Sessions: `sid`, `userid`, `groups` |
| `is_issues` | Issues: `id` (UUID), `title`, `kind`, `status`, `locked`, `intro`, `created_at`, `updated_at` |
| `is_minutes` | Protokolle: `id` (UUID), `title`, `kind`, `status`, `locked`, `created_at` |
| `is_threads` | Diskussionen: `threadid` (UUID), `kind`, `status`, `created` |
| `is_posts` | Thread-Beiträge: `postid`, `threadid`, `text`, `author`, `timestamp` |
| `is_chunks` | Sachstände/Abschnitte: `id`, `title`, `text`, `created_at` |
| `is_chunk_refs` | Verknüpfung Chunk → Container: `chunk_id`, `container_type`, `container_id`, `sort_order` |
| `is_todo` | Aufgaben: `id`, `uuid`, `chunk_id`, `text`, `responsible`, `duedate`, `state`, `priority` |
| `is_appointments` | Termine: `chunk_id`, `title`, `relation`, `appt_dt` |
| `is_symbols` | Lookup-Werte: `realm`, `symbol`, `numvalue`, `textvalue`, `text` |
| `is_queries` | Named SQL-Queries: `name`, `query` (mit `$option(...)` Platzhaltern) |
| `is_comlogs` | Kommunikations-Log: per AJAX verwaltet |
| `is_allnames` | View: alle IDs mit Nickname (users + groups) |

### is_docs path-Format

`works/de/<docname>` — **ohne** processing-Teil (kein `wikipage` o.ä.)

### Berechtigungs-Bitmask

`checkAccess()` gibt zurück:
- `'nosession'` — nicht eingeloggt
- `'nopermission'` — eingeloggt, kein Zugriff
- `number` — Bitmask: `& 4` = contribute, `& 2` = publisher, `& 6` = schreibberechtigt

### ID-Ranges

| Bereich | Tabelle | PK |
|---|---|---|
| 1000 – 1 999 999 | `is_users` | `pid` |
| 2 005 000 – 2 999 999 | `is_usergroups` | `ugid` |
| 3 000 000 – 3 999 999 | `is_peergroups` | `pgid` |

---

## URL-Schema

```
/coop/works/{lang}/wikipage/{docdir}/{docfile}?param=val
```

- `lang` = Sprachcode (z.B. `de`)
- `docdir` = Dokumentordner (z.B. `portal.issues`)
- `docfile` = Inhaltsdatei (z.B. `_wiki.html`, `view.html`)

---

## Bekannte Fallstricke

### `??` vs. `||` für DB-Felder

DB liefert manchmal `''` statt `NULL` (z.B. `skin`, `pagetemplate`).  
→ Immer `||` statt `??` für Fallback auf Default-Werte:
```js
ctx.skin = row?.skin || 'skin.site';   // richtig
ctx.skin = row?.skin ?? 'skin.site';   // falsch ('' bleibt '')
```

### SelectLists-Prozessoren kein `<script>`-Wrapper

`MinutesSelectLists`, `IssuesSelectLists`, `ComlogSelectLists` geben **nur** JS-Variablen zurück (kein `<script>...</script>`).
Der Wrapper kommt vom Page-Template, das sie innerhalb eines `<script>`-Blocks aufruft.
Sonst: inneres `</script>` schließt das äußere → restlicher JS-Code erscheint als Text auf der Seite.

### Pfadformat für Issues/Threads

- Issues in `is_docs`: `issues/<uuid>` (kein `works/de/` Prefix)
- Threads in `is_docs`: `works/de/thread.<threadid>`
- `is_threads` PK heißt `threadid` (nicht `id`); kein `title`-Feld (kommt aus `is_docs`)
- `is_posts` FK heißt `threadid` (nicht `thread_id`)

### `is_symbols` Abfrage

```sql
-- Richtig:
SELECT textvalue AS symbol, text AS label
FROM is_symbols WHERE realm='todo' AND symbol='state'
ORDER BY numvalue

-- Falsch (sort_order existiert nicht; symbol-Feld gibt den Typ zurück, nicht den Wert):
SELECT symbol, textvalue AS label ... ORDER BY sort_order
```

### Login-Flow

1. Nicht-eingeloggt → redirect auf `/coop/public/de/pages/site/login.html?back=<url>`
2. Login-Formular POST → `/node/login` mit Feldern `User`, `Password`, `back`, `loginpage`
3. Erfolg → redirect auf `back`; Fehler → redirect auf `loginpage?error=1&back=...`
4. `loginpage` muss im Formular als hidden field mitgesendet werden

---

## Page-Templates und CSS

Page-Templates liegen in `works/content/de/skin.site/skin/` (beginnen mit `pt_`).

### Wichtige Templates

| Template | Verwendung |
|---|---|
| `pt_desktop_1.html` | Standard-Seiten, Gruppen-/Userseiten |
| `pt_issues.html` | Issues SPA (Edit-Modus) |
| `pt_issues_view.html` | Issue-Einzelansicht (server-seitig) |
| `pt_minutes.html` | Protokolle SPA |
| `pt_minutes_view.html` | Protokoll-Einzelansicht |
| `pt_web_1.html` | Öffentliche Seiten |

### CSS-Dateien

| Datei | Inhalt |
|---|---|
| `screen.css` | Haupt-Layout, `.status-badge`-Klassen (global) |
| `minutes.css` | Design-Tokens (`:root`-Variablen), App-Shell für SPA |
| `minutes_view.css` | Zusätzliche Tokens, View-spezifisch |
| `issues_view.css` | `.iv-toolbar`, `.iv-btn`, Issue-Ansicht-Styles |

**`.status-badge`-Klassen** (`status-open`, `status-closed` etc.) sind in `screen.css` definiert und damit global verfügbar.

---

## Prozessoren — Besonderheiten

### NickNameOfCaller

Gibt Nickname für User/Gruppe anhand der ID-Range zurück:
- `is_users.nickname` (pid 1000–1999999)
- `is_usergroups.nickname` (ugid 2005000–2999999)
- `is_peergroups.nickname` (pgid 3000000–3999999)

### IssuesSingle / IssuesGroupList / ThreadsGroupList

- Links müssen `href.endsWith('=')` prüfen: `portal.issues/view.html` → `?id=` anfügen
- `IssuesSingle` baut eigene `iv-toolbar` mit Bearbeiten-Link (nur wenn `perm & 6` und nicht locked)
- `portal.issues/_wiki.html` hat **keine** Sidebar mehr — Issues werden immer von einer Gruppenoder Userseite aufgerufen

### TodoList

Unterstützt named queries aus `is_queries` (Platzhalter `$option(mygroups)`, `$option(status)`, `$option(userid)` werden vor Ausführung ersetzt) und einen direkten Query-Modus.

---

## Datei-Ownership

Nach jeder Dateiänderung:
```sh
chown portal:www-data <datei>
```

---

## Content-Template-Äquivalente (Tcl → Node.js)

| Tcl-Template | Node.js | Zweck |
|---|---|---|
| `ct_wikipage.tcl` | `ct/wikipage.js` | Standard-Wiki-Seiten |
| `ct_sitepage.tcl` | `ct/sitepage.js` | Öffentliche Seiten |
| `ct_session.tcl` | `routes/auth.js` | Session-Variablen (Bildschirmmaße etc.) |
| `ct_photostock.tcl` | `routes/static.js` | Photostock-Session + Cache-Clearing |
| `ct_ncfile.tcl` | `routes/files.js` | NC-Share-Dateien mit Zugriffsschutz |
| `ct_tempfile.tcl` | `routes/files.js` | User-Temp-Dateien |

### NC-Share-Dateien
- URL: `/coop/nc/{lang}/share/{nc.sharename}/{filepath}`
- Dateien: `workbase/{lang}/{nc.sharename}/{filepath}`
- Zugriffsschutz: `is_docs.path = nc/{lang}/{nc.sharename}`
- Apache-Proxy: `/coop/nc/` → Node.js

### Temp-Dateien
- URL: `/coop/members/{lang}/temp/{file}`
- Dateien: `instanceDir/temp/{userid}/{file}`
- Zugriffsschutz: gültige Session ausreichend (kein is_docs-Eintrag nötig)
- Apache-Proxy: `/coop/members/de/temp/` → Node.js

---

## Herkunft

Die Tabelle oben ordnet die Content-Templates des früheren Tcl-Servers ihren Node.js-Gegenstücken zu;
der Tcl-Server selbst ist abgeschaltet.
