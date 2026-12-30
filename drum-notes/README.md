# Schlagzeugnoten

Web-App fürs Handy, mit der man Schlagzeugrhythmen eintippt oder von Hand schreibt und als Noten sieht.
Ohne Build-Schritt und ohne Abhängigkeiten.

- **Tippen**: „Aufnehmen“ drücken, einen Takt Metronom abwarten, im Takt tippen. Eine große Fläche für ein
  Instrument oder Pads für alle. Raster 4, 8, 16, 32, 64 oder aus. Mit Schleife legt man Instrumente übereinander,
  ohne Schleife wächst das Stück mit.
- **Schreiben**: Notenwert wählen, Instrument antippen. „Akkord“ hält die Stelle fest für gleichzeitige Schläge.
  Antippen des Notenblatts setzt die Schreibposition.
- **Mikro**: Einmal das Set einlernen, dann spielen. Die App erkennt Bassdrum, Snare und geschlossene Hi-Hat, auch
  gleichzeitig. Unsichere Schläge sind blau und lassen sich einzeln prüfen. Der Ton bleibt auf dem Gerät.
- **Raster aus**: Die gespielte Zeit bleibt beim Abspielen erhalten. Notiert wird je Zählzeit mit dem gröbsten
  Notenwert, der zum Gespielten passt.

## Starten und testen

```
npm start   # http://localhost:8080
npm test
```

Zum Installieren auf dem Handy muss der Ordner über HTTPS erreichbar sein (z. B. GitHub Pages). Dann im Browser
„Zum Startbildschirm hinzufügen“. Bei jeder Änderung `VERSION` in `sw.js` erhöhen, sonst zeigt das Handy die alte Fassung.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `core.js` | Datenmodell, Raster, Umrechnung in Noten und Pausen (getestet in `core.test.js`) |
| `engrave.js` | Notenblatt als SVG |
| `audio.js` | Klänge, Metronom, Ablaufsteuerung |
| `detect.js` | Anschläge finden und Instrumenten zuordnen (getestet in `detect.test.js`) |
| `mic.js`, `mic-worklet.js` | Mikrofon, Ablauf des Einlernens |
| `store.js` | Speichern auf dem Gerät |
| `app.js` | Bedienung |

Notenzeichen aus Bravura, Schrift Barlow, beide unter der SIL Open Font License (Lizenztexte liegen bei).

## Grenzen

Keine Triolen, Vorschläge, Akzente oder Wirbel. Noten enden spätestens am Ende ihrer Zählzeit; eine Viertel auf
„1 und“ erscheint deshalb als Achtel, der Rhythmus der Schläge bleibt gleich.

Das Mikrofon braucht HTTPS und Kopfhörer für das Metronom. Toms, Becken und offene Hi-Hat kennt die Erkennung nicht;
sie werden einem der drei gelernten Instrumente zugeschlagen. Die Einstellwerte stehen in `TUNING` in `detect.js`.
