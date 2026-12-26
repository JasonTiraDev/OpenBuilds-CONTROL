// Bit Change: when a job uses more than one bit, Guided CNC runs it in parts. After each part it raises the bit, and this
// guide takes over: park within reach, change the bit, touch the plate to move only Z0, and carry on with the job.
// Also opens from the wizards menu, for jobs that have a separate file for each bit.
// Calculations are in bit-plan.js, moves and probing in ../probeprep/probe-runner.js

var bitChange = {
  // The job, while it runs in parts
  parts: false,
  index: 0,
  send: false,
  sent: false, // the whole part was sent, and the machine came to a stop
  watch: false,
  // The guide
  timer: false,
  step: 'choose', // choose, old, park, new, done
  phase: 'ready', // ready, probing, setting
  touched: false,
  contactOn: false,
  message: '',
  reference: false // {contact, zero, xy}: where the bit that is in now touched the plate, and the Z0 that belongs to it
};

var bitChangeTemplate = `
<div id="bitChangeBody">
  <div id="bitChangeJob"></div>

  <div class="bitChangeStep" data-step="choose">
    <b>1. How do you want to set Z0 for the new bit?</b> X0 and Y0 stay as they are.
    <select id="bitChangeMethod" class="input-small">
      <option value="spot">Compare both bits on a fixed spot (works even if the top of the stock is cut away)</option>
      <option value="stock">Touch the top of the stock with the new bit (or if the old bit broke)</option>
    </select>
    <div id="bitChangeMethodNote" class="text-small"></div>
    <div id="bitChangeStock">Z0 of this job is on:
      <select id="bitChangeZ" class="input-small">
        <option value="top">Top of the stock</option>
        <option value="bed">Spoilboard</option>
      </select>
      <span id="bitChangeThick">Stock thickness (<span class="bitChangeUnit"></span>): <input id="bitChangeStockZ" type="number" min="0" step="any"></span>
    </div>
    <button class="button success" id="bitChangeBegin" onclick="bitChangeBegin()">Next</button>
    <button class="button outline bitChangeInJob" onclick="bitChangeGo('done')">It is the same bit: change nothing</button>
  </div>

  <div class="bitChangeStep" data-step="park">
    <b>Change the bit</b><br>
    <button class="button mini success bitChangeMove" onclick="bitChangePark()">Raise the bit and park within reach</button>
    <button class="button mini outline bitChangeMove" onclick="bitChangeSavePark()">Always park where it is now</button>
    <button class="button mini outline bitChangeMove" onclick="sendGcode('$H')" title="Corrects steps that were lost while cutting. The zero stays the same">Home again</button>
    <div class="text-small">Did the machine bump or skip while it was cutting? Then home it again here. That corrects its position, and the zero of the job stays the same.</div>
    <ol>
      <li><b>Switch off only the spindle or router.</b> Leave the machine itself on: the motors have to keep holding their position. Take the clip and the plate away.</li>
      <li>Put in <b id="bitChangeName"></b>. Don't push the machine sideways: it does not notice, and X and Y would be off.</li>
      <li>Tighten it, and turn it by hand to check that it sits well.</li>
    </ol>
    <label><input type="checkbox" id="bitChangeIsIn"> The new bit is in and tight, and the spindle is still off</label><br>
    <button class="button success" id="bitChangeNext" onclick="bitChangeGo('new')">Next</button>
  </div>

  <div class="bitChangeStep" data-step="probe">
    <b id="bitChangeProbeTitle"></b>
    <div id="bitChangePlace"></div>
    <button class="button mini success bitChangeMove" id="bitChangeSpot" onclick="bitChangeGoSpot()">Go above the spot</button>
    <button class="button mini bitChangeMove" onclick="bitChangeJog('X', -1)">X-</button><button class="button mini bitChangeMove" onclick="bitChangeJog('X', 1)">X+</button>
    <button class="button mini bitChangeMove" onclick="bitChangeJog('Y', -1)">Y-</button><button class="button mini bitChangeMove" onclick="bitChangeJog('Y', 1)">Y+</button>
    <button class="button mini bitChangeMove bitChangeDown" onclick="bitChangeJog('Z', -1)">Z down</button><button class="button mini bitChangeMove" onclick="bitChangeJog('Z', 1)">Z up</button>
    <select id="bitChangeSize" class="input-small" style="display: inline-block; width: 120px;"><option value="0.5">0.5 mm</option><option value="1">1 mm</option><option value="5" selected>5 mm</option><option value="25">25 mm</option><option value="100">100 mm</option></select>
    <hr class="mt-1 mb-1">
    <div id="bitChangeContact"></div>
    <button class="button success" id="bitChangeProbe" onclick="bitChangeProbe()">Probe</button>
  </div>

  <div class="bitChangeStep" data-step="done">
    <div id="bitChangeResult"></div>
    <label><input type="checkbox" id="bitChangeClear"> The plate and the clip are off, and the spindle can start</label><br>
    <button class="button success" id="bitChangeContinue" onclick="bitChangeContinue()"></button>
  </div>

  <div id="bitChangeStatus" class="mt-2"></div>
</div>`;

