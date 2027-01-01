// Job Guard: warns before a job hits a clamp or a screw, or cuts too fast or too deep, and asks for the basics before
// every run. Calculations are in guard-analysis.js. Shown in Check my Job, and before Run Job

var jobGuard = {
  source: undefined,
  full: '', // the job that source belongs to
  only: false, // or the number of the part of it that runs next, after a bit change
  parts: [],
  stock: 0, // mm, only needed when Z0 is the spoilboard
  stockSource: undefined, // the file it was entered for: the next job may use other stock
  clampKey: '',
  clampResult: false,
  cutKey: '',
  cutResult: false,
  worker: false,
  timer: false,
  waiting: false
};

function jobGuardSettings(change) {
  var settings = {};
  try {
    settings = JSON.parse(localStorage.getItem('jobGuardSettings')) || {};
  } catch (e) {}
  if (change) localStorage.setItem('jobGuardSettings', JSON.stringify(Object.assign(settings, change)));
  return Object.assign({
    zones: [], // x and y = middle in machine coordinates, so they stay in place when X0 Y0 changes
    clearance: 10,
    bits: {},
    material: '',
    router: '', // one of GuardAnalysis.ROUTERS, or 'other'. Nothing is assumed until it is chosen
    always: true
  }, settings);
}

// Numbers in the fields are in the units of the screen
function jobGuardField(mm) {
  return parseFloat((mm / (jobCheckInches() ? 25.4 : 1)).toFixed(jobCheckInches() ? 4 : 3));
}

function jobGuardMm(selector) {
  return parseFloat($(selector).val()) * (jobCheckInches() ? 25.4 : 1);
}

function jobGuardSpeed(feed) {
  return jobCheckInches() ? (feed / 25.4).toFixed(0) + ' in/min' : (Math.round(feed / 10) * 10) + ' mm/min';
}

// ---- What we know about the job ----

function jobGuardStock(change) {
  if (change !== undefined) {
    jobGuard.stock = change;
    jobGuard.stockSource = jobCheckSource();
  }
  return jobGuard.stockSource === jobCheckSource() ? jobGuard.stock : 0;
}

// One part for each bit, with the bit that is set for it, or false.
// After a bit change only the next part is sent, but its depths depend on what the parts before it have cut
function jobGuardParts(source) {
  if (jobGuard.source !== source) {
    jobGuard.source = source;
    jobGuard.full = source;
    jobGuard.only = false;
    var running = bitChange.parts || [];
    running.forEach(function(part, i) {
      if (part.gcode === source) jobGuard.only = i;
    });
    if (jobGuard.only !== false) {
      var line = 1;
      jobGuard.full = running.map(function(part) {
        return part.gcode
      }).join('\n');
      jobGuard.parts = running.map(function(part) {
        var start = line;
        line += part.gcode.split('\n').length;
        return {
          line: start,
          name: part.name,
          tool: part.tool
        };
      });
    } else {
      jobGuard.parts = BitPlan.split(source, 0).parts || [{
        line: 1,
        name: '',
        tool: false
      }];
      if (jobGuard.parts.length == 1) { // split() only looks for names when there is a bit change
        var lines = source.split('\n');
        jobGuard.parts[0].name = BitPlan.bitName(lines, 0, Math.min(20, lines.length), jobGuard.parts[0].tool);
      }
    }
  }
  var bits = jobGuardSettings().bits;
  return jobGuard.parts.map(function(part) {
    var key = part.name || (part.tool === false ? 'bit' : 'T' + part.tool);
    var bit = bits[key] || GuardAnalysis.readBitName(part.name || '');
    return {
      line: part.line,
      key: key,
      label: jobGuard.parts.length > 1 || part.name ? bitChangeLabel(part) : 'Bit',
      bit: bit,
      tooWide: bit.diameter > (bit.type == 'surfacing' ? 80 : 40), // 6.35 typed as inches, for example
      complete: bit.diameter > 0 && bit.flutes > 0 && !!bit.type
    };
  });
}

function jobGuardMargin(source) {
  var widest = Math.max.apply(null, jobGuardParts(source).filter(function(part, i) {
    return jobGuard.only === false || jobGuard.only === i
  }).map(function(part) {
    return part.bit.diameter || 6.35
  }));
  return widest / 2 + jobGuardSettings().clearance;
}

function jobGuardWorkZones(machine) {
  return jobGuardSettings().zones.map(function(zone) {
    return Object.assign({}, zone, {
      x: zone.x - machine.offset.x,
      y: zone.y - machine.offset.y
    });
  });
}

// Line numbers only help if they are those of the file
function jobGuardHasLines(source) {
  return jobGuard.only === false && !jobGuardRecovered(source);
}

function jobGuardRecovered(source) {
  return /^; Recovered GCODE/.test(source);
}

