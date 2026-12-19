# Datenquellen – Prüfergebnisse

Stand der Prüfung: 19.12.2026, ca. 15:55 Uhr (Samstag). Alle Angaben unten stammen aus echten
Abfragen, nicht aus Dokumentation oder Annahmen. Zahlen sind Momentaufnahmen.

## Überblick

| Quelle | Erreichbar | Taugt für | Größtes Problem |
|---|---|---|---|
| GTFS `nv_free` (gtfs.de) | ja | Soll-Fahrplan | keine DVB-Agency, keine Farben, keine `shapes.txt`, keine Ziele |
| GTFS-RT `realtime-free.pb` (gtfs.de) | ja | Verspätungen | 14,6 MB für ganz Deutschland, nur Stichproben-Halte |
| OGC API Dresden (kommisdd) | ja | Liniengeometrie, Haltestellen-Infos | ungerichtete Fragmente, nur Hauptlinienweg |
| VVO WebAPI (webapi.vvo-online.de) | ja | Abfahrtsmonitor, Abgleich | inoffiziell, keine Lizenzangabe |
| TLMS WebSocket | **nein (HTTP 502)** | Live-Positionen | Dienst aktuell nicht verfügbar, Lizenz unklar |

---

## 1. Soll-Fahrplan: GTFS `nv_free`

- URL: `https://download.gtfs.de/germany/nv_free/latest.zip`
- Größe: **295 MB** gezippt, ca. 1,57 GB entpackt (`stop_times.txt` allein 1,51 GB, 46 Mio. Zeilen).
- `feed_info.txt`: `gtfs.de - GTFS für Deutschland, Daten bereitgestellt von DELFI e.V.`,
  Version `latest-free-20261214`.
- HTTP-Header: `Last-Modified: Mon, 14 Dec 2026`, `ETag` vorhanden. Der Feed wird offenbar
  **wöchentlich** (montags) erneuert. Die Gültigkeit reicht etwa einen Monat: Kalender von
  20261214 bis 20270113.
- `attributions.txt`: DELFI e.V., GTFS.de, „OpenStreetMap contributors (line shapes)“. Die
  `shapes.txt` ist im freien Feed trotzdem **nicht enthalten**.

### Enthaltene Dateien und Spalten

```
agency.txt        agency_id,agency_name,agency_url,agency_timezone,agency_lang
routes.txt        route_long_name,route_short_name,agency_id,route_type,route_id
trips.txt         route_id,service_id,trip_id
stops.txt         stop_name,parent_station,stop_id,stop_lat,stop_lon,location_type
stop_times.txt    trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
calendar.txt, calendar_dates.txt, feed_info.txt, attributions.txt
```

### Befunde, die die Umsetzung bestimmen

1. **Es gibt keine eigene DVB-Agency.** Alle Linien im VVO-Gebiet hängen an
   `agency_id=13` „Verkehrsverbund Oberelbe“ (319 Routen). Die DVB-Linien muss man deshalb über
   Linienname und Verkehrsmittel auswählen:
   - Straßenbahn (`route_type=0`): Linien 1–4, 6–13. Ausgeschlossen werden Kirnitzschtalbahn
     sowie ein als Tram geführter Eintrag „98B“.
   - Stadtbus (`route_type=3`): 61–99 sowie 98A/B/C.
   - Optional: `alita …` (Rufbus, ohne festen Linienweg) und Fähren `F 9`, `F 24`, `F 28`
     (`route_type=4`). Ob diese Fähren zur DVB gehören, ist offen.
   - Ergebnis des Filters: 64 Routen, **17 226 Fahrten, 479 523 stop_times, 1 760 Haltepunkte**.
     Das passt bequem in SQLite (wenige MB).
2. **Keine Linienfarben.** `route_color` und `route_text_color` fehlen. Die Farben müssen
   aus einer eigenen Konfigurationsdatei kommen.
