// Probe Prep: goes to the corner of the stock, asks for the probe plate, checks that it makes contact, probes, and
// sets the zero that the job expects. Calculations are in probe-plan.js, moves and probing in probe-runner.js

var probePrep = {
  timer: false,
  phase: 'ready', // ready, probing, setting, done
  touched: false, // contact seen, and gone again
  contactOn: false,
  message: ''
};

var probePrepTemplate = `
<div class="row" id="probePrepBody">
  <div class="cell-md-6">
    <b>1. What do you want to set?</b>
    <select id="probePrepMode" class="input-small">
      <option value="xyz">New stock: X0, Y0 and Z0</option>
      <option value="z">New bit, same stock: only Z0</option>
    </select>
    <div class="probePrepXY">
      X0 Y0 goes at this point of the stock: <span id="probePrepOriginNote" class="text-small"></span>
      <select id="probePrepOrigin" class="input-small">
        <option>front left</option><option>front center</option><option>front right</option>
        <option>left center</option><option>center</option><option>right center</option>
        <option>back left</option><option>back center</option><option>back right</option>
      </select>
      <div id="probePrepSize">Stock size X and Y (<span class="probePrepUnit"></span>):
        <input id="probePrepStockX" type="number" min="0" step="any"><input id="probePrepStockY" type="number" min="0" step="any">
      </div>
      Bit diameter (<span class="probePrepUnit"></span>):
      <input id="probePrepBit" type="number" min="0" step="any">
      <div class="text-small"><b>Straight bits only.</b> The side of a V-bit or tapered bit gives a wrong X and Y, and its tip can break. Probe with a straight bit, change to the V-bit, then come back for only Z0.</div>
    </div>
    <div>Z0 goes on: <span id="probePrepZNote" class="text-small"></span>
      <select id="probePrepZ" class="input-small">
        <option value="top">Top of the stock</option>
        <option value="bed">Spoilboard</option>
      </select>
      <div id="probePrepThick">Stock thickness (<span class="probePrepUnit"></span>): <input id="probePrepStockZ" type="number" min="0" step="any"></div>
    </div>
    <details class="text-small"><summary>Plate size</summary>
      Measure your plate once. Thickness (mm): <input id="probePrepPlateZ" type="number" step="any">
      Outside edge to stock corner (mm): <input id="probePrepPlateXY" type="number" step="any">
    </details>
  </div>
  <div class="cell-md-6">
    <b>2. Go to the stock</b>
    <div class="probePrepXY">
      <select id="probePrepCorner" class="input-small"></select>
      <button class="button mini success probePrepMove" id="probePrepGo" onclick="probePrepGo()">Go above this corner</button>
      <button class="button mini outline" id="probePrepForget" onclick="probePrepForget()">Forget it</button>
    </div>
    <div class="text-small" id="probePrepPlace"></div>
    <div id="probePrepJog">
      <button class="button mini probePrepMove" onclick="probePrepJog('X', -1)">X-</button><button class="button mini probePrepMove" onclick="probePrepJog('X', 1)">X+</button>
      <button class="button mini probePrepMove" onclick="probePrepJog('Y', -1)">Y-</button><button class="button mini probePrepMove" onclick="probePrepJog('Y', 1)">Y+</button>
      <button class="button mini probePrepMove probePrepDown" onclick="probePrepJog('Z', -1)">Z down</button><button class="button mini probePrepMove" onclick="probePrepJog('Z', 1)">Z up</button>
      <select id="probePrepStep" class="input-small" style="display: inline-block; width: 100px;"><option value="0.5">0.5 mm</option><option value="1">1 mm</option><option value="5" selected>5 mm</option><option value="25">25 mm</option><option value="100">100 mm</option></select>
    </div>
    <hr class="mt-1 mb-1">
    <b>3. Test the contact</b>
    <div id="probePrepContact"></div>
    <hr class="mt-1 mb-1">
    <b>4. Probe</b>
    <div id="probePrepStatus"></div>
    <button class="button success" id="probePrepStart" onclick="probePrepStart()">Probe</button>
    <button class="button alert" onclick="probeStop()">Stop</button>
    <button class="button primary" id="probePrepNext" onclick="probePrepCheckJob()">Plate and clip are off: check my job</button>
  </div>
</div>`;

function probePrepNumber(id) {
  var value = parseFloat($('#' + id).val());
  return unit == 'in' ? value * 25.4 : value;
}

function probePrepCorners() {
  try {
    return JSON.parse(localStorage.getItem('probePrepCorners')) || [];
  } catch (e) {
    return [];
  }
}

function probePrepShowCorners(selected) {
  var select = $('#probePrepCorner').empty();
  probePrepCorners().forEach(function(item) {
    select.append($('<option>').val(item.name).text(item.name));
  });
  select.append($('<option>').val('').text('Somewhere new (move there yourself)'));
  if (selected !== undefined) select.val(selected);
}

function probePrepForget() {
  var name = $('#probePrepCorner').val();
  localStorage.setItem('probePrepCorners', JSON.stringify(probePrepCorners().filter(function(item) {
    return item.name !== name;
  })));
  probePrepShowCorners();
}

