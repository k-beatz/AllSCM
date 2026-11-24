-- AmbientPlus – Kernlogik
local addonName, ns = ...

local PREFIX = "|cff66ccffAmbientPlus|r: "
local SOUND_PATH = "Interface\\AddOns\\" .. addonName .. "\\Sounds\\"

local db                    -- SavedVariables (AmbientPlusDB)
local current = nil         -- Name der aktiven Umgebung
local generation = 0        -- invalidiert alte Timer beim Wechsel
local activeHandles = {}    -- alle laufenden Sound-Handles
local pendingEnv, pendingSince
local forcedEnv = nil       -- per /ap test erzwungen

local function Print(msg) DEFAULT_CHAT_FRAME:AddMessage(PREFIX .. tostring(msg)) end
local function Debug(msg) if db and db.debug then Print("|cff999999" .. tostring(msg) .. "|r") end end

------------------------------------------------------------------------
-- Hilfsfunktionen
------------------------------------------------------------------------
local function ToSet(list)
    if not list then return nil end
    local set = {}
    for _, v in ipairs(list) do set[v] = true end
    return set
end

-- Regel-Listen einmalig in Sets umwandeln (schnellerer Lookup)
local function PrepareRules()
    for _, rule in ipairs(ns.Rules) do
        rule._zones    = ToSet(rule.zones)
        rule._subzones = ToSet(rule.subzones)
        rule._mapIDs   = ToSet(rule.mapIDs)
    end
end

local function IsNight()
    local hour = GetGameTime()
    local s = ns.Settings
    if s.nightStartHour > s.nightEndHour then
        return hour >= s.nightStartHour or hour < s.nightEndHour
    end
    return hour >= s.nightStartHour and hour < s.nightEndHour
end

