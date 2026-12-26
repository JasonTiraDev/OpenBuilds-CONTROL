// Calculations for Probe Prep. No UI and no machine access in here, so that it can be tested with plain Node.
// All positions are machine coordinates in mm, unless they are called work.
//
// Made for the OpenBuilds XYZ Probe Plus: it hangs over the front left corner of the stock, with its hole above the
// corner. Same moves and two-touch probing as the Interface probe files (app/wizards/interface/PROBE).
(function() {

  var LOGO = 22.5; // from the corner to the middle of the logo, where Z is probed
  var SIDE = 20; // how far to the left and front of the corner the bit goes down beside the plate
  var REACH = 15; // furthest that the plate may be below the bit at the start
  var MAX_BIT = 13;

  function round(value) {
    return parseFloat(value.toFixed(3));
  }

  function checkInputs(options) {
    var plate = options.plate;
    if (!(plate.thickness > 6.5 && plate.thickness < 30)) return 'Check the plate thickness. This routine lowers the bit 6 mm next to the plate, so it needs a plate thicker than 6.5 mm.';
    if (!options.xy) return false;
    if (!(plate.edge > 0 && plate.edge < 15)) return 'Check the distance from the plate edge to the stock corner.';
    if (!(options.bit > 0 && options.bit <= MAX_BIT)) return 'Enter the diameter of the bit, up to ' + MAX_BIT + ' mm.';
    return false;
  }

  // Area that the bit visits. Used to refuse a corner that is too close to the edge of the machine
  function area(start, xy) {
    return {
      min: {
        x: xy ? start.x - SIDE : start.x,
        y: xy ? start.y - SIDE : start.y,
        z: start.z - REACH - (xy ? 6 : 0)
      },
      max: {
        x: xy ? start.x + LOGO : start.x,
        y: xy ? start.y + LOGO : start.y,
        z: start.z + 5
      }
    }
  }

  function twoTouches(axis, distance, direction) {
    return [
      'G38.2 ' + axis + direction * distance + ' F100 ; find plate',
      'G0 ' + axis + -direction + ' ; back off',
      'G4 P0.2',
      'G38.2 ' + axis + direction * 2 + ' F25 ; slow second touch',
      'G4 P0.2'
    ];
  }

  // start: where the bit is now, above the hole in the plate (or anywhere above the plate for Z only).
  // The zero is not touched here: it is only set afterwards, once all contacts make sense.
  // G38.3 lowers the bit beside the plate: if the plate is in the way it stops there, and the next probe refuses to run.
  function sequence(start, xy) {
    function go(x, y) {
      return 'G53 G1 X' + round(start.x + x) + ' Y' + round(start.y + y) + ' F1000';
    }
    var lines = ['M5', 'G21 G91'];
    if (xy) lines.push(go(LOGO, LOGO));
    lines = lines.concat(twoTouches('Z', REACH, -1), 'G1 Z5 F500');
    if (xy) {
      lines = lines.concat(
        go(-SIDE, 10), 'G38.3 Z-11 F400', twoTouches('X', 25, 1), 'G1 X-2 F500', 'G1 Z11 F800',
        go(15, -SIDE), 'G38.3 Z-11 F400', twoTouches('Y', 25, 1), 'G1 Y-2 F500', 'G1 Z11 F800',
        go(0, 0)
      );
    }
    lines.push('G90');
    return {
      gcode: lines.join('\n'),
      probes: xy ? 8 : 2
    };
  }

  // contacts: every probe result of the sequence, in order. Returns the corner of the stock, or an error
  function corner(contacts, start, options) {
    var plate = options.plate;
    if (contacts.length != (options.xy ? 8 : 2)) return {
      error: 'Not all sides of the plate were found.'
    };
    var pairs = options.xy ? [
      ['z', 0, 1],
      ['x', 3, 4],
      ['y', 6, 7]
    ] : [
      ['z', 0, 1]
    ];
    var found = {};
    for (var i = 0; i < pairs.length; i++) {
      var axis = pairs[i][0];
      var first = contacts[pairs[i][1]],
        second = contacts[pairs[i][2]];
      if (!first.ok || !second.ok) return {
        error: 'The plate was not found in ' + axis.toUpperCase() + '.'
      };
      if (Math.abs(first[axis] - second[axis]) > 0.3) return {
        error: 'The two touches in ' + axis.toUpperCase() + ' are ' + Math.abs(first[axis] - second[axis]).toFixed(2) + ' mm apart. Check that the plate, the bit and the clip are not loose.'
      };
      found[axis] = second[axis];
    }
    var result = {
      z: found.z - plate.thickness
    };
    if (options.xy) {
      result.x = found.x + options.bit / 2 + plate.edge;
      result.y = found.y + options.bit / 2 + plate.edge;
      // The bit started in line with the hole, which is 12 mm wide
      if (Math.abs(result.x - start.x) > 8 || Math.abs(result.y - start.y) > 8) return {
        error: 'The corner was found more than 8 mm away from where the bit started. Check the bit diameter, and that the hole in the plate was under the bit.'
      };
    }
    return result;
  }

  // Where work zero goes, as seen from the front left corner on top of the stock.
  // origin: as in GcodeAnalysis.describeOrigin. stock: {x, y, z} size, only needed when it is used
  function zeroShift(origin, onSpoilboard, stock) {
    var shift = {
      x: 0,
      y: 0,
      z: 0
    };
    if (origin == 'center') {
      shift.x = stock.x / 2;
      shift.y = stock.y / 2;
    } else {
      if (origin.indexOf('right') != -1) shift.x = stock.x;
      if (origin.indexOf('back') != -1) shift.y = stock.y;
      if (origin == 'front center' || origin == 'back center') shift.x = stock.x / 2;
      if (origin == 'left center' || origin == 'right center') shift.y = stock.y / 2;
    }
    if (onSpoilboard) shift.z = -stock.z;
    return isFinite(shift.x) && isFinite(shift.y) && isFinite(shift.z) ? shift : false;
  }

  // G10 L20 takes "the bit is now at this work position", so that other offsets are accounted for
  function setZero(found, shift, now) {
    var words = '';
    ['x', 'y', 'z'].forEach(function(axis) {
      if (found[axis] !== undefined) words += ' ' + axis.toUpperCase() + round(now[axis] - found[axis] - shift[axis]);
    });
    return 'G21 G90\nG10 L20 P0' + words;
  }

  var api = {
    checkInputs: checkInputs,
    area: area,
    sequence: sequence,
    corner: corner,
    zeroShift: zeroShift,
    setZero: setZero
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.ProbePlan = api;
  else module.exports = api;

})();