function probePrepOptions() {
  return {
    xy: $('#probePrepMode').val() == 'xyz',
    bit: probePrepNumber('probePrepBit'),
    plate: {
      thickness: parseFloat($('#probePrepPlateZ').val()),
      edge: parseFloat($('#probePrepPlateXY').val())
    }
  };
}

function probePrepShift() {
  var xy = $('#probePrepMode').val() == 'xyz';
  return ProbePlan.zeroShift(xy ? $('#probePrepOrigin').val() : 'front left', $('#probePrepZ').val() == 'bed', {
    x: probePrepNumber('probePrepStockX'),
    y: probePrepNumber('probePrepStockY'),
    z: probePrepNumber('probePrepStockZ')
  });
}

// next: where to go when it is done, instead of Check my Job
function openProbePrep(next) {
  if (probePrep.phase == 'probing' || probePrep.phase == 'setting') return;
  probePrep.next = next || false;
  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-podcast fa-rotate-180'></i> Probe Prep",
    content: probePrepTemplate,
    clsDialog: 'dark',
    width: 980,
    overlayClickClose: false,
    closeButton: false,
    actions: [{
      caption: "Close",
      cls: "js-dialog-close probePrepClose",
      onclick: function() {}
    }]
  });
  $('#probePrepBody').closest('.dialog').css('top', '10px');
  if (next) $('#probePrepNext').html('Plate and clip are off: go on');
  $('.probePrepUnit').html(unit == 'in' ? 'in' : 'mm');
  probePrep.phase = 'ready';
  probePrep.message = '';
  probePrep.touched = false;
  probePrep.contactOn = false;

  var saved = {};
  try {
    saved = JSON.parse(localStorage.getItem('probePrepSettings')) || {};
  } catch (e) {}
  $('#probePrepPlateZ').val(saved.plateZ || xyzprobeplate.zoffset);
  $('#probePrepPlateXY').val(saved.plateXY || xyzprobeplate.xoffset);
  probePrepShowCorners(saved.corner);

  // Start with what the job that is loaded expects
  var job = jobCheckAnalyse();
  if (job.hasCuts) {
    var origin = GcodeAnalysis.describeOrigin(job.cut);
    if (origin == 'other') {
      $('#probePrepOriginNote').html('(could not tell from the job, check your CAM software)');
    } else {
      $('#probePrepOrigin').val(origin);
      $('#probePrepOriginNote').html('(this looks right for the job that is loaded)');
    }
    if (job.cut.min.z > -0.01) {
      $('#probePrepZ').val('bed');
      $('#probePrepZNote').html('(the job never cuts below Z0)');
    }
  }
  // Anything that is changed belongs to the next round, so the result of the last one goes away
  $('#probePrepBody').on('input change', 'input, select', function() {
    if (this.id == 'probePrepStep') return;
    probePrep.phase = 'ready';
    probePrep.message = '';
    if (this.id == 'probePrepMode' || this.id == 'probePrepCorner') probePrep.touched = false;
    probePrepUpdate();
  });
  probePrepUpdate();
  clearInterval(probePrep.timer);
  probePrep.timer = setInterval(probePrepTick, 200);
}

function probePrepTick() {
  if (!$('#probePrepBody').length) {
    clearInterval(probePrep.timer);
    return;
  }
  probePrepUpdate();
}

function probePrepUpdate() {
  var machine = jobCheckMachine();
  var options = probePrepOptions();
  var busy = probePrep.phase == 'probing' || probePrep.phase == 'setting';
  var shift = probePrepShift();
  var name = $('#probePrepCorner').val();

  $('.probePrepXY').toggle(options.xy);
  $('#probePrepSize').toggle($('#probePrepOrigin').val() != 'front left');
  $('#probePrepThick').toggle($('#probePrepZ').val() == 'bed');
  $('#probePrepGo, #probePrepForget').toggle(!!name);

  $('#probePrepPlace').html(options.xy ?
    'Put the plate on the <b>front left</b> corner of the stock. Move until the tip of the bit is right above the <b>hole</b> in the plate, 5 to 10 mm higher than the plate.' :
    'Put the plate <b>upside down</b> anywhere on the stock, so that it lies flat. Only on a corner it goes the right way up. Move until the bit is above solid metal (not the hole or the raised lip), 5 to 10 mm higher than the plate.');

  var contact = probeContactTest(probePrep, machine);
  $('#probePrepContact').html(contact ?
    jobCheckIcon() + 'Contact. Now put the plate back in its place. If nothing touches the bit, the probe is wired wrong or stuck.' :
    probePrep.touched ? jobCheckIcon('ok') + 'The contact works.' :
    probePrep.phase == 'done' ? 'Done. Test it again before you probe again.' :
    jobCheckIcon('bad') + 'Put the clip on the bit or collet, then lift the plate against the bit until this changes.');

  // Anything that stops us?
  var problem = false;
  if (!machine.connected) problem = 'Connect the machine first.';
  else if (!machine.homed) problem = 'Home the machine first, or a saved corner means nothing.';
  else if (!machine.envelope) problem = 'The machine travel ($130, $131, $132) is not known.';
  else problem = ProbePlan.checkInputs(options);
  if (!problem && !shift) problem = 'Enter the size of the stock.';
  if (!problem && GcodeAnalysis.checkTravel(ProbePlan.area(probePosition(machine), options.xy), {
      x: 0,
      y: 0,
      z: 0
    }, machine.envelope).length) {
    problem = 'Too close to the end of the machine to probe here. It needs 23 mm around the corner, and up to 21 mm below the bit.';
  }

  $('.probePrepMove').prop('disabled', busy || !machine.idle || !machine.homed);
  if (contact) $('.probePrepDown, #probePrepGo').prop('disabled', true);
  $('#probePrepStart').prop('disabled', busy || !!problem || !probePrep.touched || contact || !machine.idle);
  $('#probePrepNext').toggle(probePrep.phase == 'done');
  $('.probePrepClose').prop('disabled', busy);
  $('#probePrepBody').find('input, select').prop('disabled', busy);

  if (!busy && probePrep.phase != 'done' && problem) $('#probePrepStatus').html((probePrep.message ? probePrep.message + '<br>' : '') + jobCheckIcon('bad') + problem);
  else if (probePrep.message) $('#probePrepStatus').html(probePrep.message);
  else $('#probePrepStatus').html(probePrep.touched ? 'Ready. The spindle stays off. Keep a hand near the stop button.' : 'Test the contact first.');
}

