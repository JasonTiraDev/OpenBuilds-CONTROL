// Calculations for the gantry square check. No UI and no machine access in here, so that it can be tested with plain
// Node. All lengths are in mm, and positions are machine coordinates.
//
// The machine marks the corners of a large rectangle. If the gantry is square to the Y rails, both diagonals are equally
// long. If the right end of the gantry sits too far to the back, the diagonal to the back right is the longer one.
(function() {

  var APPROACH = 5; // every corner is reached from the front left, so that play in the screws moves all marks the same way
  var SMALLEST = 200; // a smaller rectangle can't be measured well enough
  var READING = { // how exactly the difference between the diagonals can be measured
    tape: 0.5,
    caliper: 0.2 // the caliper itself is better, but the marks have a width
  };
  var GOOD = 0.0005; // 0.5 mm per meter
  var SCREW = 8; // the standard OpenBuilds lead screw moves this far in one turn

  function round(value) {
    return parseFloat(value.toFixed(3));
  }

  // The corners in the order in which they are marked, starting at the front left. Empty if there is not enough room.
  // pulloff: how far homing stays away from the switches
  function corners(envelope, inset, pulloff) {
    var room = Math.max(inset, pulloff + APPROACH);
    var left = round(envelope.min.x + room);
    var right = round(envelope.max.x - room);
    var front = round(envelope.min.y + room);
    var back = round(envelope.max.y - room);
    if (!(right - left >= SMALLEST && back - front >= SMALLEST)) return [];
    return [
      { name: 'front left', x: left, y: front },
      { name: 'front right', x: right, y: front },
      { name: 'back right', x: right, y: back },
      { name: 'back left', x: left, y: back }
    ];
  }

  // Where to come from, for a corner
  function approach(corner) {
    return {
      x: round(corner.x - APPROACH),
      y: round(corner.y - APPROACH)
    };
  }

  // Reads what people type from a tape measure: "1564.5", "1564,5", "61 9/16" or "61-9/16". NaN if it is something else
  function parseLength(text) {
    text = String(text).trim().replace(/\s*(mm|in|")$/i, '');
    if (/^(\d+([.,]\d*)?|[.,]\d+)$/.test(text)) return parseFloat(text.replace(',', '.'));
    var match = /^(?:(\d+)(?:\s+|\s*-\s*))?(\d+)\s*\/\s*([1-9]\d*)$/.exec(text);
    return match ? parseInt(match[1] || 0) + parseInt(match[2]) / parseInt(match[3]) : NaN;
  }

  // With a stick and a caliper only the difference is measured. That is enough, because the size of the rectangle is known.
  // longer: 'right' if the diagonal from the front left to the back right is the longer one, or 'left' for the other
  function fromGap(points, gap, longer) {
    var middle = diagonal(points);
    var half = longer == 'right' ? gap / 2 : -gap / 2;
    return {
      toBackRight: middle + half,
      toBackLeft: middle - half
    };
  }

  // How long both diagonals should be
  function diagonal(points) {
    return Math.sqrt(Math.pow(points[2].x - points[0].x, 2) + Math.pow(points[2].y - points[0].y, 2));
  }

  // points: from corners(). toBackRight: measured from front left to back right. toBackLeft: from front right to back left.
  // span: from the left to the right Y screw. method: 'tape' or 'caliper'
  function result(points, toBackRight, toBackLeft, span, method) {
    var width = points[1].x - points[0].x;
    var depth = points[3].y - points[0].y;
    var expected = diagonal(points);
    if (!(toBackRight > 0 && toBackLeft > 0)) return { error: 'Enter both diagonals.' };
    // The squares of the diagonals add up to the same, however crooked the gantry is
    var size = Math.sqrt((toBackRight * toBackRight + toBackLeft * toBackLeft) / 2) / expected - 1;
    if (Math.abs(size) > 0.01 || Math.abs(toBackRight - toBackLeft) > 0.02 * expected) {
      return { error: 'far', expected: expected };
    }
    // Positive: the right end of the gantry is too far to the back
    var slope = (toBackRight * toBackRight - toBackLeft * toBackLeft) / (4 * width * depth * (1 + size) * (1 + size));
    var perReading = expected / (2 * width * depth);
    return {
      width: width,
      depth: depth,
      expected: expected,
      difference: toBackRight - toBackLeft,
      slope: slope,
      degrees: Math.asin(slope) * 180 / Math.PI,
      move: Math.abs(slope) * span, // how far one end of the gantry has to go
      turns: Math.abs(slope) * span / SCREW,
      reading: READING[method],
      uncertain: READING[method] * perReading * span, // what a reading error does to that
      ahead: slope > 0 ? 'right' : 'left', // the end that is too far to the back
      good: Math.abs(slope) <= GOOD,
      size: size // how much too large (or small) the machine moves
    };
  }

  var api = {
    APPROACH: APPROACH,
    SCREW: SCREW,
    corners: corners,
    approach: approach,
    diagonal: diagonal,
    fromGap: fromGap,
    parseLength: parseLength,
    result: result
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.SquarePlan = api;
  else module.exports = api;

})();
