// Did it slip? Motors give no feedback, so the machine does not notice lost steps. This moves each axis slowly to its
// home switch, and compares where the switch trips with where it should: the switch is where homing put the end of the
// travel. Nothing is changed. Homing again corrects what it finds.

var slipCheck = {
  running: false,
  results: {},
  message: '',
  timer: false
};

var SLIP_OK = 0.4; // mm. The switch is seen a moment late
var SLIP_SEARCH = 15; // mm past the place where the switch should be

// Limits are off during the check: hard limits ($21) make an alarm of touching a switch, and that loses the position.
// Soft limits ($20) stop right before the switch
function slipCheckLimitsOff() {
  localStorage.setItem('slipCheckLimits', JSON.stringify({
    $20: grblParams.$20,
    $21: grblParams.$21
  }));
  sendGcode('$20=0\n$21=0\n$$');
}

function slipCheckLimitsBack() {
  var saved = JSON.parse(localStorage.getItem('slipCheckLimits') || 'null');
  if (!saved || slipCheck.running || !jobCheckMachine().idle || grblParams.$21 === undefined) return;
  if (grblParams.$20 == saved.$20 && grblParams.$21 == saved.$21) {
    localStorage.removeItem('slipCheckLimits');
    return;
  }
  sendGcode('$20=' + saved.$20 + '\n$21=' + saved.$21 + '\n$$');
}
// Also after a crash halfway: the settings are put back as soon as the machine is connected and still
setInterval(slipCheckLimitsBack, 3000);

function openSlipCheck(next) {
  if (jobTrack.record || probeRunner.running || $('#slipCheckBody').length) {
    Metro.toast.create('The machine is busy. Wait until the job is done, or stop it.', null, 6000);
    return;
  }
  slipCheck.results = {};
  slipCheck.message = '';
  slipCheck.next = next || false;
  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-ruler-horizontal'></i> Did it slip?",
    content: `<div id="slipCheckBody">
      A bump or a thunk can make the motors skip steps, and the machine does not notice. This measures how far each axis is off, with the home switches.
      <ol>
        <li>The spindle is off, and nothing is in the way to the front left corner.</li>
        <li>Z goes up first. Then Z, X and Y move slowly to their home switches.</li>
      </ol>
      <div id="slipCheckResults"></div>
      <label><input type="checkbox" id="slipCheckClear"> The way is clear</label><br>
      <button class="button success" id="slipCheckStart" onclick="slipCheckRun()">Measure</button>
      <button class="button alert" onclick="slipCheckStop()">Stop</button>
      <button class="button primary" id="slipCheckHome" onclick="sendGcode('$H')">Home again: corrects the position</button>
      <div id="slipCheckStatus"></div>
      <div class="text-small">Y has two motors. If only one side skipped, the gantry stands crooked and this shows only a part of it. Look at the gantry too.</div>
    </div>`,
    clsDialog: 'dark',
    width: 700,
    overlayClickClose: false,
    closeButton: false,
    actions: [{
      caption: "Close",
      cls: "js-dialog-close slipCheckClose",
      onclick: function() {
        if (slipCheck.next) slipCheck.next();
      }
    }]
  });
  $('#slipCheckBody').closest('.dialog').css('top', '10px');
  clearInterval(slipCheck.timer);
  slipCheck.timer = setInterval(function() {
    if ($('#slipCheckBody').length) slipCheckUpdate();
    else clearInterval(slipCheck.timer);
  }, 300);
  slipCheckUpdate();
}

function slipCheckUpdate() {
  var machine = jobCheckMachine();
  var problem = false;
  if (!machine.connected) problem = 'Connect the machine first.';
  else if (!machine.homed) problem = 'The machine is not homed, so there is nothing to compare with. Home it: that also corrects any slip.';
  else if (!machine.envelope) problem = 'The machine travel ($130, $131, $132) is not known.';
  var names = Object.keys(slipCheck.results);
  $('#slipCheckResults').html(names.map(function(axis) {
    var off = slipCheck.results[axis];
    if (typeof off == 'string') return jobCheckIcon('bad') + '<b>' + axis.toUpperCase() + ':</b> ' + off;
    if (Math.abs(off) < SLIP_OK) return jobCheckIcon('ok') + '<b>' + axis.toUpperCase() + ':</b> did not slip';
    return jobCheckIcon('bad') + '<b>' + axis.toUpperCase() + ':</b> is off by about ' + jobCheckLength(Math.abs(off));
  }).join('<br>'));
  $('#slipCheckStart').prop('disabled', slipCheck.running || !!problem || !machine.idle || !$('#slipCheckClear').prop('checked'));
  $('#slipCheckHome').toggle(names.length > 0).prop('disabled', slipCheck.running || !machine.idle);
  $('.slipCheckClose').prop('disabled', slipCheck.running);
  $('#slipCheckStatus').html(slipCheck.message || (problem ? jobCheckIcon('bad') + problem : ''));
}

