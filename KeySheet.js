.pragma library

// Both surfaces share the keys above the panel's own shortcuts.
function sheet(panel) {
  var panelKeys = [
    { key: "m", does: "Open More" },
    { key: "?", does: "Toggle this sheet" },
    { key: "Esc", does: "Close" }
  ]
  if (panel) panelKeys = panelKeys.concat([
    { key: "j k", does: "Move the selection" },
    { key: "h l", does: "Move along the chart" },
    { key: "Space", does: "Show the chart" },
    { key: "x", does: "Remove the row" },
    { key: "Tab", does: "Next panel" },
    { key: "Shift+Tab", does: "Previous panel" }
  ])
  return {
    groups: [
      { title: "Watchlist", rows: [
        { key: "↑ ↓", does: "Move the selection" },
        { key: "PgUp PgDn", does: "Move a screenful" },
        { key: "Home End", does: "First or last row" },
        { key: "⏎", does: "Show the row's chart" },
        { key: "p", does: "Pin to bar or unpin" },
        { key: "a /", does: "Find or add a symbol" },
        { key: "Del ⌫", does: "Remove the row" },
        { key: "Ctrl+Z", does: "Undo a removal" },
        { key: "r", does: "Refresh the prices" }
      ]},
      { title: "Chart", rows: [
        { key: "← →", does: "Move along the chart" },
        { key: "[ ]", does: "Change the range" },
        { key: "s", does: "Switch chart style" }
      ]},
      { title: "Lists", rows: [
        { key: "w", does: "Open the list menu" },
        { key: "o", does: "Open Sort" },
        { key: "Ctrl+↑ ↓", does: "Move a row in Manual" }
      ]},
      { title: "Manage lists", rows: [
        { key: "Ctrl+↑ ↓", does: "Move a list" },
        { key: "⏎", does: "Rename a list" },
        { key: "Del ⌫", does: "Ask to delete" }
      ]},
      { title: panel ? "Panel" : "Window", rows: panelKeys }
    ]
  }
}
