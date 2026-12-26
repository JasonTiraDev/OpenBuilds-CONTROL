// Calculations for Bit Change: splits a job at its bit changes (M6). No UI and no machine access in here, so that it
// can be tested with plain Node.
//
// M6 itself is never sent. The controller would stop and wait for it, and it does not know what to do next either.
(function() {

  var G = typeof window !== 'undefined' ? window.GcodeAnalysis : require('../jobcheck/gcode-analysis.js');

  function hasM6(line) {
    return /M0*6(?![\d.])/.test(G.stripComments(line));
  }

  // Lines where the job stops and waits (M0 or M1). Some CAM software does that for a bit change, instead of M6
  function pauses(source) {
    var found = [];
    source.split('\n').forEach(function(line, i) {
      if (/M0*[01](?![\d.])/.test(G.stripComments(line))) found.push(i + 1);
    });
    return found;
  }

  function removeM6(line) {
    return line.replace(/(\([^)]*\)|;.*)|M0*6(?![\d.])/gi, function(all, comment) {
      return comment || '';
    });
  }

  function comments(line) {
    var found = (line.match(/\(([^)]*)\)/g) || []).map(function(text) {
      return text.slice(1, -1)
    });
    var rest = line.replace(/\([^)]*\)/g, '');
    if (rest.indexOf(';') != -1) found.push(rest.slice(rest.indexOf(';') + 1));
    return found;
  }

  // What the CAM software calls this bit, or '' if it does not say
  function bitName(lines, from, to, tool) {
    var number = tool === false ? false : new RegExp('\\bT(?:ool)?\\s*#?0*' + tool + '(?![\\d.])', 'i');
    var word = /\b(tool|bit|drill|cutter|(end|ball|face)?\s*mill|v-?\s?bit|engrav\w*)\b/i;
    var near = [],
      numbered = [];
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('(') == -1 && lines[i].indexOf(';') == -1) continue;
      comments(lines[i]).forEach(function(text) {
        if (number && number.test(text)) numbered.push(text);
        if (i >= from && i < to && word.test(text) && !/tool\s?-?(change|path)/i.test(text)) near.push(text);
      });
    }
    var both = near.filter(function(text) {
      return numbered.indexOf(text) != -1
    });
    var name = both.concat(numbered, near.filter(function(text) {
      return !/\bT\d/.test(text)
    }))[0] || '';
    if (number) name = name.replace(number, '');
    return name.replace(/^\s*tool\b(\s*(name|description))?/i, '').replace(/^[\s:=,\-]+|[\s:=,\-]+$/g, '').slice(0, 80);
  }

  // Commands that these lines send
  function count(lines) {
    return lines.reduce(function(sum, line) {
      return sum + G.sentCount(line)
    }, 0);
  }

  // top: machine coordinate of Z to raise to between the parts, in mm.
  // Returns {parts: [{tool, name, line, gcode, header, sentBefore}]} or {error}. line = first line in the file (1 = first)
  function split(gcode, top) {
    var lines = gcode.split('\n');
    var starts = [{
      index: 0,
      tool: false
    }];
    var tool = false;
    lines.forEach(function(line, index) {
      var clean = G.stripComments(line);
      if (clean.indexOf('T') == -1 && clean.indexOf('M') == -1) return;
      var word = clean.match(/T\s*(\d+)/);
      if (word) tool = parseInt(word[1]);
      if (hasM6(line)) starts.push({
        index: index,
        tool: tool
      });
      else if (starts.length == 1 && starts[0].tool === false) starts[0].tool = tool; // jobs often only have "T1" at the start
    });
    if (starts.length == 1) return {
      parts: [{
        tool: tool,
        name: '',
        line: 1,
        gcode: gcode,
        header: 0,
        sentBefore: 0
      }]
    };

    // Which of these really start another bit?
    var parts = [];
    starts.forEach(function(start, i) {
      var end = i + 1 < starts.length ? starts[i + 1].index : lines.length;
      var state = G.stateBefore(lines, start.index + 1);
      var known = ['x', 'y', 'z'].filter(function(axis) {
        return state[axis] !== undefined
      }).map(function(axis) {
        return axis + G.fixed(state[axis], state)
      }).join(' ');
      var body = lines.slice(start.index, end).map(removeM6);
      var modal = 'G' + (state.inch ? 20 : 21) + ' G90 G0 ' + known + '\n' + G.modalLine(state) + '\nG' + (state.motion || 0);
      var part = {
        start: start.index,
        end: end,
        state: state,
        tool: start.tool,
        name: bitName(lines, Math.max(start.index - 10, i > 1 ? starts[i - 1].index + 1 : 0), Math.min(start.index + 8, end), start.tool),
        cuts: G.analyse(modal + '\n' + body.join('\n')).hasCuts
      };
      var last = parts[parts.length - 1];
      if (last && !last.cuts) { // nothing was cut with that one, so there is nothing to change
        last.end = end;
        last.tool = part.tool;
        last.name = part.name || last.name;
        last.cuts = part.cuts;
      } else if (last && (!part.cuts || (part.tool !== false && part.tool === last.tool && part.name && part.name == last.name))) {
        last.end = end; // the end of the job, or the same bit again
      } else {
        parts.push(part);
      }
    });

    var error = false;
    parts = parts.map(function(part, i) {
      var state = part.state;
      var body = lines.slice(part.start, part.end).map(removeM6);
      var raise = 'G90 G21 G53 G0 Z' + parseFloat(top.toFixed(3));
      var header = [];
      if (i > 0) {
        if (state.x === undefined || state.y === undefined || (state.relative && !(state.z > 0))) error = true;
        else {
          var unit = state.inch ? 'G20' : 'G21';
          header = [(state.wcs ? state.wcs + ' ' : '') + 'G17 G21 G90', raise].concat(
            G.spindleLines(state),
            unit + ' G0 X' + G.fixed(state.x, state) + ' Y' + G.fixed(state.y, state));
          // A bit that was still down stays up here: the job moves it down itself
          if (state.z > 0) header.push('G0 Z' + G.fixed(state.z, state));
          header.push(G.modalLine(state) + (state.feed ? ' F' + state.feed : ''));
          if (state.motion === 0 || state.motion === 1) header.push('G' + state.motion);
        }
      }
      var footer = i + 1 < parts.length ? ['M5', 'M9', raise] : [];
      return {
        tool: part.tool,
        name: part.name,
        line: part.start + 1,
        gcode: header.concat(body, footer).join('\n'),
        header: header.length, // lines that were put in front
        sentBefore: count(lines.slice(0, part.start)) - count(header)
      }
    });
    if (error) return {
      error: 'The position at a bit change in this job is not clear, so Guided CNC cannot stop there and carry on safely. Export one file for each bit from your CAM software instead.'
    };
    return {
      parts: parts
    };
  }

  // The new bit touches the same spot higher or lower than the old one. Z0 moves along with it
  function newZero(zero, oldContact, newContact) {
    return zero + newContact - oldContact;
  }

  var api = {
    pauses: pauses,
    bitName: bitName,
    split: split,
    newZero: newZero
  };

  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.BitPlan = api;
  else module.exports = api;

})();
