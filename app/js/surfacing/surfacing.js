const surfacingWizardTemplate = `
    <form>
      <div class="row mb-2">
        <div class="cell-sm-7">
          <div class="row mb-2">
            <label class="cell-sm-6">Surfacing Bit Diameter</label>
            <div class="cell-sm-6">
              <input id="surfaceDiameter" type="number" data-role="input" data-append="mm" data-clear-button="false" value="22" data-editable="true">
            </div>
          </div>

          <div class="row mb-2">
            <label class="cell-sm-6">Stepover</label>
            <div class="cell-sm-6">
              <input id="surfaceStepover" type="number" data-role="input" data-append="%" data-clear-button="false" value="40" data-editable="true">
            </div>
          </div>

          <div class="row mb-2">
            <label class="cell-sm-6">Feedrate</label>
            <div class="cell-sm-6">
              <input id="surfaceFeedrate" type="number" maxlength="5" data-role="input" data-append="mm/min" data-clear-button="false" value="800" data-editable="true"
                oninput="javascript: if (this.value.length > this.maxLength) this.value = this.value.slice(0, this.maxLength);">
            </div>
          </div>

          <div class="row mb-2 pb-2  border-bottom bd-dialog">
            <label class="cell-sm-6">Spindle RPM</label>
            <div class="cell-sm-6">
              <input id="surfaceRPM" type="number" data-role="input" data-append="RPM" data-clear-button="false" value="1000" data-editable="true">
            </div>
          </div>

          <div class="row mb-2">
            <label class="cell-sm-6">Width <small class="dark">(X-Axis)</small></label>
            <div class="cell-sm-6">
              <input id="surfaceX" type="number" data-role="input" data-append="mm" data-clear-button="false" value="200" data-editable="true">
            </div>
          </div>

          <div class="row mb-2">
            <label class="cell-sm-6">Length <small class="dark">(Y-Axis)</small></label>
            <div class="cell-sm-6">
              <input id="surfaceY" type="number" data-role="input" data-append="mm" data-clear-button="false" value="300" data-editable="true">
            </div>
          </div>

          <div class="row mb-2 pb-2 border-bottom bd-dialog">
            <label class="cell-sm-6"
               data-tippy-content="Allows the center of the bit to travel the full Width and Length, which effctively extends the surfaced area by the bit's radius.<br>
                 Best when surfacing the entire spoilboard. Use with caution when flattening stock">Extend by Tool Radius</label>
            <div class="cell-sm-6">
              <select id="extendRadius" data-role="input" data-clear-button="false">
                <option value="enabled">Enabled</option>
                <option value="disabled" selected>Disabled</option>
              </select>
            </div>
          </div>

          <div class="row mb-2 pb-2 border-bottom bd-dialog">
            <label class="cell-sm-6">Surface Direction</label>
            <div class="cell-sm-6">
              <select id="surfaceDirection" data-role="input" data-clear-button="false">
                <option value="X" selected>Along X-Axis</option>
                <option value="Y">Along Y-Axis</option>
              </select>
            </div>
          </div>

          <div class="row mb-2">
            <label class="cell-sm-6">Cut Depth per Pass</label>
            <div class="cell-sm-6">
              <input id="surfaceDepth" type="number" data-role="input" data-append="mm" data-clear-button="false" value="2" data-editable="true">
            </div>
          </div>

          <div class="row mb-2 pb-2 border-bottom bd-dialog">
            <label class="cell-sm-6  mb-2">Final Cut Depth</label>
            <div class="cell-sm-6">
              <input id="surfaceFinalDepth" type="number" data-role="input" data-append="mm" data-clear-button="false" value="2" data-editable="true">
            </div>
          </div>

          <div class="row mb-2 pb-2 border-bottom bd-dialog">
            <label class="cell-sm-6">Enable Coolant/Vacuum</label>
            <div class="cell-sm-6">
              <select id="surfaceCoolant" data-role="input" data-clear-button="false">
                <option value="enabled" selected>Enabled</option>
                <option value="disabled">Disabled</option>
              </select>
            </div>
          </div>

          <div class="row mb-2 pb-2 border-bottom bd-dialog">
            <label class="cell-sm-6">Enable Framing</label>
            <div class="cell-sm-6">
              <select id="surfaceFraming" data-role="input" data-clear-button="false">
                <option value="enabled" selected>Enabled</option>
                <option value="disabled">Disabled</option>
              </select>
            </div>
          </div>

        </div>

        <div class="cell-sm-5">
          <small class="dark">NB: make sure your spindle is 100% perpendicular (trammed) to your bed, before running a Surfacing operation. Incorrectly trammed spindles will cause uneven machining of the surface, leading to pitting and
            uneven surface finish
          </small>
          <hr>

          <small class="dark">You can use the Surfacing / Flattening Wizard to
            <ul class="dark">
              <li>Prepare / flatten your spoilboard</li>
              <li>Level off stock</li>
            </ul></small>
          <hr>
          <small class="dark">Each pass eases into the wood along the first row, because most surfacing bits can't cut straight down.</small>
          <hr>
          <center>
            <img src="./img/surfacing/wizard1.png" alt="diameter" border="0" style="max-width: calc(100% - 10px); ">
          </center>
        </div>
      </div>
    </form>`