// Returns {state: 'none', 'unknown', 'ok' or 'bad', why, hits}
function jobGuardClamps(source, result, machine) {
  var settings = jobGuardSettings();
  if (!settings.zones.length) return {
    state: 'none',
    hits: []
  };
  var why = '';
  if (!machine.homed) why = 'Home the machine to check this.';
  else if (result.changesZero || result.relativeStart || result.wcs.length > 1 || (result.wcs.length && result.wcs[0] != machine.wcs)) {
    why = 'This job sets or picks its own zero point, so it cannot be compared with your clamps.';
  }
  if (why) return {
    state: 'unknown',
    why: why,
    hits: []
  };

  var zones = jobGuardWorkZones(machine);
  var margin = jobGuardMargin(source);
  var key = JSON.stringify([zones, margin, machine.offset]);
  if (jobGuard.clampKey !== key || jobGuard.clampSource !== source) {
    jobGuard.clampKey = key;
    jobGuard.clampSource = source;
    jobGuard.clampResult = GuardAnalysis.checkClamps(source, zones, margin, machine.offset);
  }
  var found = jobGuard.clampResult;
  var hits = found.hits.slice();
  GuardAnalysis.checkLeadIn(found.leadIn, machine.work, zones, margin).forEach(function(hit) {
    hit.start = true;
    if (!hits.some(function(other) {
        return other.zone == hit.zone
      })) hits.push(hit);
  });
  hits.forEach(function(hit) {
    hit.name = settings.zones[hit.zone].name;
    hit.top = settings.zones[hit.zone].top;
    if (!jobGuardHasLines(source)) hit.line = false;
  });
  if (hits.length) return {
    state: 'bad',
    hits: hits
  };
  if (found.unknown) return {
    state: 'unknown',
    why: found.unknown + ' move(s) go to a position that Guided CNC does not know (G28 or G30), so those are not checked. The other moves stay clear.',
    hits: []
  };
  return {
    state: 'ok',
    hits: []
  };
}

// Returns {state: 'missing', 'busy', 'unknown', 'ok', 'warn' or 'bad', why, parts: [{label, findings}]}
function jobGuardCuts(source, result, machine) {
  var settings = jobGuardSettings();
  var parts = jobGuardParts(source);
  var full = jobGuard.full;
  if (!settings.material || !parts.every(function(part) {
      return part.complete
    })) return {
    state: 'missing',
    why: 'Set your bit and material to check this.',
    parts: []
  };
  if (parts.some(function(part) {
      return part.tooWide
    })) return {
    state: 'missing',
    why: 'The bit is very wide. Check its diameter, and if it is in ' + (jobCheckInches() ? 'inches' : 'mm') + '.',
    parts: []
  };
  var bedZero = result.cut.min.z !== undefined && result.cut.min.z > -0.01;
  if (bedZero && !(jobGuardStock() > 0)) return {
    state: 'missing',
    why: 'Z0 looks like the spoilboard, so enter the stock thickness to check this.',
    parts: []
  };

  var job = {
    parts: parts.map(function(part) {
      return {
        line: part.line,
        bit: {
          type: part.bit.type,
          diameter: part.bit.diameter,
          angle: part.bit.angle
        }
      }
    }),
    surface: bedZero ? jobGuardStock() : 0,
    offset: machine.homed ? machine.offset : undefined
  };
  var key = JSON.stringify(job);
  if (jobGuard.cutKey !== key || jobGuard.cutSource !== full) {
    if (jobGuard.worker) jobGuard.worker.terminate();
    jobGuard.cutKey = key;
    jobGuard.cutSource = full;
    jobGuard.cutResult = undefined;
    jobGuard.worker = new Worker('js/jobguard/guard-worker.js');
    jobGuard.worker.onmessage = function(event) {
      if (event.data.key === jobGuard.cutKey) jobGuard.cutResult = event.data.result;
      this.terminate();
    };
    jobGuard.worker.onerror = function() {
      if (jobGuard.worker === this) jobGuard.cutResult = false;
    };
    jobGuard.worker.postMessage(Object.assign({
      key: key,
      gcode: full
    }, job));
  }
  if (jobGuard.cutResult === undefined) return {
    state: 'busy',
    why: 'Measuring how deep each pass cuts...',
    parts: []
  };
  if (jobGuard.cutResult === false) return {
    state: 'unknown',
    why: 'This job could not be measured.',
    parts: []
  };

  var most = {};
  if (machine.connected) most = {
    xy: Math.min(parseFloat(grblParams.$110) || Infinity, parseFloat(grblParams.$111) || Infinity),
    z: parseFloat(grblParams.$112) || Infinity
  };
  var recovered = jobGuardRecovered(full);
  var checked = jobGuard.cutResult.map(function(measured, i) {
    // What was cut before the job stopped is not in a recovered file, so its depths would look too deep
    if (recovered) measured = Object.assign({}, measured, {
      rapids: 0,
      feeds: measured.feeds.map(function(entry) {
        return Object.assign({}, entry, {
          slot: false,
          side: false
        })
      })
    });
    return {
      label: parts[i].label,
      bit: parts[i].bit,
      findings: GuardAnalysis.judge(measured, parts[i].bit, settings.material, most, GuardAnalysis.ROUTERS[settings.router])
    };
  });
  if (jobGuard.only !== false) checked = [checked[jobGuard.only]];
  if (!jobGuardHasLines(source)) checked.forEach(function(part) {
    part.findings.forEach(function(finding) {
      finding.line = false;
    });
  });
  var state = recovered ? 'warn' : 'ok';
  checked.forEach(function(part) {
    part.findings.forEach(function(finding) {
      if (finding.level == 'bad') state = 'bad';
      else if (state == 'ok') state = 'warn';
    });
  });
  return {
    state: state,
    why: recovered ? 'This job starts half way, so the depth of its passes is not checked.' : '',
    parts: checked
  };
}

