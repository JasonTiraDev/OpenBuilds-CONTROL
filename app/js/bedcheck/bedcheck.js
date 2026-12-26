// Bed level and spindle tram check with the probe plate. Goes to one place after the other, asks for the plate (or for
// a turn of the arm), probes, and tells how far off the bed or the spindle is. It never changes the zero.
// Calculations are in bed-plan.js, and what it shares with Probe Prep is in probe-runner.js

var bedCheck = {
  mode: 'level', // level, tram
  phase: 'ready', // ready, probing, moving, done
  grid: [], // level: all places, also the skipped ones
  skipped: [], // indexes in the grid
  points: [],
  heights: [],
  missed: false,
  touched: false, // contact seen, and gone again
  contactOn: false,
  message: '',
  result: false,
  timer: false,
  watch: false
};

const BED_SIDES = ['left', 'right', 'front', 'back'];

var bedCheckTemplate = `
<div class="row" id="bedCheckBody">
  <div class="cell-md-6">
    <b>1. Get ready</b>
    <div class="bedCheckLevel">
      <div class="text-small">Clear the bed. Put a straight bit in the collet, and use the same bit for all points.</div>
      Points: <select id="bedCheckCount" class="input-small">
        <option value="2">4 corners</option>
        <option value="3" selected>9 points (3 x 3)</option>
        <option value="4">16 points (4 x 4)</option>
      </select>
      Distance from the ends of the travel (<span class="bedCheckUnit"></span>):
      <div id="bedCheckInsets">
        ` + ['left', 'right', 'front', 'back'].map((side) => `<label>${side[0].toUpperCase() + side.slice(1)} <input id="bedCheckInset-${side}" type="number" min="0" step="any"></label>
        <button class="button mini bedCheckMove" onclick="bedCheckHere('${side}')">Use this place</button>`).join('\n        ') + `
      </div>
      <div class="text-small">Is your board smaller than the travel? Move to its edge with the buttons below, where the whole plate still lies flat, and press <b>Use this place</b> for that side. To skip a point, click it on the map.</div>
    </div>
    <div class="bedCheckTram">
      <div class="text-small">Clear the bed. Clamp an arm in the collet: a stiff bar with a smooth pin for the collet at one end, and a long screw pointing down at the other end. The tip must hang at least 30 mm below the bar. Put the probe clip on the screw.</div>
      From the middle of the pin to the tip of the screw (<span class="bedCheckUnit"></span>): <input id="bedCheckArm" type="number" min="0" step="any">
      <div><label><input type="checkbox" id="bedCheckBack"> The arm also clears the machine when it points to the back (more exact)</label></div>
      <div><label><input type="checkbox" id="bedCheckUnplugged"> <b>Only the router or spindle is unplugged.</b> An arm that starts to spin is dangerous.</label></div>
      <div class="text-small">Leave the machine itself on: its motors have to hold their place while you turn the arm.</div>
    </div>
    <hr class="mt-1 mb-1">
    <b>2. Place the plate</b>
    <div class="text-small">Lay the plate <b>upside down</b>, so that it is flat on the bed. Aim for the middle of the large lower area, not for the raised edge or the hole. <span id="bedCheckPlace"></span></div>
    <button class="button mini success bedCheckMove" id="bedCheckGoTo" onclick="bedCheckGoTo()"></button>
    <div>
      <button class="button mini bedCheckMove" onclick="bedCheckJog('X', -1)">X-</button><button class="button mini bedCheckMove" onclick="bedCheckJog('X', 1)">X+</button>
      <button class="button mini bedCheckMove" onclick="bedCheckJog('Y', -1)">Y-</button><button class="button mini bedCheckMove" onclick="bedCheckJog('Y', 1)">Y+</button>
      <button class="button mini bedCheckMove bedCheckDown" onclick="bedCheckJog('Z', -1)">Z down</button><button class="button mini bedCheckMove" onclick="bedCheckJog('Z', 1)">Z up</button>
      <select id="bedCheckStep" class="input-small" style="display: inline-block; width: 120px;"><option value="0.5">0.5 mm</option><option value="1">1 mm</option><option value="5" selected>5 mm</option><option value="25">25 mm</option><option value="100">100 mm</option></select>
    </div>
    <hr class="mt-1 mb-1">
    <b>3. Test the contact</b>
    <div id="bedCheckContact"></div>
  </div>
  <div class="cell-md-6">
    <div id="bedCheckMap"></div>
    <div id="bedCheckStatus" class="mt-1 mb-1"></div>
    <button class="button success" id="bedCheckStart" onclick="bedCheckStart()">Go</button>
    <button class="button alert guideStop" onclick="bedCheckStop()">Stop</button>
    <button class="button" id="bedCheckAgain" onclick="bedCheckReset()">Start over</button>
    <div id="bedCheckLast" class="text-small"></div>
  </div>
</div>`;

