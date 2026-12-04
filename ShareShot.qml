import QtQuick
import "Share.js" as Share

// A screenshot of the stock on show: the share card built off screen, two
// frames for its canvases to paint, then the camera's shot. Clipped to
// nothing, not hidden: a hidden item's parts read themselves hidden, and
// the retro chart's lit cap falls to its top row.
Item {
  id: root
  width: 0
  height: 0
  clip: true

  property var camera: null
  // While the surface is open; closing before the grab starts drops the card.
  property bool active: true
  property bool shotRequested: false
  // A shot is out, here or from the other surface.
  readonly property bool busy: !camera || camera.busy || String(loader.source) !== ""
  onActiveChanged: if (!active && !shotRequested) loader.source = ""

  // As the picture is taken; `told` says after how the save went, `saved`
  // whether the picture was kept.
  signal shutter()
  signal told(string words, bool saved)

  // `card`: `ShareCard`'s properties.
  function take(card) {
    shotRequested = false
    loader.setSource("ShareCard.qml", card)
  }

  // The other surface may take the camera while this card waits: then this
  // card goes.
  function shoot(card) {
    shotRequested = true
    var shown = Share.subject(card.symbol, card.range, card.words ? card.words.said : "")
    var taken = camera.shoot(card, Share.fileSymbol(card.symbol), function() {
      shotRequested = false
      loader.source = ""
      root.shutter()
    }, function(code) {
      shotRequested = false
      loader.source = ""
      if (code === 1) root.told("Screenshot not saved · the screenshots folder can't be written", false)
      else root.told(code === 0 ? "Copied a screenshot of " + shown : "Saved a screenshot of " + shown + " · copying it failed", true)
    })
    if (!taken) {
      shotRequested = false
      loader.source = ""
    }
  }

  Loader {
    id: loader
    objectName: "shareLoader"
  }

  FrameAnimation {
    id: paintFrames
    objectName: "shareFrames"
    property int frames: 0
    running: loader.status === Loader.Ready && !root.shotRequested
    onRunningChanged: if (running) frames = 0
    onTriggered: if (++frames === 2) root.shoot(loader.item)
  }
}
