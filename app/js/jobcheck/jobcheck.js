"use strict";

// Check my Job: shows where a job starts, what it covers, and whether it fits the machine from the current zero.
// It never sends anything to the machine. The calculations are in gcode-analysis.js

const jobCheck = {
  source: undefined,
  result: undefined,
  timer: undefined,
};

const jobCheckTemplate = `
<div class="row" id="jobCheckBody">
  <div class="cell-6">
    <div id="jobCheckMap"></div>
    <small>
      <span style="color:#ce352c">&#9632;</span> Area that is cut
      <span style="color:#60a917" class="ml-2">&#10010;</span> X0 Y0
      <span style="color:#1ba1e2" class="ml-2">&#9679;</span> First cut
      <span style="color:#f0a30a" class="ml-2">&#9650;</span> Bit now
    </small>
    <div id="jobCheckNotes" class="mt-2"></div>
  </div>
  <div class="cell-6">
    <div id="jobCheckHome"></div>
    <hr class="mt-1 mb-1">
    <div id="jobCheckXY"></div>
    <hr class="mt-1 mb-1">
    <div id="jobCheckZ"></div>
    <label>Stock thickness (<span id="jobCheckUnit"></span>), to check against the spoilboard:</label>
    <input id="jobCheckStock" type="number" min="0" step="any" class="input-small">
    <div id="jobCheckDepth"></div>
    <hr class="mt-1 mb-1">
    <div id="jobCheckFit"></div>
  </div>
</div>`;

function jobCheckLength(mm) {
  return unit == "in" ? (mm / 25.4).toFixed(3) + ' in' : mm.toFixed(1) + ' mm';
}

function jobCheckIcon(state) {
  if (state == 'ok') return '<i class="fas fa-fw fa-check-circle fg-green"></i> ';
  if (state == 'bad') return '<i class="fas fa-fw fa-times-circle fg-red"></i> ';
  return '<i class="fas fa-fw fa-question-circle fg-orange"></i> ';
}

function jobCheckAnalyse() {
  const source = useEditor ? editor.getValue() : currentGcode;
  if (jobCheck.source !== source) {
    jobCheck.source = source;
    jobCheck.result = GcodeAnalysis.analyse(source);
  }
  return jobCheck.result;
}

// What is known about the machine right now. Positions are always in mm here
function jobCheckMachine() {
  if (!laststatus || laststatus.comms.connectionStatus < 1) {
    return { connected: false, homed: false };
  }

  const status = laststatus.comms.connectionStatus;
  const machine = {
    connected: true,
    homed: laststatus.machine.modals.homedRecently && status > 1 && status != 5 && laststatus.comms.runStatus != 'Home',
    travel: undefined,
    wcs: laststatus.machine.modals.coordinatesys,
    work: {},
    offset: {},
  };
  for (const axis of ['x', 'y', 'z']) {
    machine.work[axis] = parseFloat(laststatus.machine.position.work[axis]);
    machine.offset[axis] = parseFloat(laststatus.machine.position.offset[axis]);
  }
  if (parseFloat(grblParams.$130) > 0 && parseFloat(grblParams.$131) > 0 && parseFloat(grblParams.$132) > 0) {
    const limits = computeMachineLimits(0);
    machine.travel = {
      min: { x: limits.minX, y: limits.minY, z: limits.minZ },
      max: { x: limits.maxX, y: limits.maxY, z: limits.maxZ },
    };
  }
  return machine;
}

function jobCheckProblemText(problem) {
  const sides = {
    x: ['to the left', 'to the right'],
    y: ['to the front', 'to the back'],
    z: ['down', 'up'],
  };
  return 'It needs to go <b>' + jobCheckLength(problem.by) + '</b> further ' + sides[problem.axis][problem.side == 'min' ? 0 : 1] +
    ' than the machine can (' + problem.axis.toUpperCase() + ').';
}

function openJobCheck() {
  if (!jobCheckAnalyse().hasCuts) {
    Metro.toast.create("No job to check yet. Open a G-code file first.", null, 5000, "bg-darkRed fg-white");
    return;
  }
  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-clipboard-check'></i> Check my Job",
    content: jobCheckTemplate,
    clsDialog: 'dark guide',
    width: 960,
    actions: [{
      caption: "Close",
      cls: "js-dialog-close",
      onclick: function() {}
    }]
  });
  $('#jobCheckBody').closest('.dialog').css('top', '10px');
  $('#jobCheckUnit').html(unit == "in" ? 'in' : 'mm');
  $('#jobCheckStock').on('input', jobCheckUpdate);
  jobCheckUpdate();
  clearInterval(jobCheck.timer);
  jobCheck.timer = setInterval(jobCheckUpdate, 500); // follow the position and the zero while the window is open
}

