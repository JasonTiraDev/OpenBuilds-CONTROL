// GCODE analysis shared by Check my Job and Recover Job.
// No UI and no machine access in here, so that it can be tested with plain Node: see test/
// All results are in mm.
(function(root) {

  var AXES = ['x', 'y', 'z'];

  function newState() {
    return {
      x: undefined, // undefined = the file has not positioned this axis yet
      y: undefined,
      z: undefined,
      a: undefined,
      inch: false,
      relative: false,
      motion: 0, // 0, 1, 2, 3, or false after G80
      plane: 17,
      wcs: false, // false = file never selects one, so uses whichever is active
      feed: false, // in the units of the file
      spindle: 'M5',
      rpm: false,
      coolant: [],
      tool: false
    }
  }

  function stripComments(line) {
    return line.replace(/\([^)]*\)/g, ' ').split(/[;(%]/)[0].toUpperCase();
  }

  // "G0X1 Y-2.5" > [["G", 0], ["X", 1], ["Y", -2.5]]
  function words(line) {
    var found = [];
    var re = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;
    var match;
    while ((match = re.exec(line)) !== null) {
      found.push([match[1], parseFloat(match[2])]);
    }
    return found;
  }

  // Applies one line to the state. Returns the move it makes, or false if there is none
  function step(state, rawLine, notes) {
    var line = stripComments(rawLine).trim();
    if (!line.length || line[0] == '$') return false;
    var parsed = words(line);
    var axis = {};
    var arc = {};
    var special = false; // G codes that use the axis words for something else than a normal move
    var i, letter, value;

    for (i = 0; i < parsed.length; i++) {
      letter = parsed[i][0];
      value = parsed[i][1];
      if (letter == 'G') {
        if (value <= 3 && value == Math.floor(value)) state.motion = value;
        else if (value == 20) state.inch = true;
        else if (value == 21) state.inch = false;
        else if (value == 90) state.relative = false;
        else if (value == 91) state.relative = true;
        else if (value == 17 || value == 18 || value == 19) state.plane = value;
        else if (value >= 54 && value < 60) {
          state.wcs = 'G' + value;
          if (notes) notes.wcs[state.wcs] = true;
        } else if (value == 80) state.motion = false;
        else if (value == 53 || value == 28 || value == 30) special = 'machine';
        else if (value == 10 || value == 92 || value == 28.1 || value == 30.1 || value == 43.1) {
          special = 'offset';
          if (notes && (value == 10 || value == 92)) notes.changesZero = true;
        } else if (value >= 38 && value < 39) {
          special = 'probe';
          if (notes) notes.probes = true;
        } else if (value == 4) special = 'dwell';
      } else if (letter == 'M') {
        if (value == 3 || value == 4 || value == 5) state.spindle = 'M' + value;
        else if (value == 7 || value == 8) {
          if (state.coolant.indexOf('M' + value) == -1) state.coolant = state.coolant.concat('M' + value);
        } else if (value == 9) state.coolant = [];
        else if (value == 6 && notes) notes.toolChanges++;
      } else if (letter == 'F') state.feed = value;
      else if (letter == 'S') state.rpm = value;
      else if (letter == 'T') state.tool = value;
      else if ('XYZA'.indexOf(letter) != -1) axis[letter.toLowerCase()] = value;
      else if ('IJKR'.indexOf(letter) != -1) arc[letter.toLowerCase()] = value;
    }

    if (special == 'offset' || special == 'dwell') return false;
    if (special) {
      // Ends up somewhere that depends on the machine, not on the file
      if (axis.x !== undefined || special == 'machine' && !Object.keys(axis).length) state.x = undefined;
      if (axis.y !== undefined || special == 'machine' && !Object.keys(axis).length) state.y = undefined;
      if (axis.z !== undefined || special == 'machine' && !Object.keys(axis).length) state.z = undefined;
      return false;
    }
    if (state.motion === false || !Object.keys(axis).length) {
      if (!(state.motion >= 2 && Object.keys(arc).length)) return false;
    }

    var scale = state.inch ? 25.4 : 1;
    var from = {
      x: state.x,
      y: state.y,
      z: state.z
    };
    AXES.forEach(function(name) {
      if (axis[name] === undefined) return;
      if (state.relative) {
        if (state[name] === undefined && notes) notes.relativeStart = true;
        state[name] = (state[name] || 0) + axis[name] * scale;
      } else {
        state[name] = axis[name] * scale;
      }
    });
    if (axis.a !== undefined) state.a = state.relative ? (state.a || 0) + axis.a : axis.a;

    return {
      type: state.motion,
      plane: state.plane,
      from: from,
      to: {
        x: state.x,
        y: state.y,
        z: state.z
      },
      arc: {
        i: (arc.i || 0) * scale,
        j: (arc.j || 0) * scale,
        k: (arc.k || 0) * scale,
        r: arc.r === undefined ? false : arc.r * scale
      }
    }
  }

  // Points that the path passes through, so that arcs that bulge past their end points are measured properly
  function pathPoints(move, steps) {
    var names = move.plane == 18 ? ['z', 'x', 'y'] : move.plane == 19 ? ['y', 'z', 'x'] : ['x', 'y', 'z'];
    var u = names[0],
      v = names[1],
      w = names[2];
    var from = move.from,
      to = move.to;
    if (move.type < 2 || from[u] === undefined || from[v] === undefined) return [to];

    var offset = {
      x: move.arc.i,
      y: move.arc.j,
      z: move.arc.k
    };
    var cu, cv;
    if (move.arc.r !== false) {
      var du = to[u] - from[u],
        dv = to[v] - from[v];
      var d = Math.sqrt(du * du + dv * dv);
      if (!d) return [to];
      var h = Math.sqrt(Math.max(0, move.arc.r * move.arc.r - d * d / 4)) / d;
      if ((move.type == 2) == (move.arc.r > 0)) h = -h;
      cu = from[u] + du / 2 - dv * h;
      cv = from[v] + dv / 2 + du * h;
    } else {
      cu = from[u] + offset[u];
      cv = from[v] + offset[v];
    }
    var radius = Math.sqrt(Math.pow(from[u] - cu, 2) + Math.pow(from[v] - cv, 2));
    var start = Math.atan2(from[v] - cv, from[u] - cu);
    var sweep = Math.atan2(to[v] - cv, to[u] - cu) - start;
    if (move.type == 2) {
      if (sweep >= -1e-9) sweep -= 2 * Math.PI;
    } else {
      if (sweep <= 1e-9) sweep += 2 * Math.PI;
    }

    var angles = [];
    steps = steps || 24;
    for (var i = 1; i < steps; i++) angles.push(start + sweep * i / steps);
    // The exact extremes
    for (var q = -8; q <= 8; q++) {
      var angle = q * Math.PI / 2;
      if ((angle - start) / sweep > 0 && (angle - start) / sweep < 1) angles.push(angle);
    }
    var points = angles.map(function(angle) {
      var point = {};
      point[u] = cu + radius * Math.cos(angle);
      point[v] = cv + radius * Math.sin(angle);
      point[w] = from[w] === undefined ? to[w] : from[w] + (to[w] - from[w]) * (angle - start) / sweep;
      return point;
    });
    points.push(to);
    return points;
  }

  function newBounds() {
    return {
      min: {},
      max: {}
    }
  }

  function grow(bounds, point) {
    AXES.forEach(function(name) {
      if (point[name] === undefined) return;
      if (bounds.min[name] === undefined || point[name] < bounds.min[name]) bounds.min[name] = point[name];
      if (bounds.max[name] === undefined || point[name] > bounds.max[name]) bounds.max[name] = point[name];
    });
  }

  // Convex hull (monotone chain): what a rubber band around the cut would look like
  function hull(points) {
    if (points.length < 3) return points;
    points = points.slice().sort(function(a, b) {
      return a.x - b.x || a.y - b.y
    });

    function cross(o, a, b) {
      return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
    }

    function half(list) {
      var out = [];
      list.forEach(function(p) {
        while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
        out.push(p);
      });
      out.pop();
      return out;
    }
    return half(points).concat(half(points.reverse()));
  }

  function analyse(gcode) {
    var lines = gcode.split('\n');
    var state = newState();
    var notes = {
      wcs: {},
      toolChanges: 0,
      changesZero: false,
      probes: false,
      relativeStart: false
    };
    var all = newBounds(); // every move
    var cut = newBounds(); // feed moves only
    var shape = [];
    var firstCut = false;
    var rapidsBelowZero = 0;
    var spindleOn = false;
    var cuttingWithSpindleOff = false;

    for (var i = 0; i < lines.length; i++) {
      var move = step(state, lines[i], notes);
      if (state.spindle != 'M5') spindleOn = true;
      if (!move) continue;
      var points = pathPoints(move);
      var isCut = move.type > 0;
      var xyMove = move.from.x !== move.to.x || move.from.y !== move.to.y || move.type > 1;
      for (var p = 0; p < points.length; p++) {
        grow(all, points[p]);
        if (isCut) {
          grow(cut, points[p]);
          if (points[p].x !== undefined && points[p].y !== undefined) shape.push({
            x: points[p].x,
            y: points[p].y
          });
        }
      }
      if (isCut && move.from.x !== undefined && move.from.y !== undefined) {
        // A cut starts where the previous move left the bit
        grow(cut, {
          x: move.from.x,
          y: move.from.y
        });
        shape.push({
          x: move.from.x,
          y: move.from.y
        });
      }
      if (isCut && !firstCut && move.to.x !== undefined && move.to.y !== undefined) {
        firstCut = {
          x: move.from.x === undefined ? move.to.x : move.from.x,
          y: move.from.y === undefined ? move.to.y : move.from.y,
          line: i + 1
        };
      }
      if (isCut && xyMove && state.spindle == 'M5') cuttingWithSpindleOff = true;
      if (!isCut && xyMove && move.from.z !== undefined && move.to.z < -0.001) rapidsBelowZero++;
      if (shape.length > 5000) shape = hull(shape);
    }

    return {
      inch: state.inch,
      hasCuts: cut.min.x !== undefined && cut.min.y !== undefined,
      cut: cut,
      all: all,
      outline: hull(shape),
      firstCut: firstCut,
      rapidsBelowZero: rapidsBelowZero,
      spindleOn: spindleOn,
      cuttingWithSpindleOff: cuttingWithSpindleOff,
      wcs: Object.keys(notes.wcs),
      toolChanges: notes.toolChanges,
      changesZero: notes.changesZero,
      probes: notes.probes,
      relativeStart: notes.relativeStart
    }
  }

  // Where is X0 Y0, seen from the area that is cut?
  function describeOrigin(cut) {
    var width = cut.max.x - cut.min.x;
    var height = cut.max.y - cut.min.y;

    function place(min, max, size, names) {
      var tolerance = Math.max(1, size * 0.1);
      var margin = Math.max(75, size * 0.5); // stock that is left standing around the job
      if (Math.abs((min + max) / 2) <= Math.max(1, size * 0.02)) return 'center';
      if (min >= -tolerance && min <= margin) return names[0];
      if (max <= tolerance && max >= -margin) return names[1];
      return 'other';
    }
    var x = place(cut.min.x, cut.max.x, width, ['left', 'right']);
    var y = place(cut.min.y, cut.max.y, height, ['front', 'back']);
    if (x == 'other' || y == 'other') return 'other';
    if (x == 'center' && y == 'center') return 'center';
    if (x == 'center') return y + ' center';
    if (y == 'center') return x + ' center';
    return y + ' ' + x;
  }

  // Machine travel, in machine coordinates. Same convention as the continuous jog: machine zero is at the
  // positive end of each axis, unless grblHAL is set to make the homing corner zero ($22 bit 3)
  function travelEnvelope(params, platform) {
    var envelope = {
      min: {},
      max: {}
    };
    var originAtHome = platform == 'grblHAL' && (parseInt(params.$22) & 8);
    var homeMask = parseInt(params.$23) || 0;
    for (var i = 0; i < AXES.length; i++) {
      var travel = Math.abs(parseFloat(params['$13' + i]));
      if (!travel) return false;
      if (originAtHome && (homeMask & (1 << i))) {
        envelope.min[AXES[i]] = 0;
        envelope.max[AXES[i]] = travel;
      } else {
        envelope.min[AXES[i]] = -travel;
        envelope.max[AXES[i]] = 0;
      }
    }
    return envelope;
  }

  // Compares a job (work coordinates) against the travel. offset = work zero in machine coordinates
  function checkTravel(bounds, offset, envelope) {
    var problems = [];
    AXES.forEach(function(name) {
      if (bounds.min[name] === undefined) return;
      var under = envelope.min[name] - (bounds.min[name] + offset[name]);
      var over = (bounds.max[name] + offset[name]) - envelope.max[name];
      if (under > 0.01) problems.push({
        axis: name,
        side: 'min',
        by: under
      });
      if (over > 0.01) problems.push({
        axis: name,
        side: 'max',
        by: over
      });
    });
    return problems;
  }

  // Corners to visit to trace a job, in work coordinates. shape = 'box' or 'outline'
  function tracePoints(result, shape) {
    var cut = result.cut;
    var points = result.outline.slice();
    if (shape == 'box' || points.length < 3) {
      points = [{
        x: cut.min.x,
        y: cut.min.y
      }, {
        x: cut.max.x,
        y: cut.min.y
      }, {
        x: cut.max.x,
        y: cut.max.y
      }, {
        x: cut.min.x,
        y: cut.max.y
      }];
    }
    points.push(points[0]);
    return points;
  }

  // State of the machine just before the given line (1 = first line) runs
  function stateBefore(lines, lineNumber) {
    var state = newState();
    for (var i = 0; i < lineNumber - 1 && i < lines.length; i++) {
      step(state, lines[i]);
    }
    return state;
  }

  function fixed(value, state) {
    return parseFloat((value / (state.inch ? 25.4 : 1)).toFixed(state.inch ? 4 : 3));
  }

  // Puts units, distance mode, plane and coordinate system back to what the file expects
  function modalLine(state) {
    return (state.wcs ? state.wcs + ' ' : '') + 'G' + state.plane + ' ' + (state.inch ? 'G20' : 'G21') + ' ' + (state.relative ? 'G91' : 'G90');
  }

  function spindleLines(state) {
    var out = [];
    if (state.spindle != 'M5') {
      out.push(state.spindle + (state.rpm === false ? '' : ' S' + state.rpm));
      out.push('G4 P3');
    }
    return out.concat(state.coolant);
  }

  // Rebuilds a job so that it starts with the given line, from the position that line expects to start at.
  // options.machineZ: machine coordinate to raise Z to first, or false to raise to the highest Z in the file
  function recoverJob(lines, lineNumber, options) {
    var state = stateBefore(lines, lineNumber);
    if (state.x === undefined || state.y === undefined || state.z === undefined) {
      return {
        error: 'The position before this line is not known. Pick a line after the first X, Y and Z moves of the job.'
      }
    }
    var top = analyse(lines.join('\n')).all.max.z;
    if (options.machineZ === false && !(top > 0)) {
      return {
        error: 'This file never moves above Z0, so there is no safe height to move at. Home the machine and use machine coordinates instead.'
      }
    }
    var unit = state.inch ? 'G20' : 'G21';
    var raise = options.machineZ === false ? 'G0 Z' + fixed(top, state) : 'G53 G0 Z' + fixed(options.machineZ, state);
    var position = 'G0 X' + fixed(state.x, state) + ' Y' + fixed(state.y, state) + (state.a === undefined ? '' : ' A' + state.a);
    var feed = state.feed || (state.inch ? 10 : 250);
    var plunge = 'G1 Z' + fixed(state.z, state) + ' F' + Math.min(feed, state.inch ? 10 : 250);

    var header = [(state.wcs ? state.wcs + ' ' : '') + 'G17 ' + unit + ' G90', raise];
    header = header.concat(spindleLines(state), [position, plunge, modalLine(state) + ' F' + feed]);
    // Lines that only have coordinates rely on the last G0 or G1. Arcs have to name G2 or G3 with their own coordinates
    var next = '';
    for (var i = lineNumber - 1; i < lines.length && !next; i++) next = stripComments(lines[i]).trim();
    if (state.motion >= 2 && /^[XYZIJKR]/.test(next)) {
      return {
        error: 'This line continues an arc. Pick a line that starts with G0 or G1.'
      }
    }
    if (state.motion === 0 || state.motion === 1) header.push('G' + state.motion);
    return {
      state: state,
      raise: raise,
      position: position,
      plunge: plunge,
      spindle: spindleLines(state).join(' '),
      gcode: ['; Recovered GCODE from line ' + lineNumber + '. Use at your OWN RISK'].concat(header, lines.slice(lineNumber - 1)).join('\n')
    }
  }

  // How many commands CONTROL counts for one line of a file. It skips empty and comment-only lines while it streams,
  // and asks for the modes ($G) after some others. Same rules as runJob() and addQToEnd() in index.js
  function sentCount(line) {
    var tosend = line.replace('%', '').split(';')[0].trim();
    if (!tosend.length) return 0;
    var asks = /G5[4-9]|G1[789]|G9[0134]|G2[01]|G40|G43.1|G49|M[0-5]|M30|M[789]/.test(tosend.toUpperCase());
    return 1 + (asks ? 1 : 0) + (/T[\d.]+/i.test(tosend) ? 1 : 0);
  }

  // So "250 sent" is not line 250 of the file
  function sentToLine(lines, sent) {
    var count = 0;
    for (var i = 0; i < lines.length; i++) {
      count += sentCount(lines[i]);
      if (count >= sent) return i + 1;
    }
    return lines.length;
  }

  var api = {
    newState: newState,
    words: words,
    step: step,
    pathPoints: pathPoints,
    stripComments: stripComments,
    step: step,
    pathPoints: pathPoints,
    modalLine: modalLine,
    spindleLines: spindleLines,
    fixed: fixed,
    analyse: analyse,
    describeOrigin: describeOrigin,
    travelEnvelope: travelEnvelope,
    checkTravel: checkTravel,
    tracePoints: tracePoints,
    stateBefore: stateBefore,
    recoverJob: recoverJob,
    sentCount: sentCount,
    sentToLine: sentToLine
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.GcodeAnalysis = api;
  else module.exports = api;

})(typeof self !== 'undefined' ? self : this);