function openBedCheck(mode) {
  if (bedCheck.phase == 'probing' || bedCheck.phase == 'moving') return;
  bedCheck.mode = mode;
  Metro.dialog.create({
    title: mode == 'tram' ? "<i class='fas fa-fw fa-ruler-combined'></i> Is the spindle square? (tram)" : "<i class='fas fa-fw fa-ruler-horizontal'></i> Is the bed level?",
    content: bedCheckTemplate,
    clsDialog: 'dark guide',
    width: 1080,
    overlayClickClose: false,
    closeButton: false,
    actions: [{
      caption: "Close",
      cls: "js-dialog-close bedCheckClose",
      onclick: function() {}
    }]
  });
  guideReady('#bedCheckBody');
  $('.bedCheckLevel').toggle(mode == 'level');
  $('.bedCheckTram').toggle(mode == 'tram');
  var saved = bedCheckSaved('Settings');
  $('.bedCheckUnit').html(unit == 'in' ? 'in' : 'mm');
  BED_SIDES.forEach(function(side) {
    var inset = saved.inset && saved.inset[side] >= 0 ? saved.inset[side] : saved.inset >= 0 ? saved.inset : 60; // older versions had one for all
    $('#bedCheckInset-' + side).val(bedCheckShown(inset));
  });
  bedCheck.skipped = saved.count && Array.isArray(saved.skipped) ? saved.skipped : [];
  if (saved.count) $('#bedCheckCount').val(saved.count);
  $('#bedCheckArm').val(bedCheckShown(saved.arm || 100));
  $('#bedCheckBack').prop('checked', !!saved.back);
  bedCheck.touched = false;
  bedCheck.contactOn = false;
  $('#bedCheckCount').on('change', function() {
    if (!bedCheck.heights.length) bedCheck.skipped = []; // other places
  });
  $('#bedCheckInsets input, #bedCheckCount, #bedCheckArm, #bedCheckBack').on('input change', bedCheckReset);
  bedCheckReset();
  clearInterval(bedCheck.timer);
  bedCheck.timer = setInterval(function() {
    if ($('#bedCheckBody').length) bedCheckUpdate();
    else clearInterval(bedCheck.timer);
  }, 200);
}

function bedCheckSaved(name) {
  try {
    return JSON.parse(localStorage.getItem('bedCheck' + name)) || {};
  } catch (e) {
    return {};
  }
}

// The fields are in the unit of the app, everything else is in mm
function bedCheckShown(mm) {
  return parseFloat(unit == 'in' ? (mm / 25.4).toFixed(3) : mm.toFixed(2));
}

function bedCheckNumber(id) {
  return parseFloat($('#' + id).val()) * (unit == 'in' ? 25.4 : 1);
}

// This side ends where the spindle is now
function bedCheckHere(side) {
  var machine = jobCheckMachine();
  if (!machine.idle || !machine.homed || !machine.envelope || bedCheck.phase == 'probing' || bedCheck.phase == 'moving') return;
  var axis = side == 'left' || side == 'right' ? 'x' : 'y';
  var now = probePosition(machine)[axis];
  var distance = side == 'left' || side == 'front' ? now - machine.envelope.min[axis] : machine.envelope.max[axis] - now;
  $('#bedCheckInset-' + side).val(bedCheckShown(Math.max(distance, 0)));
  bedCheckReset();
}