3. **Keine Fahrtziele.** `trip_headsign` und `direction_id` fehlen. Als Ziel dient der Name der
   letzten Haltestelle der Fahrt.
4. **Keine Liniengeometrie** (`shapes.txt` fehlt, ebenso `shape_id`).
5. **stop_ids sind kurze Hash-Codes** (z. B. `cc6y`), keine DHIDs (`de:14612:…`). Für einen
   Abgleich mit anderen Quellen bleiben nur Name und Koordinate.
6. Haltestellennamen tragen den Ort als Präfix (`Dresden Postplatz`, `DD Betriebshof …`).
   Zur Anzeige wird das Präfix „Dresden “ entfernt.
7. Alle 1 760 Haltepunkte sind Steige (`location_type` leer) mit `parent_station`.
8. Zeiten sind **minutengenau**. Bei 473 750 von 479 523 Halten gilt `arrival == departure`,
   die Haltezeit ist also meist 0. 10 258 von 462 297 Abschnitten haben 0 s Fahrzeit (gleiche
   Minute). Für die Interpolation braucht man deshalb eine Standard-Haltezeit und eine
   Glättung über die Distanz.
9. Zeiten über 24:00 kommen vor (max. `29:08:00`, 26 291 Zeilen). Fahrten laufen also über
   Mitternacht in den Folgetag.
10. `pickup_type`/`drop_off_type` werden genutzt (z. B. `1`, `2`, `3`). Das ist wichtig für die
    Anzeige „nur Ausstieg“.
11. Das Filtern von `stop_times.txt` per Stream dauerte etwa 26 s (Python). Das ist auch
    täglich gut machbar. Der Download (295 MB) sollte nur laufen, wenn sich ETag oder
    Last-Modified geändert haben.

---

## 2. Echtzeit: GTFS-RT von gtfs.de

