// Job Check: shows where a job starts and what it covers, checks that it fits the machine, and traces its
// outline in the air with the spindle off. Calculations are in gcode-analysis.js

var jobCheck = {
  source: undefined,
  result: false,
  timer: false
};

var jobCheckTemplate = `
<div class="row" id="jobCheckBody">
  <div class="cell-md-6">
    <div id="jobCheckMap"></div>
    <small class="dark" id="jobCheckLegend">
      <span style="color:#ce352c">&#9632;</span> Area that is cut
      <span style="color:#60a917" class="ml-2">&#10010;</span> X0 Y0
      <span style="color:#1ba1e2" class="ml-2">&#9679;</span> First cut
      <span style="color:#f0a30a" class="ml-2">&#9650;</span> Bit now
    </small>
    <div id="jobCheckNotes" class="mt-2"></div>
    <hr class="mt-1 mb-1">
    <b>7. Trace it in the air</b>
    <div class="text-small">The spindle is switched off first. Keep a hand near the Stop button, at the bottom.</div>
    <select id="jobCheckHeight" class="input-small">
      <option value="top">As high as the machine goes (safest)</option>
      <option value="job">At the job's own safe height</option>
      <option value="current">At the current height (Z does not move)</option>
    </select>
    <div><label><input type="checkbox" id="jobCheckClear"> <span id="jobCheckClearText"></span></label></div>
    <button class="button mini success jobCheckMove" onclick="jobCheckTrace('box')">Trace box</button>
    <button class="button mini success jobCheckMove" onclick="jobCheckTrace('outline')">Trace outline</button>
    <button class="button mini success jobCheckMove" onclick="jobCheckGoTo('first')">Go above first cut</button>
    <button class="button alert guideStop" onclick="cancelJog()">Stop moving</button>
  </div>
  <div class="cell-md-6">
    <div id="jobCheckHome"></div>
    <hr class="mt-1 mb-1">
    <div id="jobCheckXY"></div>
    <button class="button mini outline" onclick="jobCheckOpenProbe()">Probe Prep</button>
    <button class="button mini outline jobCheckMove" onclick="jobCheckGoTo('zero')">Go above X0 Y0</button>
    <hr class="mt-1 mb-1">
    <div id="jobCheckZ"></div>
    <label>Stock thickness (<span class="jobCheckUnit"></span>), to check against the spoilboard:</label>
    <input id="jobCheckStock" type="number" min="0" step="any" class="input-small">
    <div id="jobCheckDepth"></div>
    <hr class="mt-1 mb-1">
    <div id="jobCheckFit"></div>
    <hr class="mt-1 mb-1">
    <b>5. Clamps and screws</b>
    <button class="button mini outline" onclick="openJobGuardClamps()">Mark them</button>
    <div id="jobGuardClampStatus"></div>
    <hr class="mt-1 mb-1">
    <b>6. Speed and depth</b>
    <button class="button mini primary" onclick="openJobGuardBits()">Bit and material</button>
    <div id="jobGuardCutStatus"></div>
  </div>
</div>`;

function jobCheckInches() {
  return unit == 'in';
}

function jobCheckLength(mm) {
  return jobCheckInches() ? (mm / 25.4).toFixed(3) + ' in' : mm.toFixed(1) + ' mm';
}

function jobCheckIcon(state) {
  if (state == 'ok') return '<i class="fas fa-fw fa-check-circle fg-green"></i> ';
  if (state == 'bad') return '<i class="fas fa-fw fa-times-circle fg-red"></i> ';
  return '<i class="fas fa-fw fa-question-circle fg-orange"></i> ';
}

// Files that are too large for the editor are only kept in currentGcode
function jobCheckSource() {
  return useEditor ? editor.getValue() : currentGcode;
}

function jobCheckAnalyse() {
  var source = jobCheckSource();
  if (jobCheck.source !== source) {
    jobCheck.source = source;
    jobCheck.result = GcodeAnalysis.analyse(source);
  }
  return jobCheck.result;
}

// What we know about the machine right now. Positions are always in mm here, also when $13 is set
function jobCheckMachine() {
  var machine = {
    connected: false,
    idle: false,
    homed: false,
    envelope: false
  };
  if (!laststatus || laststatus.comms.connectionStatus < 1) return machine;
  machine.connected = true;
  machine.idle = laststatus.comms.connectionStatus < 3 && laststatus.comms.runStatus == 'Idle';
  machine.homed = laststatus.machine.modals.homedRecently == true && parseInt(grblParams.$22) > 0 &&
    laststatus.comms.connectionStatus != 5 && laststatus.comms.runStatus != 'Home';
  if (!settingsCheckMissing().length && parseFloat(grblParams.$130) > 0 && parseFloat(grblParams.$131) > 0 && parseFloat(grblParams.$132) > 0) {
    var limits = computeMachineLimits(0);
    machine.envelope = {
      min: {
        x: limits.minX,
        y: limits.minY,
        z: limits.minZ
      },
      max: {
        x: limits.maxX,
        y: limits.maxY,
        z: limits.maxZ
      }
    };
  }
  machine.wcs = laststatus.machine.modals.coordinatesys;
  machine.work = {};
  machine.offset = {};
  ['x', 'y', 'z'].forEach(function(axis) {
    machine.work[axis] = parseFloat(laststatus.machine.position.work[axis]);
    machine.offset[axis] = parseFloat(laststatus.machine.position.offset[axis]);
  });
  return machine;
}

