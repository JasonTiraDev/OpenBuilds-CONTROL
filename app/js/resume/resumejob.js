// Resume Job: remembers the place in the job while it cuts, and guides through carrying on after a stop, a crash, a power
// cut or lost steps. Calculations are in resume-plan.js, moves in ../probeprep/probe-runner.js

// ---- Remember the place ----

var jobTrack = {
  timer: false,
  pending: false, // record of a job that is about to be sent
  record: false, // record of the job that runs now
  history: [], // [time, sent, x, y, z], to go back to before something went wrong
  sent: 0, // commands that the controller took, counted over the text that runs
  counts: [], // per line of the part that is sent: commands up to and including that line
  sentAll: false,
  idle: 0
};

// source: the text that runs. base: set by Resume Job, because that text is not the file itself then
function jobTrackStart(source, base, print) {
  jobTrack.pending = {
    name: loadedFileName || 'the job',
    print: print || ResumePlan.fingerprint(source),
    base: base || false,
    holes: base ? resumeJob.record.holes : checkHoleSaved(print || ResumePlan.fingerprint(source)),
    reason: 'closed', // if nothing else is saved later, Guided CNC or the computer went off
    sent: 0
  };
}

// Called right before Guided CNC sends the job, or the next part of it
function jobTrackSending(part) {
  var count = 0;
  jobTrack.counts = part.split('\n').map(function(line) {
    return count += GcodeAnalysis.sentCount(line);
  });
  if (jobTrack.pending) {
    jobTrack.record = jobTrack.pending;
    jobTrack.pending = false;
    jobTrack.history = [];
  }
  jobTrack.sent = bitChangeLinesSent(1);
  jobTrack.sentAll = false;
  jobTrack.idle = 0;
}

// Called by websocket.js while a job is sent. line: of the text that was sent, 1 = first.
// Returns the line in the file that is open
function jobTrackLine(line) {
  var base = jobTrack.record && jobTrack.record.base;
  jobTrack.sent = bitChangeLinesSent(jobTrack.counts[line - 1] || 1);
  return ResumePlan.originalLine(bitChangeFileLine(line), base);
}

function jobTrackSave() {
  localStorage.setItem('resumeJob', JSON.stringify(jobTrack.record));
}

function jobTrackPosition(machine) {
  var firmware = laststatus.machine.firmware;
  Object.assign(jobTrack.record, {
    time: Date.now(),
    sent: jobTrack.sent,
    // Most that the controller can still have waiting: planned moves, and short lines in its receive buffer
    buffered: (parseInt(firmware.blockBufferSize) || 35) + Math.ceil((parseInt(firmware.rxBufferSize) || 128) / 6),
    position: machine.work,
    offset: machine.offset,
    wcs: machine.wcs,
    homed: machine.homed
  });
}

function jobTrackTick() {
  var record = jobTrack.record;
  if (!record || !laststatus) return;
  var machine = jobCheckMachine();
  if (!machine.connected) {
    jobTrackStopped('connection');
    return;
  }
  if (laststatus.comms.connectionStatus == 5 || laststatus.comms.runStatus == 'Alarm') {
    jobTrackStopped('alarm');
    return;
  }
  if ($('#bitChangeBody').length) return; // moves of the guide are not moves of the job
  var state = laststatus.comms.runStatus;
  if (state == 'Run' || state.indexOf('Hold') == 0) {
    jobTrack.idle = 0;
    jobTrackPosition(machine);
    jobTrackSave();
    var last = jobTrack.history[jobTrack.history.length - 1];
    if (!last || record.time - last[0] > 10000) {
      jobTrack.history.push([record.time, record.sent, record.position.x, record.position.y, record.position.z]);
      if (jobTrack.history.length > 400) jobTrack.history.shift();
      localStorage.setItem('resumeHistory', JSON.stringify(jobTrack.history));
    }
  } else if (jobTrack.sentAll && !bitChange.parts && machine.idle) {
    jobTrack.idle++;
    if (jobTrack.idle < 6) return;
    jobTrack.record = false; // finished
    localStorage.removeItem('resumeJob');
    checkHoleForget(); // the next job is on other stock
  }
}

