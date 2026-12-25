// Gantry square check. The machine goes to the corners of a large rectangle, the user presses a small mark at each one and
// compares both diagonals, with a stick and a caliper or with a tape measure. Tells which end of the gantry is ahead, how far, and how to correct it.
// The spindle stays off, and nothing is changed in the controller. Calculations are in square-plan.js, moves are like
// those of the bed check.

var squareCheck = {
  phase: 'ready', // ready, moving
  points: [],
  marks: [], // height of the bit at each mark
  result: false,
  message: '',
  shown: false,
  timer: false,
  watch: false
};

var SQUARE_PRESS = 0.5; // how deep the tip is pressed in for a mark
var SQUARE_CLEAR = 10; // height above the bed between marks
var SQUARE_UNEVEN = 3; // the bed may differ this much in height

var squareCheckTemplate = `
<div class="row" id="squareCheckBody" style="max-height: calc(100vh - 200px); overflow-y: auto;">
  <div class="cell-md-6">
    <div id="squareCheckMarking">
    <b>1. Get ready</b>
    <div class="text-small">Clear the whole bed, also of clamps and screws. Home the machine. Put a pointed bit in the collet, such as an old V-bit. Put masking tape where the marks will come, so that they are easy to see.</div>
    Distance from the ends of the travel (<span class="squareCheckUnit"></span>): <input id="squareCheckInset" type="number" min="0" step="any">
    <div><label><input type="checkbox" id="squareCheckOff"> <b>The router or spindle is switched off or unplugged.</b></label></div>
    <div class="text-small">Leave the machine itself on: its motors have to hold their place.</div>
    <hr class="mt-1 mb-1">
    <b>2. Mark the four corners</b>
    <div class="text-small">Lower the bit in small steps until its tip just touches the tape. Then press "Make the mark": the tip goes <span id="squareCheckPress"></span> deeper, and up again.</div>
    <button class="button mini success squareCheckMove" id="squareCheckGoTo" onclick="squareCheckGoTo()"></button>
    <div>
      <button class="button mini squareCheckZ" onclick="squareCheckJog(-1)">Z down</button><button class="button mini squareCheckMove" onclick="squareCheckJog(1)">Z up</button>
      <select id="squareCheckStep" class="input-small" style="display: inline-block; width: 100px;"><option value="0.1">0.1 mm</option><option value="0.5">0.5 mm</option><option value="1">1 mm</option><option value="5" selected>5 mm</option></select>
      <button class="button mini primary" id="squareCheckMark" onclick="squareCheckMark()">Make the mark</button>
    </div>
    <hr class="mt-1 mb-1">
    </div>
    <b>3. Compare both diagonals</b>
    <select id="squareCheckMethod" class="input-small">
      <option value="caliper">With a stick and a caliper (most exact)</option>
      <option value="tape">With a tape measure</option>
    </select>
    <div class="squareCheckCaliper">
      <div class="text-small">Take a straight stick that is a bit longer than the diagonal<span id="squareCheckLength"></span>. Put a thin nail through it near one end, close to the edge, so that the tip just sticks out.
        Put the tip in mark 1, and draw a fine line on the edge of the stick at mark 3. Then put the tip in mark 2, and draw a line on the same edge at mark 4. Measure between the two lines with the caliper.</div>
      <div>Between the two lines (<span class="squareCheckUnit"></span>): <input id="squareCheckGap" type="text" style="width: 110px;"></div>
      <div>Further from the nail: <select id="squareCheckLonger" class="input-small"><option value="">Choose...</option><option value="right">the line for 1 to 3</option><option value="left">the line for 2 to 4</option></select></div>
    </div>
    <div class="squareCheckTape">
    <div class="text-small">From the middle of one mark to the middle of the other, as exactly as you can. The hook of a tape measure has play, so start at the <span id="squareCheckHook"></span> line and subtract that.</div>
    <div>Front left to back right (<span class="squareCheckUnit"></span>): <input id="squareCheckD1" type="text" style="width: 110px;"></div>
    <div>Front right to back left (<span class="squareCheckUnit"></span>): <input id="squareCheckD2" type="text" style="width: 110px;"></div>
    </div>
    <div>Distance between the left and right Y screws (<span class="squareCheckUnit"></span>): <input id="squareCheckSpan" type="number" min="0" step="any" style="width: 110px;"></div>
    <div id="squareCheckFix"></div>
  </div>
  <div class="cell-md-6">
    <div id="squareCheckMap"></div>
    <div id="squareCheckStatus" class="mt-1 mb-1"></div>
    <button class="button alert" onclick="squareCheckStop()">Stop</button>
    <button class="button success" id="squareCheckHome" onclick="sendGcode('$H')">Home</button>
    <button class="button" id="squareCheckAgain" onclick="squareCheckReset()">Start over</button>
    <div id="squareCheckLast" class="text-small"></div>
  </div>
</div>`;