- URL (von https://gtfs.de/de/realtime/): `https://realtime.gtfs.de/realtime-free.pb`
- Laut Seite: TripUpdates und ServiceAlerts, „alle 10 Sekunden aktualisiert“, passend zu allen
  statischen Feeds von gtfs.de. Lizenz des Streams: **CC BY-SA 4.0**. Der Teilanbieter
  „Verkehrsverbund Oberelbe“ steht unter **DL-DE->BY-2.0**, „SIRI Oberelbe“ unter CC BY-SA.
- Größe: **14,6 MB** je Abruf, mit gzip 5,4 MB. `ETag` und `Last-Modified` sind vorhanden,
  `If-None-Match` liefert korrekt **304**. Beobachtet wurde, dass `Last-Modified` sich nicht
  bei jedem Abruf ändert. Abrufe deshalb sparsam: höchstens alle 30 s, mit gzip und ETag.
- Header: `gtfsRealtimeVersion 2.0`, `FULL_DATASET`, `timestamp` gesetzt.
- Inhalt: 69 393 Entities, davon 69 048 TripUpdates, 345 Alerts, **0 VehiclePositions**
  (keine GPS-Daten, wie erwartet).

### Befunde für Dresden

- Die **trip_ids passen direkt** zum statischen Feed. 830 TripUpdates betreffen DVB-Fahrten.
- Abdeckung: Von **190** gerade fahrplanmäßig laufenden DVB-Fahrten hatten **183** ein
  TripUpdate (96 %). Nach Verkehrsmittel: Tram 102/104, Bus 81/86. Die übrigen 647 Updates
  betreffen Fahrten, die später am Tag starten oder schon beendet sind.
- `stop_time_update` enthält nur **ausgewählte Halte** (im Beispiel die stop_sequence
  0, 5, 7, 11 …), nicht jeden Halt. Verspätungen gelten deshalb bis zum nächsten Update weiter
  (GTFS-RT-Regel).
- Gesetzt sind `stop_sequence`, `stop_id`, `arrival.delay`/`departure.delay` (und `time`).
  `trip.start_date` ist gesetzt. `trip_update.timestamp` und `vehicle` sind **nicht** gesetzt.
- Ausfälle (`CANCELED`) oder ausgelassene Halte (`SKIPPED`) kamen in der Stichprobe nicht vor.
  Sie werden trotzdem unterstützt und getestet.
- Negative Verspätungen (zu früh) kommen vor, z. B. −83 s.

---

## 3. OGC API Features der Stadt Dresden

- Startseite: `https://kommisdd.dresden.de/net4/public/ogcapi/` (cardo-Server, 863 Collections).
- **Achtung:** Die `items`-Links in `/collections` sind falsch (ohne `/collections/`). Richtig ist
  `…/ogcapi/collections/{id}/items?f=json&limit=…`.
- Paging: Ohne `limit` werden nur 10 Features geliefert. `limit=10000` liefert alles.
  `offset` wird **nicht** unterstützt (Fehler), Links für `next` gibt es nicht.
- Koordinaten: WGS84 (`EPSG:4326`, Reihenfolge lon/lat). Die `extent` wird in EPSG:25833
  angegeben.

### Relevante Collections

| ID | Titel | Features | Geometrie | Wichtige Felder |
|---|---|---|---|---|
| `L457` | Straßenbahnlinien | 12 | MultiLineString | `slinie`, `verkehrsmittel`=STRABA, `takt`, `anfang`, `ende`, `aend` |
| `L1076` | Buslinien | 72 | (Multi)LineString | `buslinie`, `verkehrsmittel` (SBUS/RBUS/ALITA), `anfang`, `ende` |
| `L1233` | Haltestellen Dresden – Barrierefreiheit | 1 761 | Point | `globale_id` (DHID), `hst_name`, `steig`, `verkehrende_linien`, `bordhoehe` |

Die Unter-Collections `L457..N` bzw. `L1076..N` („Schicht“) liefern die einzelnen Linien noch
einmal getrennt.

### Qualität der Liniengeometrie

- Je Linie gibt es **ein** Feature, das aus mehreren **ungerichteten, ungeordneten**
  Teilstücken besteht, die zum Teil Lücken haben (z. B. Linie 7: Lücken von 4–17 km zwischen
  den Teilen). Manche Buslinien kommen mehrfach vor (61, 64, 65, 68, 228 …).
- Es gibt keine Unterscheidung nach Richtung oder Fahrtvariante und keine Farbe.
- Abgleich mit den Halten aus dem GTFS:
  - **Nur gegen die Geometrie der eigenen Linie** passen viele Fahrtvarianten schlecht
    (Kurzläufer, Depotfahrten, Umleitungen). Je Linie liegen die schlechtesten Halte 0,5–5 km
    daneben.
  - **Gegen das gesamte Netz** des Verkehrsmittels passt es sehr gut. **Tram: 546 von 554
    Halten liegen innerhalb von 60 m.** Die Ausreißer (bis 230 m) sind Betriebshöfe.
    **Bus** (Bus- und Tramnetz zusammen): 1 202 von 1 325 innerhalb von 60 m. 94 liegen weiter
    als 400 m entfernt, vor allem Haltestellen außerhalb von Dresden (Radebeul,
    Sobrigau …), weil die Ebene nur das Stadtgebiet abdeckt.
  - Für alita und Fähren gibt es keine Geometrie (alita 95/97 ausgenommen).
- **Folgerung:** Aus allen Linien wird ein **Netzgraph** aufgebaut: Endpunkte werden auf ca.
  5 m gefangen, die Halte auf die Kanten projiziert. Der Weg zwischen zwei aufeinanderfolgenden
  Halten ergibt sich als kürzester Pfad im Graphen, mit Vorrang für die Kanten der eigenen
  Linie. Gibt es keinen plausiblen Pfad (Umweg > Faktor 2,5 gegenüber der Luftlinie, oder Halt
  weiter als 80 m vom Netz), wird gerade verbunden und der Abschnitt als
  **„Geometrie ungenau“** markiert. Eine `shapes.txt` als Ersatz gibt es nicht.

---

## 4. VVO WebAPI (inoffiziell, vgl. github.com/kiliankoe/vvo)

- `POST https://webapi.vvo-online.de/dm` mit `{"stopid":"33000037","limit":5,"mot":["Tram","CityBus"]}`
  liefert die Abfahrten mit `LineName`, `Direction`, `Platform`, `Mot`, `ScheduledTime`,
  `RealTime`, `State` (InTime/Delayed), `CancelReasons`, `Occupancy`. Zeiten im Format
  `/Date(ms+0100)/`.
- `POST /tr/pointfinder` mit `{"query":"Postplatz","stopsOnly":true}` liefert
  `"33000037|||Postplatz|5658731|4621656|0||"` (ID, Name, GK4-Koordinaten).
- Einsatz: nur als **Referenz für den Abgleich** beim Testen und als mögliche spätere
  Zusatzquelle. Die App baut nicht darauf auf: Die Schnittstelle ist inoffiziell und ohne
  Lizenzangabe.

---

## 5. TLMS WebSocket `wss://socket.tlm.solutions`

- **Live-Test: nicht verfügbar.** Mehrere Versuche um 15:58–16:00 Uhr lieferten
  `502 Bad Gateway` vom nginx des Dienstes, über WebSocket ebenso wie über HTTPS. Eine
  Mitschnitt-Analyse war deshalb **nicht möglich**.
- Format laut Quelltext (github.com/tlm-solutions/funnel, `proto/telegram.proto` in tlms.rs),
  **nicht live bestätigt**:
  - Ohne Abo-Nachricht kommt alles an. Ein optionaler Filter wird als Textframe gesendet:
    `{"lines":[9,11],"regions":[0]}`. Region **0 = Dresden**.
  - Jede Nachricht ist ein `GrpcWaypoint` als JSON-Text mit den Feldern `id`, `source`,
    `time`, `region`, `lat`, `lon`, `line`, `run`, optional `delayed`,
    `r09_reporting_point`, `r09_destination_number`. 64-Bit-Werte kommen vermutlich als String.
  - Die Positionen stammen aus Meldepunkten (R09-Funktelegramme an Ampeln/Weichen). Sie sind
    also nicht kontinuierlich, sondern punktuell und fast nur für Straßenbahnen verfügbar.
- Lizenz und Nutzungsbedingungen: im Quellcode-Repository **nicht angegeben**. Das Projekt
  beschreibt sich selbst als „largely finished … mostly a snapshot“. Kontakt:
  hello@tlm.solutions.
- **Folgerung:** TLMS wird als abschaltbare, standardmäßig **ausgeschaltete** Zusatzquelle
  mit robustem Parser gebaut (Felder optional, Zahlen oder Strings). Sobald der Dienst
  antwortet, schneiden wir mit und prüfen das Format. Ausfälle erzeugen nur einen
  Statushinweis.

---

## 6. Kartenkacheln

- OpenFreeMap (`tiles.openfreemap.org`), ohne API-Key. Pflicht-Attribution:
  „OpenFreeMap © OpenMapTiles Data from OpenStreetMap“. Wird im Browser geladen und deshalb
  hier nicht geprüft.

## Lizenzen (für README und Attribution in der App)

| Daten | Lizenz / Quelle |
|---|---|
| Fahrplan | DELFI e.V. über gtfs.de (Nutzungsbedingungen gtfs.de, Namensnennung) |
| Echtzeit | gtfs.de, CC BY-SA 4.0; VVO DL-DE->BY-2.0 |
| Liniennetz, Haltestellen | Landeshauptstadt Dresden, Themenstadtplan/OGC API (Lizenz je Ebene, beim Bau prüfen und vermerken) |
| Karte | OpenFreeMap, OpenMapTiles, © OpenStreetMap-Mitwirkende (ODbL) |
| TLMS (optional) | tlm.solutions, Lizenz ungeklärt; nur privat und nach Rückfrage nutzen |