// line: only if it is known where to go on
function jobTrackStopped(reason, line) {
  var record = jobTrack.record;
  if (!record) return;
  jobTrack.record = false;
  record.reason = reason;
  if (line) record.place = line;
  localStorage.setItem('resumeJob', JSON.stringify(record));
  if (reason != 'cancel') bitChangeEnd();
  Metro.toast.create('The place in the job is saved. To carry on: Wizards & Tools, Resume Job.', null, 10000);
}

$(document).ready(function() {
  socket.on('jobComplete', function(data) {
    if (!data.jobStartTime) return;
    if (!data.failed) jobTrack.sentAll = true;
    else setTimeout(jobTrackFailed, 400); // an alarm or a lost connection shows in the status a moment later
  });
  jobTrack.timer = setInterval(jobTrackTick, 500);
});

function jobTrackFailed() {
  jobTrackTick();
  if (!jobTrack.record || $('#bitChangeBody').length) return;
  var record = jobTrack.record;
  jobTrackStopped('stop');
  // The bit still slows down along its path, so save where it really came to a stop
  setTimeout(function() {
    var machine = jobCheckMachine();
    if (!machine.connected || jobTrack.record) return;
    record.position = machine.work;
    localStorage.setItem('resumeJob', JSON.stringify(record));
  }, 1500);
}

// ---- The guide ----

var resumeJob = {
  timer: false,
  record: false,
  history: [],
  homed: false, // homed again from this guide
  probed: false,
  homing: false,
  base: false // result of ResumePlan.resume
};

var resumeJobTemplate = `
<div class="row" id="resumeJobBody">
  <div class="cell-md-6">
    <b>1. The job</b>
    <div id="resumeJobFile"></div>
    <hr class="mt-1 mb-1">
    <b>2. Is the machine still where it thinks it is?</b>
    <select id="resumeJobWhat" class="input-small">
      <option value="">Choose what happened...</option>
      <option value="kept">I only stopped it. The motors stayed on, and nothing bumped or skipped</option>
      <option value="lost">It lost steps, bumped, stalled or lost power. Or I am not sure</option>
    </select>
    <div id="resumeJobPosition"></div>
    <div id="resumeJobFix">
      <button class="button mini success" id="resumeJobHome" onclick="resumeJobHome()">Raise the bit and home</button>
      <button class="button mini" id="resumeJobSlip" onclick="resumeJobSlip()">Measure how far it slipped</button>
      <button class="button mini" id="resumeJobProbe" onclick="resumeJobProbe()">Check X, Y and Z with the plate</button>
    </div>
    <button class="button mini success" id="resumeJobHoles" onclick="resumeJobHoles()">Check X and Y with the check holes</button>
    <div id="resumeJobZero"></div>
  </div>
  <div class="cell-md-6">
    <b>3. Where to start</b>
    <select id="resumeJobBack" class="input-small"></select>
    Line: <input id="resumeJobLine" type="number" min="1">
    <div id="resumeJobPlace"></div>
    <button class="button mini success resumeJobMove" onclick="resumeJobGo()">Go above this place</button>
    <button class="button mini resumeJobMove" onclick="probeJogStep('Z', -1, parseFloat($('#resumeJobStep').val()))">Z down</button><button class="button mini resumeJobMove" onclick="probeJogStep('Z', 1, parseFloat($('#resumeJobStep').val()))">Z up</button>
    <select id="resumeJobStep" class="input-small" style="display: inline-block; width: 120px;"><option value="0.5">0.5 mm</option><option value="1">1 mm</option><option value="5" selected>5 mm</option></select>
    <div class="text-small">Lower the bit with small steps and look: it should be right above the cut that it made there.</div>
    <hr class="mt-1 mb-1">
    <b>4. Carry on</b>
    <div id="resumeJobBit"></div>
    <label><input type="checkbox" id="resumeJobClear"> The place looks right, the plate and clip are off, and the spindle can start</label><br>
    <button class="button success" id="resumeJobRun" onclick="resumeJobRun()">Resume</button>
    <button class="button alert guideStop" onclick="cancelJog()">Stop</button>
    <div id="resumeJobStatus"></div>
  </div>
</div>`;

