// Check holes (optional): drills a small hole near both front corners of the stock before a job. If the job stops later,
// the bit has to fit in them again. That shows lost steps, and also stock that moved. Used by Resume Job.
// Calculations are in hole-plan.js

var checkHole = {
  timer: false,
  watch: false,
  drilling: false,
  places: false,
  message: '',
  next: false,
  // Checking
  data: false,
  index: 0,
  found: [],
  result: false
};

var checkHoleSteps = '<select class="input-small checkHoleStep" style="display: inline-block; width: 120px;"><option value="0.1">0.1 mm</option><option value="0.5" selected>0.5 mm</option><option value="1">1 mm</option><option value="5">5 mm</option></select>';

// The holes that belong to the file that is open and to the zero that is set now, or false
function checkHoleSaved(print) {
  var saved = false;
  try {
    saved = JSON.parse(localStorage.getItem('checkHoles'));
  } catch (e) {}
  var offset = jobCheckMachine().offset;
  if (!saved || !offset || saved.print != print) return false;
  if (Math.abs(saved.offset.x - offset.x) > 0.01 || Math.abs(saved.offset.y - offset.y) > 0.01) return false;
  return saved;
}

function checkHoleForget() {
  localStorage.removeItem('checkHoles');
}

function checkHoleDialog(title, content) {
  Metro.dialog.create({
    title: title,
    content: content,
    clsDialog: 'dark guide',
    width: 900,
    overlayClickClose: false,
    closeButton: false,
    actions: [{
      caption: "Close",
      cls: "js-dialog-close checkHoleClose",
      onclick: function() {
        if (checkHole.next) checkHole.next();
      }
    }]
  });
  guideReady('#checkHoleBody');
  $('.checkHoleUnit').html(jobCheckInches() ? 'in' : 'mm');
  clearInterval(checkHole.timer);
}

function checkHoleMm(id) {
  return parseFloat($('#' + id).val()) * (jobCheckInches() ? 25.4 : 1);
}

// ---- Drill ----

// next: where to go when it closes
function openCheckHoles(next) {
  var job = jobCheckAnalyse();
  if (!job.hasCuts) {
    Metro.toast.create('Open the job first, so that the holes stay out of its way.', null, 6000);
    return;
  }
  if (job.changesZero || job.relativeStart || job.wcs.length > 1 || (job.wcs.length && job.wcs[0] != jobCheckMachine().wcs)) {
    Metro.toast.create('This job sets or picks its own zero point, so check holes cannot be used with it.', null, 6000);
    return;
  }
  if (jobTrack.record || probeRunner.running || $('#checkHoleBody').length) return;
  checkHole.next = next || false;
  checkHole.places = false;
  checkHole.message = '';
  checkHoleDialog("<i class='fas fa-fw fa-dot-circle'></i> Check holes (optional)", `
<div class="row" id="checkHoleBody">
  <div class="cell-md-6">
    A small hole near both front corners of the stock. If the job stops later, you see at once if the bit still fits in them.
    <hr class="mt-1 mb-1">
    <b>1. The stock</b><br>
    X0 Y0 is at this point of the stock:
    <select id="checkHoleOrigin" class="input-small">
      <option>front left</option><option>front center</option><option>front right</option>
      <option>left center</option><option>center</option><option>right center</option>
      <option>back left</option><option>back center</option><option>back right</option>
    </select>
    Size X, Y and thickness (<span class="checkHoleUnit"></span>):
    <input id="checkHoleX" type="number" min="0" step="any"><input id="checkHoleY" type="number" min="0" step="any"><input id="checkHoleZ" type="number" min="0" step="any">
    <b>2. The bit that is in now</b><br>
    Diameter (<span class="checkHoleUnit"></span>). It has to be able to cut straight down:
    <input id="checkHoleBit" type="number" min="0" step="any">
    Depth of the holes (<span class="checkHoleUnit"></span>):
    <input id="checkHoleDepth" type="number" min="0" step="any">
  </div>
  <div class="cell-md-6">
    <b>3. Look where they go</b>
    <div id="checkHoleMap"></div>
    <div id="checkHolePlaces"></div>
    <button class="button mini" onclick="checkHoleGo('left')">Go above the left one</button>
    <button class="button mini" onclick="checkHoleGo('right')">Go above the right one</button>
    <hr class="mt-1 mb-1">
    <label><input type="checkbox" id="checkHoleClear"> There is no screw or clamp in these places, the plate and clip are off, and the <b>spindle can start</b></label><br>
    <button class="button success" id="checkHoleDrill" onclick="checkHoleDrill()">Drill both holes</button>
    <button class="button alert guideStop" onclick="checkHoleStop()">Stop</button>
    <div id="checkHoleStatus"></div>
  </div>
</div>`);
  var origin = GcodeAnalysis.describeOrigin(job.cut);
  if (origin != 'other') $('#checkHoleOrigin').val(origin);
  var saved = {};
  try {
    saved = JSON.parse(localStorage.getItem('checkHoleSettings')) || {};
  } catch (e) {}
  var bit = jobGuardParts(jobCheckSource())[0].bit;
  $('#checkHoleBit').val(bit.diameter ? jobGuardField(bit.diameter) : '');
  $('#checkHoleDepth').val(jobGuardField(saved.depth || 4));
  if (jobGuardStock()) $('#checkHoleZ').val(jobGuardField(jobGuardStock()));
  $('#checkHoleBody').on('change', 'input:not([type=checkbox]), select', checkHolePlan);
  checkHolePlan();
  checkHole.timer = setInterval(function() {
    if ($('#checkHoleBody').length) checkHoleUpdate();
    else clearInterval(checkHole.timer);
  }, 300);
}

