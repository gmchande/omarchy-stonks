import QtQuick
import QtQuick.Shapes
import Quickshell
import qs.Commons as Commons
import qs.Commons
import "Cells.js" as Cells
import "Layout.js" as Layout

// Named to dodge QtQuick.Sprite. Rendered as GPU vector geometry (ShapePath)
// so pixel-art animals stay razor-sharp at every scale (1x–4x) and across live
// display scale switches without allocating Canvas textures.
QtObject {
  component Sprite: Shape {
    id: sprite

    property var pixels: []
    property int columns: 20
    property int rows: 14
    property color color: Commons.Color.foreground
    // Pixels to the window unit the cells snap to: the screen's ratio in the
    // screenshot, whose units are fractions of its pixels.
    property real pixelRatio: 1
    // Device pixels to the window unit, which Screen.devicePixelRatio rounds up
    // at a fractional scale.
    readonly property var window: QsWindow.window
    property real deviceRatio: window ? window.devicePixelRatio : 1
    // The animals' eyes, whose cells keep their shape at every scale.
    readonly property int eyeColumn: 6
    readonly property int eyeRow: rows - 8
    readonly property bool painted: visible

    implicitWidth: width
    implicitHeight: height

    readonly property string svgPath: {
      if (!pixels || pixels.length === 0 || width <= 0 || height <= 0 || columns <= 0 || rows <= 0) return ""
      // A hair over, so 8 pixels reached through thirds stay 8, not 7.
      var size = Math.floor(Math.min(width / columns, height / rows) * pixelRatio + 1e-6) / pixelRatio
      if (size * pixelRatio < 1) return ""
      var across = Cells.snappedEdges(columns, size * deviceRatio, eyeColumn, true)
      var down = Cells.snappedEdges(rows, size * deviceRatio, eyeRow, false)
      // Off the half pixel a centred sprite can start on, where an edge would
      // run through pixels' middles and each cell round its own way.
      var ox = Math.floor((width * deviceRatio - across[columns]) / 2 + 1e-6) + 1 / 32
      var oy = Math.floor((height * deviceRatio - down[rows]) / 2 + 1e-6) + 1 / 32
      var parts = []
      for (var i = 0; i < pixels.length; i++) {
        var p = pixels[i]
        parts.push("M" + (ox + across[p.x]) + "," + (oy + down[p.y]) + "H" + (ox + across[p.x + 1])
          + "V" + (oy + down[p.y + 1]) + "H" + (ox + across[p.x]) + "z")
      }
      return parts.join("")
    }

    // The path is in device pixels, since Qt rounds a path's points to 1/32 of
    // its own unit.
    transform: Scale { xScale: 1 / sprite.deviceRatio; yScale: 1 / sprite.deviceRatio }

    ShapePath {
      strokeWidth: -1
      strokeColor: "transparent"
      fillColor: sprite.color
      PathSvg { path: sprite.svgPath }
    }
  }

  component Bar: Item {
    id: barAnimal
    property string kind: ""
    property color upColor
    property color downColor
    property color plainColor
    property int cell: 1
    readonly property int columns: Cells.BULL_SPRITE[0].length
    readonly property int rows: Cells.BULL_SPRITE.length - 1

    // Mid-turn, the columns left of `turnedColumns` show `turnKind`, the rest
    // `fromKind`.
    property real turn: 1
    readonly property bool turning: step.running
    readonly property int turnedColumns: turning ? Math.round(turn * columns) : columns
    property string turnKind: ""
    property string fromKind: ""

    NumberAnimation { id: step; target: barAnimal; property: "turn"; duration: Layout.duration(Style, 200); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }

    // The animals turn into each other: to or from no animal, or
    // out of sight, it changes at once. A turn reversed mid-step heads back from
    // where it is, never queued.
    function turnTo(now, was) {
      var to
      if (now === "" || !visible) return settle()
      if (!step.running) {
        if (was === "" || now === was) return
        fromKind = was
        turnKind = now
        turn = 0
        to = 1
      } else if (now === fromKind) to = 0
      else {
        turnKind = now
        to = 1
      }
      if (step.running && step.to === to) return
      step.stop()
      step.to = to
      step.start()
    }

    function settle() {
      step.stop()
      turn = 1
    }
    onVisibleChanged: if (!visible) settle()

    function inkOf(k) { return k === "bull" ? upColor : k === "bear" ? downColor : plainColor }

    implicitWidth: columns * cell
    implicitHeight: rows * cell

    Item {
      id: barShow
      readonly property string shows: barAnimal.turning ? barAnimal.turnKind : barAnimal.kind
      visible: shows !== ""
      width: barAnimal.turnedColumns * barAnimal.cell
      height: barAnimal.height
      clip: barAnimal.turning

      Sprite {
        width: barAnimal.width
        height: barAnimal.height
        columns: barAnimal.columns
        rows: barAnimal.rows
        pixels: Cells.barSpriteFor(barShow.shows !== "bear")
        color: barAnimal.inkOf(barShow.shows)
      }
    }

    Item {
      id: turnOutClip
      visible: barAnimal.turning
      x: barAnimal.turnedColumns * barAnimal.cell
      width: barAnimal.width - x
      height: barAnimal.height
      clip: true

      Sprite {
        x: -barAnimal.turnedColumns * barAnimal.cell
        width: barAnimal.width
        height: barAnimal.height
        columns: barAnimal.columns
        rows: barAnimal.rows
        pixels: Cells.barSpriteFor(barAnimal.fromKind !== "bear")
        color: barAnimal.inkOf(barAnimal.fromKind)
      }
    }
  }

  component Header: Item {
    id: headerAnimal
    objectName: "animal"

    // `kind` is "bull", "bear", "plain" (no move known yet: the bull in plain
    // ink) or "" (a flat day), and `chart` what it reads: a turn on the same
    // chart crossfades in smooth, any other change is at once, but another
    // stock (`stock`) crosses over on the switch's beat (`crossing`). `asleep`
    // is its market resting; `bell`, that the clock alone changed that, so the
    // eyes close or open over 320 ms;
    property var animal: ({ kind: "", chart: "", stock: "", asleep: false, bell: false })
    // How far another stock's animal has come, 0 to 1 (`ChartMotion.arrival`):
    // smooth fades the cells that change, retro wipes them in a column at a
    // time from the left. Never a turn, which says the stock's own day turned,
    // nor the bell's eyes: it arrives as it is.
    property real crossing: 1
    property Look look
    // While the panel or window shows (`seen`), the animal greets you at each
    // open and then fidgets ever more rarely (`Cells.fidgetMove`); asleep, its
    // eyes stay shut. Only its own cells change. A close holds its pose through
    // the fade; with the shell's animations off, or no animal, it sits still.
    property bool seen: false
    // Closing: the turn and the eyes stop where they are.
    property bool still: false

    signal replayRequested()
    // The market's bell rang, the eyes closing or (`woke`) opening: what else
    // changes with the bell keeps to their beat (`Header`).
    signal rang(bool woke)

    readonly property string kind: animal ? animal.kind : ""
    // The chart the animal last showed: a change on it is a turn.
    property string shownChart: ""
    property bool shownAsleep: false
    // How far the eyes have closed, 0 to 1, evenly in time. A wake steps from
    // shut, so the lids are half way at the middle of either move (`lids`: 0
    // open, 1 half, 2 shut).
    property real closing: 0
    property bool waking: false
    readonly property real moved: waking ? 1 - closing : closing
    readonly property int steps: moved >= 1 ? 2 : moved >= 0.5 ? 1 : 0
    readonly property int lids: waking ? 2 - steps : steps

    // Moves begun since the open; the steps of the one playing or next, and
    // which is drawn, -1 being still.
    property int fidgetMoves: 0
    property var fidgetSteps: []
    property int fidgetStep: -1
    readonly property bool fidgeting: seen && kind !== "" && !Style.reduceMotion
    readonly property var fidget: fidgetStep >= 0 ? fidgetSteps[fidgetStep] : ({})
    // Plain values, so a step that changes neither draws nothing.
    readonly property bool pricked: !!fidget.pricked
    readonly property int drawnLids: fidget.blink ? 2 : lids
    function fidgetAnew() {
      fidgetMoves = 0
      fidgetNext()
    }
    // Still, until the next move.
    function fidgetNext() {
      var move = Cells.fidgetMove(fidgetMoves++)
      fidgetStep = -1
      fidgetSteps = move.steps
      fidgetClock.interval = move.wait
      if (fidgeting) fidgetClock.restart()
      else fidgetClock.stop()
    }
    property bool destroying: false
    Component.onDestruction: { destroying = true; fidgetClock.stop(); shutting.stop() }
    // Each open starts with the greeting, running or not.
    onSeenChanged: {
      if (seen) fidgetAnew()
      else if (!destroying) Qt.callLater(function() { if (!headerAnimal.destroying && !headerAnimal.seen && !headerAnimal.still) headerAnimal.settle() })
    }
    onFidgetingChanged: {
      if (seen) fidgetAnew()
      else fidgetClock.stop()
    }
    Connections {
      target: Style
      ignoreUnknownSignals: true
      function onReduceMotionChanged() { if (Style.reduceMotion) headerAnimal.settle() }
    }
    Timer {
      id: fidgetClock
      onTriggered: {
        if (headerAnimal.fidgetStep + 1 < headerAnimal.fidgetSteps.length) {
          headerAnimal.fidgetStep++
          interval = headerAnimal.fidgetSteps[headerAnimal.fidgetStep].ms
          restart()
        } else headerAnimal.fidgetNext()
      }
    }

    function settle() {
      crossLeaving = []
      crossComing = []
      crossStaying = []
      show(false)
      crossFromZ = hasZ
    }

    function show(fade) {
      var k = animal ? animal.kind : ""
      shownChart = animal ? animal.chart : ""
      shownKind = k
      shownStock = animal ? animal.stock : ""
      turn.stop()
      turnBull.to = k === "bull" || k === "plain" ? 1 : 0
      turnBear.to = k === "bear" ? 1 : 0
      if (fade && !look.retro && seen && Layout.duration(Style, 160) > 0) turn.start()
      else {
        bull.opacity = turnBull.to
        bear.opacity = turnBear.to
      }
      sleep(fade)
    }

    function sleep(fade) {
      var asleep = !!(animal && animal.asleep)
      if (fade && asleep === shownAsleep) return
      shownAsleep = asleep
      shutting.stop()
      // The bell owns the eyes: eyes Fidget's blink already shut fall asleep
      // at once, and a fidget under way stops and rests. A rest runs on: a
      // fidget's first blink comes 340 ms in, after the bell's 320 ms.
      var rung = fade && animal.bell
      if (rung && !(asleep && fidget.blink) && seen && Layout.duration(Style, 320) > 0) {
        waking = !asleep
        shutting.from = asleep ? 0 : 1
        shutting.to = asleep ? 1 : 0
        shutting.start()
      } else closing = asleep ? 1 : 0
      if (rung && fidgetStep >= 0) fidgetNext()
      if (rung) rang(!asleep)
    }

    // While still, nothing moves: a change waits for the open's `settle`. The
    // surface works the animal out a piece at a time as a stock arrives, its
    // kind before its chart, so it is taken once those land together: a new
    // kind on the old chart would read as a turn.
    onAnimalChanged: if (!still && !destroying) Qt.callLater(take)
    function take() {
      if (still || destroying) return
      var had = shownChart !== ""
      var before = drawn(shownKind)
      var wasZ = shownKind !== "" && shownAsleep
      var switched = had && !!animal && (animal.stock !== shownStock || animal.chart !== shownChart)
      show(!switched && !!animal && animal.chart === shownChart)
      if (switched) {
        crossFromZ = wasZ
        cross(before, drawn(kind))
      }
    }
    property string shownStock: ""
    property string shownKind: ""
    property bool crossFromZ: false
    readonly property bool hasZ: kind !== "" && shownAsleep
    // Sleep Z crosses in lockstep with the animal on a switch, stays steady when
    // both sides match, and follows the lids on a market bell.
    readonly property real sleepZ: crossing < 1
      ? (crossFromZ === hasZ ? (hasZ ? 1 : 0)
        : look.retro ? Math.round((hasZ ? crossing : 1 - crossing) * 2) / 2
        : (hasZ ? crossing : 1 - crossing))
      : (kind === "" ? 0 : (look.retro ? lids / 2 : closing))

    // The cells of `k` on show, in their ink.
    function drawn(k) {
      if (k === "") return { pixels: [], color: look.upColor }
      var up = k !== "bear"
      return { pixels: Cells.spriteFor(up, drawnLids, pricked), color: k === "plain" ? look.dim : up ? look.upColor : look.downColor }
    }

    // Smooth keeps the cells both share in one ink and fades the rest; retro
    // wipes the whole sprite.
    property var crossLeaving: []
    property var crossComing: []
    property var crossStaying: []
    property color leavingColor: look.upColor
    property color comingColor: look.upColor
    function cross(from, to) {
      var key = function(p) { return p.x + "," + p.y }
      var same = !look.retro && Qt.colorEqual(from.color, to.color)
      var had = {}
      from.pixels.forEach(function(p) { had[key(p)] = true })
      var has = {}
      to.pixels.forEach(function(p) { has[key(p)] = true })
      crossStaying = same ? to.pixels.filter(function(p) { return had[key(p)] }) : []
      crossLeaving = same ? from.pixels.filter(function(p) { return !has[key(p)] }) : from.pixels
      crossComing = same ? to.pixels.filter(function(p) { return !had[key(p)] }) : to.pixels
      leavingColor = from.color
      comingColor = to.color
    }
    readonly property bool crossShown: crossing < 1 && (crossLeaving.length > 0 || crossComing.length > 0)
    property bool crossReady: false
    onCrossShownChanged: if (!crossShown) crossReady = false
    onStillChanged: if (still) {
      if (turn.running) turn.pause()
      if (shutting.running) shutting.pause()
    }

    NumberAnimation { id: shutting; target: headerAnimal; property: "closing"; duration: Layout.duration(Style, 320) }

    width: Style.space(40)
    height: Style.space(28)

    // One layer each, so smooth's turn crossfades between them.
    Item {
      anchors.fill: parent
      visible: !(headerAnimal.crossShown && headerAnimal.crossReady)
      Sprite {
        id: bull
        anchors.fill: parent
        visible: opacity > 0
        pixels: Cells.spriteFor(true, headerAnimal.drawnLids, headerAnimal.pricked)
        color: headerAnimal.kind === "plain" ? headerAnimal.look.dim : headerAnimal.look.upColor
      }
      Sprite {
        id: bear
        anchors.fill: parent
        visible: opacity > 0
        pixels: Cells.spriteFor(false, headerAnimal.drawnLids, headerAnimal.pricked)
        color: headerAnimal.look.downColor
      }
    }

    // Retro's wipe in whole columns of the sprite's 20. Lazy-loaded so the 3
    // cross-transition Canvases allocate only during an active stock switch.
    readonly property real crossEdge: headerAnimal.look.retro ? Math.floor(headerAnimal.crossing * 20) / 20 * width : width
    Loader {
      id: crossLoader
      active: headerAnimal.crossShown
      visible: active
      anchors.fill: parent
      Binding { target: crossLoader.item; when: !!crossLoader.item; property: "owner"; value: headerAnimal }
      sourceComponent: Item {
        id: crossLayer
        property var owner: null
        readonly property bool ready: crossStay.painted && crossLeave.painted && crossCome.painted
        onReadyChanged: if (owner) owner.crossReady = ready
        onOwnerChanged: if (owner) owner.crossReady = ready
        anchors.fill: parent
        Sprite {
          id: crossStay
          anchors.fill: parent
          pixels: crossLayer.owner ? crossLayer.owner.crossStaying : []
          color: crossLayer.owner ? crossLayer.owner.comingColor : Commons.Color.foreground
        }
        Item {
          x: crossLayer.owner && crossLayer.owner.look.retro ? crossLayer.owner.crossEdge : 0
          width: parent.width - x
          height: parent.height
          clip: true
          Sprite {
            id: crossLeave
            x: -parent.x
            width: crossLayer.owner ? crossLayer.owner.width : 0
            height: crossLayer.owner ? crossLayer.owner.height : 0
            opacity: !crossLayer.owner ? 0 : crossLayer.owner.look.retro ? 1 : 1 - crossLayer.owner.crossing
            pixels: crossLayer.owner ? crossLayer.owner.crossLeaving : []
            color: crossLayer.owner ? crossLayer.owner.leavingColor : Commons.Color.foreground
          }
        }
        Item {
          width: crossLayer.owner ? crossLayer.owner.crossEdge : 0
          height: parent.height
          clip: true
          Sprite {
            id: crossCome
            width: crossLayer.owner ? crossLayer.owner.width : 0
            height: crossLayer.owner ? crossLayer.owner.height : 0
            opacity: !crossLayer.owner ? 0 : crossLayer.owner.look.retro ? 1 : crossLayer.owner.crossing
            pixels: crossLayer.owner ? crossLayer.owner.crossComing : []
            color: crossLayer.owner ? crossLayer.owner.comingColor : Commons.Color.foreground
          }
        }
      }
    }

    ParallelAnimation {
      id: turn
      NumberAnimation { id: turnBull; target: bull; property: "opacity"; duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
      NumberAnimation { id: turnBear; target: bear; property: "opacity"; duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
    }

    // The plain bull has no move to replay.
    MouseArea {
      anchors.fill: parent
      enabled: headerAnimal.kind === "bull" || headerAnimal.kind === "bear"
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: headerAnimal.replayRequested()
    }
  }
}