// Skip a point that was not read yet, or put it back
function bedCheckSkip(index) {
  if (bedCheck.phase != 'ready') return;
  var done = bedCheck.heights.length;
  if (done && index <= bedCheck.points[done - 1].index) return;
  var at = bedCheck.skipped.indexOf(index);
  if (at < 0) bedCheck.skipped.push(index);
  else bedCheck.skipped.splice(at, 1);
  bedCheckUpdate();
}

function bedCheckReset() {
  if (bedCheck.phase == 'probing' || bedCheck.phase == 'moving') return;
  bedCheck.phase = 'ready';
  bedCheck.points = [];
  bedCheck.heights = [];
  bedCheck.missed = false;
  bedCheck.result = false;
  bedCheck.message = '';
  bedCheckUpdate();
}

function bedCheckOptions() {
  return {
    count: parseInt($('#bedCheckCount').val()),
    inset: BED_SIDES.reduce(function(inset, side) {
      inset[side] = bedCheckNumber('bedCheckInset-' + side);
      return inset;
    }, {}),
    skipped: bedCheck.skipped,
    arm: bedCheckNumber('bedCheckArm'),
    back: $('#bedCheckBack').prop('checked')
  };
}

// The distances must leave some room between the points
function bedCheckInsetsFit(options, machine) {
  var e = machine.envelope;
  var i = options.inset;
  return BED_SIDES.every(function(side) { return i[side] >= 0; }) &&
    e.max.x - e.min.x - i.left - i.right >= 100 && e.max.y - e.min.y - i.front - i.back >= 100;
}

// Level points are known from the start. Tram points follow from where the spindle is at the first reading
function bedCheckPoints(machine) {
  if (bedCheck.phase != 'ready') return bedCheck.points;
  var options = bedCheckOptions();
  if (bedCheck.mode == 'level') {
    if (!bedCheck.heights.length) {
      if (!machine.envelope || !bedCheckInsetsFit(options, machine)) return bedCheck.grid = [];
      BED_SIDES.forEach(function(side) {
        options.inset[side] = Math.max(options.inset[side], parseFloat(grblParams.$27) || 1);
      });
      bedCheck.grid = BedPlan.levelGrid(machine.envelope, options.inset, options.count);
    }
    return BedPlan.levelPoints(bedCheck.grid, bedCheck.skipped, bedCheck.points.slice(0, bedCheck.heights.length));
  }
  if (bedCheck.heights.length) return bedCheck.points;
  if (!machine.envelope) return [];
  return machine.connected && options.arm > 0 ? BedPlan.tramPoints(probePosition(machine), options.arm, options.back) : [];
}