function openSquareCheck() {
  if ($('#squareCheckBody').length || probeRunner.running) return;
  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-vector-square'></i> Is the gantry square?",
    content: squareCheckTemplate,
    clsDialog: 'dark',
    width: 980,
    overlayClickClose: false,
    closeButton: false,
    actions: [{
      caption: "Close",
      cls: "js-dialog-close squareCheckClose",
      onclick: function() {}
    }]
  });
  $('#squareCheckBody').closest('.dialog').css('top', '10px'); // keep the stop button in view
  var saved = squareCheckSaved('Settings');
  $('.squareCheckUnit').html(unit == 'in' ? 'in' : 'mm');
  $('#squareCheckHook').html(unit == 'in' ? '10 in' : '100 mm');
  $('#squareCheckPress').html(squareCheckFine(SQUARE_PRESS));
  $('#squareCheckInset').val(squareCheckShown(saved.inset >= 0 ? saved.inset : 60)).on('input change', squareCheckReset);
  $('#squareCheckSpan').val(squareCheckShown(saved.span || 1500));
  $('#squareCheckMethod').val(saved.method || 'caliper');
  $('#squareCheckD1, #squareCheckD2, #squareCheckGap, #squareCheckLonger, #squareCheckMethod, #squareCheckSpan').on('input change', squareCheckMeasured);
  squareCheck.phase = 'ready';
  squareCheckReset();
  clearInterval(squareCheck.timer);
  squareCheck.timer = setInterval(function() {
    if ($('#squareCheckBody').length) squareCheckUpdate();
    else clearInterval(squareCheck.timer);
  }, 200);
}

function squareCheckSaved(name) {
  try {
    return JSON.parse(localStorage.getItem('squareCheck' + name)) || {};
  } catch (e) {
    return {};
  }
}

// The fields are in the unit of the app, everything else is in mm
function squareCheckShown(mm) {
  return parseFloat(unit == 'in' ? (mm / 25.4).toFixed(3) : mm.toFixed(2));
}

function squareCheckNumber(id) {
  return SquarePlan.parseLength($('#' + id).val()) * (unit == 'in' ? 25.4 : 1);
}

function squareCheckFine(mm) {
  return unit == 'in' ? (mm / 25.4).toFixed(3) + ' in' : mm.toFixed(1) + ' mm';
}

function squareCheckReset() {
  if (squareCheck.phase == 'moving') return;
  squareCheck.points = [];
  squareCheck.marks = [];
  squareCheck.result = false;
  squareCheck.message = '';
  $('#squareCheckD1, #squareCheckD2, #squareCheckGap, #squareCheckLonger').val('');
  squareCheckUpdate();
}

function squareCheckPulloff() {
  return parseFloat(grblParams.$27) || 1;
}