// ---- In words ----

// "17000 RPM (dial 3)", or without the dial when the RPM was typed in
function jobGuardRpmText(bit) {
  return bit.rpm + ' RPM' + (bit.dial ? ' (dial ' + bit.dial + ')' : '');
}

function jobGuardFindingText(finding) {
  var line = finding.line ? ' (line ' + finding.line + ')' : '';
  switch (finding.kind) {
    case 'rapid':
      return 'A fast move goes into stock that is not cut yet' + line + '. Fine only if there is no stock there.';
    case 'nofeed':
      return 'It cuts before the file sets a feed rate' + line + '.';
    case 'length':
      return 'It cuts ' + jobCheckLength(finding.value) + ' deep, but the cutting edge of this bit is ' + jobCheckLength(finding.limit) + ' long.';
    case 'depth':
      return 'One pass cuts <b>' + jobCheckLength(finding.value) + '</b> deep' + (finding.narrow ? ' with the side of the bit' : '') + line + '. Start with ' + jobCheckLength(finding.limit) + ' or less.';
    case 'fast':
      return '<b>' + jobGuardSpeed(finding.feed) + '</b> is ' + (finding.level == 'bad' ? 'much too fast' : 'fast') + ' for this bit at ' + finding.rpm + ' RPM' + line + '. Start with ' + jobGuardSpeed(finding.limit) + ' or less.';
    case 'slow':
      return '<b>' + jobGuardSpeed(finding.feed) + '</b> is so slow at ' + finding.rpm + ' RPM that the bit rubs and gets hot. Use ' + jobGuardSpeed(finding.limit) + ' or more, or a lower RPM.';
    case 'plunge':
      return 'It goes straight down at <b>' + jobGuardSpeed(finding.feed) + '</b>' + line + '. Start with ' + jobGuardSpeed(finding.limit) + ' or less.';
    case 'lowrpm':
      return '<b>' + finding.rpm + ' RPM</b> is ' + (finding.router ? 'slower than the ' + finding.router + ' can go (' + finding.lowest + ' RPM).' : 'very slow for a router.') +
        (finding.zero ? ' Is a zero missing?' : ' Check the speed.');
    case 'rpm':
      return 'The speed of the router is not in the file. Enter it to check the feed rate.';
    case 'oddfeed':
      return 'The file gives its speeds in an unusual way (G93 or G95), so they are not checked.';
  }
}

function jobGuardClampHtml(clamps) {
  if (clamps.state == 'none') return jobCheckIcon() + 'No clamps or screws are marked, so they are not checked.';
  if (clamps.state == 'unknown') return jobCheckIcon() + 'Clamps: ' + clamps.why;
  if (clamps.state == 'ok') return jobCheckIcon('ok') + 'It stays clear of the clamps and screws you marked.';
  return clamps.hits.map(function(hit) {
    return jobCheckIcon('bad') + (hit.start ? 'On its way to the start, the bit' : 'A ' + (hit.rapid ? 'fast move' : 'cut')) + ' comes too close to <b>' + bitChangeEscape(hit.name) + '</b>' + (hit.line ? ' (line ' + hit.line + ')' : '') + '. It goes as low as Z ' + jobCheckLength(hit.z) + ', and the top is at Z ' + jobCheckLength(hit.top) + '.';
  }).join('<br>');
}

function jobGuardCutHtml(cuts) {
  if (cuts.state == 'missing' || cuts.state == 'unknown') return jobCheckIcon() + 'Speed and depth: ' + cuts.why;
  if (cuts.state == 'busy') return '<i class="fas fa-fw fa-spinner fa-spin"></i> ' + cuts.why;
  var html = cuts.why ? [jobCheckIcon() + cuts.why] : [];
  cuts.parts.forEach(function(part) {
    if (part.findings.length && cuts.parts.length > 1) html.push('<b>' + part.label + '</b>');
    part.findings.forEach(function(finding) {
      html.push(jobCheckIcon(finding.level == 'bad' ? 'bad' : '') + jobGuardFindingText(finding));
    });
  });
  if (!html.length) html.push(jobCheckIcon('ok') + 'Speed and depth are normal for this bit and material.');
  return html.join('<br>');
}

function jobGuardBitText(bit) {
  var types = {
    flat: 'straight or spiral bit',
    ball: 'ball nose bit',
    v: (bit.angle || 90) + ' degree V-bit',
    surfacing: 'surfacing bit'
  };
  return jobCheckLength(bit.diameter) + ' ' + types[bit.type];
}

// ---- In Check my Job ----

function jobGuardUpdate(result, machine) {
  var typed = jobGuardMm('#jobCheckStock');
  if (typed > 0) jobGuardStock(typed);
  var source = jobCheckSource();
  $('#jobGuardClampStatus').html(jobGuardClampHtml(jobGuardClamps(source, result, machine)));
  $('#jobGuardCutStatus').html(jobGuardCutHtml(jobGuardCuts(source, result, machine)));
}