function slipCheckStop() {
  slipCheck.running = false;
  cancelJog();
}

function slipCheckWait(milliseconds) {
  return new Promise(function(resolve) {
    setTimeout(resolve, milliseconds);
  });
}

// Moves one axis to a machine position. Ends when it is there, or when its switch trips.
// Returns the position at which the switch was seen, or false
async function slipCheckMove(axis, target, feed) {
  var name = axis.toLowerCase();
  sendGcode('$J=G53 G90 G21 ' + axis + target.toFixed(3) + ' F' + feed);
  var still = 0;
  while (still < 4) {
    await slipCheckWait(50);
    if (!slipCheck.running) throw 'Stopped.';
    var machine = jobCheckMachine();
    if (!machine.homed) throw 'The machine went into alarm or lost its connection.';
    if (laststatus.machine.inputs.indexOf(axis) != -1) {
      var seen = probePosition(machine)[name];
      cancelJog();
      await slipCheckIdle();
      return {
        at: seen
      };
    }
    still = machine.idle && Math.abs(probePosition(machine)[name] - target) < 0.05 ? still + 1 : 0;
  }
  return false;
}

async function slipCheckIdle() {
  var still = 0;
  while (still < 6) {
    await slipCheckWait(60);
    var machine = jobCheckMachine();
    if (!machine.homed) throw 'The machine went into alarm or lost its connection.';
    still = machine.idle ? still + 1 : 0;
  }
}

// How far this axis is off, or a text if that can't be measured
async function slipCheckAxis(axis, machine) {
  var name = axis.toLowerCase();
  var index = 'XYZ'.indexOf(axis);
  // $23: axes that home at the negative end
  var direction = (parseInt(grblParams.$23) || 0) & (1 << index) ? -1 : 1;
  var expected = direction < 0 ? machine.envelope.min[name] : machine.envelope.max[name];
  var last = expected + direction * SLIP_SEARCH;
  var now = probePosition(jobCheckMachine())[name];

  // Fast to 40 mm before the switch, then slower until it trips
  var near = expected - direction * 40;
  if ((near - now) * direction > 0 && axis != 'Z') await slipCheckMove(axis, near, probeFeed(axis));
  var hit = await slipCheckMove(axis, last, 400);
  if (!hit) {
    return 'the switch did not trip within ' + SLIP_SEARCH + ' mm. It is far off, or the switch does not work.';
  }
  // Off the switch, and once more very slowly
  await slipCheckMoveOff(axis, hit.at - direction * 3);
  hit = await slipCheckMove(axis, direction > 0 ? Math.min(hit.at + 2, last) : Math.max(hit.at - 2, last), 60);
  await slipCheckMoveOff(axis, (hit ? hit.at : last) - direction * (parseFloat(grblParams.$27) || 3));
  return hit ? hit.at - expected : 'the switch tripped once, but not the second time. Check the switch.';
}

// The switch is still pressed at the start of this one
async function slipCheckMoveOff(axis, target) {
  sendGcode('$J=G53 G90 G21 ' + axis + target.toFixed(3) + ' F300');
  await slipCheckWait(300);
  await slipCheckIdle();
  if (!slipCheck.running) throw 'Stopped.';
  if (laststatus.machine.inputs.indexOf(axis) != -1) throw 'The ' + axis + ' switch stays on. Check the switch.';
}

async function slipCheckRun() {
  slipCheckUpdate();
  if ($('#slipCheckStart').prop('disabled')) return;
  var machine = jobCheckMachine();
  slipCheck.running = true;
  slipCheck.results = {};
  slipCheck.message = jobCheckIcon() + 'Measuring...';
  try {
    sendGcode('M5');
    if (parseInt(grblParams.$20) > 0 || parseInt(grblParams.$21) > 0) {
      slipCheckLimitsOff();
      await slipCheckWait(2500);
      if (parseInt(grblParams.$20) > 0 || parseInt(grblParams.$21) > 0) throw 'The controller did not take the setting for limits.';
    }
    var axes = ['Z', 'X', 'Y'];
    for (var i = 0; i < axes.length; i++) {
      slipCheck.message = jobCheckIcon() + 'Measuring ' + axes[i] + '...';
      slipCheck.results[axes[i].toLowerCase()] = await slipCheckAxis(axes[i], machine);
    }
    var off = Object.keys(slipCheck.results).some(function(axis) {
      return typeof slipCheck.results[axis] == 'string' || Math.abs(slipCheck.results[axis]) >= SLIP_OK;
    });
    slipCheck.message = off ? '<b>Home again to correct it.</b> Do not set a new zero by hand: the zero is measured from home, so it becomes right again by itself.' : 'The machine is where it thinks it is.';
  } catch (error) {
    cancelJog();
    slipCheck.message = jobCheckIcon('bad') + (typeof error == 'string' ? error : 'The check failed: ' + error.message);
  }
  slipCheck.running = false;
  setTimeout(slipCheckLimitsBack, 1000);
}