// What stops us from marking now? False if nothing does
function squareCheckProblem(machine) {
  if (!machine.connected) return 'Connect the machine first.';
  if (!machine.homed) return 'Home the machine first.';
  if (!machine.envelope) return 'The machine travel ($130, $131, $132) is not known.';
  if (parseInt(grblParams.$1) != 255) return 'The motors let go when the machine stands still. Set "Step idle delay" ($1) to 255 in the Grbl settings, so that they hold.';
  if (!squareCheck.points.length) return 'Enter the distance from the ends of the travel. There has to be room for a rectangle of at least ' + jobCheckLength(200) + ' in between.';
  if (!$('#squareCheckOff').prop('checked')) return 'Switch the router or spindle off (not the machine), and tick the box.';
  return false;
}

// Is the bit above the corner that is next, and low enough to touch the bed? Returns what to do about it, or false
function squareCheckPlace(machine) {
  var number = squareCheck.marks.length;
  var point = squareCheck.points[number];
  var now = probePosition(machine);
  if (Math.max(Math.abs(now.x - point.x), Math.abs(now.y - point.y)) > 0.05) return 'away';
  if (now.z - SQUARE_PRESS < machine.envelope.min.z) return 'low';
  if (!number) return probeTop(machine) - now.z < 5 ? 'high' : false;
  return Math.abs(now.z - squareCheck.marks[0]) > SQUARE_UNEVEN ? 'high' : false;
}

function squareCheckUpdate() {
  if (!$('#squareCheckBody').length) return;
  var machine = jobCheckMachine();
  var busy = squareCheck.phase == 'moving';
  if (squareCheck.marks.length && squareCheck.marks.length < 4 && !busy && !machine.homed) {
    squareCheck.marks = [];
    squareCheck.message = jobCheckIcon('bad') + 'The position was lost, so the marks do not belong together any more. Start again with new tape.';
  }
  if (!squareCheck.marks.length && !busy) {
    squareCheck.points = machine.envelope ? SquarePlan.corners(machine.envelope, squareCheckNumber('squareCheckInset'), squareCheckPulloff()) : [];
  }
  var number = squareCheck.marks.length;
  var marked = number == 4;
  var point = squareCheck.points[number];
  var problem = marked ? false : squareCheckProblem(machine);
  var place = !marked && !problem ? squareCheckPlace(machine) : 'away';

  $('#squareCheckGoTo').toggle(!marked).html('Go above corner ' + (number + 1) + (point ? ': ' + point.name : ''));
  $('.squareCheckMove').prop('disabled', busy || !!problem || !machine.idle || marked);
  $('.squareCheckZ').prop('disabled', busy || !!problem || !machine.idle || place == 'away' || place == 'low');
  $('#squareCheckMark').prop('disabled', busy || !!problem || !machine.idle || !!place);
  $('#squareCheckD1, #squareCheckD2, #squareCheckGap, #squareCheckLonger').prop('disabled', !marked || busy);
  var caliper = $('#squareCheckMethod').val() == 'caliper';
  $('.squareCheckCaliper').toggle(caliper);
  $('.squareCheckTape').toggle(!caliper);
  $('#squareCheckLength').html(squareCheck.points.length ? ' (' + squareCheckFine(SquarePlan.diagonal(squareCheck.points)) + ')' : '');
  $('#squareCheckInset').prop('disabled', busy || number > 0);
  $('#squareCheckHome').toggle(machine.connected && (!machine.homed || !!squareCheck.result)).prop('disabled', busy || (!machine.idle && laststatus.comms.connectionStatus != 5));
  $('#squareCheckAgain').toggle(number > 0).prop('disabled', busy);
  $('.squareCheckClose').prop('disabled', busy);

  var status = squareCheck.message ? squareCheck.message + '<br>' : '';
  if (busy) status = jobCheckIcon() + 'Moving. Keep your hands away.';
  else if (squareCheck.result) status = squareCheckResultText(squareCheck.result);
  else if (marked) status += '<b>All four corners are marked.</b> Compare both diagonals like it says on the left, and enter what you measured.' + (caliper ? '' : ' They should be about ' + squareCheckFine(SquarePlan.diagonal(squareCheck.points)) + '.');
  else if (problem) status += jobCheckIcon('bad') + problem;
  else if (place == 'away') status += '<b>Corner ' + (number + 1) + ' of 4.</b> Use the button to go above the ' + point.name + ' corner.';
  else if (place == 'low') status += jobCheckIcon('bad') + 'Z cannot go lower. Let the bit stick out further, or put something flat of the same thickness under all four marks. Then start over.';
  else if (place == 'high' && number) status += '<b>Corner ' + (number + 1) + ' of 4.</b> Lower the bit until its tip just touches the tape. It should be at about the height of the first mark.';
  else status += '<b>Corner ' + (number + 1) + ' of 4.</b> Lower the bit until its tip just touches the tape. Use small steps for the last bit. Then make the mark.';
  // Only when it changes, so that nothing flickers
  if (squareCheck.shown !== status || !$('#squareCheckStatus').html()) $('#squareCheckStatus').html(status);
  squareCheck.shown = status;
  $('#squareCheckMarking').toggle(!squareCheck.result);
  $('#squareCheckFix').html(squareCheck.result && !busy ? squareCheckFixText(squareCheck.result) : '');
  var last = squareCheckSaved('Last');
  $('#squareCheckLast').html(last.text && !squareCheck.result ? 'Last time: ' + last.text : '');
  $('#squareCheckMap').html(squareCheckDraw(machine));
}

