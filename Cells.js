.pragma library
// The cell drawings: block digits, the animals and the icons. Knows no data.

var RULE_THICKNESS = 2

// Row 5, below the baseline, holds only the comma's tail, so "1,096.16"
// never reads as "1.096.16".
var BLOCK_GLYPHS = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "001", "001"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "%": ["10001", "00010", "00100", "01000", "10001"],
  ".": ["0", "0", "0", "0", "1"],
  ",": ["0", "0", "0", "0", "1", "1"],
  "+": ["000", "010", "111", "010", "000"],
  "▲": ["000000", "001000", "011100", "111110", "000000"],
  "▼": ["000000", "111110", "011100", "001000", "000000"],
  // The unknown price and the minus draw as a bar, a price on its way as
  // three dots.
  "—": ["000", "000", "111", "000", "000"],
  "\u2212": ["000", "000", "111", "000", "000"],
  "…": ["00000", "00000", "00000", "00000", "10101"]
}

function markPoints() {
  return [{ x: 0, y: 0.9 }, { x: 0.25, y: 0.45 }, { x: 0.5, y: 0.75 }, { x: 0.75, y: 0.25 }, { x: 1, y: 0.05 }]
}

function markLevels(rows) {
  return markPoints().map(function(p) { return Math.round(p.y * (rows - 1)) })
}

function blockCells(text) {
  var cells = []
  var x = 0
  var chars = String(text || "").split("")
  for (var c = 0; c < chars.length; c++) {
    var glyph = BLOCK_GLYPHS[chars[c]]
    if (!glyph) continue
    var slot = glyph[0].length === 3
    for (var r = 0; r < glyph.length; r++) {
      for (var b = 0; b < glyph[r].length; b++) {
        var lit = glyph[r].charAt(b) === "1"
        if (lit || slot) cells.push({ x: x + b, y: r, lit: lit })
      }
    }
    x += glyph[0].length + 1
  }
  return { columns: Math.max(0, x - 1), cells: cells }
}

// 20 by 14, front on. The bull reads by its long horns and nostrils, the
// bear by round ears notched underneath and cheeks wider than its ears: an
// outline running straight up into the ears reads as a cat.
// test/qml/render.qml's sprite-candidates draws them at three sizes.
var BULL_SPRITE = [
  "....................",
  "#..................#",
  "##................##",
  ".###............###.",
  "...######..######...",
  ".....##########.....",
  "...###.######.###...",
  ".....#.######.#.....",
  ".....##########.....",
  ".....##########.....",
  "....############....",
  "....##.######.##....",
  "....############....",
  ".....##########....."
]

var BEAR_SPRITE = [
  "....................",
  "..###..........###..",
  ".#####........#####.",
  ".##################.",
  ".##################.",
  "..################..",
  ".#####.######.#####.",
  "####################",
  ".#######....#######.",
  ".########..########.",
  ".########..########.",
  "..################..",
  "...##############...",
  ".....##########....."
]

var PIN_SPRITE = [
  "#####",
  ".#.#.",
  ".#.#.",
  "#####",
  "..#..",
  "..#.."
]

// A row's remove × in retro, as tall as the symbol's capitals beside it.
var REMOVE_SPRITE = [
  "#...#",
  ".#.#.",
  "..#..",
  ".#.#.",
  "#...#"
]

// Header icons on a 6 by 4 grid of 3 px cells (GridIcon).
var MORE = { columns: 6, rows: 4, path: [["dot", 3, 5.5, 1.6], ["dot", 8.5, 5.5, 1.6], ["dot", 14, 5.5, 1.6]] }
var CAMERA_BODY = [["M", 0.5, 3], ["L", 4.8, 3], ["L", 6.3, 0.5], ["L", 10.7, 0.5], ["L", 12.2, 3], ["L", 16.5, 3], ["L", 16.5, 10.5], ["L", 0.5, 10.5], ["Z"],
  ["M", 11.3, 6.6], ["A", 8.5, 6.6, 2.8, 0, 359.9], ["Z"], ["hollow"]]
var CAMERA = { columns: 6, rows: 4, path: CAMERA_BODY }
var CAMERA_LIT = { columns: 6, rows: 4, path: CAMERA_BODY.concat([["dot", 8.5, 6.6, 1.6]]) }

// Camera lens dot blooming from 0 to 1 as a screenshot lands.
function cameraShape(bloom) {
  if (bloom <= 0) return CAMERA
  if (bloom >= 1) return CAMERA_LIT
  return { columns: 6, rows: 4, path: CAMERA_BODY.concat([["dot", 8.5, 6.6, 1.6 * bloom]]) }
}

