import QtQuick
import Quickshell.Hyprland
import Quickshell.Wayland
import "Settings.js" as Settings
import Quickshell.Io
import qs.Commons as Commons
import Quickshell
import "Commands.js" as Commands
import "Format.js" as Format

// The manifest's service entry. The pills and the panel reach its parts
// through `serviceFor(id)`. Sounds and Camera sit behind lazy Loaders so
// silent startups allocate zero audio or screenshot machinery.
Item {
  id: root

  property var shell: null
  property var manifest: null
  property var hyprland: Hyprland
  property var input: idle
  property var wallClock: null
  readonly property string pluginId: manifest && manifest.id && Settings.validPluginId(String(manifest.id))
    ? String(manifest.id) : ""
  readonly property string name: manifest && manifest.name ? String(manifest.name) : ""

  readonly property alias service: dataService
  readonly property alias updates: versionWatch
  readonly property alias trendColors: colors
  readonly property var sounds: speakerLoader.item
  readonly property var camera: shutter
  readonly property alias windowHost: host
  readonly property alias ipc: target

  Service {
    id: dataService
    pluginId: root.pluginId
    wallClock: root.wallClock
    screens: displays
    updatable: versionWatch.updatable
  }

  Updates { id: versionWatch; pluginId: root.pluginId; mainVersion: dataService.mainVersion }

  Look.TrendColors { id: colors }

  // Precompiles Panel.qml and StonksBody.qml on Qt's background QML type-loader
  // thread once cold boot yields, instantiating zero UI items at idle while
  // avoiding a synchronous ~115 ms QML compile stall on the first bar click.
  property var warmedPanelType: null
  Timer {
    id: panelWarmup
    interval: 0
    running: true
    onTriggered: if (!root.warmedPanelType)
      root.warmedPanelType = Qt.createComponent(Qt.resolvedUrl("Panel.qml"), Component.Asynchronous)
  }

  Loader {
    id: speakerLoader
    active: dataService.soundsOn
    source: "Sounds.qml"
  }
  Binding { target: speakerLoader.item; when: !!speakerLoader.item; property: "service"; value: dataService }
  Binding { target: speakerLoader.item; when: !!speakerLoader.item; property: "turnedOn"; value: dataService.soundsOn }
  Binding { target: speakerLoader.item; when: !!speakerLoader.item; property: "surfaceOpen"; value: dataService.openSurfaces.length > 0 }
  Binding { target: speakerLoader.item; when: !!speakerLoader.item; property: "retro"; value: dataService.retro }
  Binding { target: speakerLoader.item; when: !!speakerLoader.item; property: "files"; value: dataService.files }

  Loader {
    id: cameraLoader
    active: false
    source: "Camera.qml"
  }
  Binding { target: cameraLoader.item; when: !!cameraLoader.item; property: "pluginId"; value: root.pluginId }

  QtObject {
    id: shutter
    // Untyped: the shell gives the Loader's Camera a type of its own, so a cast
    // to the `Camera` named here is null.
    readonly property var cam: cameraLoader.item
    readonly property bool busy: cam ? cam.busy : false
    function shoot(item, symbol, taken, done) {
      cameraLoader.active = true
      if (!cam) return false
      cam.pluginId = root.pluginId
      return cam.shoot(item, symbol, taken, done)
    }
  }

  Screens { id: displays; shell: root.shell; hyprland: root.hyprland; input: root.input; watching: host.opened }
  IdleMonitor {
    id: idle
    enabled: displays.waking
    timeout: 1
    respectInhibitors: false
  }

  WindowHost {
    id: host
    hyprland: root.hyprland
    screens: displays
    shell: root.shell
    pluginId: root.pluginId
    name: root.name
    service: dataService
    updates: versionWatch
    sounds: root.sounds
    camera: shutter
    trendColors: colors
  }

  IpcTarget {
    id: target
    shell: root.shell
    pluginId: root.pluginId
    service: dataService
    windowHost: host
    updates: versionWatch
  }

  component Screens: Item {
    id: screens

    property var shell: null
    // Hyprland, handed in (`Plugin`): its monitors, its events and its ask.
    property var hyprland: null
    // The desktop's input, handed in (`Plugin`): `isIdle` turns false as a
    // key or the pointer moves.
    property var input: null
    // The window is open: a special workspace's toggle may hide or show it.
    property bool watching: false

    // A screen's DPMS state and its special workspace come only in Hyprland's
    // answer about monitors (`lastIpcObject`), fresh only when asked. While a
    // screen is off, or a special workspace toggles, any event asks again.
    readonly property var monitors: hyprland ? hyprland.monitors.values : []
    readonly property bool sessionLocked: !!shell && shell.sessionLocked === true
    readonly property bool dpmsOff: monitors.length > 0 && monitors.every(function(m) {
      return !!m.lastIpcObject && m.lastIpcObject.dpmsStatus === false
    })
    readonly property bool screensOff: sessionLocked || dpmsOff
    // Whether one screen is on: off only once Hyprland has said so, as the
    // service asks before each fetch.
    function screenOn(screen) {
      var monitor = screen ? hyprland.monitorFor(screen) : null
      return !monitor || !monitor.lastIpcObject || monitor.lastIpcObject.dpmsStatus !== false
    }
    signal screensAnswered()
    function askScreens() {
      if (screens.monitors.length === 0) return false
      hyprland.refreshMonitors()
      return true
    }
    Instantiator {
      model: screens.monitors.map(function(m) { return { monitor: m, owner: screens } })
      delegate: Connections {
        required property var modelData
        target: modelData.monitor
        function onLastIpcObjectChanged() { modelData.owner.screensAnswered() }
      }
    }
    // Open panels on a screen that's off (`Panel`): asked again as every
    // screen off is, so their rows come back as that screen wakes.
    property var darkPanels: []
    function panelDark(panel, dark) {
      var others = darkPanels.filter(function(p) { return p !== panel })
      var next = dark ? others.concat([panel]) : others
      if (next.length !== darkPanels.length) screens.darkPanels = next
    }
    readonly property bool waking: dpmsOff || darkPanels.length > 0
    Timer {
      id: refreshSoon
      interval: 250
      onTriggered: if (screens.hyprland) screens.hyprland.refreshMonitors()
    }
    Connections {
      target: screens.hyprland
      enabled: screens.waking || (screens.watching && screens.monitors.length > 0)
      function onRawEvent(event) {
        var name = event && event.name ? String(event.name) : ""
        if (name === "windowtitle" || name === "windowtitlev2") return
        if (screens.waking || name === "activespecial" || name === "activespecialv2") {
          if (!refreshSoon.running) refreshSoon.start()
        }
      }
    }
    // Hyprland sends no event when a screen wakes, so while `waking` the
    // input that wakes one asks again.
    Connections {
      target: screens.input
      function onIsIdleChanged() {
        if (!screens.input.isIdle && screens.waking) screens.hyprland.refreshMonitors()
      }
    }
  }

  component WindowHost: Item {
    id: winHost

    property var shell: null
    // The plugin's id and name, the manifest's (`Plugin`): the id names the
    // panel to the shell, and the name titles the window, which is how
    // Hyprland's list tells it from another copy's.
    property string pluginId: ""
    property string name: ""
    property var service: null
    property var updates: null
    property var sounds: null
    property var camera: null
    property var trendColors: null
    // Hyprland, handed in (`Plugin`): its windows, its workspace and its
    // events.
    property var hyprland: null
    // The screens (`Screens`): which are on, and what each one shows.
    property var screens: null
    readonly property var monitors: screens ? screens.monitors : []

    readonly property var app: appLoader.item
    readonly property bool opened: !!app && app.opened
    readonly property var toplevel: opened ? hyprland.toplevels.values.find(winHost.isWindow) || null : null
    readonly property bool elsewhere: !!toplevel && !!toplevel.workspace && toplevel.workspace !== hyprland.focusedWorkspace
    // Until Hyprland lists the window, or with no monitors (a harness), it
    // counts as shown.
    readonly property bool onScreen: {
      var workspace = toplevel ? toplevel.workspace : null
      if (!workspace || winHost.monitors.length === 0) return true
      return winHost.monitors.some(function(m) {
        var answer = m.lastIpcObject
        if (answer && answer.dpmsStatus === false) return false
        var special = answer ? answer.specialWorkspace : null
        return m.activeWorkspace === workspace || (!!special && special.id !== 0 && special.id === workspace.id)
      })
    }

    function isWindow(t) {
      return t.title === winHost.name && !!t.wayland && t.wayland.appId === "org.quickshell"
    }

    function popupOpen() {
      return !!shell && typeof shell.isPluginOpen === "function" && shell.isPluginOpen(winHost.pluginId)
    }

    function toggle() {
      if (opened && !elsewhere && !popupOpen()) app.close()
      else open("{}")
    }

    function open(payloadJson) {
      var shown = opened
      if (popupOpen()) shell.hide(winHost.pluginId)
      appLoader.active = true
      if (app) app.open(payloadJson)
      if (shown) focusWindow()
    }

    // Omarchy 4 configures Hyprland in Lua; the classic dispatch syntax fails.
    function focusWindow() {
      var addr = toplevel && toplevel.address ? String(toplevel.address) : ""
      if (!/^[0-9a-fA-F]+$/.test(addr)) return
      hyprland.dispatch("hl.dsp.focus({ window = \"address:0x" + addr + "\" })")
    }

    Connections {
      target: winHost.hyprland
      enabled: winHost.popupOpen()
      function onRawEvent(event) {
        if (event.name === "openwindow" && event.parse(4)[2] === "org.omarchy.screensaver") winHost.shell.hide(winHost.pluginId)
      }
    }

    // Lazy-loaded synchronously on first open/toggle so cold boot allocates
    // zero FloatingWindow machinery when the user only uses the bar or panel.
    Loader {
      id: appLoader
      active: false
      source: "App.qml"
    }
    Binding { target: appLoader.item; when: !!appLoader.item; property: "name"; value: winHost.name }
    Binding { target: appLoader.item; when: !!appLoader.item; property: "service"; value: winHost.service }
    Binding { target: appLoader.item; when: !!appLoader.item; property: "updates"; value: winHost.updates }
    Binding { target: appLoader.item; when: !!appLoader.item; property: "sounds"; value: winHost.sounds }
    Binding { target: appLoader.item; when: !!appLoader.item; property: "camera"; value: winHost.camera }
    Binding { target: appLoader.item; when: !!appLoader.item; property: "trendColors"; value: winHost.trendColors }
    Binding { target: appLoader.item; when: !!appLoader.item; property: "onScreen"; value: winHost.onScreen }
  }

  component IpcTarget: Item {
    id: ipcTarget

    property var shell: null
    // The plugin's id, the manifest's (`Plugin`); no target until it's known.
    property string pluginId: ""
    property var service: null
    property var windowHost: null
    property var updates: null

    signal refreshed()

    // An update's terminal asks this once the update moved the plugin's
    // folder (`Commands.update`). The shell restarts only while every change
    // is in the file for sure, as now, not as when the update was asked for:
    // else the footer says the change isn't saved, or offers the restart.
    function restartIfSaved() {
      if (!ipcTarget.service || !ipcTarget.updates) return
      if (ipcTarget.service.saving) {
        ipcTarget.service.flushSave()
        return
      }
      var says = Settings.footerNotice({ unreadable: ipcTarget.service.listsUnreadable, saveFailed: ipcTarget.service.saveFailed,
        editsUnsaved: ipcTarget.service.editsUnsaved }, "")
      if (says.restartable) ipcTarget.updates.restart()
    }

    // IpcHandler offers its every property and signal over IPC, so what it
    // is wired to lives on the item around it. Where the shell answers
    // omarchy-shell over its own socket (IpcRegistry, as ShellIpc does), it
    // reaches the handler without starting a qs ipc client; Omarchy 4.0.6
    // has no such registry.
    IpcHandler {
      id: handler
      target: ipcTarget.pluginId
      enabled: ipcTarget.pluginId !== ""

      Component.onCompleted: if (Commons.IpcRegistry) Commons.IpcRegistry.register(handler)
      Component.onDestruction: if (Commons.IpcRegistry) Commons.IpcRegistry.unregister(handler)

      function refresh(): void {
        if (ipcTarget.service) ipcTarget.service.refresh()
        ipcTarget.refreshed()
      }
      function next(): void { if (ipcTarget.service) ipcTarget.service.featureStep(1) }
      function prev(): void { if (ipcTarget.service) ipcTarget.service.featureStep(-1) }

      function open(): void { if (ipcTarget.shell) ipcTarget.shell.summon(ipcTarget.pluginId, "{}") }
      function close(): void { if (ipcTarget.shell) ipcTarget.shell.hide(ipcTarget.pluginId) }
      function show(): void { handler.open() }
      function hide(): void { handler.close() }
      function toggle(): void { if (ipcTarget.shell) ipcTarget.shell.toggle(ipcTarget.pluginId, "{}") }

      function toggleWindow(): void { if (ipcTarget.windowHost) ipcTarget.windowHost.toggle() }
      function openWindow(payloadJson: string): void { if (ipcTarget.windowHost) ipcTarget.windowHost.open(payloadJson) }

      function resync(): void { if (ipcTarget.service) ipcTarget.service.resync() }
      function restartIfSaved(): void { ipcTarget.restartIfSaved() }
    }
  }

  component Updates: Item {
    id: updatesItem

    property string pluginId: ""
    property bool updatable: false
    property bool gitChecked: false
    property string runningName: ""
    property string runningVersion: ""
    property string newVersion: ""
    property string mainVersion: ""
    readonly property string releasedVersion: Settings.isNewer(mainVersion, runningVersion) ? mainVersion : ""

    function rereadManifest() {
      reread.tries = 0
      readManifest()
    }

    // Called when a panel or window opens: rereads manifest.json and lazily
    // checks .git/config on first open so cold boot does zero update I/O.
    function check() {
      rereadManifest()
      if (!updatesItem.gitChecked && updatesItem.pluginId !== "") {
        updatesItem.gitChecked = true
        gitConfig.path = Quickshell.env("HOME") + "/.config/omarchy/plugins/" + updatesItem.pluginId + "/.git/config"
      }
    }

    function readManifest() {
      manifest.reload()
    }

    function takeManifest(text) {
      var version = ""
      var name = ""
      try {
        var parsed = JSON.parse(text)
        version = String(parsed.version || "")
        name = String(parsed.name || "")
      } catch (e) {}
      if (version === "") {
        if (reread.tries < 4) {
          reread.tries++
          reread.restart()
        }
        return
      }
      if (runningName === "" && name !== "") runningName = name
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
      var cmd = Commands.update(updatesItem.pluginId, restart)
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
      updatesItem.updatable = false
      updatesItem.gitChecked = false
      gitConfig.path = ""
    }

    FileView {
      id: manifest
      path: Qt.resolvedUrl("manifest.json")
      blockLoading: true
      watchChanges: true
      printErrors: false
      onLoaded: updatesItem.takeManifest(manifest.text())
      onLoadFailed: updatesItem.takeManifest("")
      onFileChanged: updatesItem.rereadManifest()
    }

    FileView {
      id: gitConfig
      path: ""
      preload: true
      blockLoading: false
      printErrors: false
      onLoaded: {
        var raw = gitConfig.data()
        var valid = raw && raw.byteLength <= 16384 && Format.validUtf8(raw)
        var text = valid ? String(gitConfig.text() || "") : ""
        updatesItem.updatable = valid && Settings.updatesFromMain(text)
      }
      onLoadFailed: updatesItem.updatable = false
    }

    Timer {
      id: reread
      property int tries: 0
      interval: 250
      onTriggered: updatesItem.readManifest()
    }

    Process {
      id: restartShell
      command: Commands.restartShell()
    }

    Process {
      id: updatePlugin
      command: Commands.update(updatesItem.pluginId, false)
    }

    Process {
      id: updateAndRestart
      command: Commands.update(updatesItem.pluginId, true)
    }
  }
}