function squareCheckJog(direction) {
  probeJogStep('Z', direction, parseFloat($('#squareCheckStep').val()));
}

// Sends jogs, and waits until the machine stands still again. Jogs can be stopped at any moment without losing position
function squareCheckTravel(lines) {
  squareCheck.phase = 'moving';
  squareCheck.message = '';
  sendGcode(['M5'].concat(lines).join('\n'));
  squareCheckUpdate();
  var idle = 0;
  clearInterval(squareCheck.watch);
  squareCheck.watch = setInterval(function() {
    idle = !jobCheckMachine().homed || jobCheckMachine().idle ? idle + 1 : 0;
    if (idle < 4) return;
    clearInterval(squareCheck.watch);
    squareCheck.phase = 'ready';
    squareCheckUpdate();
  }, 200);
}

function squareCheckLine(position, axis) {
  return '$J=G53 G90 G21 ' + (axis == 'Z' ? 'Z' + position.toFixed(3) : 'X' + position.x.toFixed(3) + ' Y' + position.y.toFixed(3)) + ' F' + probeFeed(axis);
}

function squareCheckGoTo() {
  squareCheckUpdate();
  if (squareCheck.phase != 'ready' || $('#squareCheckGoTo').prop('disabled')) return;
  localStorage.setItem('squareCheckSettings', JSON.stringify(Object.assign(squareCheckSaved('Settings'), {
    inset: squareCheckNumber('squareCheckInset')
  })));
  var machine = jobCheckMachine();
  var point = squareCheck.points[squareCheck.marks.length];
  // All the way up, and then always to the corner from the front left
  var lines = [
    squareCheckLine(probeTop(machine), 'Z'),
    squareCheckLine(SquarePlan.approach(point), 'X'),
    squareCheckLine(point, 'X')
  ];
  // The height of the bed is known after the first mark
  if (squareCheck.marks.length) lines.push(squareCheckLine(Math.min(probeTop(machine), squareCheck.marks[0] + SQUARE_CLEAR), 'Z'));
  squareCheckTravel(lines);
}

function squareCheckMark() {
  squareCheckUpdate();
  if (squareCheck.phase != 'ready' || $('#squareCheckMark').prop('disabled')) return;
  var machine = jobCheckMachine();
  var z = probePosition(machine).z;
  squareCheck.marks.push(z);
  squareCheckTravel([
    '$J=G53 G90 G21 Z' + (z - SQUARE_PRESS).toFixed(3) + ' F100',
    squareCheckLine(squareCheck.marks.length == 4 ? probeTop(machine) : Math.min(probeTop(machine), z + SQUARE_CLEAR), 'Z')
  ]);
}