function iconCell(fontScale) {
  return Math.max(3, Math.round(3 * fontScale))
}

// The bull's eyes shut to slits a row lower. The bear's one-cell eyes have
// no half-shut shape: at half the lid covers them; shut, each opens as a
// two-cell slit at eye level, widened outward: inward it crowds the nose,
// and a row lower it frowns.
var BULL_HALF = BULL_SPRITE.slice()
BULL_HALF[6] = "...##############..."
var BULL_SHUT = BULL_HALF.slice()
BULL_SHUT[7] = ".....#..####..#....."
var BEAR_HALF = BEAR_SPRITE.slice()
BEAR_HALF[6] = ".##################."
var BEAR_SHUT = BEAR_SPRITE.slice()
BEAR_SHUT[6] = ".####..######..####."

// At the sprite's cell size, it fits the gap before the header's words.
var SLEEP_Z = [
  "###",
  "..#",
  ".#.",
  "#..",
  "###"
]

function spritePixels(rows) {
  var out = []
  for (var y = 0; y < rows.length; y++) {
    for (var x = 0; x < rows[y].length; x++) {
      if (rows[y].charAt(x) === "#") out.push({ x: x, y: y })
    }
  }
  return out
}

// Fidget's pricked horns and ears, a row higher than the sprite's: its top
// four rows, in place of the sprite's own.
var BULL_PRICKED = [
  "#..................#",
  "##................##",
  ".###............###.",
  "...##..........##..."
]
var BEAR_PRICKED = [
  "..###..........###..",
  ".#####........#####.",
  ".#####........#####.",
  ".##################."
]

// Fidget, how the header animal moves while the panel or window shows. At
// each open, once the panel has faded in, it greets you: it pricks its horns
// or ears, pricks them again and blinks, the pauses between them growing,
// and is still by 0.85 s. Then it settles in: it fidgets 4 s later, then 8, 16 and
// 32 s apart, then once a minute. A step holds for ms, pricked or blinking.
var FIDGET_GREETING = [
  { ms: 70, pricked: true },
  { ms: 90 },
  { ms: 130, pricked: true },
  { ms: 220 },
  { ms: 150, blink: true }
]
var FIDGET_AGAIN = [
  { ms: 140, pricked: true },
  { ms: 200 },
  { ms: 150, blink: true }
]

// The nth move since the open, the greeting first: how long it waits, still,
// and then its steps.
function fidgetMove(n) {
  if (n === 0) return { wait: 180, steps: FIDGET_GREETING }
  return { wait: Math.min(4000 * Math.pow(2, n - 1), 60000), steps: FIDGET_AGAIN }
}

// The edges of `count` cells, `cell` device pixels each, on whole pixels: at
// 1.25x a cell is 1 or 2, so the eye's rounds up and the rest count out from it.
// `mirrored` columns match left to right.
function snappedEdges(count, cell, eye, mirrored) {
  var from = function(i) {
    return i <= eye ? -Math.floor((eye - i) * cell + 1e-6) : Math.ceil(cell - 1e-6) + Math.floor((i - eye - 1) * cell + 1e-6)
  }
  var edges = []
  for (var i = 0; i <= count; i++) edges.push(from(i) - from(0))
  if (!mirrored) return edges
  var half = Math.floor(count / 2)
  var middle = edges[half] + (count % 2 ? Math.max(1, Math.round(cell)) : 0)
  for (var j = count - half; j <= count; j++) edges[j] = middle + edges[half] - edges[count - j]
  return edges
}

var spriteCache = Object.create(null)

function barSpriteFor(up) {
  var key = up ? "bu" : "bd"
  if (spriteCache[key]) return spriteCache[key]
  // Bar icons never prick their ears/horns, so drop the empty top row and center on true ink.
  var pixels = spritePixels((up ? BULL_SPRITE : BEAR_SPRITE).slice(1))
  spriteCache[key] = pixels
  return pixels
}

function spriteFor(up, lids, pricked) {
  var lidState = lids === 2 ? 2 : lids === 1 ? 1 : 0
  var key = (up ? "u" : "d") + lidState + (pricked ? "p" : "")
  if (spriteCache[key]) return spriteCache[key]
  var open = up ? BULL_SPRITE : BEAR_SPRITE
  var half = up ? BULL_HALF : BEAR_HALF
  var shut = up ? BULL_SHUT : BEAR_SHUT
  var rows = lidState === 2 ? shut : lidState === 1 ? half : open
  if (pricked) rows = (up ? BULL_PRICKED : BEAR_PRICKED).concat(rows.slice(4))
  var pixels = spritePixels(rows)
  spriteCache[key] = pixels
  return pixels
}