// What stops us from probing now? False if nothing does
function bedCheckProblem(machine) {
  var options = bedCheckOptions();
  if (!machine.connected) return 'Connect the machine first.';
  if (!machine.homed) return 'Home the machine first.';
  if (!machine.envelope) return settingsCheckProblem();
  if (parseInt(grblParams.$1) != 255) return 'The motors let go when the machine stands still. Set "Step idle delay" ($1) to 255 in the Grbl settings, so that they hold.';
  if (bedCheck.mode == 'tram') {
    if (!$('#bedCheckUnplugged').prop('checked')) return 'Unplug the router or spindle (not the machine), and tick the box.';
    if (!(options.arm >= 30 && options.arm <= 300)) return 'Enter the length of the arm, from ' + jobCheckLength(30) + ' to ' + jobCheckLength(300) + '.';
  } else {
    if (!bedCheckInsetsFit(options, machine)) return 'Enter the distances from the ends of the travel. At least ' + jobCheckLength(100) + ' must be left between the first and the last points.';
    if (!BedPlan.levelEnough(bedCheck.points)) return 'Keep at least 3 points that are not in one line, or the tilt cannot be seen.';
  }

  var now = probePosition(machine);
  var point = bedCheck.points[bedCheck.heights.length];
  if (!point) return false;
  var away = Math.max(Math.abs(now.x - point.x), Math.abs(now.y - point.y));
  if (away > (bedCheck.mode == 'tram' ? 0.1 : 5)) return bedCheck.mode == 'tram' ? 'The spindle has moved away from its place. Use the button to go back.' : 'Go above point ' + (bedCheck.heights.length + 1) + ' first.';
  var outside = GcodeAnalysis.checkTravel({
    min: {
      x: Math.min.apply(null, bedCheck.points.map(function(p) { return p.x; })),
      y: Math.min.apply(null, bedCheck.points.map(function(p) { return p.y; })),
      z: now.z - bedCheckReading(now, machine).reach
    },
    max: {
      x: Math.max.apply(null, bedCheck.points.map(function(p) { return p.x; })),
      y: Math.max.apply(null, bedCheck.points.map(function(p) { return p.y; })),
      z: now.z
    }
  }, {
    x: 0,
    y: 0,
    z: 0
  }, machine.envelope);
  if (outside.some(function(p) { return p.axis == 'z'; })) return 'Z cannot go low enough from here. ' + (bedCheck.mode == 'tram' ? 'Use a longer screw, or put something flat under the plate.' : 'Let the bit stick out further, or use a longer one.');
  if (outside.length) return 'Too close to the end of the machine. The spindle moves ' + jobCheckLength(2 * options.arm) + ' to the right and up to ' + jobCheckLength(options.arm) + ' to the front and back. Start closer to the middle.';
  return false;
}

function bedCheckReading(now, machine) {
  var done = bedCheck.heights.length;
  // After a miss the bit was moved by hand, so it starts like the first time
  return BedPlan.reading(now.z, done && !bedCheck.missed ? bedCheck.heights[done - 1] : undefined, probeTop(machine));
}

function bedCheckTask() {
  var number = bedCheck.heights.length;
  var point = bedCheck.points[number];
  if (!point) return '';
  if (bedCheck.mode == 'level') {
    var where = point.again ? 'Point 1 again, to see how well the readings repeat.' : 'Point ' + (number + 1) + ' of ' + (bedCheck.points.length - 1) + '.';
    return '<b>' + where + '</b> ' + (number && !bedCheck.missed ? 'Slide the plate under the bit, and press Go.' : 'Lower the bit until it is 5 to 10 mm above the plate, and press Go.');
  }
  var side = {
    right: 'to the right',
    left: 'to the left',
    front: 'to the front',
    back: 'to the back'
  }[point.side];
  if (!number) return '<b>Point the arm to the right.</b> Move until the tip of the screw is 5 to 10 mm above the plate, and press Go.';
  return '<b>Turn the arm ' + side + (point.again ? ' again' : '') + '</b> by hand, until its tip is ' + (bedCheck.missed ? '5 to 10 mm ' : '') + 'above the same place of the plate. Do not move the plate. Then press Go.' + (point.again ? ' Turn it back the way it came, so that the wire unwinds.' : '');
}

