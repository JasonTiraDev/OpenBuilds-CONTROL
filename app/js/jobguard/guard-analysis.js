// Calculations for Job Guard: does a job hit a clamp or a screw, and does it cut too fast or too deep?
// No UI and no machine access in here, so that it can be tested with plain Node: see test/
// Everything is in mm and mm/min.
(function() {

  var G = typeof window !== 'undefined' ? window.GcodeAnalysis : require('../jobcheck/gcode-analysis.js');

  var ABOVE_CLAMP = 2; // passing closer than this over a clamp counts as hitting it

  // Calls onMove({type, from, to, line, points, state}) for every move. offset = work zero in machine coordinates, so that
  // G53 moves can be followed as well. Without it, or after G28, a position is undefined until the file sets it again.
  function eachMove(gcode, offset, onMove, onUnknown) {
    var lines = gcode.split('\n');
    var state = G.newState();
    for (var i = 0; i < lines.length; i++) {
      var before = {
        x: state.x,
        y: state.y,
        z: state.z
      };
      var move = G.step(state, lines[i]);
      if (!move) {
        var clean = lines[i].indexOf('G') == -1 && lines[i].indexOf('g') == -1 ? '' : G.stripComments(lines[i]);
        if (/G53(?![\d.])/.test(clean) && offset) {
          var moves = false;
          G.words(clean).forEach(function(word) {
            var axis = word[0].toLowerCase();
            if ('xyz'.indexOf(axis) == -1) return;
            moves = true;
            state[axis] = word[1] * (state.inch ? 25.4 : 1) - offset[axis];
          });
          if (!moves) continue;
          move = {
            type: state.motion === 1 ? 1 : 0,
            from: before,
            to: {
              x: state.x,
              y: state.y,
              z: state.z
            }
          };
        } else {
          if (/G(53|28|30)(?![\d.])/.test(clean) && onUnknown) onUnknown(i + 1);
          continue;
        }
      }
      move.line = i + 1;
      move.state = state;
      move.points = move.type > 1 ? G.pathPoints(move, 96) : [move.to];
      onMove(move);
    }
  }

  function known(point) {
    return point.x !== undefined && point.y !== undefined && point.z !== undefined;
  }

  // Lowest height of a straight move while it is above a rectangle, or false if it stays outside of it
  function lowestInside(from, to, rect) {
    var t0 = 0,
      t1 = 1;
    var sides = [
      [from.x, to.x - from.x, rect.x0, rect.x1],
      [from.y, to.y - from.y, rect.y0, rect.y1]
    ];
    for (var i = 0; i < 2; i++) {
      var start = sides[i][0],
        delta = sides[i][1];
      if (Math.abs(delta) < 1e-9) {
        if (start < sides[i][2] || start > sides[i][3]) return false;
        continue;
      }
      var a = (sides[i][2] - start) / delta,
        b = (sides[i][3] - start) / delta;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
      if (t0 > t1) return false;
    }
    var dz = to.z - from.z;
    var t = dz < 0 ? t1 : t0;
    return {
      z: from.z + dz * t,
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t
    };
  }

  function testClamps(hits, rects, from, to, line, rapid) {
    for (var i = 0; i < rects.length; i++) {
      var low = lowestInside(from, to, rects[i]);
      if (!low || low.z >= rects[i].top + ABOVE_CLAMP) continue;
      if (!hits[i]) hits[i] = {
        zone: i,
        line: line,
        rapid: rapid,
        x: low.x,
        y: low.y,
        z: low.z,
        moves: 0
      };
      hits[i].moves++;
      if (low.z < hits[i].z) hits[i].z = low.z;
    }
  }

  // zones = [{x, y, width, height, top}] in work coordinates, x and y = middle, top = how far it sticks up above Z0
  // margin = how far the middle of the bit has to stay away: half the bit, plus room for the collet
  function rectangles(zones, margin) {
    return zones.map(function(zone) {
      return {
        x0: zone.x - zone.width / 2 - margin,
        x1: zone.x + zone.width / 2 + margin,
        y0: zone.y - zone.height / 2 - margin,
        y1: zone.y + zone.height / 2 + margin,
        top: zone.top
      }
    });
  }

  // Returns {hits, unknown, leadIn}. The first moves of a job depend on where the bit is when it starts, so those are
  // kept in leadIn for checkLeadIn(). unknown = moves that could not be followed (G28, G30)
  function checkClamps(gcode, zones, margin, offset) {
    var rects = rectangles(zones, margin);
    var hits = {};
    var leadIn = [];
    var started = false;
    var unknown = 0;
    eachMove(gcode, offset, function(move) {
      var rapid = move.type === 0;
      if (known(move.from)) {
        started = true;
        var from = move.from;
        move.points.forEach(function(point) {
          testClamps(hits, rects, from, point, move.line, rapid);
          from = point;
        });
      } else if (!started) {
        leadIn.push({
          to: move.to,
          line: move.line,
          rapid: rapid
        });
      } else {
        unknown++;
        if (known(move.to)) testClamps(hits, rects, move.to, move.to, move.line, rapid);
      }
    }, function() {
      unknown++;
    });
    return {
      hits: Object.keys(hits).map(function(key) {
        return hits[key]
      }),
      unknown: unknown,
      leadIn: leadIn
    };
  }

  // The way from where the bit is now to the first known position of the job
  function checkLeadIn(leadIn, start, zones, margin) {
    var rects = rectangles(zones, margin);
    var hits = {};
    var at = start;
    leadIn.forEach(function(move) {
      var to = {
        x: move.to.x === undefined ? at.x : move.to.x,
        y: move.to.y === undefined ? at.y : move.to.y,
        z: move.to.z === undefined ? at.z : move.to.z
      };
      testClamps(hits, rects, at, to, move.line, move.rapid);
      at = to;
    });
    return Object.keys(hits).map(function(key) {
      return hits[key]
    });
  }

  // A path at one height, for tracing
  function pathHits(points, z, zones, margin) {
    var rects = rectangles(zones, margin);
    var hits = {};
    for (var i = 0; i < points.length; i++) {
      var a = points[Math.max(0, i - 1)],
        b = points[i];
      testClamps(hits, rects, {
        x: a.x,
        y: a.y,
        z: z
      }, {
        x: b.x,
        y: b.y,
        z: z
      }, 0, false);
    }
    return Object.keys(hits).map(function(key) {
      return hits[key]
    });
  }

  // ---- How deep is each pass? ----
  // Keeps track of the height of the stock in a grid while the bit goes through it. The grid is made of tiles that only
  // exist where the bit has been, so a small bit on a large sheet still fits in memory.

  var TILE = 64;
  var MAX_TILES = 1200; // about 80 MB

  function newStock(surface, cell) {
    var tiles = new Map();
    var count = 0;

    function tileAt(ix, iy, make) {
      var key = Math.floor(ix / TILE) * 1e6 + Math.floor(iy / TILE);
      var tile = tiles.get(key);
      if (!tile && make) {
        if (++count > MAX_TILES) throw new Error('too many tiles');
        tile = {
          now: new Float32Array(TILE * TILE).fill(surface),
          before: new Float32Array(TILE * TILE).fill(surface), // without the pass that is going on
          last: new Float32Array(TILE * TILE).fill(-1e9), // distance travelled when the bit was last here
          since: new Float32Array(TILE * TILE).fill(-1e9) // and when "before" was saved
        };
        tiles.set(key, tile);
      }
      return tile;
    }

    function index(ix, iy) {
      return ((iy % TILE) + TILE) % TILE * TILE + ((ix % TILE) + TILE) % TILE;
    }

    return {
      // profile = height of the bit's edge above its tip, for every cell under it
      cut: function(x, y, z, profile, distance, diameter) {
        var cx = Math.floor(x / cell),
          cy = Math.floor(y / cell);
        var tile, tx, ty;
        for (var i = 0; i < profile.length; i++) {
          var ix = cx + profile[i][0],
            iy = cy + profile[i][1],
            height = z + profile[i][2];
          if (height >= surface) continue;
          var nx = Math.floor(ix / TILE),
            ny = Math.floor(iy / TILE);
          if (!tile || nx !== tx || ny !== ty) {
            tile = tileAt(ix, iy, true);
            tx = nx;
            ty = ny;
          }
          var at = index(ix, iy);
          // A new pass starts when the bit has been away, or keeps circling over the same spot
          if (distance - tile.last[at] > diameter * 0.75 || distance - tile.since[at] > diameter * 3) {
            tile.before[at] = tile.now[at];
            tile.since[at] = distance;
          }
          tile.last[at] = distance;
          if (height < tile.now[at]) tile.now[at] = height;
        }
      },
      // Height before this pass
      before: function(x, y, distance, diameter) {
        var ix = Math.floor(x / cell),
          iy = Math.floor(y / cell);
        var tile = tileAt(ix, iy, false);
        if (!tile) return surface;
        var at = index(ix, iy);
        return distance - tile.last[at] > diameter * 0.75 ? tile.now[at] : tile.before[at];
      },
      now: function(x, y) {
        var ix = Math.floor(x / cell),
          iy = Math.floor(y / cell);
        var tile = tileAt(ix, iy, false);
        return tile ? tile.now[index(ix, iy)] : surface;
      }
    };
  }

  function bitProfile(bit, cell) {
    var r = bit.diameter / 2;
    var reach = Math.ceil(r / cell);
    var cells = [];
    for (var ix = -reach; ix <= reach; ix++) {
      for (var iy = -reach; iy <= reach; iy++) {
        var d = Math.sqrt(ix * ix + iy * iy) * cell;
        if (d > r && (ix || iy)) continue;
        var up = 0;
        if (bit.type == 'ball') up = r - Math.sqrt(Math.max(0, r * r - d * d));
        if (bit.type == 'v') up = d / Math.tan((bit.angle || 90) / 2 * Math.PI / 180);
        cells.push([ix, iy, up]);
      }
    }
    return cells;
  }

  function addLength(list, depth, length, line) {
    var key = Math.round(depth * 10);
    if (!list[key]) list[key] = {
      length: 0,
      line: line
    };
    list[key].length += length;
  }

  // Deepest pass that lasts for at least this length. Shorter peaks are corners, or rounding of the grid
  function deepest(list, length) {
    var keys = Object.keys(list).map(Number).sort(function(a, b) {
      return b - a
    });
    var sum = 0;
    for (var i = 0; i < keys.length; i++) {
      sum += list[keys[i]].length;
      if (sum >= length) return {
        depth: keys[i] / 10,
        line: list[keys[i]].line
      };
    }
    return false;
  }

  // parts = [{line, bit: {type, diameter, angle}}], one for each bit, line = first line of that part.
  // surface = height of the top of the stock above Z0.
  // Returns for each part: feeds = [{feed, rpm, length, line, slot, side}], plunge, deepest and rapids into the stock.
  // slot = depth of passes that use more than half the width of the bit, side = of narrower ones
  function measureCuts(gcode, parts, surface, offset) {
    var smallest = Math.min.apply(null, parts.map(function(part) {
      return part.bit.diameter
    }));
    var cell = Math.max(0.05, smallest / 8);
    for (var attempt = 0; attempt < 12; attempt++) {
      try {
        return measure(gcode, parts, surface, offset, cell);
      } catch (error) {
        if (error.message != 'too many tiles') throw error;
        cell *= 1.5;
      }
    }
    return false;
  }

  function measure(gcode, parts, surface, offset, cell) {
    var stock = newStock(surface, cell);
    var results = parts.map(function(part) {
      return {
        feeds: {},
        plunge: false,
        noFeed: false,
        oddFeed: false,
        lowest: surface,
        rapids: 0,
        rapidLine: false,
        profile: bitProfile(part.bit, cell)
      }
    });
    var index = 0;
    var distance = 0;
    var last = false; // where the grid was last cut
    var heading = false; // direction of the last cut, also while the bit is up

    eachMove(gcode, offset, function(move) {
      while (index + 1 < parts.length && move.line >= parts[index + 1].line) index++;
      var bit = parts[index].bit;
      var result = results[index];
      var r = bit.diameter / 2;
      var step = Math.max(bit.diameter / 4, cell);
      var from = move.from;
      if (move.to.x === undefined || move.to.y === undefined || move.to.z === undefined) return;

      if (move.type === 0) {
        last = false;
        if (Math.min(from.z === undefined ? 1e9 : from.z, move.to.z) >= surface) return;
        if (from.x === undefined || from.y === undefined) return;
        var fromZ = from.z === undefined ? surface : from.z;
        var way = Math.sqrt(Math.pow(move.to.x - from.x, 2) + Math.pow(move.to.y - from.y, 2));
        var n = Math.max(1, Math.ceil(way / step));
        for (var i = 1; i <= n; i++) {
          var z = fromZ + (move.to.z - fromZ) * i / n;
          if (stock.now(from.x + (move.to.x - from.x) * i / n, from.y + (move.to.y - from.y) * i / n) > z + 0.2) {
            result.rapids++;
            if (!result.rapidLine) result.rapidLine = move.line;
            break;
          }
        }
        return;
      }

      var feed = move.state.feed;
      if (from.x === undefined || from.y === undefined) from = {
        x: move.to.x,
        y: move.to.y,
        z: from.z
      };
      if (from.z === undefined) from = {
        x: from.x,
        y: from.y,
        z: Math.max(surface, move.to.z)
      };
      move.points.forEach(function(to) {
        var dx = to.x - from.x,
          dy = to.y - from.y,
          dz = to.z - from.z;
        var flat = Math.sqrt(dx * dx + dy * dy);
        var length = Math.sqrt(flat * flat + dz * dz);
        var start = from;
        from = to;
        if (!length || Math.min(start.z, to.z) >= surface - 0.001) {
          distance += flat;
          last = false;
          return;
        }
        result.lowest = Math.min(result.lowest, to.z, start.z);
        if (feed === false) result.noFeed = result.noFeed || move.line;
        var speed = (feed || 0) * (move.state.inch ? 25.4 : 1);

        // Straight down, or nearly
        if (dz < 0 && -dz > flat && stock.now(to.x, to.y) > to.z + 0.05) {
          var down = speed * -dz / length;
          if (!result.plunge || down > result.plunge.feed) result.plunge = {
            feed: down,
            line: move.line
          };
        }

        var key = speed + '|' + (move.state.spindle == 'M5' ? false : move.state.rpm);
        var entry = result.feeds[key];
        if (!entry) entry = result.feeds[key] = {
          feed: speed,
          rpm: move.state.spindle == 'M5' ? false : move.state.rpm,
          length: 0,
          line: move.line,
          slotList: {},
          sideList: {}
        };

        var count = Math.max(1, Math.ceil(flat / step));
        for (var i = last ? 1 : 0; i <= count; i++) {
          var x = start.x + dx * i / count,
            y = start.y + dy * i / count,
            z = start.z + dz * i / count;
          // Files with very short moves: skip points that add nothing
          if (last && Math.abs(x - last.x) + Math.abs(y - last.y) < step * 0.5 && z > last.z - 0.02) continue;
          var moved = last ? Math.sqrt(Math.pow(x - last.x, 2) + Math.pow(y - last.y, 2)) : 0;
          if (moved > 0) {
            var turn = {
              x: (x - last.x) / moved,
              y: (y - last.y) / moved
            };
            // Straight back over its own path: that is a new pass, on what the last one left, however short ago it was
            if (heading && turn.x * heading.x + turn.y * heading.y < -0.9) distance += bit.diameter * 4;
            heading = turn;
          }
          distance += moved;
          if (moved > 0 && flat > length * 0.5) {
            // Look across the bit, at the stock as it was before this pass
            var deep = 0,
              wide = 0;
            for (var k = -3; k <= 3; k++) {
              var side = k * Math.max(0, r - 1.5 * cell) / 3;
              var above = 0;
              if (bit.type == 'ball') above = r - Math.sqrt(Math.max(0, r * r - side * side));
              if (bit.type == 'v') above = Math.abs(side) / Math.tan((bit.angle || 90) / 2 * Math.PI / 180);
              var takes = stock.before(x - dy / flat * side, y + dx / flat * side, distance, bit.diameter) - z - above;
              if (takes > 0.05) wide++;
              if (takes > deep) deep = takes;
            }
            if (deep > 0.05) {
              entry.length += moved;
              addLength(wide > 3 || bit.type == 'v' ? entry.slotList : entry.sideList, deep, moved, move.line);
            }
          }
          stock.cut(x, y, z, result.profile, distance, bit.diameter);
          last = {
            x: x,
            y: y,
            z: z
          };
        }
      });
    });

    // Feed per turn or inverse time: the F words mean something else then
    var odd = gcode.split('\n').some(function(line) {
      return /G9[35](?![\d.])/.test(line) && /G9[35](?![\d.])/.test(G.stripComments(line));
    });
    return results.map(function(result, i) {
      result.oddFeed = odd;
      result.feeds = Object.keys(result.feeds).map(function(key) {
        var entry = result.feeds[key];
        entry.slot = deepest(entry.slotList, parts[i].bit.diameter);
        entry.side = deepest(entry.sideList, parts[i].bit.diameter);
        delete entry.slotList;
        delete entry.sideList;
        return entry;
      }).filter(function(entry) {
        return entry.length > 0
      });
      result.depth = surface - result.lowest;
      delete result.profile;
      return result;
    });
  }

  // ---- What is too much? ----
  // Starting points from published charts, not limits of this machine:
  // - chip.careful, slot and plunge: Sienci's tables for NEMA 23 hobby routers of about this size
  //   https://resources.sienci.com/view/cnc-feeds-speeds/ and https://resources.sienci.com/view/lm-materials/
  // - chip.most: upper end of a chart for industrial routers
  //   https://www.cncrouterstore.ca/blogs/news/cnc-chip-load-chart-feeds-speeds-by-material
  // chip = mm per cutting edge, for each mm of bit diameter. Below chip.least the bit rubs and burns, or melts plastic.
  // slot = depth of one pass over the full width of the bit: this many diameters, but never more than slotMost mm.
  // A pass over less than half the width can go twice as deep, like in Sienci's tables.
  // The plunge speeds and the limits for surfacing bits are our own careful choice.
  var MATERIALS = {
    softwood: {
      name: 'Softwood (pine, cedar)',
      chip: { least: 0.004, careful: 0.025, most: 0.045 },
      slot: 1,
      slotMost: 4.1,
      plunge: 1100
    },
    plywood: {
      name: 'Plywood',
      chip: { least: 0.004, careful: 0.025, most: 0.045 },
      slot: 0.8,
      slotMost: 4,
      plunge: 1100
    },
    mdf: {
      name: 'MDF',
      chip: { least: 0.004, careful: 0.025, most: 0.052 },
      slot: 1,
      slotMost: 4.1,
      plunge: 1100
    },
    hardwood: {
      name: 'Hardwood (oak, maple, walnut)',
      chip: { least: 0.004, careful: 0.025, most: 0.04 },
      slot: 0.65,
      slotMost: 3,
      plunge: 800
    },
    plastic: {
      name: 'Acrylic and other plastics',
      chip: { least: 0.008, careful: 0.03, most: 0.034 },
      slot: 0.4,
      slotMost: 1.5,
      plunge: 600
    },
    aluminum: {
      name: 'Aluminum',
      chip: { least: 0.003, careful: 0.0125, most: 0.021 },
      slot: 0.15,
      slotMost: 0.5,
      plunge: 250
    }
  };

  // Routers with a speed dial: RPM without load for 1, 2, 3... on the dial. Only with figures from the maker
  var ROUTERS = {
    // community.carbide3d.com/t/carbide-compact-router-speeds/19491 ("official chart", posted by Carbide 3D)
    carbide: {
      name: 'Carbide 3D Compact Router',
      rpm: [10000, 14000, 18000, 23000, 27000, 32000]
    },
    // Manual 2610052572: ocsmedia.boschtools.com/binary/manualsmedia/o200941v2_2610052572_0918_GKF125CE.pdf
    boschgkf: {
      name: 'Bosch Colt GKF125CE',
      rpm: [16000, 18000, 20000, 22500, 27500, 35000]
    },
    // Manual: manuals.chudov.com/Bosch-Colt-Manual.pdf
    boschpr: {
      name: 'Bosch Colt PR20EVS',
      rpm: [16000, 18000, 20000, 22500, 26500, 35000]
    },
    // Manual: www.bu.edu/eng/files/2022/09/1_4_-Router-Manual.pdf
    dewalt: {
      name: 'DeWalt DWP611',
      rpm: [16000, 18200, 20400, 22600, 24800, 27000]
    },
    // Manual: www.manualslib.com/manual/769603/Makita-Rt0700c.html?page=5
    makita: {
      name: 'Makita RT0700C or RT0701C',
      rpm: [10000, 12000, 17000, 22000, 27000, 30000]
    }
  };

  function depthLimit(bit, material) {
    var most = MATERIALS[material];
    var limit = Math.min(bit.diameter * most.slot, most.slotMost);
    return bit.type == 'surfacing' ? Math.min(limit, 1.5) : limit;
  }

  // The charts stop at 1/4 and 1/2 inch, and wider bits don't take thicker chips. A V-bit works near its tip
  function chipLimits(bit, material) {
    var chip = MATERIALS[material].chip;
    var size = bit.type == 'v' ? bit.diameter / 2 : bit.diameter;
    return {
      least: bit.type == 'v' || bit.type == 'ball' ? 0 : chip.least * Math.min(size, 6.35),
      careful: chip.careful * Math.min(size, 6.35),
      most: chip.most * Math.min(size, 12.7)
    };
  }

  // result = one part of measureCuts(). bit also has flutes, and optional rpm (else the file's S is used) and
  // cutLength. most = {xy, z}: fastest the machine goes. router = one of ROUTERS, if it is known.
  // Returns [{kind, level, ...}], level = 'bad' or 'warn'
  function judge(result, bit, material, most, router) {
    var findings = [];
    var unknownSpeed = false;
    var worst = false;
    var main = false;

    // A zero too few gives a wrong answer about the feed rate. Without a known router only a very low RPM is odd
    var lowest = router ? router.rpm[0] : 5000;
    if (bit.rpm && bit.rpm < lowest) findings.push({
      kind: 'lowrpm',
      level: 'warn',
      rpm: bit.rpm,
      router: router ? router.name : '',
      lowest: lowest,
      zero: !router || bit.rpm * 10 >= lowest && bit.rpm * 10 <= router.rpm[router.rpm.length - 1]
    });
    if (result.rapids) findings.push({
      kind: 'rapid',
      level: 'bad',
      line: result.rapidLine,
      count: result.rapids
    });
    if (result.noFeed) findings.push({
      kind: 'nofeed',
      level: 'bad',
      line: result.noFeed
    });
    if (bit.cutLength && result.depth > bit.cutLength + 0.01) findings.push({
      kind: 'length',
      level: 'bad',
      value: result.depth,
      limit: bit.cutLength
    });

    // Depth of one pass
    var limit = depthLimit(bit, material);
    var deep = false;
    result.feeds.forEach(function(entry) {
      ['slot', 'side'].forEach(function(kind) {
        if (!entry[kind]) return;
        var allowed = limit * (kind == 'side' && bit.type != 'surfacing' ? 2 : 1);
        var ratio = entry[kind].depth / allowed;
        if (!deep || ratio > deep.ratio) deep = {
          ratio: ratio,
          kind: 'depth',
          value: entry[kind].depth,
          limit: allowed,
          line: entry[kind].line,
          narrow: kind == 'side'
        };
      });
    });
    if (deep && deep.ratio > 1.03) {
      deep.level = deep.ratio > 2 ? 'bad' : 'warn';
      findings.push(deep);
    }

    // Speed sideways
    if (result.oddFeed) findings.push({
      kind: 'oddfeed',
      level: 'warn'
    });
    else {
      var chips = chipLimits(bit, material);
      result.feeds.forEach(function(entry) {
        if (!entry.feed) return;
        var rpm = bit.rpm || entry.rpm;
        if (!rpm) {
          unknownSpeed = true;
          return;
        }
        var feed = Math.min(entry.feed, most.xy || Infinity);
        var depth = Math.max(entry.slot ? entry.slot.depth : 0, entry.side ? entry.side.depth : 0) / bit.diameter;
        var less = depth > 2.03 ? 0.5 : depth > 1.03 ? 0.75 : 1; // deep passes need thinner chips
        var item = {
          kind: 'fast',
          feed: feed,
          rpm: rpm,
          line: entry.line,
          chip: feed / (rpm * bit.flutes),
          careful: chips.careful * less,
          most: chips.most * less,
          length: entry.length
        };
        item.limit = item.careful * rpm * bit.flutes;
        if (!worst || item.chip / item.careful > worst.chip / worst.careful) worst = item;
        if (!main || item.length > main.length) main = item;
      });
      if (worst && worst.chip > worst.careful * 1.03) {
        worst.level = worst.chip > worst.most * 1.03 ? 'bad' : 'warn';
        findings.push(worst);
      } else if (main && main.chip < chips.least * 0.97) {
        findings.push({
          kind: 'slow',
          level: 'warn',
          feed: main.feed,
          rpm: main.rpm,
          line: main.line,
          chip: main.chip,
          limit: chips.least * main.rpm * bit.flutes
        });
      }
      if (unknownSpeed) findings.push({
        kind: 'rpm',
        level: 'warn'
      });

      // Speed down
      if (result.plunge) {
        var down = Math.min(result.plunge.feed, most.z || Infinity);
        var allowed = MATERIALS[material].plunge;
        if (down > allowed * 1.03) findings.push({
          kind: 'plunge',
          level: down > allowed * 2 ? 'bad' : 'warn',
          feed: down,
          limit: allowed,
          line: result.plunge.line
        });
      }
    }
    return findings.sort(function(a, b) {
      function place(finding) { // a wrong RPM explains the rest, so that comes first
        return finding.kind == 'lowrpm' ? 0 : finding.level == 'bad' ? 1 : 2;
      }
      return place(a) - place(b)
    });
  }

  // "End Mill (0.25 inch) 2 flute" > {type, diameter, flutes, angle}. Only what the name says
  function readBitName(name) {
    var found = {};
    var text = ' ' + name.toLowerCase().replace(/[\u201c\u201d\u2033]|''/g, '"') + ' ';
    var angle = text.match(/(\d+(?:\.\d+)?)\s*(?:deg|\u00b0)/);
    if (/\bv[\s-]?(bit|carve|groove)|engrav/.test(text)) found.type = 'v';
    else if (/surfac|fly\s?cut|slab|spoilboard/.test(text)) found.type = 'surfacing';
    else if (/\bball|round\s?nose|core\s?box/.test(text)) found.type = 'ball';
    else if (/end\s?mill|up\s?-?cut|down\s?-?cut|compression|straight|flat/.test(text)) found.type = 'flat';
    if (found.type == 'v' && angle) found.angle = parseFloat(angle[1]);
    var flutes = text.match(/\b(\d)\s*-?\s*(?:fl\b|flute|f\b)/) || (/single\s*-?flute/.test(text) ? [0, 1] : false);
    if (flutes) found.flutes = parseInt(flutes[1]);

    var match;
    var size = false;
    if ((match = text.match(/(?:(\d+)[\s-]+)?(\d+)\/(\d+)\s*(?:"|in\b|inch|-|\s)/)) && parseInt(match[3])) {
      size = ((parseInt(match[1]) || 0) + parseInt(match[2]) / parseInt(match[3])) * 25.4;
    } else if ((match = text.match(/(\d*\.?\d+)\s*(?:"|in\b|inch)/))) size = parseFloat(match[1]) * 25.4;
    else if ((match = text.match(/(\d*\.?\d+)\s*mm/))) size = parseFloat(match[1]);
    if (size > 0.05 && size < 110) found.diameter = parseFloat(size.toFixed(4));
    return found;
  }

  var api = {
    MATERIALS: MATERIALS,
    ROUTERS: ROUTERS,
    checkClamps: checkClamps,
    checkLeadIn: checkLeadIn,
    pathHits: pathHits,
    measureCuts: measureCuts,
    depthLimit: depthLimit,
    judge: judge,
    readBitName: readBitName
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.GuardAnalysis = api;
  else module.exports = api;

})();