function checkHolePlan() {
  $('#checkHoleClear').prop('checked', false);
  checkHole.places = false;
  checkHole.message = '';
  var size = {
    x: checkHoleMm('checkHoleX'),
    y: checkHoleMm('checkHoleY'),
    z: checkHoleMm('checkHoleZ')
  };
  var bit = checkHoleMm('checkHoleBit'),
    depth = checkHoleMm('checkHoleDepth');
  var job = jobCheckAnalyse();
  if (!(size.x > 0 && size.y > 0 && size.z > 0)) checkHole.problem = 'Enter the size of the stock.';
  else if (!(bit > 0 && bit <= 13)) checkHole.problem = 'Enter the diameter of the bit, up to 13 mm.';
  else if (!(depth >= 1 && depth <= 10)) checkHole.problem = 'The holes can be 1 to 10 mm deep.';
  else if (depth > size.z - 2) checkHole.problem = 'Leave at least 2 mm of the stock under the holes.';
  else if (size.x < 120) checkHole.problem = 'This stock is too narrow for two holes.';
  else {
    var stock = HolePlan.stockRect(ProbePlan.zeroShift($('#checkHoleOrigin').val(), false, size), size);
    // The job has to lie on the stock, or the size or the origin is wrong
    if (job.cut.min.x < stock.x0 - 15 || job.cut.max.x > stock.x1 + 15 || job.cut.min.y < stock.y0 - 15 || job.cut.max.y > stock.y1 + 15) {
      checkHole.problem = 'The job does not fit on stock of this size with X0 Y0 there. Check both.';
    } else {
      checkHole.problem = false;
      var settings = jobGuardSettings();
      var widest = Math.max.apply(null, jobGuardParts(jobCheckSource()).map(function(part) {
        return part.bit.diameter || 6.35
      }).concat(bit));
      var machine = jobCheckMachine();
      checkHole.options = {
        stock: stock,
        inset: Math.max(12, bit * 1.5),
        keepOut: bit / 2 + widest / 2 + 2,
        zones: !machine.homed ? [] : jobGuardWorkZones(machine).map(function(zone) {
          var margin = bit / 2 + settings.clearance;
          return {
            x0: zone.x - zone.width / 2 - margin,
            x1: zone.x + zone.width / 2 + margin,
            y0: zone.y - zone.height / 2 - margin,
            y1: zone.y + zone.height / 2 + margin
          };
        })
      };
      checkHole.surface = job.cut.min.z > -0.01 ? size.z : 0; // Z0 on the spoilboard, or on top of the stock
      checkHole.bit = bit;
      checkHole.depth = depth;
      checkHole.places = HolePlan.findPlaces(jobCheckSource(), checkHole.options);
      if (!checkHole.places.left || !checkHole.places.right) {
        checkHole.places = false;
        checkHole.problem = 'There is no free place for two holes in this stock.';
      }
    }
  }
  checkHoleUpdate();
}

