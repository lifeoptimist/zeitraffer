# Dresden Live

Live-Karte der DVB-Straßenbahnen und Stadtbusse in Dresden: eine Web-App (PWA, für das Handy
gemacht). Jedes Fahrzeug fährt flüssig über die echte Streckenführung. Die Position wird aus
Fahrplan und Echtzeit-Verspätung berechnet. Ein Fahrzeug zeigt Ziel, Verspätung und die nächsten
Halte, eine Haltestelle ihre Abfahrten.

> Privates, nicht-kommerzielles Projekt, nicht von der DVB oder dem VVO. Alle Angaben ohne
> Gewähr. Verbindliche Auskünfte gibt es bei [dvb.de](https://www.dvb.de).

## Funktionen

- Live-Karte mit allen Straßenbahnlinien 1–13 und Stadtbuslinien 61–99 (inkl. 98A–C).
  Marker zeigen die Liniennummer in der Linienfarbe und eine Richtungsspitze.
- Ruhige, eigene Kartengestaltung in Hell und Dunkel (folgt dem System), DVB-Gelb als Akzent.
- **Fahrzeugdetails** (Bottom Sheet): Linie, Ziel, Verspätung, nächste Halte mit Prognose,
  Datenquelle und „Folgen“ (Karte fährt mit).
- **Haltestelle**: Abfahrten mit Steig, Verspätung, Ausfällen und Countdown.
- Filter nach Verkehrsmittel und Linie, Favoriten (lokal im Browser gespeichert), Suche nach
  Haltestellen und Linien, „Mein Standort“.
- **Ehrliche Datenlage**: Jedes Fahrzeug trägt seine Quelle: *Echtzeit* (Fahrplan plus gemeldete
  Verspätung), *Fahrplan* (keine Meldung) oder *TLMS*. Veraltete Echtzeit, fehlende Verbindung oder
  nur angenäherte Streckenführung werden sichtbar angezeigt.
- Barrierearm: Tastaturbedienung, ARIA-Beschriftungen, ausreichende Kontraste,
  `prefers-reduced-motion` wird respektiert.
- Installierbar als PWA, mit eigenem Icon und Splash.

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

Die App unter `android/` ist eine schlanke Hülle (ein WebView, ca. 150 KB) um die Oberfläche des
eigenen Servers. Der Server bleibt nötig: Der Echtzeit-Feed ist deutschlandweit etwa 15 MB groß
und wird alle 30 s abgerufen, das kann ein Handy nicht selbst leisten.

1. Server starten, z. B. mit `docker compose up` auf einem Rechner im selben WLAN.
2. APK installieren (Installation aus unbekannten Quellen erlauben).
3. Beim ersten Start die Adresse eingeben, z. B. `192.168.178.20:8787`. Die App prüft die
   Verbindung, bevor sie die Adresse speichert. Ändern lässt sie sich später unter
   „Ansicht → Server“.

Was die App zusätzlich zur Webseite macht: Standort nativ (WebViews erlauben die Standort-API
sonst nur über https), Zurück-Taste schließt zuerst das offene Sheet, Statusleiste passend zu
Hell/Dunkel, Live-Verbindung im Hintergrund getrennt, Adaptive Icon inkl. Themen-Icon.

Bauen ohne Gradle und ohne Android Studio, nur mit den Kommandozeilenwerkzeugen:

```bash
sudo apt install android-sdk-platform-23 aapt apksigner zipalign dalvik-exchange zip default-jdk
android/build.sh            # → dist/dresden-live.apk
node scripts/gen-android-icons.mjs   # Icons neu rendern (nur nach Änderung am Logo)
```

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
| `OGC_MAX_AGE_DAYS` | `7` | Wie oft das Liniennetz der Stadt neu geladen wird |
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
  gtfs/     Download, Filter auf DVB-Linien, SQLite-Auszug, Liniennetz der Stadt (OGC API)
  geo/      Netzgraph aus Liniengeometrien, Routing je Fahrtmuster
  core/     Kalender, Zeitrechnung, Interpolation, Live-Berechnung (rein funktional, getestet)
  rt/       GTFS-RT-Poller (ETag, Backoff), TLMS-WebSocket-Client
  app.ts    HTTP-API und Server-Sent Events
web/      Vite, React, TypeScript, MapLibre GL
  map/      Kartenstil, Linien- und Haltestellen-Layer, Fahrzeug-Overlay mit 60 fps
  live/     SSE-Client, Uhrabgleich, Überblendung zwischen Snapshots
  components/  Bottom Sheets, Suche, Filter, Statusbanner
```

**Datenfluss.** Der Server hält den DVB-Fahrplan im Speicher und fragt alle 30 s den
GTFS-RT-Feed ab. Alle 5 s berechnet er für jedes Fahrzeug im Betrieb eine Spur: 13 Punkte im
Sekundenabstand, also 12 s in die Zukunft, delta-kodiert. Diese Spuren schickt er per SSE
(`/api/live`) an alle Clients. Der Client interpoliert zwischen den Punkten mit 60 fps und
blendet neue Snapshots weich über. So laufen die Fahrzeuge flüssig, ohne dass der Browser selbst
Fahrplanlogik braucht.

**Position.** Die Fahrplanzeiten sind minutengenau. Mehrere Halte in derselben Minute werden nach
Entfernung aufgeteilt, und es werden Haltezeiten angenommen (Straßenbahn 20 s, Bus 15 s). Echtzeit
wird nach den GTFS-RT-Regeln auf die folgenden Halte fortgeschrieben. Die Position folgt dann der
echten Streckengeometrie, mit sanftem Anfahren und Bremsen.

**Streckengeometrie.** Die Stadt Dresden veröffentlicht die Linienverläufe als ungerichtete
Einzelstücke. Daraus baut der Server einen Netzgraphen und sucht für jede Haltefolge den Weg
(A\*, Abschnitte fremder Linien kosten mehr). Unplausible Umwege werden verworfen. Dann wird
dieser Abschnitt gerade verbunden und als „angenähert“ markiert. Abdeckung: 99,8 % der
Straßenbahn- und 95,4 % der Busabschnitte folgen der echten Strecke.

**API.** `GET /api/live` (SSE, `?tlms=1` schaltet TLMS zu), `/api/meta`, `/api/network`
(GeoJSON, ETag), `/api/vehicles/:id`, `/api/stops/:id/departures?limit=30`, `/api/status`,
`/api/health`.

Details zu allen Quellen und den Prüfergebnissen stehen in
[docs/datenquellen.md](docs/datenquellen.md).

## Linienfarben

Der GTFS-Feed enthält keine Linienfarben. Die Farben in `server/src/gtfs/dvb.ts` sind deshalb
**selbst gewählt**: an den DVB-Liniennetzplan angelehnt, aber nicht offiziell. Busse bekommen
Farben aus einer festen Palette. Die Textfarbe auf dem Marker wird automatisch nach
WCAG-Kontrast gewählt.

## Datenquellen, Lizenzen und Namensnennung

| Daten | Quelle | Lizenz / Bedingungen |
|---|---|---|
| Soll-Fahrplan (GTFS) | [DELFI e.V.](https://www.delfi.de) über [gtfs.de](https://gtfs.de) (`nv_free`) | Daten des Verkehrsverbunds Oberelbe (VVO): [DL-DE->BY-2.0](https://www.govdata.de/dl-de/by-2-0); Namensnennung „DELFI e.V. / gtfs.de“ |
| Echtzeit (GTFS-RT TripUpdates) | [gtfs.de](https://gtfs.de/de/realtime/) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); VVO-Anteil DL-DE->BY-2.0 |
| Liniennetz und Steige | [Landeshauptstadt Dresden, OGC API](https://kommisdd.dresden.de/net4/public/ogcapi/) (Themenstadtplan) | Öffentlicher Dienst der Landeshauptstadt Dresden; die API nennt keine Lizenz (Stand 12/2026, siehe unten). Namensnennung „Landeshauptstadt Dresden“ |
| Kartenkacheln | [OpenFreeMap](https://openfreemap.org), [OpenMapTiles](https://openmaptiles.org) | Kartendaten © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/) |
| TLMS (optional, standardmäßig aus) | [tlm.solutions](https://tlm.solutions), Community-Projekt | Lizenz nicht angegeben; nur privat nutzen, vor Weitergabe beim Projekt nachfragen |
| Abgleich (nur Testskript) | VVO-WebAPI `webapi.vvo-online.de` | inoffiziell, keine Lizenzangabe; nur sparsam für den Abgleich genutzt, nicht in der App |

Die App zeigt die Namensnennung dauerhaft in der Karte (Knopf „i“ unten rechts). Die Daten
werden nur so oft abgerufen, wie es nötig ist: Echtzeit höchstens alle 30 s mit `ETag`, der
Fahrplan einmal täglich bedingt, das Liniennetz höchstens wöchentlich. Was die App abgeleitet
weitergibt (Positionen, Abfahrten), steht unter denselben Bedingungen. Bei Weitergabe der
Echtzeitdaten gilt also „Weitergabe unter gleichen Bedingungen“ (CC BY-SA).

**Zum Liniennetz der Stadt:** Die OGC API (Ebenen „Straßenbahnlinien“, „Buslinien“,
„Haltestellen Dresden – Barrierefreiheit“) gibt weder pro Ebene noch für den Dienst eine Lizenz
an. Im Open-Data-Portal [opendata.dresden.de](https://opendata.dresden.de) ließ sich die Angabe
nicht automatisch auslesen. Die App nutzt die Daten nur für die Streckenführung, nennt die Quelle
und lädt höchstens wöchentlich. Vor einer Veröffentlichung über den privaten Gebrauch hinaus die
Lizenz im Portal prüfen oder bei der Stadt nachfragen. Ohne diese Daten fällt die App auf gerade
Verbindungen zwischen den Halten zurück.

**Zu TLMS:** Der TLMS-Dienst war während der Entwicklung nicht erreichbar (HTTP 502). Der Client
ist nach dem öffentlichen Quellcode des Projekts gebaut und fängt Fehler ab. Die App funktioniert
vollständig ohne TLMS. Ist der Dienst erreichbar und zugeschaltet, ersetzen frische
TLMS-Meldungen (höchstens 90 s alt) die berechnete Position der passenden Straßenbahn.

**Hintergrund:** [kiliankoe/vvo](https://github.com/kiliankoe/vvo) dokumentiert die
VVO-Schnittstellen.

## Lizenz des Codes

Privates Projekt ohne festgelegte Lizenz. Die Rechte an den Daten liegen bei den oben genannten
Stellen.