// Returns false if the travel can't be checked, else a list of problems (empty = it fits)
function jobCheckProblems(result, machine) {
  if (!machine.homed || !machine.envelope) return false;
  if (result.changesZero || result.relativeStart || result.wcs.length > 1) return false;
  if (result.wcs.length && result.wcs[0] != machine.wcs) return false;
  return GcodeAnalysis.checkTravel(result.all, machine.offset, machine.envelope);
}

function jobCheckProblemText(problem) {
  var sides = {
    x: ['to the left', 'to the right'],
    y: ['to the front', 'to the back'],
    z: ['down', 'up']
  };
  return 'It needs to go <b>' + jobCheckLength(problem.by) + '</b> further ' + sides[problem.axis][problem.side == 'min' ? 0 : 1] + ' than the machine can (' + problem.axis.toUpperCase() + ')';
}

function openJobCheck() {
  var result = jobCheckAnalyse();
  if (!result.hasCuts) {
    Metro.toast.create('No job to check yet. Open a GCODE file first.', null, 5000, 'bg-red');
    return;
  }
  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-clipboard-check'></i> Check my Job",
    content: jobCheckTemplate,
    clsDialog: 'dark guide',
    width: 1080,
    overlayClickClose: false,
    actions: [{
      caption: "Close",
      cls: "js-dialog-close",
      onclick: function() {
        clearInterval(jobCheck.timer);
      }
    }]
  });
  guideReady('#jobCheckBody');
  $('.jobCheckUnit').html(jobCheckInches() ? 'in' : 'mm');
  $('#jobCheckHeight').on('change', function() {
    $('#jobCheckClear').prop('checked', false);
    jobCheckUpdate();
  });
  jobCheckUpdate();
  clearInterval(jobCheck.timer);
  jobCheck.timer = setInterval(function() {
    if ($('#jobCheckBody').length) jobCheckUpdate();
    else clearInterval(jobCheck.timer);
  }, 500);
}

function jobCheckOpenProbe() {
  $('#jobCheckBody').closest('.dialog').find('.dialog-actions .js-dialog-close').click();
  openProbePrep();
}

