import QtQuick
// A drawing part way between two charts', on the clock the line bends by
// (`ChartMotion`): `from` is the last chart's and `to` the next's, and `mix`
// says what stands between them. A change that comes mid-bend goes on from
// what is on screen.
QtObject {
  id: root

  property var from: null
  property var to: null
  property real progress: 1
  property int rev: 0
  required property var mix

  property var start: null
  property var last: null
  readonly property var shown: at(progress)
  function at(share) {
    return start && to && share < 1 ? mix(start, to, share) : to
  }
  function begin() { start = from && progress < 1 && last ? last : from }
  onFromChanged: begin()
  onRevChanged: begin()
  // Kept as time moves, never as the next chart lands, which would be a jump.
  onProgressChanged: last = at(progress)
}
