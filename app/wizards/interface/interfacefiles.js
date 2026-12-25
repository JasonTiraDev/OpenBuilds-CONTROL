// Builds the text files that OpenBuilds Interface reads from its USB flashdrive.
// No DOM, sockets or file access in here, so that index.js and the tests can use the same code.
(function(factory) {
  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== "undefined") {
    window.interfaceFiles = factory();
  } else {
    module.exports = factory();
  }
}(function() {

  // Settings that belong to one particular machine rather than to the model:
  // steps/mm calibration, and measured travel
  var MACHINE_SPECIFIC = ["$100", "$101", "$102", "$130", "$131", "$132"];

  // Interface only shows 8.3 names. Six characters of the job name are kept, and a suffix tells the two files apart
  function usbNames(jobName) {
    var base = String(jobName || "").split(/[\\/]/).pop().replace(/\.[^.]*$/, "");
    base = base.toUpperCase().replace(/[^A-Z0-9]/g, "").substring(0, 6) || "JOB";
    return {
      trace: base + "_T.NC",
      job: base + "_J.NC"
    };
  }

  function isPositiveNumber(value) {
    return /^\s*\d+(\.\d+)?\s*$/.test(String(value)) && parseFloat(value) > 0;
  }

  // Replaces the machine specific values in a .SET profile. Everything else is left exactly as it was.
  function customiseProfile(profileText, overrides) {
    overrides = overrides || {};
    return profileText.split("\n").map(function(line) {
      var match = line.match(/^(\$\d+)=([^\s;]*)(.*)$/);
      if (!match || MACHINE_SPECIFIC.indexOf(match[1]) == -1 || !isPositiveNumber(overrides[match[1]])) {
        return line;
      }
      return match[1] + "=" + String(overrides[match[1]]).trim() + match[3];
    }).join("\n");
  }

  // After homing, X and Y are at travel minus pull-off, rounded to a whole step. If that lands a few microns outside the
  // soft limits, the controller refuses the first move that leaves that axis where it is, such as go to zero lifting Z.
  // This takes up to one step off the travel, so that the rounding always ends up inside.
  function alignTravel(profileText) {
    var values = {};
    profileText.split("\n").forEach(function(line) {
      var match = line.match(/^(\$\d+)=([\d.]+)/);
      if (match) values[match[1]] = parseFloat(match[2]);
    });
    if (values.$20 !== 1 || !(values.$27 >= 0)) return profileText;
    return profileText.split("\n").map(function(line) {
      var match = line.match(/^(\$13([01]))=([\d.]+)(.*)$/);
      var steps = match && values["$10" + match[2]];
      if (!steps || !(values[match[1]] > values.$27)) return line;
      var whole = Math.floor((values[match[1]] - values.$27) * steps + 0.0001);
      if (Math.abs(whole / steps - (values[match[1]] - values.$27)) < 0.00001) return line;
      var travel = values.$27 + (whole + 0.25) / steps;
      return match[1] + "=" + Math.min(travel, values[match[1]]).toFixed(3) + match[4];
    }).join("\n");
  }

  // Interface replaces <zoffset> with its built in plate thickness. Writing a number instead uses the measured one.
  function customiseProbe(probeText, plateThickness) {
    if (!isPositiveNumber(plateThickness)) {
      return probeText;
    }
    return probeText.replace(/<zoffset>/g, String(plateThickness).trim());
  }

  // Checks a job for running from Interface, and builds its trace. Interface is not connected to CONTROL, so where
  // the work zero is going to be is not known: only the size can be compared with the travel.
  // analysis: GcodeAnalysis, result: GcodeAnalysis.analyse(gcode), options.travel: {x, y, z} in mm,
  // options.shape: 'box' or 'outline', options.homeMask: $23
  function prepareJob(analysis, result, options) {
    var blockers = [];
    var warnings = [];

    if (!result.hasCuts) {
      return {
        blockers: ["There are no cuts in this file. Open a GCODE file first."],
        warnings: [],
        trace: false
      };
    }
    ["x", "y", "z"].forEach(function(axis) {
      var travel = parseFloat(options.travel[axis]);
      if (!(travel > 0)) {
        blockers.push("Enter the " + axis.toUpperCase() + " travel of the machine.");
        return;
      }
      if (result.all.min[axis] === undefined) return;
      var size = result.all.max[axis] - result.all.min[axis];
      if (size > travel + 0.01) {
        blockers.push("The job moves over " + size.toFixed(1) + " mm in " + axis.toUpperCase() + ", but the machine only travels " + travel + " mm.");
      }
    });
    if (result.toolChanges) blockers.push("The file has a tool change (M6), which Interface cannot guide you through. Save one file for each bit from your CAM software, without tool changes.");
    if (result.changesZero) blockers.push("The file changes its own zero (G10 or G92), so a trace would not show where it cuts.");
    if (result.relativeStart) blockers.push("The file starts with relative moves (G91), so a trace would not show where it cuts.");
    if (result.wcs.length > 1) blockers.push("The file uses more than one work zero (" + result.wcs.join(", ") + "), so one trace cannot show where it cuts.");
    if (result.cuttingWithSpindleOff) warnings.push("The file cuts without switching the spindle on. Switch it on yourself for the job.");
    if (result.rapidsBelowZero && result.cut.min.z < -0.01) warnings.push(result.rapidsBelowZero + " rapid move(s) travel sideways below Z0.");
    if (result.probes) warnings.push("The file runs a probe.");

    var trace = false;
    if (!blockers.length) {
      var homeMask = options.homeMask === undefined ? 3 : parseInt(options.homeMask);
      var away = ["X", "Y", "Z"].map(function(letter, i) {
        return letter + (homeMask & (1 << i) ? "1" : "-1");
      }).join(" ");
      // The trace moves at a height in machine coordinates. On a machine that was not homed that could be down in the
      // work, and Interface does not show comments, so the file homes by itself before anything else moves.
      // Homing can end a few microns outside the soft limits because of rounding, and then every move that keeps one
      // axis where it is gets refused. So all axes move 1 mm away from the switches first.
      trace = ["M5", "$H", "M9", "G17 G21 G91", "G0 " + away, "G90"]
        .concat(result.wcs)
        .concat(analysis.tracePoints(result, options.shape).map(function(point, i) {
          return "G1 X" + point.x.toFixed(3) + " Y" + point.y.toFixed(3) + (i ? "" : " F2500");
        })).join("\n") + "\n";
    }
    return {
      blockers: blockers,
      warnings: warnings,
      trace: trace
    };
  }

  // Only the names from usbNames are accepted when writing to the drive
  function isJobFileName(name) {
    return /^[A-Z0-9]{1,6}_[TJ]\.NC$/.test(name);
  }

  return {
    prepareJob: prepareJob,
    isJobFileName: isJobFileName,
    MACHINE_SPECIFIC: MACHINE_SPECIFIC,
    usbNames: usbNames,
    isPositiveNumber: isPositiveNumber,
    customiseProfile: customiseProfile,
    alignTravel: alignTravel,
    customiseProbe: customiseProbe
  };
}));
