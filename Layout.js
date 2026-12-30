.pragma library
.import "Quote.js" as Quote
.import "Settings.js" as Settings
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
//   `footerBarHeight`: the footer’s bar.
// - `named`: a named list, which keeps room for a row while empty;
//   `symbolCount`: its rows.
function measure(s) {
  var rowPitch = s.rowHeight + s.rowGap
  var threeRows = 3 * rowPitch - s.rowGap

  // Fit the fixed blocks first, tightening the section gaps before the
  // chart and finally the company name give way.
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
          + s.chartHeight + threeRows <= room) break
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
  var chartFitsSurface = s.minChartHeight > 0
  var minPanelChart = chartFitsSurface ? 1 : Math.min(s.chartHeight, 100)
  var screenChart = Math.max(minPanelChart, Math.min(s.chartHeight, room - besideChart - threeRows))
  // A text-size change can raise the minimum before the chart resizes.
  // The window must still reserve three rows throughout that change.
  var minChart = chartFitsSurface && s.screenRoom > 0 ? Math.min(s.minChartHeight, Math.max(least, screenChart)) : s.minChartHeight

  return {
    rowHeight: s.rowHeight,
    rowPitch: rowPitch,
    rowGap: s.rowGap,
    rowCount: s.named ? Math.max(1, s.symbolCount) : s.symbolCount,
    threeRows: threeRows,
    margins: s.margins,
    groupGap: s.groupGap,
    listMenuGap: s.listMenuGap,
    headerTitled: titled,
    headerHeight: headerHeight,
    footerRoom: barRoom,
    bandGap: bandGap,
    sectionGap: sectionGap,
    aboveQuote: aboveQuote,
    aboveList: aboveList,
    bandBesideChart: s.bandBlocks + 3 * bandGap + aboveList,
    besideChart: besideChart,
    chartHeight: Math.max(s.chartHeight, minChart),
    minChartHeight: minChart,
    leastChart: least,
    chartFitsSurface: chartFitsSurface,
    screenChart: screenChart,
    // Counted from the rows, not the chart's give: at a larger text size
    // each rounds on its own (275 less 170 is not two 53 px rows).
    smallestHeight: chartFitsSurface ? besideChart + minChart + threeRows
      : besideChart + s.chartHeight + s.rowHeight
  }
}

// The chart for `m` from `measure`, in a window whose body is
// `windowHeight` high, 0 in the panel. The window's chart is sized from the
// window and the chrome beside it, never the list or itself, so a list
// switch moves nothing: it takes the spare height past whole rows, and
// gives way first as the window gets short, so three rows still show.
// In a tiled or short-screen window forced below `smallestHeight`, the chart
// gives way further down to `leastChart` so rows and footer never collide.
function chartHeight(m, windowHeight) {
  if (!m.chartFitsSurface) return m.screenChart
  var room = windowHeight - m.besideChart - m.chartHeight
  if (room >= m.threeRows) return m.chartHeight + room - rowsHeight(Infinity, room, m.rowPitch, m.rowGap)
  var shrunk = m.chartHeight - (m.threeRows - room)
  var chart = shrunk >= m.minChartHeight ? shrunk
    : Math.max(m.leastChart, Math.min(m.minChartHeight, windowHeight - m.besideChart - m.rowHeight))
  var left = windowHeight - m.besideChart - chart
  return chart + Math.max(0, left - rowsHeight(Infinity, left, m.rowPitch, m.rowGap))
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
  return Math.max(whole, Math.min(maxHeight, Math.max(desired, open.menuBottom || 0)))
}


// ---- The chart's edges, and the prices over its peak and under its dip

// In pixels, as the line's and the cells' sizes are: the room around the
// plot's line, the height of the volume's bars at the chart's foot, a price's
// distance from the line, and from the live dot, whose halo it clears, and
// the ground kept clear around it. Retro's volume is as tall in its own rows,
// with one over it.
// A chart under `LANE_LEAST`, as a short screen's, leaves the volume out.
var PLOT_INSET = 8
var VOLUME_BARS = 22
var VOLUME_ROWS = 4
var LANE_LEAST = 120
var PRICE_OFF = 7
var PRICE_OFF_DOT = 10
var PRICE_CLEAR = 2

// Retro's price stands five of its cells tall, in whole rows of the chart's,
// and one row off the line.
function priceCell(textSize) {
  return Math.max(2, Math.round(textSize / 5))
}

