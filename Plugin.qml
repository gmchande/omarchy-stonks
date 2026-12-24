pragma ComponentBehavior: Bound

import QtQuick
import Quickshell.Hyprland
import Quickshell.Wayland
import "Settings.js" as Settings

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

  TrendColors { id: colors }

  Loader {
    id: speakerLoader
    active: dataService.soundsOn
    sourceComponent: Sounds {
      turnedOn: dataService.soundsOn
      surfaceOpen: dataService.openSurfaces.length > 0
      retro: dataService.retro
      files: dataService.files
    }
  }

  Bell { service: dataService; sounds: root.sounds }

  Loader {
    id: cameraLoader
    active: false
    sourceComponent: Camera {}
  }

  QtObject {
    id: shutter
    readonly property Camera cam: cameraLoader.item as Camera
    readonly property bool busy: cam ? cam.busy : false
    function shoot(item, symbol, taken, done) {
      cameraLoader.active = true
      var c = cameraLoader.item as Camera
      return c ? c.shoot(item, symbol, taken, done) : false
    }
  }

  Screens { id: displays; hyprland: root.hyprland; input: root.input; watching: host.opened }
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
}
