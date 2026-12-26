// Calculations for the bed level and spindle tram check. No UI and no machine access in here, so that it can be tested
// with plain Node. All positions are machine coordinates in mm.
//
// The probe plate lies upside down on the bed: then it is flat, and the bit touches the 9 mm thick part. The thickness
// itself does not matter here, because only differences are used.
(function() {

  var CLEAR = 12; // how far the bit goes up after each reading, enough to slide the plate in and out
  var FIRST_REACH = 11; // the bit starts 5 to 10 mm above the plate, so without a plate it still stops above the bed
  var MARGIN = 3; // how far below the expected height a later reading may be
  var REPEAT = 0.1; // two readings of the same place may differ this much

  function round(value) {
    return parseFloat(value.toFixed(3));
  }

  // All places in a snake, so that the plate only moves one step at a time.
  // inset: distance from the ends of the travel {left, right, front, back}
  function levelGrid(envelope, inset, count) {
    var grid = [];
    var width = envelope.max.x - envelope.min.x - inset.left - inset.right;
    var depth = envelope.max.y - envelope.min.y - inset.front - inset.back;
    for (var row = 0; row < count; row++) {
      for (var i = 0; i < count; i++) {
        var column = row % 2 ? count - 1 - i : i;
        grid.push({
          x: round(envelope.min.x + inset.left + column * width / (count - 1)),
          y: round(envelope.min.y + inset.front + row * depth / (count - 1)),
          column: column,
          row: row,
          index: grid.length
        });
      }
    }
    return grid;
  }

  // The places to read: the ones that were read already, and after those the ones that are not skipped. Ends with the
  // first place again: that shows how well readings repeat.
  // skipped: indexes in the grid, read: points that have a reading
  function levelPoints(grid, skipped, read) {
    var points = read.slice();
    var last = points.length ? points[points.length - 1].index : -1;
    grid.forEach(function(place) {
      if (place.index > last && skipped.indexOf(place.index) < 0) points.push(place);
    });
    if (points.length) points.push(Object.assign({}, points[0], {
      again: true
    }));
    return points;
  }

  // A tilt only shows if the places are not all in one line
  function levelEnough(points) {
    var p = points.filter(function(point) { return !point.again; });
    return p.length > 2 && p.some(function(c) {
      return Math.abs((p[1].x - p[0].x) * (c.y - p[0].y) - (p[1].y - p[0].y) * (c.x - p[0].x)) > 1;
    });
  }

  // The tip of the arm stays above the same place of the plate, while the spindle goes around it. So the bed does not
  // matter: only the angle of the spindle changes the height of the tip.
  // start: where the spindle is with the arm pointing to the right.
  function tramPoints(start, arm, withBack) {
    var points = [{
      side: 'right',
      x: start.x,
      y: start.y
    }];
    if (withBack) points.push({
      side: 'back',
      x: start.x + arm,
      y: start.y - arm
    });
    points.push({
      side: 'left',
      x: start.x + 2 * arm,
      y: start.y
    }, {
      side: 'front',
      x: start.x + arm,
      y: start.y + arm
    }, {
      side: 'right',
      x: start.x,
      y: start.y,
      again: true
    });
    if (!withBack) { // right, front, left: the arm never points to the gantry
      var left = points[1];
      points[1] = points[2];
      points[2] = left;
    }
    return points;
  }

  // One reading. G38.3 stops without an alarm if it finds nothing, so a forgotten plate does not cost the position.
  // expected: height of the contact before this one, or undefined for the first
  function reading(z, expected, top) {
    var reach = expected === undefined ? FIRST_REACH : z - expected + MARGIN;
    var up = expected === undefined ? z + 5 : expected + CLEAR;
    return {
      gcode: [
        'M5',
        'G21 G91',
        'G38.3 Z-' + round(reach) + ' F150 ; find plate',
        'G0 Z1 ; back off',
        'G4 P0.2',
        'G38.3 Z-2 F25 ; slow second touch',
        'G4 P0.2',
        'G90',
        'G53 G0 Z' + round(Math.min(up, top))
      ].join('\n'),
      probes: 2,
      reach: reach + 1 // furthest that it can go down, second touch included
    };
  }

  // Returns the height of the contact, or an error
  function height(contacts) {
    if (contacts.length != 2) return {
      error: 'The controller did not report both touches.'
    };
    if (!contacts[0].ok || !contacts[1].ok) return {
      error: 'The plate was not found.'
    };
    if (Math.abs(contacts[0].z - contacts[1].z) > 0.3) return {
      error: 'The two touches are ' + Math.abs(contacts[0].z - contacts[1].z).toFixed(2) + ' mm apart. Check that nothing is loose.'
    };
    return {
      z: contacts[1].z
    };
  }

  function spread(values) {
    return Math.max.apply(null, values) - Math.min.apply(null, values);
  }

  // Plane with the smallest errors through the readings: z = middle + across * x + away * y, from the middle of the points
  function levelResult(points, heights) {
    var last = points.length - 1;
    var places = points.slice(0, last);
    var zs = heights.slice(0, last);

    function mean(values) {
      return values.reduce(function(sum, value) { return sum + value; }, 0) / values.length;
    }
    var xs = places.map(function(p) { return p.x; });
    var ys = places.map(function(p) { return p.y; });
    var x0 = mean(xs);
    var y0 = mean(ys);
    var middle = mean(zs);
    var xx = 0,
      yy = 0,
      xy = 0,
      xz = 0,
      yz = 0;
    zs.forEach(function(z, i) {
      var x = xs[i] - x0;
      var y = ys[i] - y0;
      xx += x * x;
      yy += y * y;
      xy += x * y;
      xz += x * (z - middle);
      yz += y * (z - middle);
    });
    var det = xx * yy - xy * xy;
    var across = (xz * yy - yz * xy) / det;
    var away = (yz * xx - xz * xy) / det;
    var high = Math.max.apply(null, zs);
    var bumps = zs.map(function(z, i) {
      return z - middle - across * (xs[i] - x0) - away * (ys[i] - y0);
    });
    return {
      // Below the highest point, so 0 or less
      relative: zs.map(function(z) {
        return z - high;
      }),
      range: spread(zs),
      right: across * spread(xs), // how much higher the right side is than the left
      back: away * spread(ys), // how much higher the back is than the front
      uneven: spread(bumps), // what stays after the tilt is taken out
      repeat: Math.abs(heights[last] - heights[0]),
      trusted: Math.abs(heights[last] - heights[0]) <= REPEAT
    };
  }

  // Slopes of the spindle, in mm per mm. x is positive if the tip is high when the arm points to the right, which means
  // that the top of the spindle leans to the left. y: tip high at the back, so the top leans to the front.
  // The contact comes at a lower machine Z when the tip is high.
  function tramResult(points, heights, arm) {
    var z = {};
    points.forEach(function(point, i) {
      if (!point.again) z[point.side] = heights[i];
    });
    var again = heights[heights.length - 1];
    var right = (z.right + again) / 2;
    var middle = (z.left + right) / 2;
    var x = (z.left - right) / (2 * arm);
    var y = z.back === undefined ? (z.front - middle) / arm : (z.front - z.back) / (2 * arm);
    return {
      x: x,
      y: y,
      degreesX: Math.atan(x) * 180 / Math.PI,
      degreesY: Math.atan(y) * 180 / Math.PI,
      repeat: Math.abs(again - z.right),
      trusted: Math.abs(again - z.right) <= REPEAT
    };
  }

  // Step between two passes of a surfacing bit that is this wide
  function ridge(slope, bit) {
    return Math.abs(slope) * bit;
  }

  var api = {
    CLEAR: CLEAR,
    FIRST_REACH: FIRST_REACH,
    MARGIN: MARGIN,
    levelGrid: levelGrid,
    levelPoints: levelPoints,
    levelEnough: levelEnough,
    tramPoints: tramPoints,
    reading: reading,
    height: height,
    levelResult: levelResult,
    tramResult: tramResult,
    ridge: ridge
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.BedPlan = api;
  else module.exports = api;

})();