// Clamps on the map, and where the job comes too close
function jobGuardDraw(result, machine, mark) {
  if (!machine.homed) return '';
  var source = jobCheckSource();
  var margin = jobGuardMargin(source);

  function rect(zone, extra, style) {
    var width = zone.width + 2 * extra,
      height = zone.height + 2 * extra;
    return '<rect x="' + (zone.x - width / 2) + '" y="' + (-zone.y - height / 2) + '" width="' + width + '" height="' + height + '" style="' + style + '" vector-effect="non-scaling-stroke"/>';
  }
  var svg = jobGuardWorkZones(machine).map(function(zone) {
    return rect(zone, margin, 'fill: #f472d0; fill-opacity: 0.15; stroke: #f472d0; stroke-dasharray: 2;') + rect(zone, 0, 'fill: #f472d0;');
  }).join('');
  jobGuardClamps(source, result, machine).hits.forEach(function(hit) {
    svg += '<path d="M ' + (hit.x - mark) + ' ' + (-hit.y - mark) + ' l ' + 2 * mark + ' ' + 2 * mark + ' m 0 ' + (-2 * mark) + ' l ' + (-2 * mark) + ' ' + 2 * mark + '" style="stroke: #fff; stroke-width: 3;" vector-effect="non-scaling-stroke"/>';
  });
  return svg;
}

// Before tracing. points in work coordinates, height = choice in Check my Job
function jobGuardTraceClear(points, height, result, machine) {
  var settings = jobGuardSettings();
  if (!settings.zones.length || !machine.homed) return true;
  var z = machine.work.z;
  if (height == 'job') z = result.all.max.z;
  else if (height == 'top') z = (machine.envelope ? probeTop(machine) : 0) - machine.offset.z;
  else points = [machine.work].concat(points);
  var hits = GuardAnalysis.pathHits(points, z, jobGuardWorkZones(machine), jobGuardMargin(jobCheckSource()));
  if (!hits.length) return true;
  Metro.toast.create('Not moving: at this height the bit comes too close to ' + bitChangeEscape(settings.zones[hits[0].zone].name) + '.', null, 7000, 'bg-red');
  return false;
}

function jobGuardLeaveCheck() {
  var dialog = $('#jobCheckBody').closest('.dialog');
  if (dialog.length) dialog.find('.dialog-actions .js-dialog-close').click();
}

// ---- Marking the clamps ----

var jobGuardClampTemplate = `
<div class="row" id="jobGuardClampBody">
  <div class="cell-md-6">
    <div id="jobGuardMap" style="cursor: crosshair;"></div>
    <small class="dark">
      <span style="color:#f472d0">&#9632;</span> Clamp or screw, with the room around it
      <span style="color:#ce352c" class="ml-2">&#9632;</span> Area that is cut
      <span style="color:#f0a30a" class="ml-2">&#9650;</span> Bit now
    </small>
    <div id="jobGuardClampResult" class="mt-2"></div>
  </div>
  <div class="cell-md-6">
    <div id="jobGuardClampHome"></div>
    <b>1. What is it?</b>
    <select id="jobGuardKind" class="input-small">
      <option value="Clamp">Clamp</option>
      <option value="Screw">Screw</option>
      <option value="Other">Something else</option>
    </select>
    <b>2. Where is its middle?</b>
    <div class="text-small">Click the map. For an exact spot, jog the bit above it and use the button.</div>
    X <input id="jobGuardX" type="number" step="any" style="width: 110px; display: inline-block;">
    Y <input id="jobGuardY" type="number" step="any" style="width: 110px; display: inline-block;">
    <span class="jobGuardUnit"></span>
    <button class="button mini success" id="jobGuardHere" onclick="jobGuardHere()">Use the bit's position</button>
    <div class="mt-1"><b>3. How big is it?</b></div>
    X <input id="jobGuardWidth" type="number" min="0" step="any" style="width: 110px; display: inline-block;">
    Y <input id="jobGuardHeight" type="number" min="0" step="any" style="width: 110px; display: inline-block;">
    <span class="jobGuardUnit"></span>
    <button class="button mini outline" onclick="jobGuardTurn()">Turn it</button>
    <div>How far its top sticks up above Z0: <input id="jobGuardTop" type="number" step="any" style="width: 110px; display: inline-block;"> <span class="jobGuardUnit"></span></div>
    <button class="button mini primary mt-1" id="jobGuardAdd" onclick="jobGuardAdd()">Add it</button>
    <hr class="mt-1 mb-1">
    <div id="jobGuardList"></div>
    <hr class="mt-1 mb-1">
    Room to keep around each one, besides the bit itself: <input id="jobGuardClearance" type="number" min="0" step="any" style="width: 110px; display: inline-block;"> <span class="jobGuardUnit"></span>
    <div class="text-small">The collet nut is wider than the bit. A dust shoe is wider still, so enter more if yours hangs low.</div>
  </div>
</div>`;