function jobCheckUpdate() {
  var result = jobCheckAnalyse();
  if (!result.hasCuts) return;
  var machine = jobCheckMachine();
  var cut = result.cut;
  var problems = jobCheckProblems(result, machine);

  // 1. Home
  if (!machine.connected) {
    $('#jobCheckHome').html(jobCheckIcon() + '<b>1. Connect and home the machine</b><br>Not connected.');
  } else if (machine.homed) {
    $('#jobCheckHome').html(jobCheckIcon('ok') + '<b>1. Homed</b>');
  } else {
    $('#jobCheckHome').html(jobCheckIcon('bad') + '<b>1. Home the machine</b><br>Until it is homed, Guided CNC cannot tell where the edges of the machine are.');
  }

  // 2. X and Y zero
  var origin = GcodeAnalysis.describeOrigin(cut);
  var xy = '<b>2. Set X0 Y0</b><br>';
  if (origin == 'other') {
    xy += 'X0 Y0 is well away from the area that is cut. Check the map, and check the job origin in your CAM software.';
  } else {
    xy += 'This job looks like it is drawn with X0 Y0 at the <b>' + origin + '</b> of the work.';
    if (origin != 'front left') xy += ' The XYZ probe plate zeroes at the front left unless you pick another corner and enter the stock size in the Probe window.';
  }
  xy += '<br>It cuts from X ' + jobCheckLength(cut.min.x) + ' to ' + jobCheckLength(cut.max.x) + ', Y ' + jobCheckLength(cut.min.y) + ' to ' + jobCheckLength(cut.max.y) + '.';
  if (machine.connected) xy += '<br>The bit is now at X ' + jobCheckLength(machine.work.x) + ', Y ' + jobCheckLength(machine.work.y) + ' from zero.';
  $('#jobCheckXY').html(xy);

  // 3. Z zero and depth
  var bedZero = cut.min.z !== undefined && cut.min.z > -0.01;
  var z = '<b>3. Set Z0</b><br>';
  if (cut.min.z === undefined) {
    z += 'This job never moves Z.';
  } else if (bedZero) {
    z += 'This job never cuts below Z0. That normally means that Z0 is the <b>spoilboard</b>, not the top of the stock. Check this in your CAM software.';
  } else {
    z += 'If Z0 is the <b>top of the stock</b>, the deepest cut goes ' + jobCheckLength(-cut.min.z) + ' into it.';
  }
  $('#jobCheckZ').html(z);
  var stock = parseFloat($('#jobCheckStock').val()) * (jobCheckInches() ? 25.4 : 1);
  var depth = '';
  if (stock > 0 && cut.min.z !== undefined) {
    var through = bedZero ? -cut.min.z : -cut.min.z - stock;
    if (through > 0.01) depth = jobCheckIcon('bad') + 'It cuts ' + jobCheckLength(through) + ' into the spoilboard.';
    else depth = jobCheckIcon('ok') + 'It stops ' + jobCheckLength(Math.abs(through)) + ' above the spoilboard.';
    if (bedZero && result.all.max.z !== undefined && result.all.max.z <= stock) {
      depth += '<br>' + jobCheckIcon('bad') + 'It never rises above the top of the stock.';
    }
  }
  $('#jobCheckDepth').html(depth);

  // 4. Does it fit?
  var fit;
  if (problems === false) {
    var why = 'Home the machine to check this.';
    if (machine.homed && !machine.envelope) why = settingsCheckProblem();
    else if (machine.homed) why = 'This job sets or picks its own zero point, so it cannot be compared with the zero that is set now.';
    fit = jobCheckIcon() + '<b>4. Does it fit the machine?</b><br>' + why;
  } else if (problems.length) {
    fit = jobCheckIcon('bad') + '<b>4. It does not fit from the current zero</b><br>' + problems.map(jobCheckProblemText).join('<br>');
  } else {
    fit = jobCheckIcon('ok') + '<b>4. It fits from the current zero</b>';
  }
  $('#jobCheckFit').html(fit);

  // Other things worth knowing
  var notes = [];
  notes.push('Cut area: <b>' + jobCheckLength(cut.max.x - cut.min.x) + ' x ' + jobCheckLength(cut.max.y - cut.min.y) + '</b>. The file is in ' + (result.inch ? 'inches' : 'mm') + '.');
  if (result.cuttingWithSpindleOff) notes.push(jobCheckIcon() + 'The file makes cutting moves without switching the spindle on.');
  if (result.rapidsBelowZero && !bedZero) notes.push(jobCheckIcon('bad') + result.rapidsBelowZero + ' rapid move(s) travel sideways below Z0.');
  if (result.toolChanges) notes.push(bitChangeNote(jobCheckSource()));
  var pauses = BitPlan.pauses(jobCheckSource());
  if (pauses.length) notes.push(jobCheckIcon() + 'The file stops and waits at line ' + pauses.slice(0, 5).join(', ') + ' (M0 or M1). If that is to <b>change the bit</b>, do not run it: Guided CNC would go on with the height of the old bit. Export it with a tool change (M6), or as one file for each bit.');
  if (result.probes) notes.push(jobCheckIcon() + 'The file runs a probe.');
  $('#jobCheckNotes').html(notes.join('<br>'));

  // 5. and 6. Clamps, speed and depth
  jobGuardUpdate(result, machine);

  // 7. Trace
  if (!machine.homed) $('#jobCheckHeight').val('current');
  $('#jobCheckHeight option[value="top"], #jobCheckHeight option[value="job"]').prop('disabled', !machine.homed);
  var height = $('#jobCheckHeight').val();
  $('#jobCheckClearText').html(height == 'job' ?
    'Z0 is set for this stock and bit, and ' + (result.all.max.z === undefined ? '' : jobCheckLength(result.all.max.z) + ' above it ') + 'clears all clamps' :
    'The bit is clear of the stock and all clamps');
  var blocked = !machine.idle || !$('#jobCheckClear').prop('checked') || (height == 'job' && !(result.all.max.z > 0));
  $('.jobCheckMove').prop('disabled', blocked);

  $('#jobCheckMap').html(jobCheckDraw(result, machine));
}