function checkHoleUpdate() {
  var machine = jobCheckMachine();
  var places = checkHole.places;
  var problem = checkHole.problem;
  if (!problem) {
    if (!machine.connected) problem = 'Connect the machine first.';
    else if (!machine.homed) problem = 'Home the machine first.';
    else if (!machine.envelope) problem = settingsCheckProblem();
    else if (GcodeAnalysis.checkTravel({
        min: {
          x: places.left.x,
          y: Math.min(places.left.y, places.right.y),
          z: checkHole.surface - checkHole.depth
        },
        max: {
          x: places.right.x,
          y: Math.max(places.left.y, places.right.y),
          z: checkHole.surface + 5
        }
      }, machine.offset, machine.envelope).length) problem = 'The machine cannot reach these places from the zero that is set now.';
  }
  var svg = jobCheckDraw(jobCheckAnalyse(), Object.assign({}, machine, {
    envelope: false // no bed
  }));
  if (places) {
    var stock = checkHole.options.stock;
    // Only the stock and what is around it, not the whole bed
    var pad = (stock.x1 - stock.x0) * 0.08;
    svg = svg.replace(/viewBox="[^"]*"/, 'viewBox="' + [stock.x0 - pad, -stock.y1 - pad, stock.x1 - stock.x0 + 2 * pad, stock.y1 - stock.y0 + 2 * pad].join(' ') + '"').replace('</svg>', '<rect x="' + stock.x0 + '" y="' + (-stock.y1) + '" width="' + (stock.x1 - stock.x0) + '" height="' + (stock.y1 - stock.y0) + '" style="fill: none; stroke: #e3c800;" vector-effect="non-scaling-stroke"/>' +
      [places.left, places.right].map(function(place) {
        return '<circle cx="' + place.x + '" cy="' + (-place.y) + '" r="' + checkHole.bit / 2 + '" style="fill: #60a917; stroke: #fff;" vector-effect="non-scaling-stroke"/>';
      }).join('') + '</svg>');
  }
  $('#checkHoleMap').html(svg);
  $('#checkHolePlaces').html(!places ? '' : ['left', 'right'].map(function(name) {
    var place = places[name];
    return (place.inJob ? jobCheckIcon() : jobCheckIcon('ok')) + 'Front ' + name + ': X ' + jobCheckLength(place.x) + ', Y ' + jobCheckLength(place.y) +
      (place.inJob ? '. This is <b>inside the area of the job</b>, so it can end up in your part.' : '');
  }).join('<br>') + '<br><span class="text-small">Yellow: the stock. Green: the holes.</span>');
  $('#checkHoleBody button').prop('disabled', checkHole.drilling || !!problem || !machine.idle);
  $('#checkHoleBody .alert').prop('disabled', false);
  $('#checkHoleBody').find('input, select').prop('disabled', checkHole.drilling);
  if (!$('#checkHoleClear').prop('checked')) $('#checkHoleDrill').prop('disabled', true);
  $('.checkHoleClose').prop('disabled', checkHole.drilling);
  $('#checkHoleStatus').html(checkHole.message || (problem ? jobCheckIcon('bad') + problem : ''));
}

function checkHoleGo(name) {
  var place = checkHole.places[name];
  var offset = jobCheckMachine().offset;
  probeGoAbove({
    x: place.x + offset.x,
    y: place.y + offset.y
  });
}

function checkHoleStop() {
  if (!checkHole.drilling) {
    cancelJog();
    return;
  }
  checkHoleEnd(jobCheckIcon('bad') + 'Stopped. The holes are not saved.');
  socket.emit('stop', {
    stop: true,
    jog: false,
    abort: false
  });
}

function checkHoleEnd(message) {
  clearInterval(checkHole.watch);
  checkHole.drilling = false;
  checkHole.message = message;
}