// The shares of the plot the line leaves clear for those prices, `capital`
// high in smooth and `cell` in retro, and for the volume
// (`Chart.heroGeometry`). Smooth's plot already stands `PLOT_INSET` in.
function chartRoom(chartHeight, retro, capital, cell) {
  var lane = chartHeight >= LANE_LEAST
  if (retro) {
    var rows = Math.max(1, Math.floor(chartHeight / 5) - 1)
    return { top: (cell + 2) / rows, foot: (cell + (lane ? 1 : 2)) / rows, lane: lane ? (VOLUME_ROWS + 1) / rows : 0, live: 0 }
  }
  var plot = Math.max(1, chartHeight - 2 * PLOT_INSET)
  var price = (PRICE_OFF + capital + PRICE_CLEAR - PLOT_INSET) / plot
  return { top: price, foot: price, lane: lane ? VOLUME_BARS / plot : 0, live: (PRICE_OFF_DOT - PRICE_OFF) / plot }
}

// Where smooth's price goes, for the end of the line at `x`, `y`: over a peak
// (`high`) or under a dip, centred on it and kept within the plot. `gap` is
// the ground around it that the dashed line and the scrub's keep off.
function smoothPrice(high, x, y, live, width, capital, plotWidth) {
  var off = live ? PRICE_OFF_DOT : PRICE_OFF
  var left = Math.max(PLOT_INSET, Math.min(plotWidth - PLOT_INSET - width, x - width / 2))
  var top = high ? y - off - capital : y + off
  return { x: left, y: top, gap: { x: left - 4, y: top - PRICE_CLEAR, width: width + 8, height: capital + 2 * PRICE_CLEAR } }
}

// Retro's, `columns` of its own cells wide at `cell` pixels each, for the end
// in `end`'s column and row of the `chart`'s grid. Its ground is a patch of
// whole columns and rows, seams included.
function retroPrice(high, end, columns, cell, chart) {
  var grid = chart.grid
  var pixel = chart.pixel
  var width = columns * cell
  var across = Math.min(grid.columns, Math.ceil((width + 3) / grid.pitch))
  var first = Math.max(0, Math.min(grid.columns - across, end.col - Math.floor(across / 2)))
  var top = Math.max(0, Math.min(grid.rows * pixel - cell * pixel, (high ? end.row - 1 - cell : end.row + 2) * pixel))
  var left = chart.gridX + first * grid.pitch
  return { x: left + Math.floor((across * grid.pitch - chart.gap - width) / 2), y: top,
    gap: { x: left - chart.gap, y: top - chart.gap, width: across * grid.pitch + chart.gap, height: cell * pixel + chart.gap } }
}


// ---- Row order & scroll

// A list's rows: the order they are shown in, what the header says of that
// order, and where each sits while one is dragged. The order itself is the
// list's, kept by `Settings.js`.

var SORTS = [
  { label: "Manual", button: "↑↓ Manual", order: "manual", reversed: false },
  { label: "% change: high to low", button: "↓ % change", order: "pct", reversed: false },
  { label: "% change: low to high", button: "↑ % change", order: "pct", reversed: true },
  { label: "Symbol: A to Z", button: "↓ A to Z", order: "symbol", reversed: false },
  { label: "Symbol: Z to A", button: "↑ Z to A", order: "symbol", reversed: true }
]

function sortIndex(order, reversed) {
  return order === "pct" ? (reversed ? 2 : 1) : order === "symbol" ? (reversed ? 4 : 3) : 0
}

function orderLabel(order, reversed) {
  return SORTS[sortIndex(order, reversed)].button
}

// `newest`: each symbol's newest trade since the close
// (`Overnight.newestTrade`), read as the rows read it at rest. A change ranks
// by its percentage even where the rows show amounts, which don't compare
// between prices or currencies.
function sortedSymbols(symbols, quotes, order, reversed, newest) {
  order = Settings.normalizeOrder(order)
  if (order === "manual") return symbols.slice()
  var keyed = []
  for (var i = 0; i < symbols.length; i++) {
    var q = quotes[symbols[i]]
    keyed.push({ symbol: symbols[i], index: i, key: q ? sortKey(q, order, newest ? newest[symbols[i]] : null) : null })
  }
  var first = (order === "pct") !== !!reversed ? 1 : -1
  keyed.sort(function(a, b) {
    if (a.key === null && b.key === null) return a.index - b.index
    if (a.key === null) return 1
    if (b.key === null) return -1
    if (a.key < b.key) return first
    if (a.key > b.key) return -first
    return a.index - b.index
  })
  var out = []
  for (var k = 0; k < keyed.length; k++) out.push(keyed[k].symbol)
  return out
}