function openJobGuardClamps() {
  var result = jobCheckAnalyse();
  if (!result.hasCuts) {
    Metro.toast.create('Open the GCODE file first, so that you can see your clamps next to the job.', null, 5000, 'bg-red');
    return;
  }
  jobGuardLeaveCheck();
  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-thumbtack'></i> Mark clamps and screws",
    content: jobGuardClampTemplate,
    clsDialog: 'dark guide',
    width: 1080,
    overlayClickClose: false,
    actions: [{
      caption: "Back to Check my Job",
      cls: "js-dialog-close primary",
      onclick: function() {
        clearInterval(jobGuard.timer);
        setTimeout(openJobCheck, 300);
      }
    }, {
      caption: "Close",
      cls: "js-dialog-close",
      onclick: function() {
        clearInterval(jobGuard.timer);
      }
    }]
  });
  guideReady('#jobGuardClampBody');
  $('.jobGuardUnit').html(jobCheckInches() ? 'in' : 'mm');
  $('#jobGuardClearance').val(jobGuardField(jobGuardSettings().clearance)).on('input', function() {
    var room = jobGuardMm(this);
    if (room >= 0) jobGuardSettings({
      clearance: room
    });
    jobGuardClampUpdate();
  });
  $('#jobGuardKind').on('change', function() {
    var size = this.value == 'Screw' ? [12, 12, 5] : this.value == 'Clamp' ? [30, 80, 25] : [50, 50, 25];
    if (jobCheckInches()) size = (this.value == 'Screw' ? [0.5, 0.5, 0.2] : this.value == 'Clamp' ? [1.25, 3.25, 1] : [2, 2, 1]).map(function(inch) {
      return inch * 25.4
    });
    $('#jobGuardWidth').val(jobGuardField(size[0]));
    $('#jobGuardHeight').val(jobGuardField(size[1]));
    $('#jobGuardTop').val(jobGuardField(size[2]));
    jobGuardClampUpdate();
  }).trigger('change');
  $('#jobGuardMap').on('click', function(event) {
    var svg = $(this).find('svg')[0];
    var point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    point = point.matrixTransform(svg.getScreenCTM().inverse());
    $('#jobGuardX').val(jobGuardField(Math.round(point.x)));
    $('#jobGuardY').val(jobGuardField(Math.round(-point.y)));
    jobGuardClampUpdate();
  });
  jobGuardClampUpdate();
  clearInterval(jobGuard.timer);
  jobGuard.timer = setInterval(function() {
    if ($('#jobGuardClampBody').length) jobGuardClampUpdate();
    else clearInterval(jobGuard.timer);
  }, 500);
}

function jobGuardForm() {
  var zone = {
    name: $('#jobGuardKind').val(),
    x: jobGuardMm('#jobGuardX'),
    y: jobGuardMm('#jobGuardY'),
    width: jobGuardMm('#jobGuardWidth'),
    height: jobGuardMm('#jobGuardHeight'),
    top: jobGuardMm('#jobGuardTop')
  };
  return isFinite(zone.x) && isFinite(zone.y) && zone.width > 0 && zone.height > 0 && isFinite(zone.top) ? zone : false;
}

function jobGuardClampUpdate() {
  var result = jobCheckAnalyse();
  var machine = jobCheckMachine();
  if (!result.hasCuts) return;
  $('#jobGuardClampHome').html(machine.homed ? '' : jobCheckIcon('bad') + '<b>Home the machine and set X0 Y0 and Z0 first.</b> Clamps are remembered by their place on the machine.');
  $('#jobGuardHere').prop('disabled', !machine.homed);
  $('#jobGuardAdd').prop('disabled', !machine.homed || !jobGuardForm());

  // Where the new one would go
  var map = jobCheckDraw(result, machine);
  var form = jobGuardForm();
  if (form) map = map.replace('</svg>', '<rect x="' + (form.x - form.width / 2) + '" y="' + (-form.y - form.height / 2) + '" width="' + form.width + '" height="' + form.height + '" style="fill: none; stroke: #fff; stroke-dasharray: 3;" vector-effect="non-scaling-stroke"/></svg>');
  $('#jobGuardMap').html(map);

  var zones = jobGuardSettings().zones;
  var list = zones.map(function(zone, i) {
    var where = machine.homed ? ' at X ' + jobCheckLength(zone.x - machine.offset.x) + ', Y ' + jobCheckLength(zone.y - machine.offset.y) : '';
    return '<button class="button mini alert outline" onclick="jobGuardRemove(' + i + ')" title="Remove"><i class="fas fa-trash"></i></button> <b>' + bitChangeEscape(zone.name) + '</b>' + where + ', top ' + jobCheckLength(zone.top) + ' above Z0';
  }).join('<br>');
  if (zones.length > 1) list += '<br><button class="button mini outline mt-1" onclick="jobGuardRemove()">Remove all</button>';
  list = list || 'Nothing marked yet.';
  if (list !== jobGuard.list || !$('#jobGuardList').html()) $('#jobGuardList').html(jobGuard.list = list);
  $('#jobGuardClampResult').html(jobGuardClampHtml(jobGuardClamps(jobCheckSource(), result, machine)));
}

function jobGuardHere() {
  var machine = jobCheckMachine();
  if (!machine.homed) return;
  $('#jobGuardX').val(jobGuardField(machine.work.x));
  $('#jobGuardY').val(jobGuardField(machine.work.y));
  jobGuardClampUpdate();
}

function jobGuardTurn() {
  var width = $('#jobGuardWidth').val();
  $('#jobGuardWidth').val($('#jobGuardHeight').val());
  $('#jobGuardHeight').val(width);
  jobGuardClampUpdate();
}