function squareCheckStop() {
  clearInterval(squareCheck.watch);
  squareCheck.phase = 'ready';
  probeStop();
}

// What was measured, as two diagonals. False if it is not filled in yet
function squareCheckDiagonals(method) {
  if (method == 'tape') return $('#squareCheckD1').val() && $('#squareCheckD2').val() ? {
    toBackRight: squareCheckNumber('squareCheckD1'),
    toBackLeft: squareCheckNumber('squareCheckD2')
  } : false;
  var gap = squareCheckNumber('squareCheckGap');
  var longer = $('#squareCheckLonger').val();
  return $('#squareCheckGap').val() && (longer || gap === 0) ? SquarePlan.fromGap(squareCheck.points, gap, longer) : false;
}

function squareCheckMeasured() {
  var span = squareCheckNumber('squareCheckSpan');
  var method = $('#squareCheckMethod').val();
  localStorage.setItem('squareCheckSettings', JSON.stringify(Object.assign(squareCheckSaved('Settings'), {
    method: method
  }, span > 0 ? {
    span: span
  } : {})));
  squareCheck.result = false;
  squareCheck.message = '';
  var diagonals = squareCheck.marks.length == 4 && squareCheckDiagonals(method);
  if (diagonals) {
    var result = SquarePlan.result(squareCheck.points, diagonals.toBackRight, diagonals.toBackLeft, span, method);
    if (result.error == 'far') squareCheck.message = jobCheckIcon('bad') + 'That does not fit with these marks. Check what you entered.';
    else if (result.error) squareCheck.message = jobCheckIcon('bad') + 'Enter a number.';
    else if (!(span > 0)) squareCheck.message = jobCheckIcon('bad') + 'Enter the distance between the Y screws.';
    else {
      squareCheck.result = result;
      localStorage.setItem('squareCheckLast', JSON.stringify({
        text: squareCheckSummary(result)
      }));
    }
  }
  squareCheckUpdate();
}

function squareCheckSummary(result) {
  if (result.move < 0.05) return 'both ends of the gantry are even.';
  return 'the ' + result.ahead + ' end of the gantry was ' + squareCheckFine(result.move) + ' too far to the back.';
}

function squareCheckResultText(result) {
  var foot = unit == 'in' ? 304.8 : 1000;
  var text = jobCheckIcon(result.good ? 'ok' : 'bad') + '<b>' + (result.good ? 'The gantry is square enough.' : 'The gantry is not square.') + '</b><br>';
  text += 'The diagonals differ by ' + squareCheckFine(Math.abs(result.difference)) + '. ';
  if (result.move >= 0.05) text += 'The <b>' + result.ahead + '</b> end of the gantry is <b>' + squareCheckFine(result.move) + '</b> too far to the back (' + Math.abs(result.degrees).toFixed(3) + '&deg;). A panel gets out of square by ' + squareCheckFine(Math.abs(result.slope) * foot) + ' for every ' + (unit == 'in' ? 'foot' : 'meter') + '.';
  text += '<br><span class="text-small">Measuring ' + squareCheckFine(result.reading) + ' wrong changes this by ' + squareCheckFine(result.uncertain) + '.</span><br>';
  if (Math.abs(result.size) > 0.002) text += jobCheckIcon() + 'Both diagonals are ' + Math.abs(result.size * 100).toFixed(1) + '% too ' + (result.size > 0 ? 'long' : 'short') + '. That has nothing to do with square: calibrate the steps per mm of X and Y in the same menu.<br>';
  return text;
}