function jobCheckUpdate() {
  if (!$('#jobCheckBody').length) {
    clearInterval(jobCheck.timer);
    return;
  }
  const result = jobCheckAnalyse();
  if (!result.hasCuts) return;
  const machine = jobCheckMachine();

  $('#jobCheckHome').html(jobCheckHomeHtml(machine));
  $('#jobCheckXY').html(jobCheckXYHtml(result.cut, machine));
  $('#jobCheckZ').html(jobCheckZHtml(result.cut));
  $('#jobCheckDepth').html(jobCheckDepthHtml(result));
  $('#jobCheckFit').html(jobCheckFitHtml(result, machine));
  $('#jobCheckNotes').html(jobCheckNotesHtml(result));
  $('#jobCheckMap').html(jobCheckMapSvg(result, machine));
}

function jobCheckHomeHtml(machine) {
  if (!machine.connected) return jobCheckIcon() + '<b>1. Connect and home the machine</b><br>Not connected.';
  if (machine.homed) return jobCheckIcon('ok') + '<b>1. Homed</b>';
  return jobCheckIcon('bad') + '<b>1. Home the machine</b><br>Until it is homed, the edges of the machine are not known.';
}

function jobCheckXYHtml(cut, machine) {
  const origin = GcodeAnalysis.describeOrigin(cut);
  let html = '<b>2. Set X0 Y0</b><br>';
  if (origin == 'other') {
    html += 'X0 Y0 is well away from the area that is cut. Check the map, and check the job origin in your CAM software.';
  } else {
    html += 'This job looks like it is drawn with X0 Y0 at the <b>' + origin + '</b> of the work.';
  }
  html += '<br>It cuts from X ' + jobCheckLength(cut.min.x) + ' to ' + jobCheckLength(cut.max.x) +
    ', Y ' + jobCheckLength(cut.min.y) + ' to ' + jobCheckLength(cut.max.y) + '.';
  if (machine.connected) {
    html += '<br>The bit is now at X ' + jobCheckLength(machine.work.x) + ', Y ' + jobCheckLength(machine.work.y) + ' from zero.';
  }
  return html;
}

// A job that never goes below Z0 is normally drawn with Z0 on the spoilboard
function jobCheckBedZero(cut) {
  return cut.min.z !== undefined && cut.min.z > -0.01;
}

function jobCheckZHtml(cut) {
  let html = '<b>3. Set Z0</b><br>';
  if (cut.min.z === undefined) {
    html += 'This job never moves Z.';
  } else if (jobCheckBedZero(cut)) {
    html += 'This job never cuts below Z0. That normally means that Z0 is the <b>spoilboard</b>, not the top of the stock. Check this in your CAM software.';
  } else {
    html += 'If Z0 is the <b>top of the stock</b>, the deepest cut goes ' + jobCheckLength(-cut.min.z) + ' into it.';
  }
  return html;
}

function jobCheckDepthHtml(result) {
  const cut = result.cut;
  const stock = parseFloat($('#jobCheckStock').val()) * (unit == "in" ? 25.4 : 1);
  if (!(stock > 0) || cut.min.z === undefined) return '';

  const bedZero = jobCheckBedZero(cut);
  const through = bedZero ? -cut.min.z : -cut.min.z - stock;
  let html;
  if (through > 0.01) {
    html = jobCheckIcon('bad') + 'It cuts ' + jobCheckLength(through) + ' into the spoilboard.';
  } else {
    html = jobCheckIcon('ok') + 'It stops ' + jobCheckLength(Math.abs(through)) + ' above the spoilboard.';
  }
  if (bedZero && result.all.max.z !== undefined && result.all.max.z <= stock) {
    html += '<br>' + jobCheckIcon('bad') + 'It never rises above the top of the stock.';
  }
  return html;
}