function openResumeJob() {
  if (jobTrack.record || probeRunner.running) {
    Metro.toast.create('The job is still running. Stop it first.', null, 6000);
    return;
  }
  var record = false,
    history = [];
  try {
    record = JSON.parse(localStorage.getItem('resumeJob'));
    history = JSON.parse(localStorage.getItem('resumeHistory')) || [];
  } catch (e) {}
  if (!record || !record.time) {
    recoverCrashedJob(); // nothing saved: pick a line by hand
    return;
  }
  // Coming back from the probe keeps what was done before
  if (!resumeJob.record || resumeJob.record.time != record.time) {
    resumeJob.homed = resumeJob.probed = false;
    resumeJob.what = '';
  }
  resumeJob.record = record;
  resumeJob.history = history;

  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-route'></i> Resume Job",
    content: resumeJobTemplate,
    clsDialog: 'dark guide',
    width: 1080,
    overlayClickClose: false,
    closeButton: false,
    actions: [{
      caption: "Pick a line by hand",
      cls: "js-dialog-close",
      onclick: function() {
        recoverCrashedJob();
      }
    }, {
      caption: "Close",
      cls: "js-dialog-close resumeJobClose",
      onclick: function() {}
    }]
  });
  guideReady('#resumeJobBody');

  var back = $('#resumeJobBack').append($('<option>').val(0).text(record.place ? 'At the next bit' : 'Where it stopped'));
  if (!record.place) [1, 2, 5, 10, 20, 40].forEach(function(minutes) {
    if (history.length && history[0][0] <= record.time - minutes * 60000) back.append($('<option>').val(minutes).text(minutes + ' min before it stopped'));
  });
  if (!record.place && history.length) back.append($('<option>').val(-1).text('At the first cut that was saved'));
  $('#resumeJobWhat').val(resumeJob.what);
  back.on('change', resumeJobFind);
  $('#resumeJobLine').on('change', function() {
    resumeJobSetLine(parseInt($(this).val()));
  });
  $('#resumeJobWhat').on('change', function() {
    resumeJob.what = $(this).val();
    resumeJobUpdate();
  });
  resumeJobFind();
  clearInterval(resumeJob.timer);
  resumeJob.timer = setInterval(function() {
    if ($('#resumeJobBody').length) resumeJobUpdate();
    else clearInterval(resumeJob.timer);
  }, 300);
}

function resumeJobFileOpen() {
  return ResumePlan.fingerprint(jobCheckSource()) == resumeJob.record.print;
}

// The line that belongs to the moment that is picked
function resumeJobFind() {
  var record = resumeJob.record;
  resumeJob.fileOpen = resumeJobFileOpen();
  resumeJob.base = false;
  if (!resumeJob.fileOpen) {
    resumeJobUpdate();
    return;
  }
  var lines = jobCheckSource().split('\n');
  // The text that ran. If that job was resumed itself, it was built from the file in the same way
  var ran = lines;
  if (record.base) ran = ResumePlan.resume(lines, record.base.line, 0).gcode.split('\n');

  var minutes = parseInt($('#resumeJobBack').val());
  var moment = {
    sent: record.sent,
    position: record.position
  };
  if (minutes) {
    var entry = minutes < 0 ? resumeJob.history[0] : resumeJob.history.filter(function(item) {
      return item[0] <= record.time - minutes * 60000;
    }).pop();
    moment = {
      sent: entry[1],
      position: {
        x: entry[2],
        y: entry[3],
        z: entry[4]
      }
    };
  }
  var found = record.place ? {
    line: record.place,
    exact: true
  } : ResumePlan.findLine(ran, moment.sent, record.buffered, moment.position);
  resumeJob.exact = found.exact;
  resumeJobSetLine(ResumePlan.originalLine(found.line, record.base));
}

function resumeJobSetLine(line) {
  var lines = jobCheckSource().split('\n');
  var machine = jobCheckMachine();
  line = Math.min(Math.max(line || 1, 1), lines.length);
  resumeJob.base = ResumePlan.resume(lines, line, machine.envelope ? probeTop(machine) : 0);
  resumeJob.total = lines.length;
  $('#resumeJobLine').val(resumeJob.base.line || line);
  var split = BitPlan.split(jobCheckSource(), 0);
  var part = split.error ? false : split.parts.filter(function(item) {
    return item.line <= line;
  }).pop();
  resumeJob.bit = part && (part.name || part.tool !== false) ? bitChangeLabel(part) : false;
  $('#resumeJobClear').prop('checked', false);
  resumeJobUpdate();
}

