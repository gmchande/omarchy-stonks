.pragma library

// The keys a person uses every day, the same on both surfaces. The README
// lists every key.
function sheet() {
  return {
    groups: [
      { title: "Watchlist", rows: [
        { key: "↑ ↓", does: "Move the selection" },
        { key: "PgUp PgDn", does: "Move a screenful" },
        { key: "Home End", does: "First or last row" },
        { key: "Enter", does: "Show the row's chart" },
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
        { key: "u", does: "Switch % and ±" }
      ]}
    ]
  }
}
