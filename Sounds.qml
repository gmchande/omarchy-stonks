pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Io
import "ChartSound.js" as ChartSound
import "Commands.js" as Commands
import "Waking.js" as Waking
// The sounds, each in the look's voice: what you just did, a replay, the
// chimes as a scrub crosses the chart's bars (`ChartSound`), and the market's
// bell (`Bell`). One sound plays at a time, a new one stopping the last; the
// chimes overlap. `pw-play` plays them at the system's volume. The surfaces
// and the bell say when; this knows only how.
Item {
  id: root

  property bool turnedOn: false
  property bool retro: false
  // An output asleep wakes as a sound starts, and cuts or delays it, so it is
  // kept awake while a scrub moves, for 1 s after, and while a replay waits
  // for it. Never longer: headphones go to whichever computer plays.
  readonly property bool keepingAwake: turnedOn && (scrubHeld || replaysWaiting.length > 0)
  // Its own flag, since the timer's restart turns `running` off and on.
  property bool scrubHeld: false
  // So a replay's end stops only its own sound.
  property var replayOwner: null
  // `OwnerOnly`, which writes the replay's and the chimes' files.
  property var files: null
  readonly property string folder: files ? files.folder : ""
  readonly property string replayPath: folder + "/replay.wav"
  readonly property string voice: retro ? "retro" : "smooth"
  // The cache's files that hold the current sound: written this run, or left
  // current by an earlier one (`takeSurvey`).
  property var madeThisRun: ({})
  // Each look's md5 of what its files are made from (`takeSurvey`), which its
  // `stamp-<look>` holds once all its files do; and whether this run's writes
  // all "landed" or one "failed". A stamp over a failed write would keep the
  // old sound for good.
  property var sources: ({})
  property var rewrote: ({})
  property bool surveyed: false
  readonly property var fixedSounds: ["add", "remove", "undo", "shutter", "bell"]
  // In ms (`Waking.leadInAt`).
  readonly property var leadSteps: [30, 60, 90, 120, 150]
  // The chimes' player's `case` patterns.
  readonly property string chimeNames: {
    var names = []
    ;["smooth", "retro"].forEach(function(look) {
      [""].concat(leadSteps.map(function(ms) { return "lead" + ms + "-" })).forEach(function(lead) {
        names.push("chime-" + lead + look + "-[0-9].wav", "chime-" + lead + look + "-10.wav")
      })
    })
    return names.join("|")
  }
  // A bar struck sooner waits, and the latest waiting wins.
  readonly property int chimeGap: 45
  property real lastChime: 0
  property int waiting: -1

  // A sound that may wake an output opens with up to 150 ms of silence, for
  // the waking to eat. PipeWire sleeps an output after 5 s of nothing; Stonks
  // hears only its own sounds, so it counts the output asleep 4 s after its
  // last. Laptop speakers wake in 135 to 182 ms, Bluetooth slower
  // (`Waking.js`).
  readonly property int leadIn: Waking.LEAD_IN
  property real asleepAfter: 0
  property real wokeAt: 0
  // 0 before the output first woke, -1 while it wakes and nothing has said so.
  property real awakeAt: 0

  function starting() {
    var now = Date.now()
    if (now >= asleepAfter) {
      wokeAt = now
      awakeAt = -1
    }
    asleepAfter = Math.max(asleepAfter, now + 4000)
    return Waking.leadInAt(now, output())
  }

  function output() {
    return { wokeAt: wokeAt, awakeAt: awakeAt, asleepAfter: asleepAfter, silenceRunning: silence.running }
  }

  function awake(now) {
    return Waking.outputAwake(now, output())
  }

  function scrubMoved() {
    scrubHeld = true
    afterScrub.restart()
  }

  function bundled(look, name) {
    return Commands.pluginPath(Qt.resolvedUrl("sounds/" + look + "/" + name + ".wav"), Quickshell.shellDir)
  }

  // With the whole lead-in when it needs one, from the cache's folder once
  // that is private (`OwnerOnly.made`).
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

  // A replay's sound keeps step with its sweep, so instead of a lead-in it
  // waits for the output to be awake, 1.5 s at most. `go` starts it.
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

  // The file is written whole before `pw-play` starts, and lands by a rename,
  // so a player still reading the last one keeps it. The same replay again
  // plays its file again: making it holds a retro start about 10 ms longer.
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

  // One still waiting for the output never starts.
  function stopReplay(owner) {
    if (!owner) return
    replaysWaiting = replaysWaiting.filter(function(w) { return w.owner !== owner })
    if (owner !== replayOwner) return
    playGen++
    replayOwner = null
    player.running = false
  }

  // `bar` is 0 to 10 (`ChartSound.barAt`), or -1 where the line lifts.
  function chime(bar) {
    if (!turnedOn) return
    if (bar < 0) {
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
      chimer.write(file + "\n")
      return
    }
    ensureWritten(voice, bar, lead, function(ok) {
      if (ok && root.turnedOn && chimer.running) chimer.write(file + "\n")
    })
  }

  function fileOf(look, what, lead) {
    if (typeof what !== "number") return "lead-" + look + "-" + what + ".wav"
    return "chime-" + (lead ? "lead" + lead + "-" : "") + look + "-" + what + ".wav"
  }

  // Writes a generated or lead-in sound off the shell's thread. A write that
  // didn't land is tried again the next time its sound is wanted.
  function ensureWritten(look, what, lead, done) {
    var file = fileOf(look, what, lead)
    var path = folder + "/" + file
    if (madeThisRun[file]) {
      if (done) done(true, path)
      return
    }
    var saveBytes = function(bytes) {
      if (!bytes) {
        if (rewrote[look] !== "failed") rewrote[look] = "failed"
        if (done) done(false, path)
        return
      }
      files.writeAsync(path, lead ? Waking.withLeadIn(bytes, lead) : bytes, function(landed) {
        if (landed) madeThisRun[file] = true
        if (rewrote[look] !== "failed") rewrote[look] = landed ? "landed" : "failed"
        if (done) done(landed, path)
      })
    }
    if (typeof what === "number") {
      saveBytes(ChartSound.wav(ChartSound.chime(look === "retro", what)))
    } else {
      loadBundled(look, what, saveBytes)
    }
  }

  // Loads bundled WAV files asynchronously off the shell's thread, one at a
  // time so `bundledFile.path` is never switched mid-load.
  property var bundledQueue: []
  property var bundledActive: null
  function loadBundled(look, name, done) {
    root.bundledQueue.push({ path: bundled(look, name), done: done })
    if (!root.bundledActive) root.nextBundled()
  }
  function nextBundled() {
    if (root.bundledActive) return
    if (root.bundledQueue.length === 0) {
      bundledFile.path = ""
      return
    }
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

  function aheadOf(look) {
    var list = []
    for (var bar = 0; bar < 11; bar++) {
      list.push([bar, 0])
      leadSteps.forEach(function(ms) { list.push([bar, ms]) })
    }
    fixedSounds.forEach(function(name) { list.push([name, leadIn]) })
    return list
  }

  // A look's files are written ahead one every 100 ms, so a scrub after the
  // first few seconds writes none: back to back, smooth's eleven chimes hold
  // the shell's thread 80 ms.
  property bool aheadWriting: false
  onTurnedOnChanged: {
    if (!turnedOn) {
      playGen++
      replayOwner = null
      player.running = false
      chimeWait.stop()
      chimeIdle.stop()
      chimerUsed = false
      waiting = -1
    }
    ahead.restart()
  }
  onVoiceChanged: ahead.restart()
  Component.onCompleted: ahead.restart()
  Timer {
    id: ahead
    interval: 100
    repeat: true
    onTriggered: {
      if (!root.turnedOn) return stop()
      if (!root.surveyed) {
        if (root.folder !== "" && !survey.running) survey.running = true
        return
      }
      // The files ahead wait for the folder to be private (`QuotesCache.made`),
      // which starts them again once lazily created.
      if (!root.files.made) {
        root.files.makeFolder()
        return stop()
      }
      if (root.aheadWriting) return
      var look = root.voice
      var due = root.aheadOf(look).filter(function(f) { return !root.madeThisRun[root.fileOf(look, f[0], f[1])] })
      // A write that didn't land ends the run: it's tried again when its sound is wanted.
      if (due.length > 0) {
        root.aheadWriting = true
        root.ensureWritten(look, due[0][0], due[0][1], function(ok) {
          root.aheadWriting = false
          if (!ok) ahead.stop()
        })
        return
      }
      stop()
      // Last, so no file is newer than the stamp that vouches for it.
      if (root.rewrote[look] === "landed" && root.sources[look]) root.files.writeAsync(root.folder + "/stamp-" + look, root.sources[look] + "\n")
      delete root.rewrote[look]
    }
  }
  Connections {
    target: root.files
    function onMadeChanged() { ahead.restart() }
  }

  // Once a run (`Commands.soundSurvey`). Read as `running` falls, since a
  // command that fails to start never exits.
  Process {
    id: survey
    command: Commands.soundSurvey(Commands.pluginPath(Qt.resolvedUrl("."), Quickshell.shellDir), root.folder)
    stdout: StdioCollector { id: surveyAnswer }
    onRunningChanged: if (!running) root.takeSurvey(surveyAnswer.text)
  }

  // Without an answer, every file is written ahead.
  function takeSurvey(text) {
    var read = Commands.readSoundSurvey(text, root.fixedSounds.length)
    ;["smooth", "retro"].forEach(function(look) {
      if (!read.sums[look]) return
      root.sources[look] = Qt.md5(read.sums[look].join("\n"))
      if (read.stamps[look] !== root.sources[look]) return
      root.aheadOf(look).forEach(function(f) {
        var file = root.fileOf(look, f[0], f[1])
        if (read.have[file]) root.madeThisRun[file] = true
      })
    })
    root.surveyed = true
  }

  Timer {
    id: chimeWait
    onTriggered: {
      var bar = root.waiting
      root.waiting = -1
      if (bar >= 0) root.strike(bar)
    }
  }

  // exec stops the sound playing. 4 s is twice a replay, the longest, so a
  // stalled PipeWire can't hold one. Every stream asks for 30 ms, which
  // PipeWire rounds down to its 1024-frame quantum, so none moves it: each move
  // puts a Bluetooth output 11 ms further behind, and AirPods go silent once a
  // few seconds of chimes add up.
  function start(file) {
    player.exec(Commands.bounded(4, ["pw-play", "--media-role", "Notification", "--latency", "30ms", file]))
  }

  Process { id: player }

  // The silence: pw-cat reading zeros holds the output open as a sound does,
  // and says "-> streaming" once it reaches it. The output counts as awake
  // while it runs and 4 s after it stops, but not after it ends on its own, as
  // when PipeWire restarts, or fails to start: then it starts again 2 s
  // later. Each ends after `streamSeconds`, so none outlives a shell that
  // dies, and starts again at once if still wanted. What it says is cut at
  // 64 KB, each line handed on as it comes (`Commands.silenceStream`).
  property int streamSeconds: 60
  Timer { id: afterScrub; interval: 1000; onTriggered: root.scrubHeld = false }
  onKeepingAwakeChanged: silence.running = keepingAwake
  Process {
    id: silence
    property int code: -1
    command: Commands.silenceStream(root.streamSeconds)
    stdout: SplitParser {
      onRead: function(line) { if (root.awakeAt < 0 && line.indexOf("-> streaming") >= 0) root.awakeAt = Date.now() }
    }
    onExited: function(exitCode) { silence.code = exitCode }
    // Read as `running` falls, since a command that fails to start never
    // exits.
    onRunningChanged: {
      if (running) {
        root.starting()
        root.asleepAfter = Infinity
        return
      }
      var renewed = silence.code === 124 && root.keepingAwake
      silence.code = -1
      root.asleepAfter = Date.now() + (root.keepingAwake && !renewed ? 0 : 4000)
      if (renewed) Qt.callLater(function() { silence.running = root.keepingAwake })
      else if (root.keepingAwake) silenceAgain.restart()
    }
  }
  Timer {
    id: silenceAgain
    interval: 2000
    onTriggered: if (root.keepingAwake && !silence.running) silence.running = true
  }

  // Quiet under Omarchy's Do Not Disturb, asked as Omarchy's toggle asks it,
  // and while an app records from a microphone, as a call does. A shell that
  // doesn't answer keeps the bell quiet.
  // `pw-dump` runs to about half a megabyte; one that times out, fails or
  // passes 4 MB counts as recording. Both stop within 7 s, before the next bell.
  // `wanted` says, as they stop, whether the bell is still wanted then.
  property var listeningWanted: null
  function ring(wanted) {
    if (!turnedOn || root.listeningWanted !== null) return
    root.listeningWanted = wanted
  }

  // `Commands.bellCheck`, and `Commands.recording`. Built only while a bell
  // check runs so `pw-dump`'s stdout buffer (0.5-4 MB) is freed immediately.
  Loader {
    active: root.listeningWanted !== null
    sourceComponent: Process {
      id: listening
      property int code: -1
      command: Commands.bellCheck()
      stdout: StdioCollector { id: answer }
      Component.onCompleted: running = true
      onExited: function(exitCode) { code = exitCode }
      onRunningChanged: {
        if (running) return
        var wanted = root.listeningWanted
        var ok = !!wanted && wanted() && code === 0 && answer.data.byteLength <= 4000000 && !Commands.recording(answer.text)
        root.listeningWanted = null
        if (ok) root.play("bell")
      }
    }
  }

  // One shell while sounds are on and a surface is open (or a chime just
  // played), rather than keeping an idle shell alive 24/7 (`Commands.chimePlayer`).
  property bool surfaceOpen: false
  property bool chimerUsed: false
  Timer {
    id: chimeIdle
    interval: 5000
    onTriggered: root.chimerUsed = false
  }
  Process {
    id: chimer
    running: root.turnedOn && (root.surfaceOpen || root.chimerUsed)
    stdinEnabled: true
    command: Commands.chimePlayer(root.chimeNames, root.folder)
  }
}