function shownOrder(held, sorted) {
  if (!held || held.length !== sorted.length) return sorted
  var heldSet = Object.create(null)
  for (var j = 0; j < held.length; j++) heldSet[held[j]] = true
  for (var i = 0; i < sorted.length; i++) if (heldSet[sorted[i]] !== true) return sorted
  return held
}

function sortKey(quote, order, newest) {
  if (order === "symbol") return quote.symbol.toUpperCase()
  var read = Quote.restingRead(quote, newest)
  return Quote.change(read.base, read.price, quote.priceDigits).pct
}

// The slot a dragged row takes when its top is `rows` rows down the list,
// a fraction, among `count`: it keeps `held` until it is 0.6 of a row past
// it, so a pointer resting near another row's edge never swaps the two back
// and forth.
function dragSlot(rows, held, count) {
  var next = held < 0 || Math.abs(rows - held) >= 0.6 ? Math.round(rows) : held
  return Math.max(0, Math.min(count - 1, next))
}

// A ListModel of one row per key, in `role`, kept in exact `keys` order using
// minimal remove / move / insert calls (never clear() except when empty) so
// native ListView delegates stay alive and animate smoothly via move/displaced.
function syncOrderedModel(model, role, keys) {
  if (keys.length === 0) {
    if (model.count > 0) model.clear()
    return
  }
  var wanted = Object.create(null)
  for (var w = 0; w < keys.length; w++) wanted[keys[w]] = true
  for (var i = model.count - 1; i >= 0; i--) {
    if (wanted[model.get(i)[role]] !== true) model.remove(i)
  }
  for (var k = 0; k < keys.length; k++) {
    var target = keys[k]
    var found = -1
    for (var j = k; j < model.count; j++) {
      if (model.get(j)[role] === target) { found = j; break }
    }
    if (found === k) continue
    if (found > k) model.move(found, k, 1)
    else {
      var row = {}
      row[role] = target
      model.insert(k, row)
    }
  }
}

// Updates a ListModel in place without `move()`, keeping Qt ListView's
// `originY === 0` invariant across non-animated reorders, drag drops, and
// list switches while reusing existing delegates.
function syncModelInPlace(model, role, keys) {
  if (keys.length === 0) {
    if (model.count > 0) model.clear()
    return
  }
  if (model.count > keys.length) model.remove(keys.length, model.count - keys.length)
  for (var i = 0; i < keys.length; i++) {
    if (i < model.count) {
      if (model.get(i)[role] !== keys[i]) model.setProperty(i, role, keys[i])
    } else {
      var row = {}
      row[role] = keys[i]
      model.append(row)
    }
  }
}

// ---- Sight
//
// A list's rows by `row`, { pitch, height }: row i runs from i * pitch, for
// `height`, and the gap to the next is the rest of its pitch. `top` is how
// far the list is scrolled and `sight` how much of it shows. Half a pixel
// either way still counts, so a row a fraction off reads whole.

function rowWhole(index, row, top, sight) {
  var y = index * row.pitch
  return y >= top - 0.5 && y + row.height <= top + sight + 0.5
}

// Any part: the pointer may rest on a row the list's foot cuts.
function rowSeen(index, row, top, sight) {
  var y = index * row.pitch
  return y + row.height > top + 0.5 && y < top + sight - 0.5
}

// The first and last rows any part of which shows.
function rowsSeen(row, top, sight) {
  return { first: Math.max(0, Math.floor((top + 0.5 - row.height) / row.pitch) + 1), last: Math.ceil((top + sight - 0.5) / row.pitch) - 1 }
}

// The least scroll that shows a row whole: a row already whole leaves the
// list where it is.
function topShowing(index, row, top, sight) {
  var y = index * row.pitch
  if (y < top) return y
  if (y + row.height > top + sight) return y + row.height - sight
  return top
}

// The same, resting on a row's edge and never past the list's end, which
// is `length` down.
function restingTop(index, row, top, sight, length) {
  var to = topShowing(index, row, top, sight)
  return to === top ? top : Math.min(Math.max(0, length - sight), Math.ceil(to / row.pitch) * row.pitch)
}

// The row you chose still counts while any of it shows, or while you hold
// it up (`lifted`).
function chosenSeen(symbols, own, lifted, row, top, sight) {
  var at = symbols.indexOf(own)
  return own !== "" && (lifted || (at >= 0 && rowSeen(at, row, top, sight)))
}

