pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Services.Pipewire
import qs.Commons as Commons
import "ChartSound.js" as ChartSound
import "Commands.js" as Commands
import "Market.js" as Market

// The sounds, each in the look's voice: action feedback, chart replays, scrub
// chimes (`ChartSound`), and the market open/close bell. Generated lazily on
// demand with one waking lead-in (0 ms awake, 150 ms waking) under a versioned
// cache prefix (`v1-`), with zero startup spawns or pre-generation timers.
// Microphone recording is read in-process from `Quickshell.Services.Pipewire`.
Item {
  id: root

  property var service: null
  property bool turnedOn: false
  property bool retro: false
  property bool surfaceOpen: false
  property var files: null
  readonly property string folder: files ? files.folder : ""
  readonly property string replayPath: folder + "/v1-replay.wav"
  readonly property string silencePath: folder + "/v1-silence.wav"
  readonly property string voice: retro ? "retro" : "smooth"
  readonly property string cachePrefix: "v1-"

  // Market open/close bell on the stock you last looked at.
  property var pipewireNodes: undefined
  property int bellHeardAt: 0
  function initBellClock() { if (service && bellHeardAt === 0) bellHeardAt = service.now }
  Component.onCompleted: initBellClock()
  onServiceChanged: initBellClock()
  readonly property bool bellWanted: turnedOn && (!service || !service.screensOff)
  Connections {
    target: root.service
    function onNowChanged() {
      var before = root.bellHeardAt
      if (root.service.now <= before) return
      root.bellHeardAt = root.service.now
      if (!root.bellWanted) return
      var quote = root.service.quotes[root.service.featuredSymbol]
      if (Market.bellBetween(quote, before, root.service.now, root.service.calendars) !== "")
        root.ring(function() { return root.bellWanted })
    }
  }

  readonly property bool keepingAwake: turnedOn && (scrubHeld || replaysWaiting.length > 0)
  property bool scrubHeld: false
  property var replayOwner: null
  property var madeThisRun: ({})

  readonly property string chimeNames:
    "v1-chime-smooth-[0-9].wav|v1-chime-smooth-10.wav|v1-chime-lead150-smooth-[0-9].wav|v1-chime-lead150-smooth-10.wav|"
    + "v1-chime-retro-[0-9].wav|v1-chime-retro-10.wav|v1-chime-lead150-retro-[0-9].wav|v1-chime-lead150-retro-10.wav"

  readonly property int chimeGap: 45
  property real lastChime: 0
  property int waiting: -1

  readonly property int leadIn: ChartSound.LEAD_IN
  property real asleepAfter: 0
  property real wokeAt: 0
  property real awakeAt: 0

  readonly property var captureStreams: {
    var nodes = Pipewire.nodes ? Pipewire.nodes.values : []
    var out = []
    for (var i = 0; i < nodes.length; i++)
      if (nodes[i] && nodes[i].isStream && nodes[i].isSink === false) out.push(nodes[i])
    return out
  }
  PwObjectTracker { objects: root.captureStreams }

  function micRecording(nodeList) {
    var nodes = nodeList !== undefined ? nodeList : (pipewireNodes !== undefined ? pipewireNodes : (Pipewire.nodes ? Pipewire.nodes.values : []))
    var audioNodes = Commons.AudioNodes
    var names = []
    for (var i = 0; i < nodes.length; i++)
      if (nodes[i] && nodes[i].name) names.push(String(nodes[i].name))
    for (var j = 0; j < nodes.length; j++) {
      var n = nodes[j]
      if (!n || !n.isStream || n.isSink !== false || (n.audio && n.audio.muted)) continue
      var name = String(n.name || "")
      var shellMeter = audioNodes ? audioNodes.isShellLevelMeter(name)
        : (name === "quickshell" || name === "quickshell-peak-monitor")
      if (shellMeter) continue
      if (audioNodes && audioNodes.platformHides(name, names)) continue
      return true
    }
    return false
  }

  function starting() {
    var now = Date.now()
    if (now >= asleepAfter) {
      wokeAt = now
      awakeAt = -1
    }
    asleepAfter = Math.max(asleepAfter, now + 4000)
    return ChartSound.leadInAt(now, output())
  }

  function output() {
    return { wokeAt: wokeAt, awakeAt: awakeAt, asleepAfter: asleepAfter, silenceRunning: silence.running }
  }

  function awake(now) {
    return ChartSound.outputAwake(now, output())
  }

  function scrubMoved() {
    scrubHeld = true
    afterScrub.restart()
  }

  function bundled(look, name) {
    return Commands.pluginPath(Qt.resolvedUrl("sounds/" + look + "/" + name + ".wav"), Quickshell.shellDir)
  }

  function fileOf(look, what, lead) {
    if (typeof what !== "number") return cachePrefix + "lead-" + look + "-" + what + ".wav"
    return cachePrefix + "chime-" + (lead ? "lead" + lead + "-" : "") + look + "-" + what + ".wav"
  }

  property int playGen: 0
  function play(name) {
    if (!turnedOn) return
    replayOwner = null
    var lead = starting() > 0
    if (lead && files) {
      var file = fileOf(voice, name, leadIn)
      if (madeThisRun[file]) {
        playGen++
        start(folder + "/" + file)
        return
      }
      var look = voice
      var gen = ++playGen
      ensureWritten(look, name, leadIn, function(ok, path) {
        if (!root.turnedOn || root.playGen !== gen) return
        root.start(ok ? path : root.bundled(look, name))
      })
      return
    }
    playGen++
    start(bundled(voice, name))
  }

  property var replaysWaiting: []
  function whenAwake(owner, go) {
    replaysWaiting = replaysWaiting.filter(function(w) { return w.owner !== owner })
    if (!turnedOn || awake(Date.now())) return go()
    replaysWaiting = replaysWaiting.concat([{ owner: owner, go: go, since: Date.now() }])
    replayWait.start()
  }
  Timer {
    id: replayWait
    interval: 50
    repeat: true
    onTriggered: {
      if (root.replaysWaiting.length === 0) return stop()
      var now = Date.now()
      var ready = !root.turnedOn || root.awake(now)
      var due = root.replaysWaiting.filter(function(w) { return ready || now - w.since >= 1500 })
      if (due.length === 0) return
      due.forEach(function(w) { w.go() })
      root.replaysWaiting = root.replaysWaiting.filter(function(w) { return due.indexOf(w) < 0 })
      if (root.replaysWaiting.length === 0) stop()
    }
  }

  property var replayMade: null
  function playReplay(owner, chart) {
    if (!turnedOn) return
    starting()
    var made = { retro: retro, chart: retro ? chart.grid : chart.geometry, from: chart.from, to: chart.to, seconds: chart.seconds }
    var last = replayMade
    if (last && last.retro === made.retro && last.chart === made.chart && last.from === made.from
        && last.to === made.to && last.seconds === made.seconds) {
      playGen++
      replayOwner = owner
      start(replayPath)
      return
    }
    var sound = retro ? ChartSound.retro(chart.grid, chart.from, chart.to, chart.seconds)
      : ChartSound.smooth(chart.geometry, chart.from, chart.to, chart.seconds)
    var gen = ++playGen
    replayOwner = owner
    files.writeAsync(replayPath, ChartSound.wav(sound), function(ok) {
      if (!ok || !root.turnedOn || root.playGen !== gen || root.replayOwner !== owner) return
      root.replayMade = made
      root.start(root.replayPath)
    })
  }

  function stopReplay(owner) {
    if (!owner) return
    replaysWaiting = replaysWaiting.filter(function(w) { return w.owner !== owner })
    if (owner !== replayOwner) return
    playGen++
    replayOwner = null
    player.running = false
  }

  function chime(bar) {
    if (!turnedOn) return
    if (!Number.isInteger(bar) || bar < 0) {
      chimeWait.stop()
      waiting = -1
      return
    }
    var wait = lastChime + chimeGap - Date.now()
    if (wait <= 0) return strike(bar)
    waiting = bar
    if (!chimeWait.running) {
      chimeWait.interval = Math.ceil(wait)
      chimeWait.start()
    }
  }

  function strike(bar) {
    chimeWait.stop()
    waiting = -1
    lastChime = Date.now()
    if (!root.surfaceOpen) {
      root.chimerUsed = true
      chimeIdle.restart()
    }
    var lead = starting()
    var file = fileOf(voice, bar, lead)
    if (madeThisRun[file]) {
      if (chimer.running) chimer.write(file + "\n")
      return
    }
    ensureWritten(voice, bar, lead, function(ok) {
      if (ok && root.turnedOn && chimer.running) chimer.write(file + "\n")
    })
  }

  function ensureWritten(look, what, lead, done) {
    var file = fileOf(look, what, lead)
    var path = folder + "/" + file
    if (madeThisRun[file]) {
      if (done) done(true, path)
      return
    }
    if (!files || folder === "") {
      if (done) done(false, path)
      return
    }
    var saveBytes = function(bytes) {
      if (!bytes) {
        if (done) done(false, path)
        return
      }
      files.writeAsync(path, lead ? ChartSound.withLeadIn(bytes, lead) : bytes, function(landed) {
        if (landed) madeThisRun[file] = true
        if (done) done(landed, path)
      })
    }
    if (typeof what === "number") saveBytes(ChartSound.wav(ChartSound.chime(look === "retro", what)))
    else loadBundled(look, what, saveBytes)
  }

  property var bundledQueue: []
  property var bundledActive: null
  function loadBundled(look, name, done) {
    root.bundledQueue.push({ path: bundled(look, name), done: done })
    if (!root.bundledActive) root.nextBundled()
  }
  function nextBundled() {
    if (root.bundledActive) return
    if (root.bundledQueue.length === 0) { bundledFile.path = ""; return }
    root.bundledActive = root.bundledQueue.shift()
    bundledFile.path = ""
    bundledFile.path = root.bundledActive.path
  }
  FileView {
    id: bundledFile
    preload: true
    blockLoading: false
    printErrors: false
    onLoaded: {
      var job = root.bundledActive
      var bytes = bundledFile.data()
      root.bundledActive = null
      if (job && job.done) job.done(bytes)
      Qt.callLater(root.nextBundled)
    }
    onLoadFailed: {
      var job = root.bundledActive
      root.bundledActive = null
      if (job && job.done) job.done(null)
      Qt.callLater(root.nextBundled)
    }
  }

  onTurnedOnChanged: {
    if (turnedOn) return
    playGen++
    replayOwner = null
    player.running = false
    chimeWait.stop()
    chimeIdle.stop()
    chimerUsed = false
    waiting = -1
  }

  Timer {
    id: chimeWait
    onTriggered: {
      var bar = root.waiting
      root.waiting = -1
      if (bar >= 0) root.strike(bar)
    }
  }

  function start(file) {
    player.exec(Commands.bounded(4, ["pw-play", "--media-role", "Notification", "--latency", "30ms", file]))
  }

  Process { id: player }

  property bool silenceReady: false
  Timer { id: afterScrub; interval: 1000; onTriggered: root.scrubHeld = false }
  function startSilence() {
    if (!root.keepingAwake || !root.files || root.folder === "" || silence.running) return
    if (root.silenceReady) { silence.running = true; return }
    root.files.writeAsync(root.silencePath, ChartSound.silenceWav(2), function(ok) {
      if (!ok) return
      root.silenceReady = true
      if (root.keepingAwake && !silence.running) silence.running = true
    })
  }
  onKeepingAwakeChanged: {
    if (keepingAwake) startSilence()
    else silence.running = false
  }
  Process {
    id: silence
    property int code: -1
    command: root.silencePath !== "" ? Commands.bounded(4, ["pw-play", "--media-role", "Notification", "--latency", "30ms", root.silencePath]) : []
    onExited: function(exitCode) { silence.code = exitCode }
    onRunningChanged: {
      if (running) {
        root.starting()
        if (root.awakeAt < 0) root.awakeAt = Date.now()
        root.asleepAfter = Infinity
        return
      }
      var renewed = silence.code === 0 && root.keepingAwake
      silence.code = -1
      root.asleepAfter = Date.now() + (root.keepingAwake && !renewed ? 0 : 4000)
      if (renewed) Qt.callLater(function() { if (root.keepingAwake) root.startSilence() })
      else if (root.keepingAwake) silenceAgain.restart()
    }
  }
  Timer {
    id: silenceAgain
    interval: 2000
    onTriggered: if (root.keepingAwake && !silence.running) root.startSilence()
  }

  // Quiet under Omarchy's Do Not Disturb or while an app records from a mic.
  property var listeningWanted: null
  function ring(wanted) {
    if (!turnedOn || root.listeningWanted !== null || root.micRecording()) return
    root.listeningWanted = wanted
  }

  Loader {
    active: root.listeningWanted !== null
    sourceComponent: Process {
      id: listening
      property int code: -1
      command: Commands.dndCheck()
      stdout: StdioCollector { id: answer }
      Component.onCompleted: running = true
      onExited: function(exitCode) { code = exitCode }
      onRunningChanged: {
        if (running) return
        var wanted = root.listeningWanted
        var ok = !!wanted && wanted() && code === 0 && String(answer.text || "").trim() === "off" && !root.micRecording()
        root.listeningWanted = null
        if (ok) root.play("bell")
      }
    }
  }

  property bool chimerUsed: false
  Timer { id: chimeIdle; interval: 5000; onTriggered: root.chimerUsed = false }
  Process {
    id: chimer
    running: root.turnedOn && (root.surfaceOpen || root.chimerUsed)
    stdinEnabled: true
    command: Commands.chimePlayer(root.chimeNames, root.folder)
  }
}
