# Bimmel

**Bimmel** ist eine Live-Karte der DVB-Straßenbahnen und Stadtbusse in Dresden sowie der S-Bahn Dresden: eine Web-App (PWA, für das Handy
gemacht). Jedes Fahrzeug fährt flüssig über die echte Streckenführung. Die Position wird aus
Fahrplan und Echtzeit-Verspätung berechnet. Ein Fahrzeug zeigt Ziel, Verspätung und die nächsten
Halte, eine Haltestelle ihre Abfahrten.

> Privates, nicht-kommerzielles Projekt, nicht von der DVB oder dem VVO. Alle Angaben ohne
> Gewähr. Verbindliche Auskünfte gibt es bei [dvb.de](https://www.dvb.de).

## Funktionen

- Live-Karte mit allen Straßenbahnlinien 1–13 und Stadtbuslinien 61–99 (inkl. 98A–C) sowie den
  S-Bahn-Linien S1, S2, S3 und S8 auf der ganzen Strecke (Meißen, Schöna, Flughafen, Freiberg,
  Kamenz). Marker zeigen die Liniennummer in der Linienfarbe und eine Richtungsspitze:
  Straßenbahn eckig, Bus rund, S-Bahn als grünes „S“ in Pillenform.
- Eigene Marke: Logo ist ein „B“ in Punktmatrix, Farbe Bernstein wie die Anzeigetafeln an den
  Haltestellen, dazu warmes Papier (hell) bzw. warmes Schwarz (dunkel). Abfahrten erscheinen
  als Anzeigetafel in Punktmatrix-Schrift. Hinter fahrenden Fahrzeugen läuft ein kleiner Schweif.
- Ruhige, eigene Kartengestaltung in Hell und Dunkel (folgt dem System).
  Elbe und Grünflächen leicht betont, nachts leuchten die Linien dezent. Ab Zoom 15,5 zeigt die
  Karte Gebäude in 3D (Würfel-Knopf oder mit zwei Fingern neigen).
- Fahrzeugmarker per WebGL: viele Fahrzeuge ohne Ruckeln, sanft drehende Richtungsspitze.
  Die Karte lässt sich mit zwei Fingern drehen; der Kompass-Knopf richtet sie wieder nach Norden.
  Marker mit älterer Echtzeitmeldung werden blasser, ein oranges „!“ zeigt eine Störung.
- **Linienverlauf** (bei hervorgehobener Linie): Schema im U-Bahn-Plan-Stil mit allen Fahrzeugen
  der Linie, links in die eine, rechts in die andere Richtung.
- **Störungshinweise** aus dem Echtzeit-Feed (Umleitung, Ausfall …) an Fahrzeug und Abfahrt.
- **Fahrzeugdetails** (Bottom Sheet): Linie, Ziel, Verspätung, nächste Halte mit Prognose,
  Datenquelle und „Folgen“ (Karte fährt mit).
- **Haltestelle**: Abfahrten mit Steig, Verspätung, Ausfällen und sekundengenauem Countdown
  (unter 90 s). Ändert sich eine Verspätung, wird sie kurz hervorgehoben.
- **Schaffe ich die Bahn?** Mit Standort zeigt die Haltestelle die Gehzeit dorthin und je Abfahrt
  „los in 4 min“, „jetzt los“, „nur zügig“ oder „nicht zu schaffen“ (1,3 m/s, Umwegfaktor 1,3).
- **Ich sitze in dieser Bahn.** Mit eingeschalteter Mitfahrt-Erkennung (unter *Ansicht*) erkennt
  die App aus dem Standort, in welchem Fahrzeug man sitzt: Es muss über mindestens 25 s fast immer
  in der Nähe sein, während man sich mindestens 150 m bewegt. Ein Banner zeigt Linie, Ziel und
  nächsten Halt; ein Tipp öffnet die Fahrt mit „Folgen“.
- **Stempelheft.** Jede Linie, mit der man mindestens 90 s und 500 m mitgefahren ist, bekommt
  einen Stempel (mit Datum und Anzahl der Fahrten).
- **Wohin komme ich in x Minuten?** Knopf rechts unten (ab Standort oder Kartenmitte) bzw. „Wohin
  von hier?“ an einer Haltestelle. Die App berechnet ab jetzt alle Verbindungen mit Umsteigen und
  Fußwegen (Connection Scan, mit Echtzeit) und färbt die Karte für 10, 20, 30 oder 45 Minuten in
  drei Stufen ein.
- Filter nach Verkehrsmittel und Linie, Favoriten (lokal im Browser gespeichert), Suche nach
  Haltestellen und Linien, „Mein Standort“.
- **Ehrliche Datenlage**: Jedes Fahrzeug trägt seine Quelle: *Echtzeit* (Fahrplan plus gemeldete
  Verspätung), *Fahrplan* (keine Meldung) oder *TLMS*. Veraltete Echtzeit, fehlende Verbindung oder
  nur angenäherte Streckenführung werden sichtbar angezeigt.
- Barrierearm: Tastaturbedienung, ARIA-Beschriftungen, ausreichende Kontraste,
  `prefers-reduced-motion` wird respektiert.
- Installierbar als PWA, mit eigenem Icon und Splash.
- **Datenschutz:** Standort, Mitfahrten, Stempel, Favoriten und Spielstand bleiben auf dem Gerät
  (localStorage) und werden nirgends hin gesendet.
- **Mini-Spiel „Umsteige-Rallye“** (Start und Ende unter *Ansicht*): Start- und Zielhaltestelle
  werden zufällig gewählt, ohne gemeinsame Linie. Man wählt an der Haltestelle eine echte Abfahrt
  („Einsteigen“), ist eingestiegen, sobald das Fahrzeug laut Live-Daten abfährt, wählt im
  Fahrzeug den Ausstieg und steigt dort um. Am Ziel steigt man automatisch aus. Die Uhr läuft in
  Echtzeit; Verspätungen und Ausfälle zählen mit. Spielstand und Bestzeit bleiben nur auf dem
  Gerät (localStorage). Im Browser läuft das Spiel nach Fahrplan, in der Android-App mit Echtzeit.

## Handy-Version ohne Server

Für den Alltag braucht Bimmel **keinen eigenen Server und keinen Rechner**:

1. Ein GitHub-Workflow (`.github/workflows/pages.yml`) baut jede Nacht den DVB-Fahrplanauszug und
   veröffentlicht ihn zusammen mit der Web-App auf GitHub Pages:
   <https://lifeoptimist.github.io/zeitraffer/>.
2. Die Android-App lädt diese Seite. Die Web-App rechnet alle Positionen selbst auf dem Handy,
   in einem Hintergrund-Thread (Web Worker) mit demselben Code wie der Server.
3. Den Echtzeit-Feed von gtfs.de holt die App direkt ab. Der Feed sendet keine CORS-Header,
   deshalb kann ihn eine Webseite nicht selbst laden. Die App holt ihn nativ, behält nur die
   Fahrten im Dresdner Fahrplan (aus ca. 6 MB werden ca. 0,5 MB) und reicht sie an die Seite
   weiter. Unveränderte Feeds erkennt sie am `ETag` und lädt sie nicht neu.
4. Das Liniennetz der Stadt (für die echten Streckenverläufe und Steignummern) lädt das Handy
   ebenfalls selbst, direkt bei der Landeshauptstadt Dresden. Es wird eine Woche
   zwischengespeichert. Warum es nicht über GitHub verteilt wird, steht unten bei den Lizenzen.

**Datenverbrauch.** Der Fahrplan ist komprimiert etwa 0,4 MB groß und wird nur bei Änderungen
neu geladen. Das Liniennetz der Stadt kommt einmal pro Woche dazu. Der Echtzeit-Feed gilt für ganz
Deutschland und ist pro Abruf etwa 5 MB groß. Das Intervall lässt sich unter „Ansicht → Echtzeit
abrufen“ wählen: 30 s, 1 min (Standard), 2 min oder aus. Bei 1 min sind das etwa 300 MB pro Stunde
geöffneter App. Im Hintergrund lädt die App nichts.

**Im Browser** (ohne App) funktioniert die Seite auch, aber nur mit Fahrplanpositionen. Sie sagt
das auch so an. Mit einem eigenen kleinen Proxy gibt es auch im Browser Echtzeit (siehe unten).

**Schneller Start.** Die Karte öffnet an der zuletzt gezeigten Stelle. Die auf dem Handy
berechneten Streckenverläufe werden bis zu 7 Tage zwischengespeichert, Fahrplandateien tragen
ihren Stand in der Adresse und kommen danach direkt aus dem Cache.

### Echtzeit im Browser (optional)

Unter `proxy/` liegt ein winziger Proxy (eine Datei, keine Abhängigkeiten), der den Feed von
gtfs.de alle 20 s abholt, auf die Dresdner Fahrten filtert und mit CORS-Header ausliefert. Er
läuft kostenlos z. B. bei Cloudflare Workers oder Deno Deploy und braucht **keine Geheimnisse**.

1. `npm run build:proxy` (oder die fertigen Dateien aus `proxy/dist/` nehmen).
2. Cloudflare: neuen Worker anlegen, Inhalt von `proxy/dist/rt-proxy-cloudflare.js` einfügen.
   Deno Deploy: neues Projekt mit `proxy/dist/rt-proxy-deno.js`.
3. Variablen (keine davon ist geheim): `TRIPS_URL` =
   `https://lifeoptimist.github.io/zeitraffer/data/trips.txt` (Fahrtenliste für den Filter;
   ohne sie liefert der Proxy den ganzen Feed, ca. 6 MB), optional `ALLOW_ORIGIN` =
   `https://lifeoptimist.github.io` (Standard `*`).
4. Im GitHub-Repository unter *Settings → Secrets and variables → Actions → Variables* die
   Variable `RT_PROXY_URL` mit der Adresse des Proxys anlegen (das ist keine geheime Angabe)
   und den Workflow „Pages“ neu starten.

Ohne die Variable bleibt die Browser-Version wie bisher bei Fahrplanpositionen. Der Proxy ruft
den Feed höchstens alle 20 s ab, egal wie viele Leute die Seite offen haben, und gibt die
Echtzeitdaten unter CC BY-SA mit Namensnennung weiter (siehe Lizenzen).

**Einrichtung (einmalig):** Das Repository muss öffentlich sein (GitHub Pages ist für private
Repositories kostenpflichtig). Dann unter *Settings → Pages → Build and deployment → Source*
„GitHub Actions“ wählen und den Workflow „Pages“ einmal von Hand starten (*Actions → Pages → Run
workflow*). Danach läuft er jede Nacht von selbst. Geheimnisse oder API-Keys braucht er nicht.

Lokal lässt sich die Handy-Version so bauen:

```bash
npm run export -w server -- ../web/public --public   # Fahrplan als statische Dateien
VITE_BACKEND=local BASE_PATH=/zeitraffer/ npm run build -w web
```

## Schnellstart

Voraussetzung: **Node.js ≥ 22.13** (wegen des eingebauten `node:sqlite`).

```bash
npm install
npm run dev
```

- Frontend: <http://localhost:5173> (Vite leitet `/api` an den Server weiter)
- API-Server: <http://localhost:8787>

Beim ersten Start lädt der Server den deutschlandweiten Nahverkehrsfahrplan (ca. 300 MB) und baut
daraus einen kleinen DVB-Auszug (`data/dvb.sqlite`, ca. 17 MB). Das dauert je nach Leitung ein bis
zwei Minuten. Die Karte meldet in der Zeit „Fahrplan wird geladen“. Danach prüft der Server täglich
um 4 Uhr per `ETag`, ob es einen neuen Fahrplan gibt.

Den Import kann man auch vorab anstoßen:

```bash
npm run import            # nur wenn sich der Fahrplan geändert hat
npm run import -- --force # immer neu bauen
```

### Mit Docker

```bash
docker compose up --build
```

Danach läuft alles unter <http://localhost:8787>. Der Server liefert auch das Frontend aus. Die
Fahrplandaten liegen im Volume `dresden-live-data` und überleben Neustarts.

### Android-App

Die App unter `android/` ist eine schlanke Hülle (ein WebView, ca. 150 KB). Standardmäßig lädt sie
die Handy-Version von GitHub Pages (siehe oben) und braucht keinen Server.

1. APK installieren (Installation aus unbekannten Quellen erlauben).
2. Öffnen, fertig. Beim ersten Start lädt sie den Fahrplan, das dauert wenige Sekunden.

Wer einen eigenen Server betreibt (z. B. für TLMS), kann ihn unter „Ansicht → Server“ bzw. auf
der Fehlerseite über „Server-Einstellungen“ eintragen. Die App prüft die Verbindung, bevor sie
die Adresse speichert. „Ohne eigenen Server nutzen“ schaltet zurück.

Was die App zusätzlich zur Webseite macht: Echtzeit-Feed nativ filtern und durchreichen,
TLMS (falls zugeschaltet), kurzes haptisches Feedback beim Antippen, Standort nativ
(WebViews erlauben die Standort-API sonst nur über https), Zurück-Taste schließt zuerst das
offene Sheet, Statusleiste passend zu Hell/Dunkel, kein Datenabruf im Hintergrund, Adaptive Icon
inkl. Themen-Icon.

Bauen ohne Gradle und ohne Android Studio, nur mit den Kommandozeilenwerkzeugen:

```bash
sudo apt install android-sdk-platform-23 aapt apksigner zipalign dalvik-exchange zip default-jdk
android/build.sh            # → dist/dresden-live.apk
node scripts/gen-logo.mjs            # Logo und Wortmarke (SVG) erzeugen
CHROMIUM_PATH=… node scripts/gen-icons.mjs           # PWA-Icons
CHROMIUM_PATH=… node scripts/gen-android-icons.mjs   # Android-Icons
```

**Updates.** Die jeweils aktuelle APK liegt unter `web/public/app/` (mit `app.json`). Ist sie
neuer als die installierte App, zeigt die App oben einen Hinweis mit Download-Link. Nach einem
neuen Build: APK dorthin kopieren und `versionCode` in `app.json` erhöhen.

Die App bleibt bewusst eine Java-Hülle ohne Gradle: Sie hat nur eine Aktivität, und Kotlin samt
Gradle-Plugin würde die APK um ein Vielfaches vergrößern, ohne sichtbaren Vorteil.

Beim ersten Bauen erzeugt das Skript einen Signaturschlüssel in `android/keystore/`. Er ist per
`.gitignore` vom Repository ausgeschlossen. Für Updates denselben Schlüssel behalten, sonst muss
die App vor der Installation einer neuen Version deinstalliert werden.

### Produktion ohne Docker

```bash
npm run build
WEB_DIR=web/dist npm start
```

## Konfiguration

Alle Einstellungen sind optional und werden per Umgebungsvariable gesetzt. Es gibt **keine
API-Keys**: Alle Quellen sind frei abrufbar.

| Variable | Standard | Bedeutung |
|---|---|---|
| `PORT` / `HOST` | `8787` / `0.0.0.0` | Adresse des API-Servers |
| `DATA_DIR` | `./data` | Ablage für Fahrplan-Auszug und Caches |
| `WEB_DIR` | – | Gebautes Frontend ausliefern (Produktion) |
| `TLMS_ENABLED` | `0` | TLMS beim Start für alle einschalten (`1`) |
| `RT_INTERVAL_MS` | `30000` | Abrufintervall Echtzeit (mindestens 30 s, der Feed ist ca. 15 MB groß) |
| `RT_STALE_MS` | `240000` | Ab diesem Alter gilt Echtzeit als veraltet |
| `SCHEDULE_REFRESH_HOUR` | `4` | Uhrzeit der täglichen Fahrplanprüfung |
| `OGC_MAX_AGE_DAYS` | `7` | Wie oft das Liniennetz der Stadt und die S-Bahn-Gleise (OSM) neu geladen werden |
| `GTFS_RV_URL` | gtfs.de `rv_free` | Regionalverkehrs-Archiv mit der S-Bahn; leer = ohne S-Bahn |
| `OSM_API` | `https://api.openstreetmap.org/api/0.6` | OpenStreetMap-API für die S-Bahn-Gleise |
| `API_URL` | `http://localhost:8787` | Nur Vite-Dev-Server: Ziel der `/api`-Weiterleitung |

`node:sqlite` gibt unter Node 22 eine „ExperimentalWarning“ aus. Die npm-Skripte blenden sie
mit `--disable-warning=ExperimentalWarning` aus.

## Tests und Qualität

```bash
npm test            # Backend-Unit-Tests (Vitest)
npm run test:e2e    # Playwright-Smoke-Test (mobil + Desktop, API gemockt, ohne Netz)
npm run typecheck   # TypeScript strict für alle Pakete
npm run lint        # ESLint
npm run format      # Prettier
node scripts/compare-vvo.mjs   # Abgleich mit dvb.de bei laufendem Server, siehe unten
```

Die Unit-Tests decken die Positionslogik ab: Fahrten über Mitternacht, Fahrten mit Zeiten über
24 bzw. 48 Stunden, Sommer-/Winterzeitumstellung, Kalenderausnahmen, Echtzeit-Fortschreibung,
ausgefallene Fahrten und Halte, fehlende oder unvollständige Geometrie, außerdem Netzgraph,
GTFS-RT-Dekodierung, TLMS-Parser und die HTTP-API.

Für den Playwright-Test gilt: Passt das vorinstallierte Chromium nicht zur Playwright-Version,
kann man den Pfad über `CHROMIUM_PATH` setzen.

### Abgleich mit echten Daten

`scripts/compare-vvo.mjs` vergleicht die Abfahrten von fünf großen Haltestellen mit der
VVO-Schnittstelle, auf der auch dvb.de aufsetzt. Stand des letzten Laufs (19.12.2026,
Nachmittag): **124 von 124** DVB-Abfahrten der nächsten 20 Minuten gefunden. Abweichung der
Prognose: Median 0 s, 90 % unter 78 s, maximal 6 min. Die größeren Abweichungen kommen daher, dass
dvb.de eigene Echtzeitdaten nutzt, während der freie GTFS-RT-Feed nur alle 30 s und nicht für
jeden Halt Meldungen enthält.

## Architektur

```
shared/   Gemeinsame Typen und Track-Kodierung (Server ↔ Client)
server/   Node/TypeScript, Fastify
  gtfs/     Download, Filter auf DVB-Linien und S-Bahn, SQLite-Auszug, Liniennetz der Stadt
            (OGC API), S-Bahn-Gleise (OpenStreetMap)
  geo/      Netzgraph aus Liniengeometrien, Routing je Fahrtmuster
  core/     Kalender, Zeitrechnung, Interpolation, Live-Berechnung (rein funktional, getestet)
  rt/       GTFS-RT-Poller (ETag, Backoff), eigener Protobuf-Decoder und -Filter, TLMS-Client
  app.ts    HTTP-API und Server-Sent Events
web/      Vite, React, TypeScript, MapLibre GL
  map/      Kartenstil, Linien- und Haltestellen-Layer, Fahrzeug-Overlay mit 60 fps
  live/     SSE-Client, Uhrabgleich, Überblendung zwischen Snapshots
  local/    Handy-Version: Fahrplan-Worker (nutzt server/core), Echtzeit- und Liniennetz-Abruf
  components/  Bottom Sheets, Suche, Filter, Statusbanner, Linienverlauf
proxy/    Optionaler Echtzeit-Proxy für die Browser-Version (Cloudflare Workers / Deno)
android/  WebView-Hülle (Java, ohne Gradle)
```

**Datenfluss.** Der Server hält den DVB-Fahrplan im Speicher und fragt alle 30 s den
GTFS-RT-Feed ab. Alle 5 s berechnet er für jedes Fahrzeug im Betrieb eine Spur: 13 Punkte im
Sekundenabstand, also 12 s in die Zukunft, delta-kodiert. Diese Spuren schickt er per SSE
(`/api/live`) an alle Clients. Der Client interpoliert zwischen den Punkten mit 60 fps und
blendet neue Snapshots weich über. So laufen die Fahrzeuge flüssig, ohne dass der Browser selbst
Fahrplanlogik braucht.

**Position.** Die Fahrplanzeiten sind minutengenau. Mehrere Halte in derselben Minute werden nach
Entfernung aufgeteilt, und es werden Haltezeiten angenommen (Straßenbahn 20 s, Bus 15 s).
Zwischen zwei Halten fährt jedes Fahrzeug mit einem Fahrprofil: gleichmäßig beschleunigen,
fahren, bremsen (Straßenbahn 1,0/1,1 m/s², Bus 1,1/1,2, S-Bahn 0,7/0,8). Ist ein Abschnitt zu
kurz für die Reisegeschwindigkeit, wird ohne Fahrtphase direkt gebremst.

**Verspätungsprognose.** Echtzeit wird nach den GTFS-RT-Regeln auf die folgenden Halte
fortgeschrieben, aber nicht starr: Eine Verspätung baut sich mit der Fahrzeit langsam ab (4 % der
Fahrzeit, Fahrzeiten sind knapp mit Puffer geplant), und ein zu frühes Fahrzeug wartet an den
nächsten Halten ab (Verfrühung halbiert sich je Halt). Anschlussfahrten desselben Fahrzeugs
lassen sich nicht verketten: Der Fahrplan enthält keine Umlaufnummern (`block_id`).

**Streckengeometrie.** Die Stadt Dresden veröffentlicht die Linienverläufe als ungerichtete
Einzelstücke. Daraus baut der Server einen Netzgraphen und sucht für jede Haltefolge den Weg
(A\*, Abschnitte fremder Linien kosten mehr). Unplausible Umwege werden verworfen. Dann wird
dieser Abschnitt gerade verbunden und als „angenähert“ markiert. Abdeckung: 99,8 % der
Straßenbahn- und 95,4 % der Busabschnitte folgen der echten Strecke.

**S-Bahn.** Fahrplan aus dem Regionalverkehrs-Archiv von gtfs.de (`rv_free`, ca. 9 MB). Übernommen
werden die Fahrten der Linien S1, S2, S3 und S8, die Dresden Hbf berühren (dieselben
Liniennamen gibt es auch in anderen Städten). Die Haltestellen-IDs sind in beiden Archiven
gleich, deshalb zeigt z. B. der Hauptbahnhof Straßenbahn, Bus und S-Bahn in einer
Abfahrtstafel. Die Kalender-IDs bedeuten in beiden Archiven Verschiedenes und bekommen ein
Präfix. Die Gleise stammen aus den OpenStreetMap-Linienrelationen (`route=train`, je Linie und
Richtung eine). Dafür werden die offizielle OSM-API (Ausschnitt um Dresden Hbf, dann je Relation
`/full`) höchstens wöchentlich abgefragt. Weil OSM jede Richtung als eigenes Gleis führt, bekommt
jede Relation ein eigenes Netz, und je Abschnitt gewinnt der kürzeste Weg. Wo einer Linienrelation
Gleise fehlen (z. B. S3 zwischen Dresden-Plauen und Hbf), springen die Streckenrelationen
(`route=tracks`, etwa 6258 Dresden–Werdau) ein, die ebenfalls am Hbf beginnen. Damit folgen alle
S-Bahn-Abschnitte den Gleisen; ein Abschnitt ohne Gleisweg würde als „angenähert“ markiert. Den
Echtzeit-Feed nutzt die S-Bahn mit, ohne zusätzlichen Abruf.

Die Datenbank wird neu gebaut, wenn sich ein Archiv, die OSM-Daten oder die Aufbau-Logik ändert
(`BUILD_LOGIC` in `server/src/gtfs/updater.ts`). Sonst behielte der nächtliche Pages-Lauf bei
unverändertem Fahrplan eine alte Datenbank mit veralteten Verläufen.

**Handy-Version.** `npm run export` schreibt den Fahrplan in ein kompaktes JSON-Format
(`server/src/core/modelData.ts`: Koordinaten und Zeiten als Ganzzahl-Deltas, 6 MB roh, 0,4 MB
gzip). Der Web Worker baut daraus dasselbe Modell wie der Server und liefert der Oberfläche alle
5 s denselben Snapshot wie `/api/live`. Die Oberfläche merkt keinen Unterschied.

**API.** `GET /api/live` (SSE, `?tlms=1` schaltet TLMS zu), `/api/meta`, `/api/network`
(GeoJSON, ETag), `/api/vehicles/:id`, `/api/stops/:id/departures?limit=30`,
`/api/lines/:id/schema`, `/api/reach?lon=&lat=&min=`, `/api/status`, `/api/health`.

**Nicht umgesetzt.** Die VVO-WebAPI (Abfahrtsmonitor) ist inoffiziell und nennt keine Lizenz,
deshalb nutzt die App sie nicht. Gelenkbusse und Doppeltraktionen lassen sich nicht anzeigen,
weil weder Fahrplan noch Echtzeit-Feed das Fahrzeug nennen.

Details zu allen Quellen und den Prüfergebnissen stehen in
[docs/datenquellen.md](docs/datenquellen.md).

## Linienfarben

Der GTFS-Feed enthält keine Linienfarben. Die S-Bahn ist einheitlich grün (`#00843D`) mit
weißer Schrift. Die Farben in `server/src/gtfs/dvb.ts` sind deshalb
**selbst gewählt**: an den DVB-Liniennetzplan angelehnt, aber nicht offiziell. Busse bekommen
Farben aus einer festen Palette. Die Textfarbe auf dem Marker wird automatisch nach
WCAG-Kontrast gewählt.

## Datenquellen, Lizenzen und Namensnennung

| Daten | Quelle | Lizenz / Bedingungen |
|---|---|---|
| Soll-Fahrplan (GTFS) | [DELFI e.V.](https://www.delfi.de) über [gtfs.de](https://gtfs.de) (`nv_free`) | Daten des Verkehrsverbunds Oberelbe (VVO): [DL-DE->BY-2.0](https://www.govdata.de/dl-de/by-2-0); Namensnennung „DELFI e.V. / gtfs.de“ |
| Echtzeit (GTFS-RT TripUpdates) | [gtfs.de](https://gtfs.de/de/realtime/) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); VVO-Anteil DL-DE->BY-2.0 |
| Liniennetz und Steige | [Landeshauptstadt Dresden, OGC API](https://kommisdd.dresden.de/net4/public/ogcapi/) (Themenstadtplan) | Öffentlicher Dienst der Landeshauptstadt Dresden; die API nennt keine Lizenz (Stand 12/2026, siehe unten). Namensnennung „Landeshauptstadt Dresden“ |
| S-Bahn-Fahrplan (GTFS, Regionalverkehr) | [DELFI e.V.](https://www.delfi.de) über [gtfs.de](https://gtfs.de) (`rv_free`) | wie Soll-Fahrplan: DL-DE->BY-2.0; Namensnennung „DELFI e.V. / gtfs.de“ |
| S-Bahn-Gleise, Straßenbahn- und Busverläufe im öffentlichen Export | [OpenStreetMap](https://www.openstreetmap.org), Linien- und Streckenrelationen (`route=train/tracks/tram/bus`, Betreiber DVB/VVO/Oberelbe) über die offizielle API | © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/). Abgeleitete Gleisverläufe im Export stehen ebenfalls unter ODbL |
| Kartenkacheln | [OpenFreeMap](https://openfreemap.org), [OpenMapTiles](https://openmaptiles.org) | Kartendaten © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/) |
| TLMS (optional, standardmäßig aus; Server und Handy-Version) | [tlm.solutions](https://tlm.solutions), Community-Projekt | Lizenz nicht angegeben; nur privat nutzen, vor Weitergabe beim Projekt nachfragen. Wird nur angezeigt, nicht weitergegeben |
| Störungshinweise | im Echtzeit-Feed von gtfs.de (Service Alerts) | wie Echtzeit: CC BY-SA 4.0 |
| Abgleich (nur Testskript) | VVO-WebAPI `webapi.vvo-online.de` | inoffiziell, keine Lizenzangabe; nur sparsam für den Abgleich genutzt, nicht in der App |

Die App zeigt die Namensnennung dauerhaft in der Karte (Knopf „i“ unten rechts). Die Daten
werden nur so oft abgerufen, wie es nötig ist: Echtzeit höchstens alle 30 s mit `ETag`, der
Fahrplan einmal täglich bedingt, das Liniennetz höchstens wöchentlich. Das gilt für den Server
genauso wie für die Handy-Version (dort ruft jedes Handy selbst ab, nur solange die App offen
ist). Was die App abgeleitet
weitergibt (Positionen, Abfahrten), steht unter denselben Bedingungen. Bei Weitergabe der
Echtzeitdaten gilt also „Weitergabe unter gleichen Bedingungen“ (CC BY-SA).

**Zum Liniennetz der Stadt:** Die OGC API (Ebenen „Straßenbahnlinien“, „Buslinien“,
„Haltestellen Dresden – Barrierefreiheit“) gibt weder pro Ebene noch für den Dienst eine Lizenz
an. Im Open-Data-Portal [opendata.dresden.de](https://opendata.dresden.de) ließ sich die Angabe
nicht automatisch auslesen. Die App nutzt die Daten nur für die Streckenführung, nennt die Quelle
und lädt höchstens wöchentlich. Ohne diese Daten fällt die App auf gerade Verbindungen zwischen
den Halten zurück.

Die Gleise und Linienverläufe aus OpenStreetMap stehen unter der ODbL, die die Weitergabe mit Namensnennung
ausdrücklich erlaubt. Der öffentliche Export enthält sie deshalb. Die Namensnennung steht in der
Karte und unter „Ansicht“, abgeleitete Daten werden unter derselben Lizenz weitergegeben.

Weil die Lizenz ungeklärt ist, **verteilt dieses Projekt die Daten der Stadt nicht weiter**: Der
öffentliche Export auf GitHub Pages (`--public`) enthält für Straßenbahn und Bus nur Verläufe aus
den OpenStreetMap-Linienrelationen (ODbL) und keine Steignummern. Wo OSM keinen passenden Weg
hat, wird gerade verbunden. Die Handy-Version lädt das Liniennetz
direkt bei der Stadt (die OGC API erlaubt das per CORS) und rechnet die Verläufe auf dem Gerät.
Das entspricht der Nutzung durch den privaten Server. Sollte die Stadt eine offene Lizenz nennen,
kann der Export die Verläufe auch gleich enthalten (Export ohne `--public`).

**Zu TLMS:** Der TLMS-Dienst war während der Entwicklung nicht erreichbar (HTTP 502). Der Client
ist nach dem öffentlichen Quellcode des Projekts gebaut und fängt Fehler ab. Die App funktioniert
vollständig ohne TLMS. Ist der Dienst erreichbar und zugeschaltet, ersetzen frische
TLMS-Meldungen (höchstens 90 s alt) die berechnete Position der passenden Straßenbahn.

**Hintergrund:** [kiliankoe/vvo](https://github.com/kiliankoe/vvo) dokumentiert die
VVO-Schnittstellen.

## Schriften

Barlow und Doto (Punktmatrix) stehen unter der [SIL Open Font License 1.1](https://openfontlicense.org)
und werden über `@fontsource` mit der App ausgeliefert. Die Punktmatrix-Optik ist den
Fahrgastanzeigen nachempfunden; Logo, Name und Farben sind eigene Gestaltung und kein Zeichen der
DVB oder des VVO.

## Lizenz des Codes

Privates Projekt ohne festgelegte Lizenz. Die Rechte an den Daten liegen bei den oben genannten
Stellen.