function jobGuardAdd() {
  var machine = jobCheckMachine();
  var zone = jobGuardForm();
  if (!machine.homed || !zone) return;
  var zones = jobGuardSettings().zones;
  var number = 1;
  while (zones.some(function(other) {
      return other.name == zone.name + ' ' + number
    })) number++;
  zone.name += ' ' + number;
  zone.x += machine.offset.x;
  zone.y += machine.offset.y;
  jobGuardSettings({
    zones: zones.concat(zone)
  });
  $('#jobGuardX, #jobGuardY').val('');
  jobGuardClampUpdate();
}

// Without a number: all of them
function jobGuardRemove(index) {
  jobGuardSettings({
    zones: index === undefined ? [] : jobGuardSettings().zones.filter(function(zone, i) {
      return i != index
    })
  });
  jobGuardClampUpdate();
}

// ---- Bit and material ----

function openJobGuardBits() {
  var result = jobCheckAnalyse();
  if (!result.hasCuts) {
    Metro.toast.create('Open the GCODE file first.', null, 5000, 'bg-red');
    return;
  }
  jobGuardLeaveCheck();
  var settings = jobGuardSettings();
  var parts = jobGuardParts(jobCheckSource());
  var bedZero = result.cut.min.z !== undefined && result.cut.min.z > -0.01;
  var small = 'style="width: 110px; display: inline-block;"';
  var unitName = jobCheckInches() ? 'in' : 'mm';

  var option = jobGuardOption;
  var html = '<div id="jobGuardBitBody"><b>Material</b><select id="jobGuardMaterial" class="input-small">' + option('', 'Choose...', settings.material) +
    Object.keys(GuardAnalysis.MATERIALS).map(function(key) {
      return option(key, GuardAnalysis.MATERIALS[key].name, settings.material);
    }).join('') + '</select><b>Router</b><select id="jobGuardRouter" class="input-small">' + option('', 'Choose...', settings.router) +
    Object.keys(GuardAnalysis.ROUTERS).map(function(key) {
      return option(key, GuardAnalysis.ROUTERS[key].name, settings.router);
    }).join('') + option('other', 'Another router, or a spindle', settings.router) + '</select>';
  if (bedZero) html += '<div>Stock thickness (' + unitName + '): <input id="jobGuardStock" type="number" min="0" step="any" ' + small + ' value="' + (jobGuardStock() ? jobGuardField(jobGuardStock()) : '') + '"></div>';
  parts.forEach(function(part, i) {
    var bit = part.bit;
    html += '<hr class="mt-1 mb-1"><div class="jobGuardBit" data-index="' + i + '"><b>' + part.label + '</b>' +
      '<select class="input-small jobGuardType">' + option('', 'Choose the kind of bit...', bit.type || '') + option('flat', 'Straight or spiral (upcut, downcut, compression)', bit.type) +
      option('ball', 'Ball nose', bit.type) + option('v', 'V-bit', bit.type) + option('surfacing', 'Surfacing bit', bit.type) + '</select>' +
      '<div>Diameter (' + unitName + '): <input class="jobGuardDiameter" type="number" min="0" step="any" ' + small + ' value="' + (bit.diameter ? jobGuardField(bit.diameter) : '') + '"> ' +
      'Cutting edges (flutes): <input class="jobGuardFlutes" type="number" min="1" max="8" step="1" ' + small + ' value="' + (bit.flutes || '') + '"> ' +
      '<span class="jobGuardAngleBox">Angle (degrees): <input class="jobGuardAngle" type="number" min="10" max="170" step="any" ' + small + ' value="' + (bit.angle || 90) + '"></span></div>' +
      '<div>Router speed: <select class="jobGuardSpeed" style="width: 300px; display: inline-block;">' + jobGuardSpeedOptions(bit, settings.router) + '</select> ' +
      '<span class="jobGuardRpmBox"><input class="jobGuardRpm" type="number" min="0" step="any" placeholder="18000" ' + small + ' value="' + (bit.rpm || '') + '"> RPM</span></div>' +
      '<div>Length of the cutting edge (' + unitName + '), if you know it: <input class="jobGuardCutLength" type="number" min="0" step="any" ' + small + ' value="' + (bit.cutLength ? jobGuardField(bit.cutLength) : '') + '"></div></div>';
  });
  html += '<hr class="mt-1 mb-1"><div id="jobGuardBitResult"></div><div class="text-small mt-1">These are careful starting points from published charts for hobby routers, not the limits of your machine. Listen to the cut, and slow down if it chatters.</div></div>';

  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-tachometer-alt'></i> Bit and material",
    content: html,
    clsDialog: 'dark guide',
    width: 860,
    overlayClickClose: false,
    actions: [{
      caption: "Back to Check my Job",
      cls: "js-dialog-close primary",
      onclick: function() {
        clearInterval(jobGuard.timer);
        setTimeout(openJobCheck, 300);
      }
    }, {
      caption: "Close",
      cls: "js-dialog-close",
      onclick: function() {
        clearInterval(jobGuard.timer);
      }
    }]
  });
  guideReady('#jobGuardBitBody');
  $('#jobGuardRouter').on('change', jobGuardSaveRouter);
  $('#jobGuardBitBody').on('input change', 'input, select:not(#jobGuardRouter)', jobGuardSaveBits);
  jobGuardBitUpdate();
  clearInterval(jobGuard.timer);
  jobGuard.timer = setInterval(function() {
    if ($('#jobGuardBitBody').length) jobGuardBitUpdate();
    else clearInterval(jobGuard.timer);
  }, 500);
}