function resumeJobHome() {
  resumeJob.homing = true;
  resumeJob.homed = false;
  if (laststatus.comms.connectionStatus == 5) {
    socket.emit('clearAlarm', 2);
    setTimeout(function() {
      sendGcode('$H');
    }, 1500);
  } else {
    sendGcode('$H');
  }
  setTimeout(function() {
    resumeJob.homing = 'wait';
  }, 3500);
}

function resumeJobProbe() {
  $('.resumeJobClose').click();
  openProbePrep(function() {
    resumeJob.probed = true;
    openResumeJob();
  });
}

// Before homing, because homing corrects it
function resumeJobSlip() {
  $('.resumeJobClose').click();
  openSlipCheck(openResumeJob);
}

function resumeJobHoles() {
  $('.resumeJobClose').click();
  openCheckHoleTest(resumeJob.record.holes, openResumeJob);
}

function resumeJobPutBack() {
  var offset = resumeJob.record.offset;
  probeSetZero({
    x: offset.x,
    y: offset.y,
    z: offset.z
  }, function(ok) {
    if (ok) resumeJob.probed = false;
    else Metro.toast.create('The controller did not take the zero.', null, 6000, 'bg-red');
  });
}

function resumeJobGo() {
  var machine = jobCheckMachine();
  var start = resumeJob.base && resumeJob.base.start;
  if (!start || !machine.idle || !machine.homed) return;
  var target = {
    x: start.x + machine.offset.x,
    y: start.y + machine.offset.y
  };
  if (GcodeAnalysis.checkTravel({
      min: target,
      max: target
    }, {
      x: 0,
      y: 0,
      z: 0
    }, machine.envelope).length) {
    Metro.toast.create('Not moving: this place is past the travel of the machine.', null, 6000, 'bg-red');
    return;
  }
  probeGoAbove(target);
}

