-- AmbientPlus – Konfiguration
-- Hier legst du fest, WELCHE Geräusche es gibt (Environments)
-- und WANN sie gespielt werden (Rules).
--
-- Sounddateien gehören in den Ordner  Interface\AddOns\AmbientPlus\Sounds\
-- (.ogg oder .mp3). Statt eines Dateinamens kannst du auch eine
-- FileDataID (Zahl) eines Spiel-Sounds angeben.
--
-- WICHTIG: Neue Sounddateien erkennt WoW erst nach einem kompletten
-- Neustart des Clients (/reload reicht NICHT). Änderungen an dieser
-- Datei selbst greifen schon nach /reload.

local _, ns = ...

------------------------------------------------------------------------
-- Allgemeine Einstellungen
------------------------------------------------------------------------
ns.Settings = {
    channel        = "Ambience", -- Sound-Kanal: "Ambience", "Music", "SFX", "Master", "Dialog"
    fadeOutMs      = 2500,       -- Ausblendzeit beim Umgebungswechsel
    loopOverlap    = 1.5,        -- Sekunden, die eine Schleife vor ihrem Ende neu gestartet wird (Crossfade)
    switchDelay    = 1.5,        -- Sekunden, die eine neue Umgebung stabil sein muss, bevor gewechselt wird
    nightStartHour = 21,         -- Serverzeit, ab der "Nacht" gilt
    nightEndHour   = 6,          -- Serverzeit, bis zu der "Nacht" gilt
}

------------------------------------------------------------------------
-- Environments (Klangkulissen)
--   loops    = durchgehende Hintergrundschleifen. "length" = Länge der
--              Datei in Sekunden (WoW kann Dateien nicht selbst loopen).
--   oneshots = einzelne Zufallsgeräusche (Vögel, Wolfsheulen, Tropfen ...)
--              die in zufälligen Abständen gespielt werden.
------------------------------------------------------------------------
ns.Environments = {
    forest = {
        loops    = { { file = "forest_day_loop.ogg", length = 60 } },
        oneshots = {
            files    = { "bird_01.ogg", "bird_02.ogg", "bird_03.ogg", "woodpecker.ogg" },
            minDelay = 6, maxDelay = 20,
        },
    },
    forest_night = {
        loops    = { { file = "forest_night_loop.ogg", length = 60 } },
        oneshots = {
            files    = { "owl_01.ogg", "wolf_howl_01.ogg", "cricket_burst.ogg" },
            minDelay = 15, maxDelay = 45,
        },
    },
    desert = {
        loops    = { { file = "desert_wind_loop.ogg", length = 45 } },
        oneshots = { files = { "hawk_cry.ogg" }, minDelay = 30, maxDelay = 90 },
    },
    snow = {
        loops    = { { file = "snow_wind_loop.ogg", length = 50 } },
    },
    swamp = {
        loops    = { { file = "swamp_loop.ogg", length = 60 } },
        oneshots = { files = { "frog_01.ogg", "frog_02.ogg", "bubble.ogg" }, minDelay = 5, maxDelay = 15 },
    },
    jungle = {
        loops    = { { file = "jungle_loop.ogg", length = 60 } },
        oneshots = { files = { "monkey_01.ogg", "parrot_01.ogg" }, minDelay = 10, maxDelay = 30 },
    },
    coast = {
        loops    = { { file = "waves_loop.ogg", length = 40 } },
        oneshots = { files = { "seagull_01.ogg", "seagull_02.ogg" }, minDelay = 12, maxDelay = 35 },
    },
    city = {
        loops    = { { file = "city_crowd_loop.ogg", length = 60 } },
        oneshots = { files = { "anvil_01.ogg", "bell_01.ogg", "dog_bark.ogg" }, minDelay = 15, maxDelay = 40 },
    },
    cave = {
        loops    = { { file = "cave_drone_loop.ogg", length = 60 } },
        oneshots = { files = { "water_drip_01.ogg", "water_drip_02.ogg", "rock_fall.ogg" }, minDelay = 4, maxDelay = 14 },
    },
    tavern = {
        loops    = { { file = "tavern_loop.ogg", length = 60 } },
    },
    underwater = {
        loops    = { { file = "underwater_loop.ogg", length = 30 } },
    },
}

------------------------------------------------------------------------
-- Rules – werden von oben nach unten geprüft, die ERSTE passende gewinnt.
-- Alle angegebenen Bedingungen einer Regel müssen zutreffen:
--   zones    = Liste von Zonennamen (GetZoneText), deutsch und/oder englisch
--   subzones = Liste von Subzonennamen (GetSubZoneText)
--   mapIDs   = Liste von uiMapIDs (C_Map.GetBestMapForUnit, inkl. Elternkarten)
--   indoors  = true/false   swimming = true/false
--   resting  = true/false (Gasthaus/Stadt)   night = true/false
-- Tipp: /ap info zeigt dir Zone, Subzone und MapID deines Standorts.
------------------------------------------------------------------------
local FOREST = {
    "Wald von Elwynn", "Elwynn Forest", "Teldrassil", "Dunkelküste", "Darkshore",
    "Eschental", "Ashenvale", "Feralas", "Teufelswald", "Felwood", "Mondlichtung", "Moonglade",
    "Silberwald", "Silverpine Forest", "Dämmerwald", "Duskwood", "Rotkammgebirge", "Redridge Mountains",
    "Steinkrallengebirge", "Stonetalon Mountains", "Hinterland", "The Hinterlands", "Azshara",
}
local DESERT = {
    "Durotar", "Brachland", "The Barrens", "Tanaris", "Tausend Nadeln", "Thousand Needles",
    "Desolace", "Silithus", "Ödland", "Badlands", "Sengende Schlucht", "Searing Gorge",
}
local SNOW = { "Dun Morogh", "Winterquell", "Winterspring", "Alteracgebirge", "Alterac Mountains" }
local SWAMP = {
    "Düstermarschen", "Dustwallow Marsh", "Sümpfe des Elends", "Swamp of Sorrows",
    "Sumpfland", "Wetlands",
}
local JUNGLE = { "Schlingendorntal", "Stranglethorn Vale", "Krater von Un'Goro", "Un'Goro Crater" }
local CITY = {
    "Sturmwind", "Stormwind City", "Eisenschmiede", "Ironforge", "Darnassus",
    "Orgrimmar", "Donnerfels", "Thunder Bluff", "Unterstadt", "Undercity",
}

ns.Rules = {
    { env = "underwater",   swimming = true },
    { env = "tavern",       indoors = true, resting = true },
    { env = "cave",         indoors = true },
    -- Subzonen-Regeln stehen VOR den Zonen-Regeln, damit sie Vorrang haben:
    { env = "coast",        subzones = { "Ratschet", "Ratchet", "Beutebucht", "Booty Bay", "Auberdine" } },
    { env = "city",         zones = CITY },
    { env = "forest_night", zones = FOREST, night = true },
    { env = "forest",       zones = FOREST },
    { env = "desert",       zones = DESERT },
    { env = "snow",         zones = SNOW },
    { env = "swamp",        zones = SWAMP },
    { env = "jungle",       zones = JUNGLE },
}
