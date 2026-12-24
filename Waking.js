.pragma library
// A sound that may wake the sound output opens with `LEAD_IN` ms of silence
// while waking, or 0 ms once awake. `output` is { wokeAt, awakeAt,
// asleepAfter, silenceRunning }, in ms.

var LEAD_IN = 150

// Reached `LEAD_IN` ago, so the silence playing since has covered its
// waking; with no silence, a second after it woke.
function outputAwake(now, output) {
  if (now >= output.asleepAfter) return false
  return output.awakeAt >= 0 ? now >= output.awakeAt + LEAD_IN : !output.silenceRunning && now - output.wokeAt >= 1000
}

// One lazy lead-in: 0 ms while awake, 150 ms while waking.
function leadInAt(now, output) {
  return outputAwake(now, output) ? 0 : LEAD_IN
}

// A WAV with the plain 44-byte header the chimes and the bundled sounds
// have, opening with `ms` of silence.
function withLeadIn(bytes, ms) {
  var zeros = Math.round(new DataView(bytes).getUint32(24, true) * ms / 1000) * 2
  var out = new ArrayBuffer(bytes.byteLength + zeros)
  new Uint8Array(out).set(new Uint8Array(bytes, 0, 44))
  new Uint8Array(out, 44 + zeros).set(new Uint8Array(bytes, 44))
  var d = new DataView(out)
  d.setUint32(4, out.byteLength - 8, true)
  d.setUint32(40, out.byteLength - 44, true)
  return out
}
