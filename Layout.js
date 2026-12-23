.pragma library

// The body's heights, worked out from plain numbers, as Omarchy's
// `BorderGeometry.js` works out its border: the header, the chart, the rows
// and what opens over them, in the panel's card or the window. The body
// hands in what its pieces measure and places them by what comes back.
// Three steps, by what each reads of the body's height, since the panel's
// card and the window's least height are taken from them: `measure` reads
// none of it, `chartHeight` and `place` the window's alone, which its chart
// grows into, and `rows` the body's.

// Whole rows, at most `count`, in `space`.
function rowsHeight(count, space, rowPitch, rowGap) {
  var rows = Math.min(count, Math.floor((Math.max(0, space) + rowGap) / rowPitch))
  return rows > 0 ? rows * rowPitch - rowGap : 0
}

// `s`, in pixels unless named otherwise:
// - `screenRoom`: the height the screen leaves the panel's body, 0 in the
//   window.
// - `margins`, `groupGap`, `listMenuGap`: the gaps; `rowHeight`, `rowGap`:
//   a row's.
// - `chartHeight`: the chart's. `minChartHeight`: the window's least
//   chart, 0 in the panel.
// - `headerTitledHeight`, `headerBareHeight`: the header with its title and
//   without. `bandBlocks`: the four blocks around the chart, spaced by `bandGap`.
//   `footerBarHeight`, `hintRoom`: the footer's bar, and the room its hint
//   takes, 0 with no hint.
// - `named`: a named list, which keeps room for a row while empty;
//   `symbolCount`: its rows.
function measure(s) {
  var rowPitch = s.rowHeight + s.rowGap
  var threeRows = 3 * rowPitch - s.rowGap

  // Fit the fixed blocks first, tightening the section gaps before the
  // hint, chart and finally the company name give way.
  var room = s.screenRoom > 0 ? s.screenRoom : Infinity
  var barRoom = (s.footerGap || s.groupGap) + s.footerBarHeight
  var fixed = 2 * s.margins + s.bandBlocks + barRoom + s.groupGap
  var bandGap = s.bandGap
  var aboveQuote = s.groupGap
  var aboveList = bandGap
  var sectionGap = 0
  if (s.sectionGaps) {
    for (var i = 0; i < s.sectionGaps.length; i++) {
      sectionGap = s.sectionGaps[i]
      aboveQuote = aboveList = sectionGap * 2 + 1
      bandGap = Math.min(s.bandGap, sectionGap)
      if (fixed + aboveQuote + aboveList + bandGap * 3 + s.headerTitledHeight
          + s.chartHeight + threeRows + s.hintRoom <= room) break
    }
  }
  var least = Math.round(s.chartHeight / 5)
  var titled = !s.compact && fixed + aboveQuote + aboveList + bandGap * 3 + s.headerTitledHeight + least + threeRows <= room
  var headerHeight = titled ? s.headerTitledHeight : s.headerBareHeight
  if (!titled) {
    bandGap = Math.min(bandGap, s.groupGap)
    if (!s.sectionGaps) aboveList = bandGap
  }
  var besideChart = fixed + aboveQuote + aboveList + headerHeight + 3 * bandGap
  var hintShown = s.hintRoom > 0 && besideChart + s.chartHeight + s.hintRoom + threeRows <= room
  var hintRoom = hintShown ? s.hintRoom : 0
  besideChart += hintRoom
  var screenChart = Math.max(1, Math.min(s.chartHeight, room - besideChart - threeRows))
  var chartFitsSurface = s.minChartHeight > 0 && s.minChartHeight < s.chartHeight

  return {
    rowPitch: rowPitch,
    rowGap: s.rowGap,
    rowCount: s.named ? Math.max(1, s.symbolCount) : s.symbolCount,
    threeRows: threeRows,
    margins: s.margins,
    groupGap: s.groupGap,
    listMenuGap: s.listMenuGap,
    headerTitled: titled,
    headerHeight: headerHeight,
    hintShown: hintShown,
    footerRoom: barRoom + hintRoom,
    bandGap: bandGap,
    sectionGap: sectionGap,
    aboveQuote: aboveQuote,
    aboveList: aboveList,
    bandBesideChart: s.bandBlocks + 3 * bandGap + aboveList,
    besideChart: besideChart,
    chartHeight: s.chartHeight,
    minChartHeight: s.minChartHeight,
    chartFitsSurface: chartFitsSurface,
    screenChart: screenChart,
    // Counted from the rows, not the chart's give: at a larger text size
    // each rounds on its own (275 less 170 is not two 53 px rows).
    smallestHeight: chartFitsSurface ? besideChart + s.minChartHeight + threeRows
      : besideChart + s.chartHeight + s.rowHeight
  }
}

// The chart for `m` from `measure`, in a window whose body is
// `windowHeight` high, 0 in the panel. The window's chart is sized from the
// window and the chrome beside it, never the list or itself, so a list
// switch moves nothing: it takes the spare height past whole rows, and
// gives way first as the window gets short, so three rows still show.
function chartHeight(m, windowHeight) {
  if (!m.chartFitsSurface) return m.screenChart
  var room = windowHeight - m.besideChart - m.chartHeight
  return room < m.threeRows ? m.chartHeight - Math.min(m.chartHeight - m.minChartHeight, m.threeRows - room)
    : m.chartHeight + room - rowsHeight(Infinity, room, m.rowPitch, m.rowGap)
}

// `m` from `measure`, with the chart and what stands under it, around the
// band as laid out, `bandHeight`, which takes a new chart a layout later:
// the panel's card and what opens over the band move with the band on
// screen. The window's chrome counts the chart it sizes from the window.
function place(m, windowHeight, bandHeight) {
  var chart = chartHeight(m, windowHeight)
  return Object.assign({}, m, {
    drawnChartHeight: chart,
    bandHeight: bandHeight,
    chromeHeight: m.chartFitsSurface ? m.besideChart + chart : m.besideChart - m.bandBesideChart + bandHeight,
    listMenuTop: m.margins + m.headerHeight + m.aboveQuote + bandHeight + m.listMenuGap,
    // The panel's menu ends one gap above the footer, which stays in sight
    // under it; the window's may reach the margin.
    listMenuBelow: m.margins + (m.chartFitsSurface ? 0 : m.footerRoom)
  })
}

// The rows' heights in a body `height` high, for `p` from `place`: the
// rows shown, those in sight, and the room the list menu has. The rows'
// sight is measured at `rowsRoom`, the most the panel's card gives the
// body, whatever the card has shrunk to for the key sheet or a view; 0 in
// the window.
function rows(p, height, rowsRoom) {
  var wholeRows = function(space) { return rowsHeight(p.rowCount, space - p.chromeHeight, p.rowPitch, p.rowGap) }
  var listHeight = wholeRows(height)
  return {
    listHeight: listHeight,
    sightHeight: rowsRoom > 0 ? wholeRows(rowsRoom) : listHeight,
    listMenuRoom: height - p.listMenuTop - p.listMenuBelow
  }
}

// Menus float over the card. A page or search may need more room than
// a short list, but opening one never shrinks the surface.
function fittedHeight(m, open, maxHeight) {
  var whole = m.chromeHeight + rowsHeight(m.rowCount, maxHeight - m.chromeHeight, m.rowPitch, m.rowGap)
  var page = m.margins * 2 + m.headerHeight + m.aboveQuote
  var desired = open.help ? page + open.helpHeight
    : open.lists ? page + open.listsHeight
    : open.search ? page + m.bandHeight - open.listHeaderHeight + open.searchHeight : 0
  return Math.max(whole, Math.min(maxHeight, desired))
}