function bitChangeEscape(text) {
  return $('<div>').text(text).html();
}

// "T2, 60 degree V-bit". Names come from the file, so they are escaped
function bitChangeLabel(part) {
  var label = [];
  if (part.tool !== false) label.push('T' + part.tool);
  if (part.name) label.push(bitChangeEscape(part.name));
  return label.join(', ') || 'the next bit (the file does not name it)';
}

function bitChangeSettings(change) {
  var settings = {};
  try {
    settings = JSON.parse(localStorage.getItem('bitChangeSettings')) || {};
  } catch (e) {}
  if (change) localStorage.setItem('bitChangeSettings', JSON.stringify(Object.assign(settings, change)));
  return settings;
}

function bitChangePlate() {
  var saved = {};
  try {
    saved = JSON.parse(localStorage.getItem('probePrepSettings')) || {};
  } catch (e) {}
  return {
    thickness: saved.plateZ || xyzprobeplate.zoffset,
    edge: saved.plateXY || xyzprobeplate.xoffset
  };
}

// $1 = 255: the motors stay on and hold their position while the machine stands still
function bitChangeMotorsHold() {
  return parseInt(grblParams.$1) == 255;
}

function bitChangeHoldMotors() {
  sendGcode('$1=255\n$$');
}

// ---- The job ----

// For Check my Job
function bitChangeNote(source) {
  var split = BitPlan.split(source, 0);
  if (split.error) return jobCheckIcon('bad') + split.error;
  if (split.parts.length < 2) return jobCheckIcon('ok') + 'The whole file uses one bit.';
  return jobCheckIcon() + 'This job needs ' + split.parts.length + ' bits. Guided CNC stops between them and guides you:<br>' + split.parts.map(function(part, i) {
    return (i + 1) + '. ' + bitChangeLabel(part);
  }).join('<br>');
}

function bitChangeRunJob(source, send) {
  bitChangeEnd();
  var machine = jobCheckMachine();
  var split = BitPlan.split(source, machine.envelope ? probeTop(machine) : 0);
  if (!split.error && split.parts.length < 2) {
    send(source);
    return;
  }
  var problem = split.error;
  if (!problem && !(machine.homed && machine.envelope)) problem = 'This job uses more than one bit. Home the machine first, so that Guided CNC knows how to raise the bit for the change.';
  if (problem) {
    Metro.toast.create(problem, null, 10000, 'bg-red');
    return;
  }
  if (!bitChangeMotorsHold()) {
    Metro.dialog.create({
      title: "<i class='fas fa-exclamation-triangle fg-red'></i> The motors would let go",
      content: '<div>This job stops to change the bit. The motors have to hold their position while you do that, but they are set to switch off when the machine stands still ($1).</div>',
      clsDialog: 'dark guide',
      actions: [{
        caption: "Keep the motors on, and start",
        cls: "js-dialog-close success",
        onclick: function() {
          bitChangeHoldMotors();
          setTimeout(function() {
            if (bitChangeMotorsHold()) bitChangeRunJob(source, send);
            else Metro.toast.create('The controller did not take the setting. The job was not started.', null, 8000, 'bg-red');
          }, 2000);
        }
      }, {
        caption: "Cancel",
        cls: "js-dialog-close",
        onclick: function() {}
      }]
    });
    return;
  }
  bitChange.parts = split.parts;
  bitChange.send = send;
  bitChange.reference = false;
  bitChangeSendPart(0);
}