// The row keys act on, where the list is headed: the one you chose while it
// counts (`chosenSeen`); else the featured row, while it shows whole; else
// the first row whole in sight, so a key never acts on a row unseen.
function cursorRow(symbols, own, lifted, featured, row, top, sight) {
  if (chosenSeen(symbols, own, lifted, row, top, sight)) return own
  var featuredAt = symbols.indexOf(featured)
  if (featuredAt >= 0 && rowWhole(featuredAt, row, top, sight)) return featured
  var first = Math.max(0, Math.ceil((top - 0.5) / row.pitch))
  return symbols[Math.min(first, symbols.length - 1)] || ""
}

// After a scroll by hand, the cursor among `count` rows: where it is while
// whole in sight; else the nearest row whole in sight; or, in a view too
// short for one, the row across its middle.
function cursorKeptInSight(cursor, count, row, top, sight) {
  if (rowWhole(cursor, row, top, sight)) return cursor
  var shown = []
  for (var i = 0; i < count; i++) if (rowWhole(i, row, top, sight)) shown.push(i)
  if (shown.length > 0) return cursor * row.pitch < top ? shown[0] : shown[shown.length - 1]
  return Math.max(0, Math.min(count - 1, Math.floor((top + sight / 2) / row.pitch)))
}


// ---- Motion & tones

// How Stonks moves on the shell it runs in. Omarchy 4.5's shell times every
// animation through `Style.duration`, which is 0 while its animations are
// off, and eases on `Style.easeOut`; Omarchy 4.0's has neither, and there
// Stonks moves as 1.1.0 did, on its own durations and OutCubic.

// OutCubic as a cubic Bézier: exact, since its control points are a third
// and two thirds along at full height.
var OUT_CUBIC = [1 / 3, 1, 2 / 3, 1, 1, 1]

// The beat another stock arrives on: the chart, the price, the animal and
// the row's highlight all move together, on OutCubic, as Omarchy's travel.
var SWITCH_MS = 260

// `style` is the shell's Style, read in the caller's binding, so a binding
// follows the shell's switch.
function duration(style, ms) {
  return typeof style.duration === "function" ? style.duration(ms) : ms
}

function curve(style) {
  return style.easeOut || OUT_CUBIC
}

// ---- Tones

// Which colours are up and down, how much quieter secondary text is, and how
// strongly a chart's wash lies over the ground. Every colour comes from the
// theme, but Stonks' own pair for a theme without a usable one (`ownPair`).
// Colours are { r, g, b } in 0..1, as a QML color is; one made here is a
// "#rrggbb" string.

// A theme's colour by its first key present, read the way the shell reads
// colors.toml (`Color.loadColors`): `green`, else the terminal's `color2`.
function themeColor(toml, keys) {
  for (var k = 0; k < keys.length; k++) {
    var pattern = new RegExp("^\\s*" + keys[k] + "\\s*=\\s*[\"']?(#[0-9A-Fa-f]{6})", "m")
    var match = pattern.exec(String(toml || ""))
    if (match) return match[1]
  }
  return ""
}

function hexColor(text) {
  var m = /^#([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})$/.exec(String(text || ""))
  return m ? { r: parseInt(m[1], 16) / 255, g: parseInt(m[2], 16) / 255, b: parseInt(m[3], 16) / 255 } : null
}

function hexOf(c) {
  var two = function(v) {
    var n = Math.round(Math.max(0, Math.min(1, v)) * 255)
    return (n < 16 ? "0" : "") + n.toString(16)
  }
  return "#" + two(c.r) + two(c.g) + two(c.b)
}

