// Calculations for check holes: two small holes near the front corners of the stock, to see later whether the machine and
// the stock are still in the same place. No UI and no machine access in here, so that it can be tested with plain Node.
// All positions are work coordinates in mm.
(function() {

  var G = typeof window !== 'undefined' ? window.GcodeAnalysis : require('../jobcheck/gcode-analysis.js');
  var CELL = 2.5;

  // Where the stock is, from the place of X0 Y0 on it. shift = ProbePlan.zeroShift()
  function stockRect(shift, size) {
    return {
      x0: -shift.x,
      y0: -shift.y,
      x1: size.x - shift.x,
      y1: size.y - shift.y
    };
  }

  // Cells of the stock that the middle of a bit passes over while it cuts
  function cutCells(gcode, stock) {
    var columns = Math.ceil((stock.x1 - stock.x0) / CELL) + 1;
    var cells = {
      columns: columns,
      used: {}
    };

    function mark(x, y) {
      var column = Math.round((x - stock.x0) / CELL),
        row = Math.round((y - stock.y0) / CELL);
      cells.used[column + ',' + row] = true;
    }
    var state = G.newState();
    gcode.split('\n').forEach(function(line) {
      var move = G.step(state, line);
      if (!move || !move.type || move.to.x === undefined || move.to.y === undefined) return;
      var from = move.from.x === undefined || move.from.y === undefined ? move.to : move.from;
      [from].concat(G.pathPoints(move)).forEach(function(point, i, points) {
        if (!i) return mark(point.x, point.y);
        var last = points[i - 1];
        var steps = Math.max(1, Math.ceil(Math.hypot(point.x - last.x, point.y - last.y) / (CELL / 2)));
        for (var s = 1; s <= steps; s++) mark(last.x + (point.x - last.x) * s / steps, last.y + (point.y - last.y) * s / steps);
      });
    });
    return cells;
  }

  function inside(point, polygon) {
    var hit = false;
    for (var i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      var a = polygon[i],
        b = polygon[j];
      if ((a.y > point.y) != (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  }

  // options: stock, inset (from the edge of the stock), keepOut (middle of the hole to the middle of the job's bit),
  // zones [{x0, x1, y0, y1}] where the hole may not be
  // Returns the free place nearest to each front corner. inJob: it lies in the area of the job, so maybe in the part
  function findPlaces(gcode, options) {
    var stock = options.stock;
    var cells = cutCells(gcode, stock);
    var outline = G.analyse(gcode).outline;
    var middle = (stock.x0 + stock.x1) / 2;
    var reach = Math.ceil(options.keepOut / CELL) + 1;

    function free(x, y) {
      if (options.zones.some(function(zone) {
          return x > zone.x0 && x < zone.x1 && y > zone.y0 && y < zone.y1;
        })) return false;
      var column = Math.round((x - stock.x0) / CELL),
        row = Math.round((y - stock.y0) / CELL);
      for (var i = -reach; i <= reach; i++) {
        for (var j = -reach; j <= reach; j++) {
          // Half a cell for rounding, for the hole and for the cut
          if (Math.hypot(i, j) * CELL < options.keepOut + CELL && cells.used[(column + i) + ',' + (row + j)]) return false;
        }
      }
      return true;
    }

    function nearest(corner, from, to) {
      var places = [];
      for (var x = from; x <= to + 0.001; x += CELL) {
        for (var y = stock.y0 + options.inset; y <= stock.y1 - options.inset + 0.001; y += CELL) places.push({
          x: x,
          y: y,
          far: Math.hypot(x - corner, y - stock.y0),
          inJob: inside({
            x: x,
            y: y
          }, outline)
        });
      }
      places.sort(function(a, b) {
        return a.inJob - b.inJob || a.far - b.far;
      });
      for (var i = 0; i < places.length; i++) {
        if (free(places[i].x, places[i].y)) return places[i];
      }
      return false;
    }
    var gap = 20; // from the middle, so that the two holes are never close together
    return {
      left: nearest(stock.x0, stock.x0 + options.inset, middle - gap),
      right: nearest(stock.x1, middle + gap, stock.x1 - options.inset)
    };
  }

  // surface: work Z of the top of the stock. top: machine Z to raise to
  function drill(place, options) {
    var lines = ['G90 G21 G17 G94', 'G53 G0 Z' + options.top.toFixed(3), 'G0 X' + place.x.toFixed(3) + ' Y' + place.y.toFixed(3), 'M3 S' + options.rpm, 'G4 P4', 'G0 Z' + (options.surface + 5).toFixed(3)];
    for (var depth = Math.min(2, options.depth); depth < options.depth + 0.001; depth = depth == options.depth ? depth + 1 : Math.min(depth + 2, options.depth)) {
      lines.push('G1 Z' + (options.surface - depth).toFixed(3) + ' F150', 'G0 Z' + (options.surface + 1).toFixed(3));
    }
    return lines.concat('G53 G0 Z' + options.top.toFixed(3), 'M5').join('\n');
  }

  // holes and found: where they were drilled, and where the bit fits in them now. One or two of each, in the same order.
  // Returns how far everything is off, and how much it turned (in mm over the distance between the holes)
  function compare(holes, found) {
    var result = {
      x: 0,
      y: 0,
      turned: 0,
      stretched: 0
    };
    holes.forEach(function(hole, i) {
      result.x += (found[i].x - hole.x) / holes.length;
      result.y += (found[i].y - hole.y) / holes.length;
    });
    if (holes.length > 1) {
      var a = [holes[1].x - holes[0].x, holes[1].y - holes[0].y];
      var b = [found[1].x - found[0].x, found[1].y - found[0].y];
      var length = Math.hypot(a[0], a[1]);
      result.turned = Math.abs(a[0] * b[1] - a[1] * b[0]) / length;
      result.stretched = Math.abs(Math.hypot(b[0], b[1]) - length);
    }
    return result;
  }

  var api = {
    stockRect: stockRect,
    findPlaces: findPlaces,
    drill: drill,
    compare: compare
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.HolePlan = api;
  else module.exports = api;

})();