function jobGuardOption(value, text, now) {
  return '<option value="' + value + '"' + (value === now ? ' selected' : '') + '>' + text + '</option>';
}

// Where the RPM comes from: the file, the dial of the chosen router, or typed in
function jobGuardSpeedOptions(bit, routerKey) {
  var now = bit.dial ? String(bit.dial) : bit.rpm ? 'typed' : '';
  var router = GuardAnalysis.ROUTERS[routerKey];
  return jobGuardOption('', 'The speed in the file', now) + (router ? router.rpm : []).map(function(rpm, i) {
    return jobGuardOption(String(i + 1), 'Dial ' + (i + 1) + ' (' + rpm + ' RPM)', now);
  }).join('') + jobGuardOption('typed', 'Type the RPM...', now);
}

// The numbers on the dial mean something else on another router, so all bits keep their RPM and lose the number
function jobGuardSaveRouter() {
  var router = $('#jobGuardRouter').val();
  var bits = jobGuardSettings().bits;
  Object.keys(bits).forEach(function(key) {
    bits[key].dial = 0;
  });
  jobGuardSettings({
    router: router,
    bits: bits
  });
  var parts = jobGuardParts(jobCheckSource());
  $('.jobGuardBit').each(function() {
    var bit = parts[parseInt($(this).attr('data-index'))].bit;
    $(this).find('.jobGuardSpeed').html(jobGuardSpeedOptions(bit, router));
    $(this).find('.jobGuardRpm').val(bit.rpm || '');
  });
  jobGuardBitUpdate();
}

function jobGuardSaveBits() {
  var parts = jobGuardParts(jobCheckSource());
  var bits = jobGuardSettings().bits;
  var router = GuardAnalysis.ROUTERS[jobGuardSettings().router];
  $('.jobGuardBit').each(function() {
    var box = $(this);
    var bit = {
      type: box.find('.jobGuardType').val(),
      diameter: jobGuardMm(box.find('.jobGuardDiameter')) || 0,
      flutes: parseInt(box.find('.jobGuardFlutes').val()) || 0,
      rpm: 0,
      dial: 0,
      cutLength: jobGuardMm(box.find('.jobGuardCutLength')) || 0
    };
    var speed = box.find('.jobGuardSpeed').val();
    if (speed == 'typed') bit.rpm = parseFloat(box.find('.jobGuardRpm').val()) || 0;
    else if (speed) {
      bit.dial = parseInt(speed);
      bit.rpm = router.rpm[bit.dial - 1];
    }
    var angle = parseFloat(box.find('.jobGuardAngle').val());
    bit.angle = angle >= 10 && angle <= 170 ? angle : 90;
    bits[parts[parseInt(box.attr('data-index'))].key] = bit;
  });
  if ($('#jobGuardStock').length) jobGuardStock(jobGuardMm('#jobGuardStock') || 0);
  jobGuardSettings({
    bits: bits,
    material: $('#jobGuardMaterial').val()
  });
  jobGuardBitUpdate();
}

function jobGuardBitUpdate() {
  $('.jobGuardBit').each(function() {
    $(this).find('.jobGuardRpmBox').toggle($(this).find('.jobGuardSpeed').val() == 'typed');
    $(this).find('.jobGuardAngleBox').toggle($(this).find('.jobGuardType').val() == 'v');
  });
  $('#jobGuardBitResult').html(jobGuardCutHtml(jobGuardCuts(jobCheckSource(), jobCheckAnalyse(), jobCheckMachine())));
}

// ---- Before Run Job ----

function jobGuardLook(source) {
  if (jobGuard.lookSource !== source) {
    jobGuard.lookSource = source;
    jobGuard.lookResult = source === jobCheckSource() ? jobCheckAnalyse() : GcodeAnalysis.analyse(source);
  }
  var result = jobGuard.lookResult;
  var machine = jobCheckMachine();
  var look = {
    machine: routerOffProblems(source),
    problems: jobCheckProblems(result, machine),
    clamps: jobGuardClamps(source, result, machine),
    cuts: result.hasCuts ? jobGuardCuts(source, result, machine) : {
      state: 'unknown',
      why: 'This file does not cut anything.',
      parts: []
    },
    plate: machine.connected && laststatus.machine.inputs.indexOf('P') != -1
  };
  look.bad = look.machine.length > 0 || !!(look.problems && look.problems.length) || look.clamps.state == 'bad' || look.cuts.state == 'bad' || look.plate;
  look.busy = look.cuts.state == 'busy';
  return look;
}