function linear(v) {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

function oklab(c) {
  var r = linear(c.r), g = linear(c.g), b = linear(c.b)
  var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return {
    L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  }
}

function oklabLightness(c) {
  return oklab(c).L
}

// Closer than this in hue, a theme's green and red are no pair: two greens,
// two blues, two greys, or a grey beside a red. Hue alone (OKLab's ΔH), since a
// darker shade of a hue is also less saturated: a bright and a dark green are
// 0.111 apart in a and b but 0.001 in hue.
var PAIR_APART = 0.06

// `green` is colors.toml's "#rrggbb", or ""; `red` the shell's urgent.
function paired(green, red) {
  var g = hexColor(green)
  if (!g) return false
  var p = oklab(g), q = oklab(red)
  var da = p.a - q.a, db = p.b - q.b
  var dc = Math.sqrt(p.a * p.a + p.b * p.b) - Math.sqrt(q.a * q.a + q.b * q.b)
  return Math.sqrt(Math.max(0, da * da + db * db - dc * dc)) >= PAIR_APART
}

// A theme's own green or red fainter than this on a surface's ground is not
// clear enough to read there.
var OWN_FLOOR = 3

// Stonks' own up and down: a green and a red by hue, as near the ground as
// reads at OWN_TARGET, at OWN_CHROMA where sRGB allows, else down to
// HUE_CHROMA, the least that still says its hue. A fixed pair, such as
// GitHub's, looks foreign in the themes that need one: a deep crimson bear on
// Catppuccin Latte's pastels.
var OWN_HUES = { up: 145, down: 25 }
var OWN_CHROMA = 0.16
var HUE_CHROMA = 0.07
var OWN_TARGET = { light: 4.5, dark: 6 }

// White reads more strongly on it than black.
function darkGround(ground) {
  return contrast({ r: 1, g: 1, b: 1 }, ground) > contrast({ r: 0, g: 0, b: 0 }, ground)
}

// Null outside sRGB's gamut, unless `clipped`.
function fromOklch(L, C, hue, clipped) {
  var a = C * Math.cos(hue * Math.PI / 180), b = C * Math.sin(hue * Math.PI / 180)
  var l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3)
  var m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3)
  var s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3)
  var lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
  for (var i = 0; i < 3; i++) if (!clipped && (lin[i] < -1e-4 || lin[i] > 1 + 1e-4)) return null
  var encode = function(v) {
    v = Math.max(0, Math.min(1, v))
    return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055
  }
  return { r: encode(lin[0]), g: encode(lin[1]), b: encode(lin[2]) }
}

// On the side of the ground with more room. Where `chroma` leaves sRGB at that
// lightness, it is lowered as little as it must, down to `least`.
function readingColor(hue, chroma, least, target, ground) {
  var lighter = darkGround(ground)
  var from = oklabLightness(ground), to = lighter ? 1 : 0
  // Judged as written, "#rrggbb", which rounds each channel.
  var at = function(c) {
    var written = function(L) { return hexOf(fromOklch(L, c, hue, true)) }
    var reads = function(L) { return contrast(hexColor(written(L)), ground) >= target }
    // In sRGB, and keeping its chroma once rounded: near black a green rounds
    // to #000000, which reads but says no hue.
    var fits = function(L) {
      if (fromOklch(L, c, hue) === null) return false
      var o = oklab(hexColor(written(L)))
      return Math.sqrt(o.a * o.a + o.b * o.b) >= c * 0.9
    }
    // Contrast crosses the target once away from the ground, so halving finds
    // the nearest lightness that reads, where a walk in steps can pass over it.
    if (!reads(to)) return null
    var lo = from, hi = to
    for (var i = 0; i < 30; i++) {
      var mid = (lo + hi) / 2
      if (reads(mid)) hi = mid
      else lo = mid
    }
    if (fits(hi)) return written(hi)
    // Out of sRGB there, as a deep colour can be: the first lightness on that
    // fits.
    for (var step = 1; step <= 100; step++) {
      var L = hi + (to - hi) * step / 100
      if (fits(L)) return written(L)
    }
    return null
  }
  // Less chroma only widens what fits sRGB, so halving finds the most that
  // reads, where stepping down can pass over it.
  var best = at(chroma)
  if (best !== null) return best
  best = at(least)
  if (best === null) return null
  var lo = least, hi = chroma
  for (var n = 0; n < 6; n++) {
    var mid = (lo + hi) / 2
    var found = at(mid)
    if (found !== null) {
      best = found
      lo = mid
    } else hi = mid
  }
  return best
}

// It keeps its hue down to OWN_FLOOR before it greys: a red on a red bar must,
// to stay red.
function ownColor(hue, ground) {
  var dark = darkGround(ground)
  var target = dark ? OWN_TARGET.dark : OWN_TARGET.light
  return readingColor(hue, OWN_CHROMA, HUE_CHROMA, target, ground)
    || readingColor(hue, OWN_CHROMA, HUE_CHROMA, OWN_FLOOR, ground)
    || readingColor(hue, OWN_CHROMA, 0, target, ground)
    || hexOf(dark ? { r: 1, g: 1, b: 1 } : { r: 0, g: 0, b: 0 })
}