function jobCheckDraw(result, machine) {
  var cut = result.cut;
  var box = {
    min: {
      x: Math.min(cut.min.x, 0),
      y: Math.min(cut.min.y, 0)
    },
    max: {
      x: Math.max(cut.max.x, 0),
      y: Math.max(cut.max.y, 0)
    }
  };
  var bed = false;
  if (machine.homed && machine.envelope) {
    bed = {
      x: machine.envelope.min.x - machine.offset.x,
      y: machine.envelope.min.y - machine.offset.y,
      width: machine.envelope.max.x - machine.envelope.min.x,
      height: machine.envelope.max.y - machine.envelope.min.y
    };
    box.min.x = Math.min(box.min.x, bed.x);
    box.min.y = Math.min(box.min.y, bed.y);
    box.max.x = Math.max(box.max.x, bed.x + bed.width);
    box.max.y = Math.max(box.max.y, bed.y + bed.height);
  }
  var size = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, 1);
  var pad = size * 0.06;
  var mark = size * 0.02;

  function rect(x, y, width, height, style) {
    return '<rect x="' + x + '" y="' + (-y - height) + '" width="' + width + '" height="' + height + '" style="' + style + '" vector-effect="non-scaling-stroke"/>';
  }

  var svg = '<svg id="jobCheckSvg" style="width: 100%; height: 270px; background: #2b2b2b;" viewBox="' +
    [box.min.x - pad, -box.max.y - pad, box.max.x - box.min.x + 2 * pad, box.max.y - box.min.y + 2 * pad].join(' ') + '">';
  if (bed) svg += rect(bed.x, bed.y, bed.width, bed.height, 'fill: #3d3d3d; stroke: #999;');
  svg += rect(cut.min.x, cut.min.y, cut.max.x - cut.min.x, cut.max.y - cut.min.y, 'fill: none; stroke: #ce352c; stroke-dasharray: 4;');
  svg += '<polygon points="' + result.outline.map(function(p) {
    return p.x + ',' + (-p.y)
  }).join(' ') + '" style="fill: #ce352c; fill-opacity: 0.35; stroke: #ce352c;" vector-effect="non-scaling-stroke"/>';
  svg += '<path d="M ' + (-mark) + ' 0 H ' + mark + ' M 0 ' + (-mark) + ' V ' + mark + '" style="stroke: #60a917; stroke-width: 3;" vector-effect="non-scaling-stroke"/>';
  svg += jobGuardDraw(result, machine, mark);
  if (result.firstCut) svg += '<circle cx="' + result.firstCut.x + '" cy="' + (-result.firstCut.y) + '" r="' + mark * 0.6 + '" style="fill: #1ba1e2;"/>';
  if (machine.connected) {
    var x = machine.work.x,
      y = -machine.work.y;
    svg += '<polygon points="' + [x + ',' + (y - mark), (x + mark * 0.8) + ',' + (y + mark * 0.6), (x - mark * 0.8) + ',' + (y + mark * 0.6)].join(' ') + '" style="fill: #f0a30a;"/>';
  }
  return svg + '</svg>';
}

// Moves through the points as jogs. The controller refuses a jog that leaves the soft limits instead of going into
// alarm, a jog can be stopped at any moment without losing position, and it leaves the modes of the job alone.
function jobCheckMove(points) {
  var machine = jobCheckMachine();
  var result = jobCheckAnalyse();
  var height = $('#jobCheckHeight').val();
  if (!machine.idle || !$('#jobCheckClear').prop('checked')) return;
  if (height != 'current' && !machine.homed) return;

  if (machine.homed && machine.envelope) {
    var outside = points.some(function(point) {
      return GcodeAnalysis.checkTravel({
        min: point,
        max: point
      }, machine.offset, machine.envelope).length;
    });
    if (outside) {
      Metro.toast.create('Not moving: this goes past the travel of the machine.', null, 6000, 'bg-red');
      return;
    }
  }

  if (!jobGuardTraceClear(points, height, result, machine)) return;

  var feedXY = ' F' + Math.min(2500, parseFloat(grblParams.$110) || 1000, parseFloat(grblParams.$111) || 1000);
  var feedZ = ' F' + Math.min(800, parseFloat(grblParams.$112) || 500);
  var pulloff = parseFloat(grblParams.$27) || 1;
  var raise = '$J=G53 G90 G21 Z' + ((machine.envelope ? machine.envelope.max.z : 0) - pulloff).toFixed(3) + feedZ;

  var lines = ['M5'];
  if (height != 'current') lines.push(raise);
  points.forEach(function(point, index) {
    lines.push('$J=G90 G21 X' + point.x.toFixed(3) + ' Y' + point.y.toFixed(3) + feedXY);
    if (index == 0 && height == 'job') lines.push('$J=G90 G21 Z' + result.all.max.z.toFixed(3) + feedZ);
  });
  sendGcode(lines.join('\n'));
}

function jobCheckGoTo(target) {
  var result = jobCheckAnalyse();
  if (target == 'first') jobCheckMove([{
    x: result.firstCut.x,
    y: result.firstCut.y
  }]);
  else jobCheckMove([{
    x: 0,
    y: 0
  }]);
}

function jobCheckTrace(shape) {
  jobCheckMove(GcodeAnalysis.tracePoints(jobCheckAnalyse(), shape));
}

// Called before anything that cuts starts: a job, the next part after a bit change, or a resumed job.
// source = the text that will be sent, run = what starts it
function jobCheckBeforeRun(source, run) {
  jobGuardBeforeRun(source, run);
}