function resumeJobUpdate() {
  var record = resumeJob.record;
  var machine = jobCheckMachine();
  var problem = false;
  var reasons = {
    stop: 'It was stopped',
    cancel: 'It was cancelled at a bit change',
    alarm: 'The machine went into alarm',
    connection: 'The connection was lost',
    closed: 'Guided CNC or the computer went off'
  };
  if (resumeJob.homing == 'wait' && machine.idle) {
    resumeJob.homing = false;
    resumeJob.homed = machine.homed;
    if (resumeJob.fileOpen) resumeJobSetLine(parseInt($('#resumeJobLine').val())); // the travel can be known only now
  }

  // 1
  $('#resumeJobFile').html((resumeJob.fileOpen ? jobCheckIcon('ok') : jobCheckIcon('bad')) + '<b>' + bitChangeEscape(record.name) + '</b><br>' + reasons[record.reason] + ', ' + new Date(record.time).toLocaleString() + '.' +
    (resumeJob.fileOpen ? '' : '<br>This file is not open, or it was changed. Close this, open the file, and come back.'));
  if (!resumeJob.fileOpen) problem = 'Open the file of this job first.';

  // 2
  var canKeep = machine.homed && record.homed && (record.reason == 'stop' || record.reason == 'cancel');
  $('#resumeJobWhat option[value="kept"]').prop('disabled', !canKeep);
  if (!canKeep && resumeJob.what == 'kept') {
    resumeJob.what = '';
    $('#resumeJobWhat').val('');
  }
  var lost = resumeJob.what == 'lost';
  var text = '';
  if (!canKeep) text = 'The controller does not know its position for sure anymore, so home the machine.';
  if (lost && !resumeJob.homed) {
    text = 'Switch off the spindle first. Homing finds the real position again. <b>Do not set a new zero by hand:</b> the zero of the job is measured from home, so it becomes right again by itself. If one side of the gantry skipped and it stands crooked, straighten it before you home.';
  } else if (lost) {
    text = jobCheckIcon('ok') + 'Homed again. ' + (record.homed ? 'Home switches can be a little off. If the front left corner of the stock is still there, check it with the plate. If it is cut away, ' + (record.holes ? 'use the check holes.' : 'check the place by eye in step 3.') : '');
  } else if (resumeJob.what == 'kept') {
    text = jobCheckIcon('ok') + 'The position is still good.';
  }
  if (!record.homed && !resumeJob.probed) {
    text += '<br>' + jobCheckIcon('bad') + 'The machine was not homed when this job ran, so homing cannot bring the zero back. Use the plate.';
    if (!problem) problem = 'Set the zero with the plate.';
  }
  $('#resumeJobPosition').html(text);
  $('#resumeJobFix').toggle(lost);
  $('#resumeJobHome').prop('disabled', !machine.connected || !!resumeJob.homing || (!machine.idle && laststatus.comms.connectionStatus != 5));
  $('#resumeJobSlip').toggle(machine.homed && !resumeJob.homed).prop('disabled', !machine.idle);
  $('#resumeJobHoles').toggle(!!record.holes && (resumeJob.what == 'kept' || resumeJob.homed)).prop('disabled', !machine.idle || !machine.homed);
  $('#resumeJobProbe').prop('disabled', !resumeJob.homed || !machine.idle);
  if (!problem) {
    if (!machine.connected) problem = 'Connect the machine first.';
    else if (!resumeJob.what) problem = 'Choose what happened in step 2.';
    else if (lost && !resumeJob.homed) problem = 'Home the machine.';
    else if (!machine.homed) problem = 'Home the machine.';
    else if (!machine.envelope) problem = settingsCheckProblem();
  }

  // Compare the zero with the one that the job had
  var zero = '';
  if (machine.homed && record.homed) {
    var moved = ['x', 'y', 'z'].map(function(axis) {
      return machine.offset[axis] - record.offset[axis];
    });
    var far = Math.max(Math.abs(moved[0]), Math.abs(moved[1])) > 5;
    var different = moved.some(function(value) {
      return Math.abs(value) > 0.01;
    });
    if (different) {
      zero = jobCheckIcon(far ? 'bad' : undefined) + 'The zero is now ' + ['X ', 'Y ', 'Z '].map(function(name, i) {
        return name + jobCheckLength(moved[i]);
      }).join(', ') + ' from where it was during the job.' + (far ? ' That is not the same zero.' : resumeJob.probed ? ' That is the correction.' : '') +
        ' <button class="button mini" onclick="resumeJobPutBack()">Put the old zero back</button>';
      if (far && !problem) problem = 'The zero is not the one of this job.';
    } else {
      zero = jobCheckIcon('ok') + 'The zero is the same as during the job.';
    }
  }
  if (machine.connected && record.wcs && machine.wcs != record.wcs && !problem) problem = 'The job ran in ' + record.wcs + ', but ' + machine.wcs + ' is active now.';
  // Only redraw when it changes, so that the button in it can be clicked
  if (resumeJob.zeroText != zero || !$('#resumeJobZero').html()) $('#resumeJobZero').html(zero);
  resumeJob.zeroText = zero;

  // 3
  var base = resumeJob.base;
  if (base && base.error && !problem) problem = base.error;
  $('#resumeJobPlace').html(!base || base.error ? '' :
    base.start ? 'Line ' + base.line + ' of ' + resumeJob.total + ', from X ' + jobCheckLength(base.start.x) + ', Y ' + jobCheckLength(base.start.y) + ', Z ' + jobCheckLength(base.start.z) + '.' + (resumeJob.exact ? '' : ' The exact place is not known, so this is a safe bit earlier.') :
    'Nothing was cut before this place, so the job starts again from the beginning.');
  $('.resumeJobMove').prop('disabled', !!problem || !machine.idle || !base || !base.start);
  if (lost && resumeJob.homed) $('#resumeJobPlace').append('<br><b>Lost steps?</b> Pick a moment before it slipped. Everything from there is cut again, in the right place.');

  // 4
  $('#resumeJobBit').html(resumeJob.bit ? 'This part needs <b>' + resumeJob.bit + '</b>.' : 'Check that the right bit is in.');
  $('#resumeJobRun').prop('disabled', !!problem || !machine.idle || !base || !$('#resumeJobClear').prop('checked'));
  $('#resumeJobStatus').html(problem ? jobCheckIcon('bad') + problem : '');
}

function resumeJobRun() {
  resumeJobUpdate();
  if ($('#resumeJobRun').prop('disabled')) return;
  var base = resumeJob.base;
  jobCheckBeforeRun(base.gcode, function() {
    $('.resumeJobClose').click();
    jobTrackStart(base.gcode, base.header ? {
      line: base.line,
      header: base.header
    } : false, resumeJob.record.print);
    resumeJob.record = false;
    bitChangeRunJob(base.gcode, sendJobFile);
  });
}