function probePrepGo() {
  var name = $('#probePrepCorner').val();
  var corner = probePrepCorners().filter(function(item) {
    return item.name === name;
  })[0];
  if (corner) probeGoAbove(corner);
}

function probePrepJog(axis, direction) {
  probeJogStep(axis, direction, parseFloat($('#probePrepStep').val()));
}

function probePrepFail(reason) {
  probePrep.phase = 'ready';
  probePrep.touched = false;
  probePrep.contactOn = false;
  probePrep.message = jobCheckIcon('bad') + reason + '<br>The zero was not changed.';
}

function probePrepStart() {
  probePrepUpdate();
  if ($('#probePrepStart').prop('disabled')) return;
  var start = probePosition(jobCheckMachine());
  var options = probePrepOptions();
  var shift = probePrepShift();
  localStorage.setItem('probePrepSettings', JSON.stringify({
    plateZ: options.plate.thickness,
    plateXY: options.plate.edge,
    corner: $('#probePrepCorner').val()
  }));

  probePrep.phase = 'probing';
  probePrep.message = jobCheckIcon() + 'Probing...';
  probeRun(ProbePlan.sequence(start, options.xy), function(contacts) {
    probePrepFinish(contacts, start, options, shift);
  }, probePrepFail);
  probePrepUpdate();
}

function probePrepFinish(contacts, start, options, shift) {
  var found = ProbePlan.corner(contacts, start, options);
  if (found.error) {
    probePrepFail(found.error);
    return;
  }
  var zero = {};
  Object.keys(found).forEach(function(axis) {
    zero[axis] = found[axis] + shift[axis];
  });
  probePrep.phase = 'setting';
  probeSetZero(zero, function(ok) {
    if (!ok) {
      probePrepFail('');
      probePrep.message = jobCheckIcon('bad') + 'The controller did not take the new zero. Do not run a job before you probe again.';
      return;
    }
    probePrep.phase = 'done';
    // The plate and clip come off now, so the contact has to be tested again next time
    probePrep.touched = false;
    probePrep.contactOn = false;
    var message = jobCheckIcon('ok') + '<b>' + (options.xy ? 'X0, Y0 and Z0 are' : 'Z0 is') + ' set.</b> ';
    if (options.xy) message += probePrepRemember(found);
    probePrep.message = message + '<br>Take the plate <b>and the clip</b> off before you start the spindle.';
    probePrepUpdate();
  });
}

// Keeps the corner for next time, and tells how far it is from the last time
function probePrepRemember(found) {
  var corners = probePrepCorners();
  var name = $('#probePrepCorner').val();
  var known = corners.filter(function(item) {
    return item.name === name;
  })[0];
  var text;
  if (known) {
    text = 'The corner is ' + jobCheckLength(Math.abs(found.x - known.x)) + ' (X) and ' + jobCheckLength(Math.abs(found.y - known.y)) + ' (Y) from where it was last time.';
  } else {
    var number = 1;
    while (corners.some(function(item) {
        return item.name == 'Corner ' + number;
      })) number++;
    known = {
      name: 'Corner ' + number
    };
    corners.push(known);
    text = 'Saved as "' + known.name + '", so that you can go straight there next time.';
  }
  known.x = found.x;
  known.y = found.y;
  localStorage.setItem('probePrepCorners', JSON.stringify(corners));
  probePrepShowCorners(known.name);
  return text;
}

function probePrepCheckJob() {
  $('#probePrepBody').closest('.dialog').find('.probePrepClose').click();
  if (probePrep.next) probePrep.next();
  else openJobCheck();
}