function jobGuardLookHtml(look) {
  var html = [];
  if (look.plate) html.push(jobCheckIcon('bad') + 'The probe plate still makes contact. Take the plate and the clip off.');
  look.machine.forEach(function(text) {
    html.push(jobCheckIcon('bad') + text);
  });
  if (look.problems === false) html.push(jobCheckIcon() + 'Not checked if it fits the machine. Check my Job shows why.');
  else if (look.problems.length) html = html.concat(look.problems.map(function(problem) {
    return jobCheckIcon('bad') + jobCheckProblemText(problem);
  }));
  else html.push(jobCheckIcon('ok') + 'It fits the machine from the current zero.');
  html.push(jobGuardClampHtml(look.clamps), jobGuardCutHtml(look.cuts));
  return html.join('<br>');
}

// Calls run() once everything is ticked. Without the list ("only when something is wrong") it runs at once if all is well
function jobGuardBeforeRun(source, run) {
  if (jobGuard.waiting || $('#jobGuardRunBody').length) return;
  if (jobGuardSettings().always || BitPlan.pauses(source).length) {
    jobGuardChecklist(source, run);
    return;
  }
  jobGuard.waiting = setInterval(decide, 250);
  decide();

  function decide() {
    var look = jobGuardLook(source);
    if (look.busy) return;
    clearInterval(jobGuard.waiting);
    jobGuard.waiting = false;
    if (look.bad || look.cuts.state == 'warn') jobGuardChecklist(source, run);
    else run();
  }
}

// Optional, and only before a job starts: not for the next bit, and not when a job is resumed
function jobGuardHoles(source) {
  if (source !== jobCheckSource() || bitChange.parts) return '';
  return '<div class="mt-2">' + (checkHoleSaved(ResumePlan.fingerprint(source)) ? jobCheckIcon('ok') + 'The check holes are drilled.' :
    '<button class="button mini outline" onclick="jobGuardDrillHoles()">Drill check holes first (optional)</button> <span class="text-small">They show if anything moved, in case the job stops.</span>') + '</div>';
}

function jobGuardDrillHoles() {
  clearInterval(jobGuard.timer);
  $('#jobGuardRunBody').closest('.dialog').find('.js-dialog-close').first().click();
  openCheckHoles(runJobFile);
}

function jobGuardChecklist(source, run) {
  var settings = jobGuardSettings();
  var parts = jobGuardParts(source);
  var first = parts[jobGuard.only || 0];
  var ticks = [
    'The collet is tight' + (first.complete ? ', and it holds the ' + jobGuardBitText(first.bit) : ', and it holds the right bit'),
    'The probe plate and its clip are off',
    settings.zones.length ? 'The clamps are tight, and still where I marked them (' + settings.zones.length + ')' : 'The clamps are tight, and out of the way of the job',
    'Dust collection is on, and its hose can follow'
  ];
  // A bit change without M6 cannot be guided: the job goes on with the height of the old bit
  if (BitPlan.pauses(source).length) ticks.push('The job stops and waits on the way (M0 or M1), and that is <b>not</b> to change the bit');
  if (first.complete && first.bit.rpm) ticks.push('The router is set to ' + jobGuardRpmText(first.bit));

  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-clipboard-list'></i> Before you run",
    content: '<div id="jobGuardRunBody"><div id="jobGuardRunLook"></div><hr class="mt-2 mb-2">' + ticks.map(function(text) {
        return '<div><label><input type="checkbox" class="jobGuardTick"> ' + text + '</label></div>';
      }).join('') + jobGuardHoles(source) +
      '<div id="jobGuardAnywayBox" style="display: none;"><hr class="mt-2 mb-2"><label class="fg-red"><input type="checkbox" id="jobGuardAnyway"> <b>Run it anyway.</b> I looked at the red lines above</label></div>' +
      '<hr class="mt-2 mb-2"><label class="text-small"><input type="checkbox" id="jobGuardQuiet"> Only show this when something is wrong</label></div>',
    clsDialog: 'dark guide',
    width: 620,
    overlayClickClose: false,
    actions: [{
      caption: "Cancel",
      cls: "js-dialog-close",
      onclick: function() {
        clearInterval(jobGuard.timer);
      }
    }, {
      caption: "Run job",
      cls: "js-dialog-close success jobGuardRun",
      onclick: function() {
        clearInterval(jobGuard.timer);
        run();
      }
    }]
  });
  guideReady('#jobGuardRunBody');
  $('#jobGuardQuiet').prop('checked', !settings.always).on('change', function() {
    jobGuardSettings({
      always: !this.checked
    });
  });
  $('#jobGuardRunBody').on('change', 'input', update);
  update();
  clearInterval(jobGuard.timer);
  jobGuard.timer = setInterval(function() {
    if ($('#jobGuardRunBody').length) update();
    else clearInterval(jobGuard.timer);
  }, 500);

  function update() {
    var look = jobGuardLook(source);
    $('#jobGuardRunLook').html(jobGuardLookHtml(look));
    $('#jobGuardAnywayBox').toggle(look.bad);
    var html = $('#jobGuardRunLook').html();
    // A new problem needs a new tick
    if (look.bad && jobGuard.seen !== html) $('#jobGuardAnyway').prop('checked', false);
    jobGuard.seen = html;
    var ready = !look.busy && $('.jobGuardTick:not(:checked)').length == 0 && (!look.bad || $('#jobGuardAnyway').prop('checked'));
    $('.jobGuardRun').prop('disabled', !ready);
  }
}
