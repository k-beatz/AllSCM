# AmbientPlus – zusätzliche Umgebungsgeräusche für WoW: Forever

Spielt eigene Ambient-Sounds passend zur Umgebung des Charakters:
Zone/Subzone/Karte, Innenraum (Höhle, Gasthaus), Schwimmen und Tag/Nacht.

## Installation
1. Ordner `AmbientPlus` nach `World of Warcraft\_forever_\Interface\AddOns\` kopieren
   (Ordnername des Clients ggf. anpassen).
2. Sounddateien nach `AmbientPlus\Sounds\` legen (siehe `Sounds/LIESMICH.txt`).
3. WoW **komplett** neu starten.
4. Falls das Addon als „veraltet“ gilt: `## Interface:` in `AmbientPlus.toc` an die Nummer
   anpassen, die `/dump select(4, GetBuildInfo())` im Spiel ausgibt.

## Funktionsweise
- **Environments** (`Config.lua`): Klangkulissen aus Hintergrund-Loops und zufälligen Einzelgeräuschen.
- **Rules** (`Config.lua`): von oben nach unten geprüft, die erste passende gewinnt.
  Bedingungen: `zones`, `subzones`, `mapIDs`, `indoors`, `swimming`, `resting`, `night`.
- Wechsel werden kurz entprellt und mit Ausblenden überblendet.
- Lautstärke über den Regler **Umgebung** in den Sound-Optionen (Kanal in `ns.Settings.channel` änderbar).

## Befehle
| Befehl | Wirkung |
|---|---|
| `/ap info` | Zeigt Zone, Subzone, MapIDs, Innen/Schwimmen/Nacht und aktive Umgebung |
| `/ap test <name>` | Erzwingt eine Umgebung zum Probehören, `/ap test` beendet das |
| `/ap debug` | Debug-Ausgaben (z. B. fehlende Dateien) an/aus |
| `/ap on` / `/ap off` | Addon ein-/ausschalten |
| `/ap restart` | Aktuelle Umgebung neu starten |

## Eigene Regeln
Stell dich an einen Ort, tippe `/ap info` und trage Zone/Subzone/MapID in eine Regel ein:
```lua
{ env = "cave", subzones = { "Die Todesminen", "The Deadmines" } },
```

## Freie Soundquellen
z. B. freesound.org (Lizenz CC0 filtern), Sonniss GDC Bundles. Loops vorher in
Audacity sauber schneiden und als .ogg exportieren.