function bitChangeSendPart(index) {
  bitChange.index = index;
  bitChange.sent = false;
  bitChange.send(bitChange.parts[index].gcode);

  var ready = 0,
    lost = 0;
  clearInterval(bitChange.watch);
  bitChange.watch = setInterval(function() {
    var machine = jobCheckMachine();
    if (!machine.homed) { // alarm, stop button, or connection lost
      bitChangeEnd();
      return;
    }
    if (!bitChange.sent || !machine.idle) {
      ready = lost = 0;
      return;
    }
    if (index + 1 >= bitChange.parts.length) {
      bitChangeEnd();
      return;
    }
    // Every part ends with the bit all the way up. If it is not there, the part did not finish
    if (Math.abs(probePosition(machine).z - probeTop(machine)) < 0.1) ready++;
    else lost++;
    if (ready > 3) {
      clearInterval(bitChange.watch);
      bitChange.index = index + 1;
      bitChangeOpen();
    } else if (lost > 20) {
      jobTrackStopped('stop');
      bitChangeEnd();
      Metro.toast.create('This part of the job did not finish, so the bit change was not started. Use Resume Job in the wizards menu to go on.', null, 10000, 'bg-red');
    }
  }, 250);
}

function bitChangeEnd() {
  clearInterval(bitChange.watch);
  bitChange.parts = false;
}

// Resume Job counts commands of the whole file, also while a part runs
function bitChangeLinesSent(sent) {
  return bitChange.parts ? Math.max(1, bitChange.parts[bitChange.index].sentBefore + sent) : sent;
}

// Line of the whole file, for a line of the part that runs
function bitChangeFileLine(line) {
  var part = bitChange.parts && bitChange.parts[bitChange.index];
  return part ? part.line + Math.max(0, line - 1 - part.header) : line;
}

$(document).ready(function() {
  socket.on('jobComplete', function(data) {
    if (data.jobStartTime && !data.failed) bitChange.sent = true;
  });
});

// ---- The guide ----

// From the menu, without a job that runs
function openBitChange() {
  if ($('#bitChangeBody').length || probeRunner.running) return;
  if (bitChange.parts) {
    Metro.toast.create('A job is running. It opens this by itself when it is time for the next bit.', null, 6000);
    return;
  }
  bitChange.reference = false;
  bitChangeOpen();
}

function bitChangeOpen() {
  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-exchange-alt'></i> Bit Change",
    content: bitChangeTemplate,
    clsDialog: 'dark guide',
    width: 860,
    overlayClickClose: false,
    closeButton: false,
    actions: [{
      caption: "Stop",
      cls: "alert guideStop",
      onclick: function() {
        probeStop();
      }
    }, {
      caption: bitChange.parts ? "Cancel the job" : "Close",
      cls: "js-dialog-close bitChangeClose",
      onclick: function() {
        if (!bitChange.parts) return;
        jobTrackStopped('cancel', bitChange.parts[bitChange.index].line);
        bitChangeEnd();
      }
    }]
  });
  guideReady('#bitChangeBody');
  $('.bitChangeUnit').html(unit == 'in' ? 'in' : 'mm');
  $('.bitChangeInJob').toggle(!!bitChange.parts);
  if (bitChange.parts) {
    $('#bitChangeJob').html('<b>Part ' + bitChange.index + ' of ' + bitChange.parts.length + ' is done. Next bit: ' + bitChangeLabel(bitChange.parts[bitChange.index]) + '</b><hr class="mt-1 mb-1">');
    $('#bitChangeName').html(bitChangeLabel(bitChange.parts[bitChange.index]));
  } else {
    $('#bitChangeName').html('the new bit');
  }
  var job = jobCheckAnalyse();
  if (job.hasCuts && job.cut.min.z > -0.01) $('#bitChangeZ').val('bed');
  bitChangeGo('choose');
  clearInterval(bitChange.timer);
  bitChange.timer = setInterval(function() {
    if ($('#bitChangeBody').length) bitChangeUpdate();
    else clearInterval(bitChange.timer);
  }, 200);
}

function bitChangeGo(step) {
  bitChange.step = step;
  bitChange.phase = 'ready';
  bitChange.touched = false;
  bitChange.contactOn = false;
  bitChange.message = '';
  if (step == 'done' && !$('#bitChangeResult').html()) $('#bitChangeResult').html('The zero was not changed.');
  bitChangeUpdate();
}

function bitChangeBegin() {
  var spot = $('#bitChangeMethod').val() == 'spot';
  var machine = jobCheckMachine();
  if (!spot) {
    bitChange.reference = false;
  } else if (bitChange.reference && Math.abs(bitChange.reference.zero - machine.offset.z) < 0.01) {
    bitChangeGo('park'); // this bit was measured there at the last change
    return;
  }
  bitChangeGo(spot ? 'old' : 'park');
}