-- Karten-ID des Spielers plus alle Elternkarten
local function GetMapChain()
    local chain = {}
    local mapID = C_Map and C_Map.GetBestMapForUnit and C_Map.GetBestMapForUnit("player")
    local guard = 0
    while mapID and mapID > 0 and guard < 10 do
        chain[#chain + 1] = mapID
        local info = C_Map.GetMapInfo(mapID)
        mapID = info and info.parentMapID
        guard = guard + 1
    end
    return chain
end

local function GetState()
    return {
        zone     = GetZoneText() or "",
        subzone  = GetSubZoneText() or "",
        mapChain = GetMapChain(),
        indoors  = IsIndoors() and true or false,
        swimming = IsSwimming() and true or false,
        resting  = IsResting() and true or false,
        night    = IsNight(),
    }
end

local function RuleMatches(rule, st)
    if rule.indoors  ~= nil and rule.indoors  ~= st.indoors  then return false end
    if rule.swimming ~= nil and rule.swimming ~= st.swimming then return false end
    if rule.resting  ~= nil and rule.resting  ~= st.resting  then return false end
    if rule.night    ~= nil and rule.night    ~= st.night    then return false end
    if rule._zones    and not rule._zones[st.zone]       then return false end
    if rule._subzones and not rule._subzones[st.subzone] then return false end
    if rule._mapIDs then
        local hit = false
        for _, id in ipairs(st.mapChain) do
            if rule._mapIDs[id] then hit = true break end
        end
        if not hit then return false end
    end
    return true
end

local function DetermineEnvironment()
    if forcedEnv then return forcedEnv end
    local st = GetState()
    for _, rule in ipairs(ns.Rules) do
        if RuleMatches(rule, st) then return rule.env end
    end
    return nil
end

------------------------------------------------------------------------
-- Wiedergabe
------------------------------------------------------------------------
local function Play(file)
    local willPlay, handle
    if type(file) == "number" then
        willPlay, handle = PlaySoundFile(file, ns.Settings.channel)
    else
        willPlay, handle = PlaySoundFile(SOUND_PATH .. file, ns.Settings.channel)
    end
    if willPlay and handle then
        activeHandles[handle] = true
    else
        Debug("Konnte nicht abspielen: " .. tostring(file) .. " (Datei fehlt oder Kanal stumm?)")
    end
    return handle
end

local function StopAll(fadeMs)
    for handle in pairs(activeHandles) do
        StopSound(handle, fadeMs)
    end
    wipe(activeHandles)
end

local function StartLoop(layer, gen)
    local handle = Play(layer.file)
    local length = tonumber(layer.length)
    if not length or length <= 0 then return end
    local delay = math.max(1, length - (ns.Settings.loopOverlap or 0))
    C_Timer.After(delay, function()
        if gen ~= generation then return end
        StartLoop(layer, gen)
        -- alten Handle nach Ende aus der Liste nehmen
        if handle then
            C_Timer.After((ns.Settings.loopOverlap or 0) + 1, function() activeHandles[handle] = nil end)
        end
    end)
end

local function ScheduleOneshot(cfg, gen)
    local minD = cfg.minDelay or 10
    local maxD = math.max(minD, cfg.maxDelay or 30)
    C_Timer.After(minD + math.random() * (maxD - minD), function()
        if gen ~= generation then return end
        local files = cfg.files
        if files and #files > 0 then
            local h = Play(files[math.random(#files)])
            if h then C_Timer.After(30, function() activeHandles[h] = nil end) end
        end
        ScheduleOneshot(cfg, gen)
    end)
end

local function SwitchTo(envName)
    if envName == current then return end
    generation = generation + 1
    StopAll(ns.Settings.fadeOutMs)
    current = envName
    Debug("Umgebung: " .. tostring(envName or "keine"))
    if not envName or not db.enabled then return end

    local env = ns.Environments[envName]
    if not env then
        Debug("Environment '" .. envName .. "' ist nicht definiert.")
        return
    end
    local gen = generation
    for _, layer in ipairs(env.loops or {}) do StartLoop(layer, gen) end
    if env.oneshots then ScheduleOneshot(env.oneshots, gen) end
end

local function Evaluate(immediate)
    if not db or not db.enabled then return end
    local candidate = DetermineEnvironment()
    if candidate == current then
        pendingEnv = nil
        return
    end
    local now = GetTime()
    if immediate then
        pendingEnv = nil
        SwitchTo(candidate)
    elseif pendingEnv ~= candidate then
        pendingEnv, pendingSince = candidate, now
    elseif now - pendingSince >= (ns.Settings.switchDelay or 0) then
        pendingEnv = nil
        SwitchTo(candidate)
    end
end

local function Restart()
    local env = current
    current = nil
    SwitchTo(env)
end

------------------------------------------------------------------------
-- Events
------------------------------------------------------------------------
local frame = CreateFrame("Frame")
frame:RegisterEvent("ADDON_LOADED")
frame:RegisterEvent("PLAYER_ENTERING_WORLD")
frame:RegisterEvent("PLAYER_LEAVING_WORLD")
frame:RegisterEvent("ZONE_CHANGED")
frame:RegisterEvent("ZONE_CHANGED_INDOORS")
frame:RegisterEvent("ZONE_CHANGED_NEW_AREA")
frame:RegisterEvent("PLAYER_UPDATE_RESTING")

frame:SetScript("OnEvent", function(_, event, arg1)
    if event == "ADDON_LOADED" then
        if arg1 ~= addonName then return end
        AmbientPlusDB = AmbientPlusDB or {}
        db = AmbientPlusDB
        if db.enabled == nil then db.enabled = true end
        if db.debug == nil then db.debug = false end
        PrepareRules()
        frame:UnregisterEvent("ADDON_LOADED")
    elseif event == "PLAYER_LEAVING_WORLD" then
        SwitchTo(nil)
    elseif event == "PLAYER_ENTERING_WORLD" then
        current = nil
        Evaluate(true)
        if not frame.ticker then
            frame.ticker = C_Timer.NewTicker(1, function() Evaluate(false) end)
        end
    else
        Evaluate(false)
    end
end)

------------------------------------------------------------------------
-- Slash-Befehle
------------------------------------------------------------------------
SLASH_AMBIENTPLUS1 = "/ap"
SLASH_AMBIENTPLUS2 = "/ambientplus"
SlashCmdList.AMBIENTPLUS = function(msg)
    local cmd, rest = (msg or ""):match("^%s*(%S*)%s*(.-)%s*$")
    cmd = cmd:lower()

    if cmd == "on" then
        db.enabled = true
        current = nil
        Evaluate(true)
        Print("aktiviert.")
    elseif cmd == "off" then
        SwitchTo(nil)
        db.enabled = false
        Print("deaktiviert.")
    elseif cmd == "info" then
        local st = GetState()
        Print(("Zone: %s | Subzone: %s"):format(st.zone, st.subzone))
        Print("MapIDs: " .. (#st.mapChain > 0 and table.concat(st.mapChain, " > ") or "-"))
        Print(("Innen: %s | Schwimmen: %s | Erholung: %s | Nacht: %s"):format(
            tostring(st.indoors), tostring(st.swimming), tostring(st.resting), tostring(st.night)))
        Print("Aktive Umgebung: " .. tostring(current or "keine")
            .. (forcedEnv and " (erzwungen)" or ""))
    elseif cmd == "debug" then
        db.debug = not db.debug
        Print("Debug " .. (db.debug and "an" or "aus"))
    elseif cmd == "test" then
        if rest == "" then
            forcedEnv = nil
            Print("Test beendet, automatische Erkennung aktiv.")
        elseif ns.Environments[rest] then
            forcedEnv = rest
            Print("Erzwinge Umgebung: " .. rest)
        else
            local names = {}
            for k in pairs(ns.Environments) do names[#names + 1] = k end
            table.sort(names)
            Print("Unbekannt. Verfügbar: " .. table.concat(names, ", "))
            return
        end
        Evaluate(true)
    elseif cmd == "restart" then
        Restart()
        Print("neu gestartet.")
    else
        Print("Befehle: /ap on | off | info | debug | test <umgebung> | test | restart")
    end
end