function bedCheckUpdate() {
  if (!$('#bedCheckBody').length) return;
  var machine = jobCheckMachine();
  var busy = bedCheck.phase == 'probing' || bedCheck.phase == 'moving';
  bedCheck.points = bedCheckPoints(machine);
  var number = bedCheck.heights.length;
  var contact = probeContactTest(bedCheck, machine);
  $('#bedCheckContact').html(contact && !busy ?
    jobCheckIcon() + 'Contact. Now put the plate back in its place. If nothing touches it, the probe is wired wrong or stuck.' :
    bedCheck.touched ? jobCheckIcon('ok') + 'The contact works.' :
    bedCheck.phase == 'done' ? 'Done. Test it again before the next round.' :
    jobCheckIcon('bad') + (bedCheck.mode == 'tram' ? 'Lift the plate against the tip of the screw until this changes.' : 'Put the clip on the bit or collet, then lift the plate against the bit until this changes.'));

  $('#bedCheckPlace').html(bedCheck.mode == 'tram' ? 'It stays in one place this time, near the middle of the bed.' : 'Use the same place of the plate every time.');
  $('#bedCheckGoTo').toggle(bedCheck.phase != 'done' && (bedCheck.mode == 'level' || number > 0))
    .html(bedCheck.mode == 'level' ? 'Go above point ' + (bedCheck.points[number] && !bedCheck.points[number].again ? number + 1 : 1) : 'Back to its place');

  var problem = bedCheckProblem(machine);
  $('.bedCheckMove').prop('disabled', busy || !machine.idle || !machine.homed);
  if (contact) $('.bedCheckDown, #bedCheckGoTo').prop('disabled', true);
  $('#bedCheckStart').toggle(bedCheck.phase != 'done').prop('disabled', busy || !!problem || !bedCheck.touched || contact || !machine.idle);
  $('#bedCheckAgain').toggle(number > 0 || bedCheck.phase == 'done').prop('disabled', busy);
  $('.bedCheckClose').prop('disabled', busy);
  $('#bedCheckBody').find('input, #bedCheckCount').prop('disabled', busy);

  var status;
  if (bedCheck.phase == 'done') status = bedCheck.message;
  else if (bedCheck.phase == 'probing') status = jobCheckIcon() + 'Probing...';
  else if (bedCheck.phase == 'moving') status = jobCheckIcon() + 'Moving. Keep your hands away.';
  else {
    status = bedCheck.message ? bedCheck.message + '<br>' : '';
    if (problem) status += jobCheckIcon('bad') + problem;
    else if (!bedCheck.touched) status += jobCheckIcon('bad') + 'Test the contact first.';
    else status += bedCheckTask();
  }
  // Only when it changes, so that nothing flickers
  if (bedCheck.shown !== status || !$('#bedCheckStatus').html()) $('#bedCheckStatus').html(status);
  bedCheck.shown = status;
  $('#bedCheckLast').html(bedCheckLastText());
  var map = bedCheck.mode == 'level' ? bedCheckDrawLevel(machine) : bedCheckDrawTram();
  if (bedCheck.map !== map || !$('#bedCheckMap').html()) $('#bedCheckMap').html(map);
  bedCheck.map = map;
}

function bedCheckJog(axis, direction) {
  probeJogStep(axis, direction, parseFloat($('#bedCheckStep').val()));
}

// Jogs: they can be stopped at any moment without losing position
function bedCheckTravel(point, z) {
  sendGcode(['M5',
    '$J=G53 G90 G21 Z' + z.toFixed(3) + ' F' + probeFeed('Z'),
    '$J=G53 G90 G21 X' + point.x.toFixed(3) + ' Y' + point.y.toFixed(3) + ' F' + probeFeed('X')
  ].join('\n'));
}

function bedCheckGoTo() {
  var machine = jobCheckMachine();
  var number = bedCheck.heights.length;
  var point = bedCheck.points[number];
  if (!point || !machine.idle || !machine.homed || !machine.envelope) return;
  if (!number) probeGoAbove(point);
  else bedCheckTravel(point, Math.min(probeTop(machine), Math.max(probePosition(machine).z, bedCheck.heights[number - 1] + BedPlan.CLEAR)));
}

function bedCheckStop() {
  clearInterval(bedCheck.watch);
  if (bedCheck.phase == 'moving') bedCheck.phase = 'ready';
  probeStop();
}