function bitChangeJog(axis, direction) {
  probeJogStep(axis, direction, parseFloat($('#bitChangeSize').val()));
}

function bitChangePark() {
  var machine = jobCheckMachine();
  if (!machine.envelope) return;
  // Front of the machine, in the middle
  probeGoAbove(bitChangeSettings().park || {
    x: (machine.envelope.min.x + machine.envelope.max.x) / 2,
    y: machine.envelope.min.y + 10
  });
}

function bitChangeSavePark() {
  var position = probePosition(jobCheckMachine());
  bitChangeSettings({
    park: {
      x: position.x,
      y: position.y
    }
  });
  Metro.toast.create('Saved. Bit changes park here from now on.', null, 3000);
}

function bitChangeGoSpot() {
  var spot = bitChange.step == 'new' && bitChange.reference ? bitChange.reference.xy : bitChangeSettings().spot;
  if (spot) probeGoAbove(spot);
}

function bitChangeZeroShift() {
  var thickness = parseFloat($('#bitChangeStockZ').val());
  return ProbePlan.zeroShift('front left', $('#bitChangeZ').val() == 'bed', {
    z: unit == 'in' ? thickness * 25.4 : thickness
  });
}

function bitChangeUpdate() {
  var machine = jobCheckMachine();
  var step = bitChange.step;
  var probing = step == 'old' || step == 'new';
  var busy = bitChange.phase != 'ready';
  var spot = $('#bitChangeMethod').val() == 'spot';
  var contact = probeContactTest(bitChange, machine);
  var problem = false;

  if (!machine.connected) problem = 'Connect the machine first.';
  else if (!machine.homed) problem = bitChange.parts ? 'The machine lost its position. Cancel the job, home the machine, and set the zero again.' : 'Home the machine first.';
  else if (!machine.envelope) problem = 'The machine travel ($130, $131, $132) is not known.';

  $('.bitChangeStep').each(function() {
    $(this).toggle($(this).data('step') == (probing ? 'probe' : step));
  });
  $('.bitChangeClose').prop('disabled', busy);

  // Choose
  $('#bitChangeStock').toggle(!spot);
  $('#bitChangeThick').toggle($('#bitChangeZ').val() == 'bed');
  $('#bitChangeMethodNote').html(spot ?
    'You touch the plate with the old bit, then with the new one, in the same place. Good places are flat and never cut: a corner of the spoilboard, or a block that is screwed down.' :
    'Only if there is a flat piece of the original top left, big enough for the plate.');
  $('#bitChangeBegin').prop('disabled', !!problem || !machine.idle || (!spot && !bitChangeZeroShift()));

  // Park
  if (!problem && !bitChangeMotorsHold()) problem = 'The motors let go when the machine stands still ($1 is not 255). <button class="button mini success" onclick="bitChangeHoldMotors()">Keep the motors on</button>';
  $('#bitChangeNext').prop('disabled', !!problem || !machine.idle || !$('#bitChangeIsIn').prop('checked'));

  // Probe
  if (probing) {
    $('#bitChangeProbeTitle').html(step == 'old' ? '2. Touch the plate with the bit that is in the machine now' : spot ? 'Touch the plate with the new bit, in the same place' : 'Touch the plate on the stock with the new bit');
    $('#bitChangePlace').html((spot ?
        'Lay the plate <b>upside down</b> on the spot, so that it is flat' + (step == 'new' ? ', exactly like the first time. ' : '. ') :
        'Lay the plate <b>upside down</b> on the stock, so that it is flat. ') +
      'Put the clip on. Lower the bit to 5 to 10 mm above solid metal, not above the hole or the raised lip.' +
      (step == 'new' ? ' <b>This bit can be longer than the last one, so take small steps.</b>' : ''));
    $('#bitChangeSpot').toggle(spot && (step == 'new' || !!bitChangeSettings().spot));
    $('#bitChangeContact').html(contact ?
      jobCheckIcon() + 'Contact. Now put the plate back. If nothing touches the bit, the probe is wired wrong or stuck.' :
      bitChange.touched ? jobCheckIcon('ok') + 'The contact works.' :
      jobCheckIcon('bad') + 'Test the contact: lift the plate against the bit until this changes.');
    if (!problem) problem = ProbePlan.checkInputs({
      xy: false,
      plate: bitChangePlate()
    });
    if (!problem) {
      var now = probePosition(machine);
      var from = step == 'new' && spot && bitChange.reference ? bitChange.reference.xy : now;
      if (Math.abs(now.x - from.x) > 2 || Math.abs(now.y - from.y) > 2) problem = 'Go above the spot first: both bits have to touch the plate in the same place.';
      else if (GcodeAnalysis.checkTravel(ProbePlan.area(now, false), {
          x: 0,
          y: 0,
          z: 0
        }, machine.envelope).length) problem = 'Z cannot go 15 mm further down here. Put the plate on something higher, such as a flat block.';
    }
    $('#bitChangeProbe').prop('disabled', busy || !!problem || !bitChange.touched || contact || !machine.idle);
  }
  $('.bitChangeMove').prop('disabled', busy || !machine.idle || !machine.homed);
  if (contact) $('.bitChangeDown, #bitChangeSpot').prop('disabled', true);

  // Done
  $('#bitChangeContinue').html(bitChange.parts ? 'Start part ' + (bitChange.index + 1) + ' of ' + bitChange.parts.length : 'Close, and open the file for this bit')
    .prop('disabled', !$('#bitChangeClear').prop('checked') || contact || (!!bitChange.parts && (!!problem || !machine.idle)));

  $('#bitChangeStatus').html((bitChange.message ? bitChange.message + '<br>' : '') + (problem && !busy ? jobCheckIcon('bad') + problem : ''));
}