// Made once: the search can take several milliseconds, and every surface asks
// for up and down apart, on every theme switch. A theme has a few grounds;
// past 16, the oldest goes.
var ownPairs = {}
function ownPair(ground) {
  var key = hexOf(ground)
  if (!ownPairs[key]) {
    var keys = Object.keys(ownPairs)
    if (keys.length >= 16) delete ownPairs[keys[0]]
    ownPairs[key] = { up: ownColor(OWN_HUES.up, ground), down: ownColor(OWN_HUES.down, ground) }
  }
  return ownPairs[key]
}

// Up is the theme's green, as Omarchy colours success in every app it themes,
// and down its red. Each surface picks for its own ground.
function trend(green, red, ground) {
  var faintest = function(up, down) { return Math.min(contrast(up, ground), contrast(down, ground)) }
  if (paired(green, red) && faintest(hexColor(green), red) >= OWN_FLOOR) return { up: green, down: red }
  return ownPair(ground)
}

// The ground the bar's text is read on, opaque. A clear bar takes the
// theme's background for its text where the wallpaper behind it reads better
// so (`omarchy-bar-text-color`): a light wallpaper under a dark theme. The
// bar's background isn't drawn then, and the text was chosen against a ground
// like the theme's bar text, so the pill's colours are judged on that.
function barGround(clear, text, themeText, background) {
  return hexOf(clear && hexOf(text) !== hexOf(themeText) ? themeText : background)
}

// WCAG 2's contrast between two opaque colours.
function contrast(x, y) {
  var lum = function(c) { return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b) }
  var a = lum(x), b = lum(y)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function mixed(from, to, share) {
  return {
    r: from.r + (to.r - from.r) * share,
    g: from.g + (to.g - from.g) * share,
    b: from.b + (to.b - from.b) * share
  }
}

// Mixed toward the ground, so it is quieter on a light theme as on a dark one,
// but never under `floor` contrast: dim keeps body text's 4.5:1, dimmer 3:1.
var DIM = { share: 0.32, floor: 4.5 }
var DIMMER = { share: 0.5, floor: 3 }

function secondary(foreground, ground, level) {
  if (contrast(foreground, ground) <= level.floor) return hexOf(foreground)
  if (contrast(mixed(foreground, ground, level.share), ground) >= level.floor)
    return hexOf(mixed(foreground, ground, level.share))
  var lo = 0, hi = level.share
  for (var i = 0; i < 30; i++) {
    var mid = (lo + hi) / 2
    if (contrast(mixed(foreground, ground, mid), ground) >= level.floor) lo = mid
    else hi = mid
  }
  return hexOf(mixed(foreground, ground, lo))
}

function dim(foreground, ground) {
  return secondary(foreground, ground, DIM)
}

function dimmer(foreground, ground) {
  return secondary(foreground, ground, DIMMER)
}

// What lifts off the ground throws a shadow of it, dark on every theme.
function shade(ground, share) {
  return hexOf(mixed(ground, { r: 0, g: 0, b: 0 }, share))
}

// At one alpha a dark red adds far less light than a light blue, so a down
// day's wash would look half as present as an up day's. Each side's alpha is
// the one at which its colour adds the lightness (OKLab's L) the up colour
// adds at the chart's alpha.

// Either way, mixed channel by channel in sRGB, as a canvas composites.
function addedLightness(color, ground, alpha) {
  return Math.abs(oklabLightness(mixed(ground, color, alpha)) - oklabLightness(ground))
}

// Never more than half `ink`, the alpha of the line or cap above it, so those
// stay the most important thing: a pale up colour over Kanagawa's dark red
// would take the red's stems to solid ink. Cached by colours and target: every
// retro row asks six times per look or hover, for a few theme pairs.
var washAlphas = {}
function washAlpha(color, reference, ground, alpha, ink) {
  var key = hexOf(color) + "|" + hexOf(reference) + "|" + hexOf(ground) + "|" + alpha + "|" + ink
  if (washAlphas[key] !== undefined) return washAlphas[key]
  var keys = Object.keys(washAlphas)
  if (keys.length >= 64) delete washAlphas[keys[0]]
  var cap = ink / 2
  var target = addedLightness(reference, ground, alpha)
  var out = cap
  if (addedLightness(color, ground, cap) > target) {
    var lo = 0
    var hi = cap
    for (var i = 0; i < 30; i++) {
      var mid = (lo + hi) / 2
      if (addedLightness(color, ground, mid) < target) lo = mid
      else hi = mid
    }
    out = (lo + hi) / 2
  }
  washAlphas[key] = out
  return out
}