function bedCheckStart() {
  bedCheckUpdate();
  if (bedCheck.phase != 'ready' || $('#bedCheckStart').prop('disabled')) return;
  var machine = jobCheckMachine();
  var options = bedCheckOptions();
  localStorage.setItem('bedCheckSettings', JSON.stringify(options));
  var plan = bedCheckReading(probePosition(machine), machine);
  bedCheck.phase = 'probing';
  bedCheck.message = '';
  bedCheckUpdate();
  probeRun(plan, function(contacts) {
    bedCheck.phase = 'ready';
    bedCheckGot(BedPlan.height(contacts), options);
  }, function(reason) {
    // The position is lost, so readings from before and after can't be compared
    bedCheck.phase = 'ready';
    bedCheckReset();
    bedCheck.touched = false;
    bedCheck.message = jobCheckIcon('bad') + reason + '<br>Then start over from the first place.';
    bedCheckUpdate();
  });
}

function bedCheckGot(found, options) {
  if (found.error) {
    bedCheck.missed = true;
    bedCheck.message = jobCheckIcon('bad') + found.error + ' Check the plate and the clip, and try this place again.';
    bedCheckUpdate();
    return;
  }
  bedCheck.missed = false;
  bedCheck.heights.push(found.z);
  if (bedCheck.heights.length == bedCheck.points.length) {
    bedCheckFinish(options);
    return;
  }
  // On to the next place. The plate may still be there, so the bit stays above its raised edge
  var machine = jobCheckMachine();
  var next = bedCheck.points[bedCheck.heights.length];
  bedCheck.phase = 'moving';
  bedCheckTravel(next, Math.min(probeTop(machine), found.z + BedPlan.CLEAR));
  var idle = 0;
  bedCheck.watch = setInterval(function() {
    idle = laststatus.comms.connectionStatus < 1 || laststatus.comms.connectionStatus == 5 || jobCheckMachine().idle ? idle + 1 : 0;
    if (idle < 4) return;
    clearInterval(bedCheck.watch);
    bedCheck.phase = 'ready';
    bedCheckUpdate();
  }, 200);
}

function bedCheckFinish(options) {
  bedCheck.phase = 'done';
  bedCheck.touched = false;
  bedCheck.contactOn = false;
  var tram = bedCheck.mode == 'tram';
  var result = tram ? BedPlan.tramResult(bedCheck.points, bedCheck.heights, options.arm) : BedPlan.levelResult(bedCheck.points, bedCheck.heights);
  bedCheck.result = result;
  bedCheck.last = bedCheckSaved(tram ? 'LastTram' : 'LastLevel');
  if (result.trusted) localStorage.setItem(tram ? 'bedCheckLastTram' : 'bedCheckLastLevel', JSON.stringify(tram ? {
    x: result.x,
    y: result.y
  } : {
    range: result.range
  }));
  bedCheck.message = result.trusted ? (tram ? bedCheckTramText(result) : bedCheckLevelText(result)) :
    jobCheckIcon('bad') + '<b>These readings do not repeat.</b> The first place reads ' + bedCheckFine(result.repeat) + ' different the second time, so the result means little. ' +
    (tram ? 'Check that the arm is tight and the plate did not move, and start over.' : 'Check for dust under the plate, a loose bit, or play in the machine, and start over.');
  bedCheckUpdate();
}

function bedCheckFine(mm) {
  return unit == 'in' ? (mm / 25.4).toFixed(4) + ' in' : mm.toFixed(2) + ' mm';
}

function bedCheckLevelText(result) {
  var text = jobCheckIcon(result.range <= 0.3 ? 'ok' : undefined) + '<b>From the highest to the lowest point: ' + bedCheckFine(result.range) + '.</b><br>';
  text += 'The ' + (result.right > 0 ? 'right' : 'left') + ' side is ' + bedCheckFine(Math.abs(result.right)) + ' higher, and the ' + (result.back > 0 ? 'back' : 'front') + ' is ' + bedCheckFine(Math.abs(result.back)) + ' higher. ';
  text += 'Without that tilt, ' + bedCheckFine(result.uneven) + ' of dips and bumps is left.<br>';
  if (result.range <= 0.3) text += 'Good enough for most cutting. ';
  else if (Math.max(Math.abs(result.right), Math.abs(result.back)) > 2 * result.uneven) text += 'It is mostly tilt: put shims under the low side of the bed, or surface the spoilboard. ';
  else text += 'Shims under one side will not fix this. ';
  if (result.range > 0.3) text += 'To surface it flat, take off at least ' + bedCheckFine(result.range) + ' at the highest point. Check that the spindle is square first.';
  return text + '<br>Repeats within ' + bedCheckFine(result.repeat) + '. Take the clip off before you start the spindle.';
}

