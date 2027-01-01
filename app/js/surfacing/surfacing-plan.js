// G-code for the Surfacing / Flattening Wizard. No UI and no machine access in here, so that it can be tested with
// plain Node. All lengths in mm.
//
// Many surfacing bits have no cutting edge in the middle, so they can't be pushed straight down into the wood: the
// middle rubs on it until the bit stalls. Every pass therefore starts above the wood and goes back and forth along the
// first row, a little lower all the time, until it is at its depth. After that the bit stays down for the whole pass.
(function() {

  var SAFE_Z = 10;
  var CLEARANCE = 1; // the slope starts this far above the surface, in case the zero or the surface is a little off
  var SLOPE = 1 / 400; // at most this much down per mm of travel. What is left under the middle of the bit stays below 0.1 mm
  var APPROACH_FEED = 300; // down to the start of the slope, through air

  // The area for the center of the bit, along the rows (primary) and across them (secondary)
  function area(data) {
    var inset = data.extendRadius == 'enabled' ? 0 : data.surfaceDiameter / 2;
    var alongX = data.surfaceDirection != 'Y';
    return {
      primary: alongX ? 'X' : 'Y',
      secondary: alongX ? 'Y' : 'X',
      start: inset,
      endPrimary: (alongX ? data.surfaceX : data.surfaceY) - inset,
      endSecondary: (alongX ? data.surfaceY : data.surfaceX) - inset
    };
  }

  // What is wrong with the numbers, or false
  function problem(data) {
    var positive = ['surfaceDiameter', 'surfaceStepover', 'surfaceFeedrate', 'surfaceX', 'surfaceY', 'surfaceDepth', 'surfaceFinalDepth'];
    if (!positive.every(function(name) { return data[name] > 0 && isFinite(data[name]); })) {
      return 'The bit diameter, stepover, feedrate, width, length and depths must be more than 0.';
    }
    if (!(data.surfaceRPM >= 0)) return 'Enter the spindle speed.';
    if (data.surfaceStepover > 100) return 'The stepover can be at most 100%, or strips are left between the rows.';
    var a = area(data);
    if (a.endPrimary < a.start || a.endSecondary < a.start) return 'The area is smaller than the bit.';
    if (Math.max(a.endPrimary, a.endSecondary) - a.start < data.surfaceDiameter / 2) {
      return 'The area is too small to ease the bit into the wood. Make it larger, or use a smaller bit.';
    }
    return false;
  }

  // Depth of each pass, the last one at the final depth
  function levels(depth, finalDepth) {
    var count = Math.max(Math.ceil(finalDepth / depth - 1e-6), 1);
    var result = [];
    for (var i = 1; i < count; i++) result.push(i * depth);
    return result.concat(count > 1 ? finalDepth : Math.max(depth, finalDepth));
  }

  // Positions across the rows, from the first to the last
  function rows(start, end, stepover) {
    var steps = Math.ceil((end - start) / stepover - 0.01 / stepover);
    var result = [start];
    for (var i = 1; i <= steps; i++) result.push(start + (end - start) * i / steps);
    return result;
  }

  // Back and forth from the start of the first row, and down to z at the same time. Ends where it starts.
  function entry(from, z, run) {
    var legs = 2 * Math.max(Math.ceil((from - z) / (SLOPE * run) / 2 - 1e-6), 1);
    var result = [];
    for (var i = 1; i <= legs; i++) {
      result.push({
        far: i % 2 == 1,
        z: from + (z - from) * i / legs
      });
    }
    return result;
  }

  function gcode(data) {
    var a = area(data);
    var P = a.primary;
    var S = a.secondary;
    var across = rows(a.start, a.endSecondary, data.surfaceDiameter * data.surfaceStepover / 100);
    // Along the first row, or along the side if the rows are very short
    var alongRow = a.endPrimary - a.start >= Math.min(data.surfaceDiameter, a.endSecondary - a.start);
    var run = (alongRow ? a.endPrimary : a.endSecondary) - a.start;
    var lines = [
      '; Surfacing / Flattening Operation',
      '; Endmill Diameter: ' + data.surfaceDiameter + 'mm',
      '; Stepover: ' + data.surfaceStepover + '%, Feedrate: ' + data.surfaceFeedrate + 'mm/min',
      '; X: ' + data.surfaceX + ', Y: ' + data.surfaceY + ', Z: ' + data.surfaceDepth + ', Final Z: ' + data.surfaceFinalDepth,
      'G54; Work Coordinates',
      'G21; mm-mode',
      'G90; Absolute Positioning',
      'G0 Z' + SAFE_Z + ' ; Move to Safe Height',
      'M3 S' + data.surfaceRPM + '; Spindle On'
    ];

    function at(axis, value) {
      return axis + value.toFixed(4);
    }

    // At the depth of the pass. Leaves out moves to where the bit is already
    var position = {};

    function cut(axis, value) {
      if (position[axis] !== value) lines.push('G1 ' + at(axis, value));
      position[axis] = value;
    }

    if (data.surfaceCoolant == 'enabled') lines.push('M8 ;  Coolant On');
    lines.push('G4 P1.8; Wait for spindle to come up to speed');

    var surface = 0; // what the pass before left
    levels(data.surfaceDepth, data.surfaceFinalDepth).forEach(function(depth, pass) {
      var top = surface + CLEARANCE;
      lines.push('', '; Pass ' + (pass + 1) + ', ' + Number(depth.toFixed(4)) + 'mm deep');
      lines.push('G0 ' + at(P, a.start) + ' ' + at(S, a.start) + ' ; Move to start Position');
      lines.push('G1 ' + at('Z', top) + ' F' + Math.min(APPROACH_FEED, data.surfaceFeedrate) + ' ; Just above the surface');
      position[P] = position[S] = a.start;
      lines.push('; Ease into the wood');
      entry(top, -depth, run).forEach(function(leg, i) {
        var to = leg.far ? a.start + run : a.start;
        lines.push('G1 ' + at(alongRow ? P : S, to) + ' ' + at('Z', leg.z) + (i ? '' : ' F' + data.surfaceFeedrate));
      });

      lines.push('; Rows');
      across.forEach(function(place, i) {
        cut(S, place);
        cut(P, i % 2 ? a.start : a.endPrimary);
      });

      // Along both sides, without lifting the bit: down the side where the last row ends, and back up the other one
      if (data.surfaceFraming == 'enabled') {
        lines.push('; Framing pass');
        cut(S, a.start);
        cut(P, across.length % 2 ? a.start : a.endPrimary);
        cut(S, a.endSecondary);
      }
      lines.push('G0 Z' + SAFE_Z + '; Pass complete, lifting to Z Safe height');
      surface = -depth;
    });

    lines.push('', 'G0 X0 Y0', 'M5 S0');
    if (data.surfaceCoolant == 'enabled') lines.push('M9 ;  Coolant Off');
    return lines.join('\n') + '\n';
  }

  var SurfacingPlan = {
    problem: problem,
    levels: levels,
    gcode: gcode
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.SurfacingPlan = SurfacingPlan;
  else module.exports = SurfacingPlan;

})();
