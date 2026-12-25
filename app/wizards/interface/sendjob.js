// Send to Interface: checks the open job, then writes it and a trace of its outline to the USB flashdrive

var sendJobDrive = false;
var sendJobTimer = false;

var sendJobTemplate = `
<div id="sendJobBody">
  <div class="row">
    <div class="cell-md-6">
      <label>Name on Interface (6 letters or numbers)</label>
      <input id="sendJobName" type="text" maxlength="6" class="input-small">
      <label>Trace</label>
      <select id="sendJobShape" class="input-small">
        <option value="box">Box around the whole job</option>
        <option value="outline">Outline of the job</option>
      </select>
      <label>Machine travel in mm (X, Y, Z)</label>
      <div class="d-flex">
        <input id="sendJobX" type="number" min="0" step="any" class="input-small">
        <input id="sendJobY" type="number" min="0" step="any" class="input-small">
        <input id="sendJobZ" type="number" min="0" step="any" class="input-small">
      </div>
      <div class="text-small" id="sendJobTravelSource"></div>
      <button class="button outline mt-3" onclick="socket.emit('openInterfaceDir')"><i class="fab fa-usb"></i> <span id="sendJobDrive">Select USB Flashdrive</span></button>
    </div>
    <div class="cell-md-6">
      <div id="sendJobCheck"></div>
      <hr>
      <b>At the machine</b>
      <ol class="text-small">
        <li>Home the machine, then set X, Y and Z zero. For Z only, lay the plate <b>upside down</b> if it is not on a corner. Take the probe plate and magnet away.</li>
        <li>Run <b id="sendJobTraceName"></b> first. It homes again, raises the bit, and draws the edge of the job in the air with the spindle off. Keep a hand near the power switch.</li>
        <li>If it went where you expected, run <b id="sendJobJobName"></b>. This is the real cut.</li>
      </ol>
    </div>
  </div>
  <div id="sendJobResult" class="mt-2"></div>
</div>`;

function sendJobTravel() {
  if (interfaceMachineConnected() && parseFloat(grblParams.$130) > 0) {
    return {
      x: parseFloat(grblParams.$130),
      y: parseFloat(grblParams.$131),
      z: parseFloat(grblParams.$132),
      source: "Read from the connected machine."
    }
  }
  var saved = JSON.parse(localStorage.getItem("interfaceTravel") || "false");
  if (saved) {
    saved.source = "Used last time.";
    return saved;
  }
  return {
    x: 1180,
    y: 1270,
    z: 90,
    source: "Standard for a LEAD 1515."
  }
}

function openSendToInterface() {
  var result = jobCheckAnalyse();
  if (!result.hasCuts) {
    Metro.toast.create('No job to send yet. Open a GCODE file first.', null, 5000, 'bg-red');
    return;
  }
  Metro.dialog.create({
    title: "<i class='fab fa-usb'></i> Send to Interface",
    content: sendJobTemplate,
    clsDialog: 'dark guide',
    width: 900,
    overlayClickClose: false,
    actions: [{
      caption: "Close",
      cls: "js-dialog-close"
    }, {
      caption: "Copy to Flashdrive",
      cls: "success sendJobCopyBtn",
      onclick: function() {
        sendJobWrite(false);
      }
    }]
  });
  guideReady("#sendJobBody");
  var travel = sendJobTravel();
  $("#sendJobX").val(travel.x);
  $("#sendJobY").val(travel.y);
  $("#sendJobZ").val(travel.z);
  $("#sendJobTravelSource").text(travel.source);
  $("#sendJobName").val(interfaceFiles.usbNames(loadedFileName).job.replace("_J.NC", ""));
  if (sendJobDrive) sendJobDriveSelected(sendJobDrive);
  $("#sendJobBody input, #sendJobBody select").on("input change", sendJobUpdate);
  sendJobUpdate();
}

function sendJobPrepare() {
  return interfaceFiles.prepareJob(GcodeAnalysis, jobCheckAnalyse(), {
    travel: {
      x: $("#sendJobX").val(),
      y: $("#sendJobY").val(),
      z: $("#sendJobZ").val()
    },
    shape: $("#sendJobShape").val(),
    homeMask: interfaceMachineConnected() ? grblParams.$23 : 3
  });
}

function sendJobUpdate() {
  var names = interfaceFiles.usbNames($("#sendJobName").val());
  var prepared = sendJobPrepare();
  $("#sendJobTraceName").text(names.trace);
  $("#sendJobJobName").text(names.job);
  var html = prepared.blockers.map(function(text) {
    return jobCheckIcon('bad') + text;
  });
  if (!prepared.blockers.length) html.push(jobCheckIcon('ok') + "The size of the job fits the machine. Where it ends up depends on the zero you set, which is what the trace is for.");
  html = html.concat(prepared.warnings.map(function(text) {
    return jobCheckIcon() + text;
  }));
  // Interface cannot warn during the job, so everything that does not depend on the zero is checked here
  var source = jobCheckSource();
  var pauses = BitPlan.pauses(source);
  if (pauses.length) html.push(jobCheckIcon() + "The file stops and waits at line " + pauses.slice(0, 5).join(", ") + " (M0 or M1). If that is to <b>change the bit</b>, save one file for each bit instead, and probe Z again after every change.");
  var cuts = jobGuardCuts(source, jobCheckAnalyse(), jobCheckMachine());
  html.push(jobGuardCutHtml(cuts));
  if (jobGuardSettings().zones.length) html.push(jobCheckIcon() + "Interface does not know about the clamps and screws that you marked, and go to zero on Interface only lifts the bit 5 mm. Raise it yourself first, and watch the clamps during the trace.");
  clearTimeout(sendJobTimer);
  if (cuts.state == 'busy') sendJobTimer = setTimeout(function() {
    if ($("#sendJobBody").length) sendJobUpdate();
  }, 500);
  $("#sendJobCheck").html(html.join("<br>"));
  $("#sendJobResult").empty();
  $(".sendJobCopyBtn").prop("disabled", prepared.blockers.length > 0 || !sendJobDrive);
}

function sendJobDriveSelected(drive) {
  sendJobDrive = drive;
  if (!$("#sendJobBody").length) return;
  $("#sendJobDrive").text(drive);
  sendJobUpdate();
}

function sendJobWrite(overwrite) {
  var prepared = sendJobPrepare();
  if (!prepared.trace) return;
  var names = interfaceFiles.usbNames($("#sendJobName").val());
  if (!interfaceMachineConnected()) {
    localStorage.setItem("interfaceTravel", JSON.stringify({
      x: parseFloat($("#sendJobX").val()),
      y: parseFloat($("#sendJobY").val()),
      z: parseFloat($("#sendJobZ").val())
    }));
  }
  socket.emit("writeInterfaceJob", {
    overwrite: overwrite,
    files: [{
      name: names.trace,
      text: prepared.trace
    }, {
      name: names.job,
      text: jobCheckSource()
    }]
  });
}

function sendJobWritten(result) {
  if (!$("#sendJobBody").length) return;
  var box = $("#sendJobResult").empty();
  if (result.existing) {
    box.append($("<span>").text("Already on the flashdrive: " + result.existing.join(", ") + ". "));
    box.append($("<button class='button mini alert'>Replace</button>").on("click", function() {
      sendJobWrite(true);
    }));
  } else if (result.error) {
    box.html(jobCheckIcon('bad')).append($("<span>").text(result.error));
  } else {
    box.html(jobCheckIcon('ok')).append($("<span>").text("Copied " + result.written.join(" and ") + " to " + result.drive + ". Eject the flashdrive before you pull it out."));
  }
}