function bedCheckTramText(result) {
  var ridge = Math.max(BedPlan.ridge(result.x, 25.4), BedPlan.ridge(result.y, 25.4));
  var good = Math.max(Math.abs(result.x), Math.abs(result.y)) <= 0.001;
  var text = jobCheckIcon(good ? 'ok' : 'bad') + '<b>' + (good ? 'The spindle is square enough.' : 'The spindle leans.') + '</b><br>';
  text += 'The top leans ' + Math.abs(result.degreesX).toFixed(3) + '&deg; to the ' + (result.x > 0 ? 'left' : 'right') + ' and ' + Math.abs(result.degreesY).toFixed(3) + '&deg; to the ' + (result.y > 0 ? 'front' : 'back') + '. A ' + (unit == 'in' ? '1 in' : '25 mm') + ' surfacing bit leaves steps of up to ' + bedCheckFine(ridge) + '.<br>';
  if (!good) {
    var fixes = [];
    var per = unit == 'in' ? 101.6 : 100;
    if (Math.abs(result.x) > 0.001) fixes.push('turn the spindle mount so that its top goes ' + bedCheckFine(Math.abs(result.x) * per) + ' to the ' + (result.x > 0 ? 'right' : 'left'));
    if (Math.abs(result.y) > 0.001) fixes.push('put ' + bedCheckFine(Math.abs(result.y) * per) + ' of shim behind the ' + (result.y > 0 ? 'bottom' : 'top') + ' of the mount');
    text += 'For every ' + (unit == 'in' ? '4 in' : '100 mm') + ' between the top and bottom screws of the mount: ' + fixes.join(', and ') + '. Then check again.<br>';
  }
  return text + 'Repeats within ' + bedCheckFine(result.repeat) + '. <b>Take the arm and the clip off before you plug the spindle in.</b>';
}

function bedCheckLastText() {
  var tram = bedCheck.mode == 'tram';
  var last = bedCheck.phase == 'done' ? bedCheck.last : bedCheckSaved(tram ? 'LastTram' : 'LastLevel');
  if (!last) return '';
  if (tram && last.x !== undefined) return 'Last time: ' + Math.abs(Math.atan(last.x) * 180 / Math.PI).toFixed(3) + '&deg; to the ' + (last.x > 0 ? 'left' : 'right') + ', ' + Math.abs(Math.atan(last.y) * 180 / Math.PI).toFixed(3) + '&deg; to the ' + (last.y > 0 ? 'front' : 'back') + '.';
  if (!tram && last.range !== undefined) return 'Last time: ' + bedCheckFine(last.range) + ' from the highest to the lowest point.';
  return '';
}

function bedCheckText(x, y, size, text, color) {
  return '<text x="' + x + '" y="' + y + '" font-size="' + size + '" fill="' + (color || '#ddd') + '" text-anchor="middle" dominant-baseline="central">' + text + '</text>';
}

