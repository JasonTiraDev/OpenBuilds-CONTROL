// Courtesy of https://github.com/rlwoodjr/Basic-SENDER/commit/01f991b7b5171e5e60db59f6cbcba6a286794911#diff-e11dedd96127264342c2b083f0eeaa2e632fd0f9374c13aea861915577f949e8R602
// as per https://github.com/OpenBuilds/OpenBuilds-CONTROL/issues/96#issuecomment-1420150128
// Thanks @rlwoodjr

function recoverCrashedJob() {
  if (localStorage.getItem('gcodeLineNumber')) {
    var lineNumber = localStorage.getItem('gcodeLineNumber')
    // The counter runs ahead of the bit: the controller still had these lines in its buffer when the job stopped
    var buffered = 60;
    if (laststatus && parseInt(laststatus.machine.firmware.blockBufferSize) > 0) {
      buffered = parseInt(laststatus.machine.firmware.blockBufferSize) + Math.ceil((parseInt(laststatus.machine.firmware.rxBufferSize) || 128) / 15);
    }
    var lines = editor.session.getDocument().getAllLines();
    if (lineNumber > lines.length) { // Wrong file
      lineNumber = 1;
    } else {
      lineNumber = Math.max(1, GcodeAnalysis.sentToLine(lines, parseInt(lineNumber)) - buffered);
    }
  } else {
    var lineNumber = 1;
  }

  var resumeTemplate = `
  <form>
    Enter the starting line to recover the job from:
    <br>
    <span class="text-small">(Make sure you opened the GCODE first)</span>
    <hr>
    <input id="selectedLineNumber" data-prepend="<i class='fas fa-list-ol'></i> Start from line: " type="number" data-role="input"  data-clear-button="false" value="` + lineNumber + `" data-editable="true"></input>
    <hr>
    <input type="checkbox" data-role="checkbox" data-caption="Use Work Coordinates for Z-Safe Move:" data-caption-position="left" id="recoveryUseWpos">
  </form>
  <div class="remark success">
  The line above is an estimate, set back a little because the machine stops some lines after the last one it cut. Check it in the 3D view or editor. Cutting a bit twice is safe, starting too late leaves material in the way.<br>
  Tip: You can pick the line from the GCODE Editor tab using the right-click context menu too</span>
  </div>
  <hr>
  <div class="remark warning">
    NOTE: Use this tool at your own risk. Recovering GCODE is a risky operation. You are also responsible for ensuring that work origin is correctly set.  Use at your own risk.
  </div>
  `
  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-route'></i> Recover Job From Line Number",
    content: resumeTemplate,
    //toTop: true,
    //width: '75%',
    clsDialog: 'dark guide',
    actions: [{
        caption: "Proceed to next step",
        cls: "js-dialog-close alert",
        onclick: function() {
          startFromHere($("#selectedLineNumber").val());
        }
      },
      {
        caption: "Cancel",
        cls: "js-dialog-close",
        onclick: function() {}
      }
    ]
  });
};


function startFromHere(lineNumber) {
  lineNumber = parseInt(lineNumber);
  var lines = editor.session.getDocument().getAllLines();
  var useWpos = $('#recoveryUseWpos').prop('checked');
  // Machine coordinates only mean something once the machine is homed
  if (!useWpos && !(laststatus && laststatus.machine.modals.homedRecently)) {
    Metro.toast.create("Home the machine first, or use Work Coordinates for the Z-Safe Move", null, 6000, 'bg-red');
    return;
  }
  var recovered = GcodeAnalysis.recoverJob(lines, lineNumber, {
    machineZ: useWpos ? false : -10
  });
  if (recovered.error) {
    Metro.toast.create(recovered.error, null, 8000, 'bg-red');
    return;
  }

  var resumeFileTemplate = `
  <form>
      The Recovery strategy will modify the currently loaded GCODE accordingly:
      <hr>
        <ul>
            <li>Raise Z with the GCODE: <span class="tally dark">` + recovered.raise + `</span></li>
            <li>Turn spindle ON: <span class="tally dark">` + (recovered.spindle || 'not used by this job') + `</span></li>
            <li>Move to entry position with GCODE: <span class="tally dark">` + recovered.position + `</span></li>
            <li>Move to cutting height with GCODE: <span class="tally dark">` + recovered.plunge + `</span></li>
            <li>Run GCODE starting at line <span class="tally dark">` + lineNumber + `</span> and continue with the job</li>
        </ul>
      <hr>
      Review the recovery strategy and click 'Proceed' to update the loaded gcode to reflect the changes, and update the 3D view.
  </form>
  <hr>
  <div class="remark warning">
    NOTE: Use this tool at your own risk. Recovering GCODE is a risky operation. You are also responsible for ensuring that work origin is correctly set.  Use at your own risk.
  </div>
  `

  Metro.dialog.create({
    title: "<i class='fas fa-fw fa-route'></i> Recover Job From Line Number",
    content: resumeFileTemplate,
    clsDialog: 'dark guide',
    actions: [{
        caption: "Proceed",
        cls: "js-dialog-close alert",
        onclick: function() {
          redoJob(recovered.gcode);
        }
      },
      {
        caption: "Cancel",
        cls: "js-dialog-close",
        onclick: function() {}
      }
    ]
  });
}

function redoJob(recoveredGcode) {
  gcode = false; // run what is in the editor
  editor.session.setValue(recoveredGcode);
  $('#controlTab').click();
  parseGcodeInWebWorker(recoveredGcode);
}
