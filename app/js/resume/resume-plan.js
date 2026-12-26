// Calculations for Resume Job. No UI and no machine access in here, so that it can be tested with plain Node.
(function() {

  var G = typeof window !== 'undefined' ? window.GcodeAnalysis : require('../jobcheck/gcode-analysis.js');

  // Tells whether the file that is open is the file that ran
  function fingerprint(text) {
    var hash = 5381;
    for (var i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
    return text.length + ':' + hash;
  }

  function distance(point, a, b) {
    var ab = [b.x - a.x, b.y - a.y, b.z - a.z];
    var ap = [point.x - a.x, point.y - a.y, point.z - a.z];
    var length = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
    var t = length ? Math.max(0, Math.min(1, (ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]) / length)) : 0;
    return Math.sqrt(Math.pow(ap[0] - t * ab[0], 2) + Math.pow(ap[1] - t * ab[1], 2) + Math.pow(ap[2] - t * ab[2], 2));
  }

  // The controller stops some lines before the last one that was sent. Finds the line that the bit was on, by its
  // position. If more than one line passes there, it takes the first: cutting a bit twice is safe, skipping is not.
  // Lines count from 1. Returns {line, exact}
  function findLine(lines, sent, buffered, position) {
    var from = G.sentToLine(lines, Math.max(1, sent - buffered));
    var to = Math.min(lines.length, G.sentToLine(lines, sent) + 50); // the counter can be a moment behind
    var state = G.stateBefore(lines, from);
    for (var i = from - 1; i < to; i++) {
      var move = G.step(state, lines[i]);
      if (!move || move.from.x === undefined || move.from.y === undefined || move.from.z === undefined) continue;
      var points = [move.from].concat(G.pathPoints(move));
      for (var p = 1; p < points.length; p++) {
        var a = points[p - 1],
          b = points[p];
        // An arc bulges a little outside the straight pieces that it is checked with
        var tolerance = 0.05 + (points.length > 2 ? 0.04 * Math.sqrt(Math.pow(b.x - a.x, 2) + Math.pow(b.y - a.y, 2) + Math.pow(b.z - a.z, 2)) : 0);
        if (distance(position, a, b) <= tolerance) return {
          line: i + 1,
          exact: true
        };
      }
    }
    return {
      line: from,
      exact: false
    };
  }

  // The job from this line on. Returns {gcode, header, state} or {error}. header = lines that were put in front
  function resume(lines, line, top) {
    // Nothing was cut yet: start at the beginning
    if (!G.analyse(lines.slice(0, line - 1).join('\n')).hasCuts) return {
      gcode: lines.join('\n'),
      header: 0,
      line: 1,
      start: false
    };
    var recovered = G.recoverJob(lines, line, {
      machineZ: top
    });
    if (recovered.error) return recovered;
    return {
      gcode: recovered.gcode,
      header: recovered.gcode.split('\n').length - (lines.length - line + 1),
      line: line,
      start: {
        x: recovered.state.x,
        y: recovered.state.y,
        z: recovered.state.z
      }
    };
  }

  // A job that was resumed before ran as another text. This gives the line in the file that the user has
  function originalLine(line, base) {
    return base ? Math.max(base.line, line - base.header + base.line - 1) : line;
  }

  var api = {
    fingerprint: fingerprint,
    findLine: findLine,
    resume: resume,
    originalLine: originalLine
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.ResumePlan = api;
  else module.exports = api;

})();
