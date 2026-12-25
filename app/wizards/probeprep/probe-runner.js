// What guided tools that use the probe plate have in common: test the contact, move without leaving the travel of the
// machine, run a probe routine and collect its contacts. Needs jobCheckMachine() for the state of the machine.

var probeRunner = {
  running: false,
  contacts: [],
  watch: false,
  onFail: false
};

// Machine coordinates of the bit, in mm
function probePosition(machine) {
  return {
    x: machine.work.x + machine.offset.x,
    y: machine.work.y + machine.offset.y,
    z: machine.work.z + machine.offset.z
  };
}

// Contact has to be seen on, and then off again. That proves the clip, the wires and the plate.
// Call this a few times per second. test = {contactOn: false, touched: false}. Returns true while there is contact
function probeContactTest(test, machine) {
  var contact = !!laststatus && laststatus.machine.inputs.indexOf('P') != -1;
  if (!probeRunner.running) {
    // Only counts when the machine stands still: a bit that bumps into something on its way is not a test
    if (!machine.idle) test.contactOn = false;
    else if (contact) test.contactOn = true;
    else if (test.contactOn) test.touched = true;
  }
  return contact;
}

function probeFeed(axis) {
  return axis == 'Z' ? Math.min(800, parseFloat(grblParams.$112) || 500) : Math.min(2500, parseFloat(grblParams.$110) || 1000, parseFloat(grblParams.$111) || 1000);
}

// Highest position of Z that homing leaves free
function probeTop(machine) {
  return machine.envelope.max.z - (parseFloat(grblParams.$27) || 1);
}

// All the way up first, then to X and Y in machine coordinates. Without xy it only goes up.
// Jogs can be stopped at any moment without losing position
function probeGoAbove(xy) {
  var machine = jobCheckMachine();
  if (!machine.idle || !machine.homed || !machine.envelope) return;
  var lines = ['M5', '$J=G53 G90 G21 Z' + probeTop(machine).toFixed(3) + ' F' + probeFeed('Z')];
  if (xy) lines.push('$J=G53 G90 G21 X' + xy.x.toFixed(3) + ' Y' + xy.y.toFixed(3) + ' F' + probeFeed('X'));
  sendGcode(lines.join('\n'));
}

// One step with the buttons. Stays inside the travel, also when soft limits are off
function probeJogStep(axis, direction, step) {
  var machine = jobCheckMachine();
  if (!machine.idle || !machine.homed || !machine.envelope) return;
  if (axis == 'Z' && direction < 0) step = Math.min(step, 5); // the bit is above the plate, so only small steps down
  var name = axis.toLowerCase();
  var now = probePosition(machine)[name];
  var pulloff = parseFloat(grblParams.$27) || 1;
  var target = now + direction * step;
  target = Math.min(Math.max(target, machine.envelope.min[name] + pulloff), machine.envelope.max[name] - (axis == 'Z' ? pulloff : 0));
  if (Math.abs(target - now) < 0.01) return;
  sendGcode('$J=G53 G90 G21 ' + axis + target.toFixed(3) + ' F' + probeFeed(axis));
}

function probeRunnerContact(result) {
  var scale = parseInt(grblParams.$13) == 1 ? 25.4 : 1;
  probeRunner.contacts.push({
    x: parseFloat(result.x) * scale,
    y: parseFloat(result.y) * scale,
    z: parseFloat(result.z) * scale,
    ok: parseInt(result.state) > 0
  });
}

// plan = {gcode, probes: how many results the gcode gives}
// Calls onDone(contacts) once the machine stands still again, or onFail(reason)
function probeRun(plan, onDone, onFail) {
  probeRunner.running = true;
  probeRunner.contacts = [];
  probeRunner.onFail = onFail;
  socket.off('prbResult'); // Disable old listeners
  socket.on('prbResult', probeRunnerContact);
  socket.emit('runJob', {
    data: plan.gcode,
    isJob: false,
    completedMsg: false,
    fileName: ""
  });

  var idle = 0;
  clearInterval(probeRunner.watch);
  probeRunner.watch = setInterval(function() {
    var comms = laststatus.comms;
    if (comms.connectionStatus < 1) {
      probeRunFailed('The connection was lost.');
    } else if (comms.connectionStatus == 5 || comms.runStatus == 'Alarm') {
      probeRunFailed('The probe did not find the plate where it should be. Clear the alarm, home the machine, and check the plate and the clip.');
    } else {
      idle = comms.runStatus == 'Idle' && comms.connectionStatus == 2 ? idle + 1 : 0;
      if (idle < (probeRunner.contacts.length == plan.probes ? 4 : 20)) return;
      probeRunEnd();
      onDone(probeRunner.contacts);
    }
  }, 200);
}

function probeRunEnd() {
  clearInterval(probeRunner.watch);
  socket.off('prbResult', probeRunnerContact);
  probeRunner.running = false;
}

function probeRunFailed(reason) {
  probeRunEnd();
  // Routines use relative moves, and this one is cut short. Put that back as soon as the machine listens again
  var restore = setInterval(function() {
    if (!laststatus || laststatus.comms.connectionStatus < 1 || probeRunner.running) clearInterval(restore);
    else if (jobCheckMachine().idle) {
      clearInterval(restore);
      sendGcode('G90');
    }
  }, 250);
  probeRunner.onFail(reason);
}

// Stop button: works for the routine and for the moves before it
function probeStop() {
  if (probeRunner.running) {
    probeRunFailed('Stopped. Home the machine again before you go on.');
    socket.emit('stop', {
      stop: true,
      jog: false,
      abort: false
    });
  } else {
    cancelJog();
  }
}

// Sets work zero to the given machine position (only the axes that it has), and reads back what the controller made
// of it. Calls done(true) if that is right
function probeSetZero(zero, done) {
  sendGcode(ProbePlan.setZero(zero, {
    x: 0,
    y: 0,
    z: 0
  }, probePosition(jobCheckMachine())));
  setTimeout(function() {
    var offset = jobCheckMachine().offset;
    done(['x', 'y', 'z'].every(function(axis) {
      return zero[axis] === undefined || Math.abs(offset[axis] - zero[axis]) < 0.05;
    }));
  }, 1500);
}