function checkHoleDrill() {
  checkHoleUpdate();
  if ($('#checkHoleDrill').prop('disabled')) return;
  var machine = jobCheckMachine();
  var options = {
    top: probeTop(machine),
    surface: checkHole.surface,
    depth: checkHole.depth,
    rpm: (jobCheckSource().match(/^[^(;]*S\s*(\d+)/im) || [0, 10000])[1]
  };
  var places = [checkHole.places.left, checkHole.places.right];
  checkHoleForget();
  localStorage.setItem('checkHoleSettings', JSON.stringify({
    depth: checkHole.depth
  }));
  checkHole.drilling = true;
  checkHole.message = jobCheckIcon() + 'Drilling...';
  socket.emit('runJob', {
    data: places.map(function(place) {
      return HolePlan.drill(place, options)
    }).join('\n'),
    isJob: false,
    completedMsg: false,
    fileName: ""
  });

  var still = 0,
    reached = false;
  clearInterval(checkHole.watch);
  checkHole.watch = setInterval(function() {
    var now = jobCheckMachine();
    if (!now.homed) {
      checkHoleEnd(jobCheckIcon('bad') + 'The machine went into alarm or lost its connection. The holes are not saved.');
      return;
    }
    // Finished: it was at the second hole, and is all the way up and still again
    if (Math.abs(now.work.x - places[1].x) < 0.05 && now.work.z < checkHole.surface + 1.5) reached = true;
    still = now.idle && Math.abs(probePosition(now).z - options.top) < 0.05 ? still + 1 : 0;
    if (still > 25 && !reached) checkHoleEnd(jobCheckIcon('bad') + 'The holes were not finished.');
    if (still < 5 || !reached) return;
    localStorage.setItem('checkHoles', JSON.stringify({
      print: ResumePlan.fingerprint(jobCheckSource()),
      offset: now.offset,
      surface: checkHole.surface,
      depth: checkHole.depth,
      bit: checkHole.bit,
      holes: places.map(function(place, i) {
        return {
          name: i ? 'front right' : 'front left',
          x: place.x,
          y: place.y
        };
      })
    }));
    checkHoleEnd(jobCheckIcon('ok') + '<b>Both holes are drilled and saved with this job.</b> Resume Job uses them if the job stops. You can close this.');
  }, 200);
  checkHoleUpdate();
}

// ---- Check ----

function openCheckHoleTest(data, next) {
  if (probeRunner.running || $('#checkHoleBody').length) return;
  checkHole.data = data;
  checkHole.next = next || false;
  checkHole.index = 0;
  checkHole.found = [];
  checkHole.result = false;
  checkHole.message = '';
  checkHoleDialog("<i class='fas fa-fw fa-dot-circle'></i> Does the bit still fit in the check holes?", `
<div id="checkHoleBody">
  <div id="checkHoleTest">
    <b id="checkHoleName"></b>
    <ol>
      <li><b>The spindle is off.</b> <button class="button mini success checkHoleMove" onclick="checkHoleGoTest()">Go above this hole</button></li>
      <li>Lower the bit slowly. Stop when it is just above the stock, and look from the front and from the side.
        <br><button class="button mini checkHoleMove checkHoleDown" onclick="checkHoleJog('Z', -1)">Z down</button><button class="button mini checkHoleMove" onclick="checkHoleJog('Z', 1)">Z up</button> ` + checkHoleSteps + `</li>
      <li>If it is not right above the hole, move it there. Then lower it into the hole. It should go in without touching the side.
        <br><button class="button mini checkHoleMove" onclick="checkHoleJog('X', -1)">X-</button><button class="button mini checkHoleMove" onclick="checkHoleJog('X', 1)">X+</button>
        <button class="button mini checkHoleMove" onclick="checkHoleJog('Y', -1)">Y-</button><button class="button mini checkHoleMove" onclick="checkHoleJog('Y', 1)">Y+</button></li>
    </ol>
    <div id="checkHoleOff"></div>
    <button class="button success checkHoleMove" id="checkHoleFits" onclick="checkHoleFits()">It fits in the hole here</button>
    <button class="button alert guideStop" onclick="cancelJog()">Stop</button>
    <button class="button checkHoleMove" onclick="checkHoleSkip()">This hole is gone</button>
  </div>
  <div id="checkHoleResult"></div>
  <div id="checkHoleStatus"></div>
</div>`);
  checkHoleTestUpdate();
  checkHole.timer = setInterval(function() {
    if ($('#checkHoleBody').length) checkHoleTestUpdate();
    else clearInterval(checkHole.timer);
  }, 300);
}

function checkHoleGoTest() {
  var hole = checkHole.data.holes[checkHole.index];
  var offset = jobCheckMachine().offset;
  probeGoAbove({
    x: hole.x + offset.x,
    y: hole.y + offset.y
  });
}

function checkHoleJog(axis, direction) {
  var step = parseFloat($('.checkHoleStep').val());
  if (axis != 'Z') step = Math.min(step, 1); // the bit can be in the hole
  probeJogStep(axis, direction, step);
}

function checkHoleTestUpdate() {
  var machine = jobCheckMachine();
  var data = checkHole.data;
  var hole = data.holes[checkHole.index];
  var problem = !machine.connected ? 'Connect the machine first.' : !machine.homed ? 'Home the machine first.' : !machine.envelope ? settingsCheckProblem() : false;
  $('#checkHoleTest').toggle(!!hole);
  $('.checkHoleMove').prop('disabled', !!problem || !machine.idle);
  $('#checkHoleStatus').html(problem ? jobCheckIcon('bad') + problem : '');
  if (!hole || problem) return;
  $('#checkHoleName').html('Hole ' + (checkHole.index + 1) + ' of ' + data.holes.length + ': ' + hole.name);
  var x = machine.work.x - hole.x,
    y = machine.work.y - hole.y;
  var near = Math.hypot(x, y) < 30;
  $('#checkHoleOff').html(!near ? '' : 'The bit is ' + jobCheckLength(Math.abs(x)) + ' (X) and ' + jobCheckLength(Math.abs(y)) + ' (Y) from where the hole was drilled.');
  // Not deeper than the hole
  if (machine.work.z - parseFloat($('.checkHoleStep').val()) < data.surface - data.depth + 0.3) $('.checkHoleDown').prop('disabled', true);
  if (!near || machine.work.z > data.surface + 3) $('#checkHoleFits').prop('disabled', true);
}

function checkHoleFits() {
  var work = jobCheckMachine().work;
  checkHole.found.push({
    hole: checkHole.data.holes[checkHole.index],
    x: work.x,
    y: work.y
  });
  probeGoAbove(); // out of the hole first
  checkHoleSkip();
}

function checkHoleSkip() {
  checkHole.index++;
  if (checkHole.index < checkHole.data.holes.length) {
    checkHoleTestUpdate();
    return;
  }
  if (!checkHole.found.length) {
    $('#checkHoleResult').html(jobCheckIcon() + 'Without a hole this check says nothing. Use the plate, or look at the cut.');
    return;
  }
  var off = HolePlan.compare(checkHole.found.map(function(item) {
    return item.hole
  }), checkHole.found);
  checkHole.result = off;
  var text;
  if (off.stretched > 1) {
    text = jobCheckIcon('bad') + 'The holes are not as far apart as they were drilled, so one of the two is not right. Do this check again.';
  } else if (off.turned > 0.5) {
    text = jobCheckIcon('bad') + '<b>The stock turned:</b> one side moved ' + jobCheckLength(off.turned) + ' more than the other. Moving the zero cannot correct that. Turn the stock back, clamp it, and check again.';
  } else if (Math.abs(off.x) < 0.25 && Math.abs(off.y) < 0.25) {
    text = jobCheckIcon('ok') + '<b>X and Y are still right.</b>' + (checkHole.found.length > 1 ? ' The stock did not turn either.' : '');
  } else {
    text = jobCheckIcon('bad') + '<b>It is off by ' + jobCheckLength(Math.abs(off.x)) + ' (X) and ' + jobCheckLength(Math.abs(off.y)) + ' (Y).</b> If the machine was homed after the problem, then the stock moved. ' +
      (checkHole.found.length < 2 ? 'With one hole you cannot see if it also turned. ' : '') +
      '<br><button class="button success checkHoleMove" onclick="checkHoleCorrect()">Move X0 Y0 along with the stock</button>';
  }
  $('#checkHoleResult').html(text + '<br><span class="text-small">This does not check Z.</span>');
  checkHoleTestUpdate();
}

function checkHoleCorrect() {
  var offset = jobCheckMachine().offset;
  probeSetZero({
    x: offset.x + checkHole.result.x,
    y: offset.y + checkHole.result.y
  }, function(ok) {
    $('#checkHoleResult').html(ok ? jobCheckIcon('ok') + '<b>X0 Y0 is corrected.</b> You can close this.' : jobCheckIcon('bad') + 'The controller did not take the new zero.');
    if (ok) resumeJob.probed = true;
  });
}