function bitChangeFail(reason) {
  bitChange.phase = 'ready';
  bitChange.touched = false;
  bitChange.contactOn = false;
  bitChange.message = jobCheckIcon('bad') + reason + '<br>The zero was not changed.';
}

function bitChangeProbe() {
  bitChangeUpdate();
  if ($('#bitChangeProbe').prop('disabled')) return;
  var start = probePosition(jobCheckMachine());
  var zero = jobCheckMachine().offset.z;
  var options = {
    xy: false,
    plate: bitChangePlate()
  };
  bitChange.phase = 'probing';
  bitChange.message = jobCheckIcon() + 'Probing...';
  probeRun(ProbePlan.sequence(start, false), function(contacts) {
    var found = ProbePlan.corner(contacts, start, options);
    if (found.error) bitChangeFail(found.error);
    else if (bitChange.step == 'old') bitChangeOldMeasured(found.z, zero, start);
    else bitChangeNewMeasured(found.z, zero, start);
  }, bitChangeFail);
  bitChangeUpdate();
}

function bitChangeOldMeasured(contact, zero, start) {
  bitChange.reference = {
    contact: contact,
    zero: zero,
    xy: {
      x: start.x,
      y: start.y
    }
  };
  bitChangeSettings({
    spot: bitChange.reference.xy
  });
  bitChangeGo('park');
}

function bitChangeNewMeasured(contact, zero, start) {
  var reference = bitChange.reference;
  var newZero = reference ? BitPlan.newZero(reference.zero, reference.contact, contact) : contact + bitChangeZeroShift().z;
  bitChange.phase = 'setting';
  probeSetZero({
    z: newZero
  }, function(ok) {
    if (!ok) {
      bitChangeFail('');
      bitChange.message = jobCheckIcon('bad') + 'The controller did not take the new zero. Do not go on before you probe again.';
      return;
    }
    if (reference) {
      reference.contact = contact;
      reference.zero = newZero;
    }
    var difference = newZero - zero;
    var text = jobCheckIcon('ok') + '<b>Z0 is set for the new bit.</b> ';
    // Only a fixed spot compares the two bits. On the stock, the old zero may have been somewhere else
    if (reference) text += Math.abs(difference) < 0.05 ? 'It reaches as far down as the last one.' : 'It reaches ' + jobCheckLength(Math.abs(difference)) + (difference > 0 ? ' further down' : ' less far down') + ' than the last one.';
    $('#bitChangeResult').html(text + ' X0 and Y0 did not change.');
    probeGoAbove(); // away from the plate, so that it can be taken off
    bitChangeGo('done');
  });
}

function bitChangeContinue() {
  bitChangeUpdate();
  if ($('#bitChangeContinue').prop('disabled')) return;
  if (!bitChange.parts) {
    $('.bitChangeClose').click();
    return;
  }
  // The new Z0 may put this part out of reach, for example with a much shorter bit
  jobCheckBeforeRun(bitChange.parts[bitChange.index].gcode, function() {
    Metro.dialog.close($('#bitChangeBody').closest('.dialog'));
    bitChangeSendPart(bitChange.index);
  });
}