function jobCheckFitHtml(result, machine) {
  const unknown = (why) => jobCheckIcon() + '<b>4. Does it fit the machine?</b><br>' + why;
  if (!machine.homed) return unknown('Home the machine to check this.');
  if (!machine.travel) return unknown('The machine travel ($130, $131, $132) is not known.');
  if (result.changesZero || result.relativeStart || result.wcs.length > 1 || (result.wcs.length && result.wcs[0] != machine.wcs)) {
    return unknown('This job sets or picks its own zero point, so it cannot be compared with the zero that is set now.');
  }
  const problems = GcodeAnalysis.checkTravel(result.all, machine.offset, machine.travel);
  if (problems.length) {
    return jobCheckIcon('bad') + '<b>4. It does not fit from the current zero</b><br>' + problems.map(jobCheckProblemText).join('<br>');
  }
  return jobCheckIcon('ok') + '<b>4. It fits from the current zero</b>';
}

function jobCheckNotesHtml(result) {
  const cut = result.cut;
  const notes = ['Cut area: <b>' + jobCheckLength(cut.max.x - cut.min.x) + ' x ' + jobCheckLength(cut.max.y - cut.min.y) + '</b>. The file is in ' + (result.inch ? 'inches' : 'mm') + '.'];
  if (result.cuttingWithSpindleOff) {
    notes.push(jobCheckIcon() + 'The file makes cutting moves without switching the spindle on.');
  }
  if (result.rapidsBelowZero && !jobCheckBedZero(cut)) {
    notes.push(jobCheckIcon('bad') + result.rapidsBelowZero + ' rapid move(s) travel sideways below Z0.');
  }
  if (result.toolChanges) {
    notes.push(jobCheckIcon('bad') + 'The file has ' + result.toolChanges + ' tool change command(s) (M6). Groove Control does not guide you through a bit change yet, so export one file for each bit.');
  }
  if (result.probes) {
    notes.push(jobCheckIcon() + 'The file runs a probe.');
  }
  return notes.join('<br>');
}

// The map is in work coordinates. SVG has Y pointing down, so all Y values are negated
function jobCheckMapSvg(result, machine) {
  const cut = result.cut;
  const areas = [cut, { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } }];
  let bed;
  if (machine.homed && machine.travel) {
    bed = { min: {}, max: {} };
    for (const axis of ['x', 'y']) {
      bed.min[axis] = machine.travel.min[axis] - machine.offset[axis];
      bed.max[axis] = machine.travel.max[axis] - machine.offset[axis];
    }
    areas.push(bed);
  }
  const minX = Math.min(...areas.map((a) => a.min.x));
  const minY = Math.min(...areas.map((a) => a.min.y));
  const maxX = Math.max(...areas.map((a) => a.max.x));
  const maxY = Math.max(...areas.map((a) => a.max.y));
  const size = Math.max(maxX - minX, maxY - minY, 1);
  const pad = size * 0.06;
  const mark = size * 0.02;

  const rect = (area, style) => `<rect x="${area.min.x}" y="${-area.max.y}" width="${area.max.x - area.min.x}" height="${area.max.y - area.min.y}" style="${style}" vector-effect="non-scaling-stroke"/>`;

  let svg = `<svg id="jobCheckSvg" style="width:100%; height:300px; background:#2b2b2b;" viewBox="${minX - pad} ${-maxY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}">`;
  if (bed) svg += rect(bed, 'fill:#3d3d3d; stroke:#999;');
  svg += rect(cut, 'fill:none; stroke:#ce352c; stroke-dasharray:4;');
  svg += `<polygon points="${result.outline.map((p) => p.x + ',' + (-p.y)).join(' ')}" style="fill:#ce352c; fill-opacity:0.35; stroke:#ce352c;" vector-effect="non-scaling-stroke"/>`;
  svg += `<path d="M ${-mark} 0 H ${mark} M 0 ${-mark} V ${mark}" style="stroke:#60a917; stroke-width:3;" vector-effect="non-scaling-stroke"/>`;
  if (result.firstCut) {
    svg += `<circle cx="${result.firstCut.x}" cy="${-result.firstCut.y}" r="${mark * 0.6}" style="fill:#1ba1e2;"/>`;
  }
  if (machine.connected) {
    const x = machine.work.x;
    const y = -machine.work.y;
    svg += `<polygon points="${x},${y - mark} ${x + mark * 0.8},${y + mark * 0.6} ${x - mark * 0.8},${y + mark * 0.6}" style="fill:#f0a30a;"/>`;
  }
  return svg + '</svg>';
}