function populateSurfaceToolForm() {
  $('#gcode').empty();

  Metro.dialog.create({
    title: "<i class='fas fa-exchange-alt'></i> Surfacing / Flattening Wizard",
    content: surfacingWizardTemplate,
    toTop: true,
    width: 850,
    clsDialog: 'dark',
    actions: [{
        caption: "Proceed",
        cls: "success",
        onclick: function(dialog) {
          // Stays open if the numbers can't be right
          if (createSurfaceGcode()) Metro.dialog.close(dialog);
        }
      },
      {
        caption: "Cancel",
        cls: "js-dialog-close",
        onclick: function() {}
      }
    ]
  });

  const data = getSettingObject('lastSurfacingTool', {
    surfaceDiameter: 22,
    surfaceStepover: 40,
    surfaceFeedrate: 800,
    surfaceX: 200,
    surfaceY: 300,
    surfaceDepth: 3,
    surfaceFinalDepth: 3,
    surfaceCoolant: "enabled",
    surfaceFraming: "enabled",
    extendRadius: "disabled",
    surfaceRPM: 1000,
    surfaceDirection: "X"
  });

  $('#surfaceDiameter').val(data.surfaceDiameter);
  $('#surfaceStepover').val(data.surfaceStepover);
  $('#surfaceFeedrate').val(data.surfaceFeedrate);
  $('#surfaceX').val(data.surfaceX);
  $('#surfaceY').val(data.surfaceY);
  $('#surfaceDepth').val(data.surfaceDepth);
  if (data.surfaceFinalDepth != undefined) {
    $('#surfaceFinalDepth').val(data.surfaceFinalDepth);
  } else {
    $('#surfaceFinalDepth').val(data.surfaceDepth);
  }
  if (data.surfaceCoolant != undefined) {
    $('#surfaceCoolant').val(data.surfaceCoolant)
  }
  if (data.surfaceFraming != undefined) {
    $('#surfaceFraming').val(data.surfaceFraming)
  }
  if (data.extendRadius!= undefined) {
    $('#extendRadius').val(data.extendRadius)
  }

  $('#surfaceRPM').val(data.surfaceRPM)

  if (data.surfaceDirection != undefined) {
    $('#surfaceDirection').val(data.surfaceDirection); // Restore surface direction
  }

}

function createSurfaceGcode() {
  let data = {
    surfaceDiameter: parseFloat($('#surfaceDiameter').val()),
    surfaceStepover: parseFloat($('#surfaceStepover').val()),
    surfaceFeedrate: parseFloat($('#surfaceFeedrate').val()),
    surfaceX: parseFloat($('#surfaceX').val()),
    surfaceY: parseFloat($('#surfaceY').val()),
    surfaceDepth: parseFloat($('#surfaceDepth').val()),
    surfaceFinalDepth: parseFloat($('#surfaceFinalDepth').val()),
    surfaceRPM: parseFloat($('#surfaceRPM').val()),
    surfaceCoolant: $('#surfaceCoolant').val(),
    surfaceFraming: $('#surfaceFraming').val(),
    extendRadius: $('#extendRadius').val(),
    surfaceDirection: $('#surfaceDirection').val() // New dropdown value
  };

  if (data.surfaceFinalDepth < data.surfaceDepth) {
    data.surfaceFinalDepth = data.surfaceDepth;
  }

  const problem = SurfacingPlan.problem(data);
  if (problem) {
    Metro.toast.create(problem, null, 8000, 'bg-darkRed fg-white');
    return false;
  }

  setSettingObject('lastSurfacingTool', data);

  const gcode = SurfacingPlan.gcode(data);

  editor.session.setValue(gcode);
  parseGcodeInWebWorker(gcode);
  loadedFileName = "Surfacing Job";
  setWindowTitle();
  printLog("<span class='fg-darkRed'>[ Surfacing / Flattening Wizard ] </span><span class='fg-green'>G-code Loaded</span>");
  return true;
}
