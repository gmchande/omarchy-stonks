import QtQuick
import Quickshell
import Quickshell.Io
import "Release.js" as Release
import "Commands.js" as Commands

// Watches manifest.json for version bumps and defers reading .git/config (and
// triggering the GitHub release check) until a panel or window first opens.
Item {
  id: root

  property string pluginId: ""
  property bool updatable: false
  property bool gitChecked: false
  property string runningVersion: ""
  property string newVersion: ""
  property string mainVersion: ""
  readonly property string releasedVersion: Release.isNewer(mainVersion, runningVersion) ? mainVersion : ""

  function rereadManifest() {
    reread.tries = 0
    readManifest()
  }

  // Called when a panel or window opens: rereads manifest.json and lazily
  // checks .git/config on first open so cold boot does zero update I/O.
  function check() {
    rereadManifest()
    if (!root.gitChecked && root.pluginId !== "") {
      root.gitChecked = true
      gitConfig.path = Quickshell.env("HOME") + "/.config/omarchy/plugins/" + root.pluginId + "/.git/config"
    }
  }

  function readManifest() {
    manifest.reload()
  }

  function takeManifest(text) {
    var version = ""
    try { version = String(JSON.parse(text).version || "") } catch (e) {}
    if (version === "") {
      if (reread.tries < 4) {
        reread.tries++
        reread.restart()
      }
      return
    }
    if (runningVersion === "") runningVersion = version
    newVersion = version !== runningVersion ? version : ""
  }

  function restart() {
    if (restartCooldown.running) return
    restartCooldown.start()
    restartShell.startDetached()
  }

  function update(restart) {
    if (updateCooldown.running) return
    var cmd = Commands.update(root.pluginId, restart)
    if (cmd.length === 0) return
    updateCooldown.start()
    if (restart) updateAndRestart.startDetached()
    else updatePlugin.startDetached()
  }

  readonly property bool restartCooling: restartCooldown.running

  Timer { id: restartCooldown; interval: 2000 }
  Timer { id: updateCooldown; interval: 2000 }

  Component.onCompleted: {
    takeManifest(manifest.text())
    manifest.blockLoading = false
  }
  onPluginIdChanged: {
    root.updatable = false
    root.gitChecked = false
    gitConfig.path = ""
  }

  FileView {
    id: manifest
    path: Qt.resolvedUrl("manifest.json")
    blockLoading: true
    watchChanges: true
    printErrors: false
    onLoaded: root.takeManifest(manifest.text())
    onLoadFailed: root.takeManifest("")
    onFileChanged: root.rereadManifest()
  }

  FileView {
    id: gitConfig
    path: ""
    preload: true
    blockLoading: false
    printErrors: false
    onLoaded: {
      var bytes = gitConfig.data().byteLength
      var text = String(gitConfig.text() || "")
      root.updatable = bytes <= 16384 && Commands.wholeText(text, bytes) && Release.updatesFromMain(text)
    }
    onLoadFailed: root.updatable = false
  }

  Timer {
    id: reread
    property int tries: 0
    interval: 250
    onTriggered: root.readManifest()
  }

  Process {
    id: restartShell
    command: ["omarchy", "restart", "shell"]
  }

  Process {
    id: updatePlugin
    command: Commands.update(root.pluginId, false)
  }

  Process {
    id: updateAndRestart
    command: Commands.update(root.pluginId, true)
  }
}