// The bed from above, with the front at the bottom
function bedCheckDrawLevel(machine) {
  var svg = '<svg id="bedCheckSvg" viewBox="0 0 400 300" style="width: 100%; background: #2b2b2b;">';
  svg += '<rect x="60" y="20" width="280" height="250" fill="#3d3d3d" stroke="#999"/>' + bedCheckText(200, 284, 13, 'front');
  if (!bedCheck.grid.length || !machine.envelope) return svg + '</svg>';
  var e = machine.envelope;
  var done = bedCheck.heights.length;
  var high = Math.max.apply(null, bedCheck.heights);
  var low = Math.min.apply(null, bedCheck.heights);
  var last = bedCheck.points.length - 1;
  bedCheck.grid.forEach(function(p) {
    var x = 60 + 280 * (p.x - e.min.x) / (e.max.x - e.min.x);
    var y = 270 - 250 * (p.y - e.min.y) / (e.max.y - e.min.y);
    var i = bedCheck.points.findIndex(function(point) { return point.index == p.index; });
    var click = bedCheck.phase == 'ready' && (!done || p.index > bedCheck.points[done - 1].index) ? ' style="cursor: pointer;" onpointerdown="bedCheckSkip(' + p.index + ')"' : '';
    if (i < 0) {
      svg += '<g' + click + '><circle cx="' + x + '" cy="' + y + '" r="13" fill="#3d3d3d" stroke="#777" stroke-dasharray="3 3"/>' + bedCheckText(x, y, 11, 'skip', '#aaa') + '</g>';
      return;
    }
    var active = bedCheck.phase != 'done' && i == done % last && done <= last;
    if (i < done) {
      // Lower is darker. Within 0.1 mm everything looks the same
      var depth = (high - bedCheck.heights[i]) / Math.max(high - low, 0.1);
      svg += '<rect x="' + (x - 27) + '" y="' + (y - 13) + '" width="54" height="26" rx="4" fill="hsl(205, 70%, ' + Math.round(80 - 50 * depth) + '%)" stroke="' + (active ? '#f0a30a' : 'none') + '" stroke-width="3"/>';
      svg += bedCheckText(x, y, 13, high - bedCheck.heights[i] < 0.005 ? 'highest' : (unit == 'in' ? ((bedCheck.heights[i] - high) / 25.4).toFixed(3) : (bedCheck.heights[i] - high).toFixed(2)), depth > 0.45 ? '#fff' : '#111');
    } else {
      svg += '<g' + click + '><circle cx="' + x + '" cy="' + y + '" r="13" fill="' + (active ? '#f0a30a' : '#3d3d3d') + '" stroke="' + (active ? '#f0a30a' : '#999') + '"/>' + bedCheckText(x, y, 13, i + 1, active ? '#111' : '#ddd') + '</g>';
    }
  });
  return svg + '</svg>';
}

// The plate and the arm from above, with the front at the bottom
function bedCheckDrawTram() {
  var turn = {
    right: [1, 0],
    back: [0, -1],
    left: [-1, 0],
    front: [0, 1]
  };
  var svg = '<svg id="bedCheckSvg" viewBox="0 0 400 300" style="width: 100%; background: #2b2b2b;">';
  svg += '<rect x="175" y="120" width="50" height="50" fill="#8a8f94" stroke="#ccc"/>' + bedCheckText(200, 284, 13, 'front');
  var number = Math.min(bedCheck.heights.length, bedCheck.points.length - 1);
  bedCheck.points.forEach(function(p, i) {
    if (p.again && number != i) return;
    var active = i == number && bedCheck.phase != 'done';
    var x = 200 - turn[p.side][0] * 100;
    var y = 145 - turn[p.side][1] * 100;
    var color = active ? '#f0a30a' : '#777';
    svg += '<line x1="' + x + '" y1="' + y + '" x2="200" y2="145" stroke="' + color + '" stroke-width="' + (active ? 9 : 3) + '" stroke-linecap="round"/>';
    svg += '<circle cx="' + x + '" cy="' + y + '" r="14" fill="#2b2b2b" stroke="' + color + '" stroke-width="3"/>' + bedCheckText(x, y, 13, i < bedCheck.heights.length ? '&#10003;' : (p.again ? 1 : i + 1));
  });
  svg += '<circle cx="200" cy="145" r="6" fill="#ce352c"/>';
  return svg + bedCheckText(330, 20, 12, 'circle = spindle', '#aaa') + bedCheckText(330, 36, 12, 'red = tip of the arm', '#aaa') + '</svg>';
}
