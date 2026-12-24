pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Format.js" as Format

Item {
  id: root
  property Look look
  property var pill
  property string symbol
  property var quote
  property var day
  property var newest
  property var calendars
  property string changeMode
  signal backRequested()
  signal chosen(string style)

  readonly property var styles: pill.barStyles
  readonly property var stock: quote ? Figures.rowModel(quote, 0, changeMode, newest) : null
  readonly property var geometry: day ? Chart.chartGeometry(day, calendars) : null
  readonly property color ink: stock?.tone === "up" ? look.upColor : stock?.tone === "down" ? look.downColor : look.dim
  readonly property int inset: Style.space(4)
  property int cursor: Math.max(0, styles.indexOf(pill.barStyle))
  implicitHeight: contents.implicitHeight + 2 * inset

  function move(step) { cursor = Math.max(-1, Math.min(styles.length - 1, cursor + step)) }
  function choose() { if (cursor < 0) root.backRequested(); else root.chosen(styles[cursor]) }

  component Word: StonksText {
    anchors.verticalCenter: parent.verticalCenter
    color: root.look.foreground
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  component ChoiceLine: Item {
    id: choice
    property bool isCursor: false
    signal taken()
    CursorSurface {
      anchors.fill: parent
      radius: root.look.retro ? 0 : Style.cornerRadius
      foreground: root.look.foreground
      hasCursor: choice.isCursor
    }
    MouseArea {
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: choice.taken()
    }
  }

  Column {
    id: contents
    x: root.inset
    y: root.inset
    width: parent.width - 2 * root.inset
    spacing: root.inset
    ChoiceLine {
      objectName: "barLookBack"
      width: contents.width
      height: Style.space(28)
      isCursor: root.cursor === -1
      onTaken: root.backRequested()
      HoverHandler { onHoveredChanged: if (hovered) root.cursor = -1 }
      Word {
        x: Style.space(10)
        text: "‹  In the bar"
        color: root.look.dim
      }
    }
    PanelSeparator { foreground: root.look.foreground }
    Column {
      width: contents.width
      Repeater {
        model: root.styles
        ChoiceLine {
          id: line
          required property int index
          required property string modelData
          objectName: "bar-" + modelData
          width: contents.width
          height: modelData === "stacked" ? stacked.implicitHeight + root.inset * 2 : Style.space(28)
          isCursor: root.cursor === index
          onTaken: root.chosen(modelData)
          HoverHandler { onHoveredChanged: if (hovered) root.cursor = line.index }
          Word {
            x: Style.space(6)
            text: line.modelData === root.pill.barStyle ? "✓" : ""
          }
          BarAnimal {
            visible: line.modelData === "icon"
            x: Style.space(24)
            anchors.verticalCenter: parent.verticalCenter
            kind: Figures.animalKind(root.stock)
            upColor: root.look.upColor
            downColor: root.look.downColor
            cell: Math.max(1, Math.round(Style.effectiveSpacingScale))
            Rectangle {
              visible: parent.kind === ""
              anchors.verticalCenter: parent.verticalCenter
              width: parent.width
              height: Style.space(2)
              color: root.look.dim
            }
          }
          Column {
            id: stacked
            visible: line.modelData === "stacked"
            x: Style.space(24)
            y: root.inset
            StonksText {
              text: stacked.visible ? Format.stackedSymbol(root.symbol).join("\n") : ""
              color: root.look.foreground
              font.family: root.look.fontFamily
              font.pixelSize: Style.font.bodySmall
              font.bold: true
            }
            StonksText {
              text: !stacked.visible || !root.stock ? "…" : (root.changeMode === "abs"
                ? Format.stackedMoney(root.stock.abs, root.quote.priceDigits)
                : Format.stackedPct(root.stock.pct)).lines.join("\n")
              color: root.ink
              font.family: root.look.fontFamily
              font.pixelSize: Style.font.caption
            }
          }
          Row {
            visible: line.modelData !== "icon" && !stacked.visible
            x: Style.space(24)
            height: line.height
            spacing: Style.space(5)
            transformOrigin: Item.Left
            scale: Math.min(1, (line.width - x - root.inset) / Math.max(1, implicitWidth))
            Loader {
              active: line.modelData === "sparkline" || line.modelData === "full"
              visible: active
              width: Style.space(36)
              height: Style.space(13)
              anchors.verticalCenter: parent.verticalCenter
              sourceComponent: root.look.retro ? retroLine : smoothLine
            }
            Word {
              visible: line.modelData === "arrow"
              text: "➜"
              rotation: root.stock ? -Figures.arrowAngle(root.stock.pct) : 0
              color: root.ink
            }
            Word { text: root.symbol; font.bold: true }
            Word {
              visible: line.modelData === "full" || line.modelData === "text"
              text: root.stock ? root.stock.priceText : "…"
            }
            Word {
              text: root.stock ? Format.lookSigns(root.stock.changeText, root.look.retro) : "…"
              color: root.ink
              font.bold: true
            }
          }
        }
      }
    }
    PanelSeparator { foreground: root.look.foreground }
    StonksText {
      width: contents.width
      height: Style.space(28)
      text: "Drag it in the bar to move it"
      horizontalAlignment: Text.AlignHCenter
      verticalAlignment: Text.AlignVCenter
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      color: root.look.dim
    }
  }
  Component {
    id: smoothLine
    Sparkline {
      geometry: root.geometry
      lineColor: root.ink
      greyColor: root.look.dim
      baselineColor: root.look.dimmer
    }
  }
  Component {
    id: retroLine
    RetroChart {
      geometry: root.geometry
      upColor: root.ink
      downColor: root.ink
      baselineColor: root.look.dimmer
      greyAside: true
      greyColor: root.look.dim
      pixel: 2
      gap: 1
      solid: true
    }
  }
}