function squareCheckFixText(result) {
  if (result.good) return '';
  var text = '<hr class="mt-1 mb-1"><b>4. Correct it</b><ol class="decimal text-small mt-1 mb-1">';
  var now = parseFloat(grblParams.$171);
  // Only there if the controller squares the gantry with two home switches. It takes up to 10 mm, and which motor is the
  // first one depends on the wiring
  if (Math.abs(now) + result.move <= 10) {
    text += '<li>Your controller squares the gantry itself when it homes. In the Grbl settings, change "Y-axis dual axis offset" ($171), now ' + now.toFixed(2) + ', to ' + (now + result.move).toFixed(2) + '.</li>' +
      '<li>Home, and do this check again with new tape. If it got twice as bad, use ' + (now - result.move).toFixed(2) + ' instead.</li>';
  } else {
    text += '<li>Measure from the ' + result.ahead + ' end of the gantry to the front of the frame, and write it down.</li>' +
      '<li>Leave the machine on, so that the motors hold. Loosen the coupling between the ' + result.ahead + ' Y motor and its screw, on the side of the screw.</li>' +
      '<li>Turn that screw by hand until this end is <b>' + squareCheckFine(result.move) + '</b> closer to the front. With the standard screw that is ' + result.turns.toFixed(2) + ' turn.</li>' +
      '<li>Tighten the coupling. If the gantry pulls itself back or the screw turns heavily, the frame itself is crooked: loosen the bolts of the gantry, square it, and tighten them again.</li>' +
      '<li>Home, and do this check again with new tape.</li>';
  }
  return text + '</ol><span class="text-small">Set the zero of your job again afterwards.</span>';
}

function squareCheckText(x, y, size, text, color) {
  return '<text x="' + x + '" y="' + y + '" font-size="' + size + '" fill="' + (color || '#ddd') + '" text-anchor="middle" dominant-baseline="central">' + text + '</text>';
}

// The bed from above, with the front at the bottom. A crooked gantry is drawn much more crooked than it is
function squareCheckDraw(machine) {
  var svg = '<svg id="squareCheckSvg" viewBox="0 0 400 270" style="width: 100%; background: #2b2b2b;">';
  svg += '<rect x="70" y="15" width="260" height="230" fill="#3d3d3d" stroke="#999"/>' + squareCheckText(200, 257, 13, 'front');
  var result = squareCheck.result;
  var lean = result && !result.good ? (result.slope > 0 ? 14 : -14) : 0;
  var at = [
    [100, 215 + lean / 2],
    [300, 215 - lean / 2],
    [300, 45 - lean / 2],
    [100, 45 + lean / 2]
  ];
  var number = squareCheck.marks.length;
  if (number == 4) {
    [[0, 2, '#4fc3f7'], [1, 3, '#ffb74d']].forEach(function(d) {
      svg += '<line x1="' + at[d[0]][0] + '" y1="' + at[d[0]][1] + '" x2="' + at[d[1]][0] + '" y2="' + at[d[1]][1] + '" stroke="' + d[2] + '" stroke-width="2" stroke-dasharray="6 4"/>';
    });
  }
  if (lean) {
    svg += '<line x1="60" y1="' + (130 + lean) + '" x2="340" y2="' + (130 - lean) + '" stroke="#e57373" stroke-width="7" opacity="0.8"/>';
    svg += squareCheckText(result.ahead == 'right' ? 366 : 34, 130 - Math.abs(lean), 12, squareCheckFine(result.move), '#e57373');
  }
  at.forEach(function(p, i) {
    var color = i < number ? '#81c784' : i == number ? '#ffd54f' : '#888';
    svg += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="11" fill="' + color + '"/>' + squareCheckText(p[0], p[1], 13, i + 1, '#111');
  });
  if (machine.homed && machine.envelope && !result) {
    var now = probePosition(machine);
    // The marks are drawn at a fixed place, so the bit is drawn relative to them
    var c = squareCheck.points;
    if (c.length) {
      var x = 100 + 200 * (now.x - c[0].x) / (c[1].x - c[0].x);
      var y = 215 - 170 * (now.y - c[0].y) / (c[3].y - c[0].y);
      svg += '<circle cx="' + x + '" cy="' + y + '" r="16" fill="none" stroke="#fff" stroke-width="2"/>';
    }
  }
  return svg + '</svg>';
}
