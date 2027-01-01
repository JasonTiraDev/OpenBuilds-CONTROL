// Tells the user if the router may still be running after the controller was reset (an alarm, Stop, Abort), and offers the
// setting that avoids it. The router is switched off in src/routerGuard.js

const ROUTER_BY_HAND = "If it still runs, keep your hands away from the bit and switch it off at its own switch or its plug.";

var routerOff = {
  offered: false, // once for each connection
  since: 0,
};

// After a reset of a controller that leaves the router on. off: the commands to switch it off were accepted
function onRouterAfterReset(off) {
  const text = off ? "Guided CNC switched the router off after the stop, but can't see if it really stopped. " + ROUTER_BY_HAND :
    "<b>The router may still be running.</b> Guided CNC could not switch it off. " + ROUTER_BY_HAND;
  printLogModern('', "router", text.replace(/<.*?>/g, ''), off ? "fg-orange" : "fg-red");
  const state = $('.routerState:visible');
  if (state.length) {
    state.html(text); // in the message about the alarm
  } else if (off) {
    Metro.toast.create(text, null, 10000, "bg-darkOrange fg-white");
  } else if (!$('.routerMayRun:visible').length) {
    metroTopDialog({
      clsDialog: 'dark guide routerMayRun',
      title: "<i class='fas fa-exclamation-triangle fg-red'></i> The Router May Still Be Running",
      content: "<p>Guided CNC could not switch the router off after the stop. " + ROUTER_BY_HAND + "</p>",
      actions: [{
        caption: "The router is off",
        cls: "js-dialog-close alert",
        onclick: function() {}
      }]
    });
  }
}

// What the alarm message says if the router was on, or a job was running
function routerAlarmHtml(alarm) {
  const steps = [];
  if (alarm.router) {
    steps.push("<span class='routerState'><b>The router may still be running.</b> " +
      (alarm.routerStaysOn ? "Guided CNC is switching it off now" : "The controller should have switched it off") +
      ", but the app can't see if it really stops. " + ROUTER_BY_HAND + "</span>");
  }
  if (alarm.job) steps.push("The job is <b>not finished</b>.");
  if (alarm.positionLost) steps.push("The machine may have lost its place. Press <b>Clear Alarm</b>, then <b>home the machine</b> and check X0 Y0 and Z0 before you run a job again.");
  return "<ol style='list-style-type: decimal'>" + steps.map((step) => "<li>" + step + "</li>").join('') + "</ol>";
}

function routerOffTick() {
  if (!laststatus || laststatus.comms.connectionStatus < 1) {
    routerOff.offered = false;
    routerOff.since = 0;
    return;
  }
  if (routerOff.offered || laststatus.comms.connectionStatus != 2 || laststatus.comms.runStatus != 'Idle') return;
  // Bit 0 must be set, or the controller ignores the rest
  if (!laststatus.machine.firmware.routerStaysOn || !(parseInt(grblParams.$9) & 1) || parseInt(grblParams.$9) & 2 || settingsCheckMissing().length) return;
  if (!routerOff.since) routerOff.since = Date.now();
  if (Date.now() - routerOff.since < 3000) return;
  routerOff.offered = true;
  routerOffOffer(parseInt(grblParams.$9));
}

function routerOffOffer(now) {
  const better = now | 2;
  metroTopDialog({
    clsDialog: 'dark guide',
    title: "<i class='fas fa-exclamation-triangle fg-orange'></i> This Controller Can Leave the Router Running",
    content: `
      <div id="routerOffBody">
        <p>The firmware in this controller (version ${laststatus.machine.firmware.driverVersion}) has a bug: after an alarm, Stop or Abort, the router's relay stays on. Guided CNC tries to switch it off, but it is better if the controller does that by itself.</p>
        <p>Setting <b>$9 = ${better}</b> instead of ${now} should do that. A job must then give a speed when it starts the router, such as M3 S1000. Guided CNC checks that before each run.</p>
        <p>This is for a router or spindle. Don't change it for a laser.</p>
      </div>`,
    actions: [{
      caption: "Change the setting",
      cls: "js-dialog-close success routerOffChange",
      onclick: function() {
        autoBackup("Before $9=" + better);
        sendGcode('$9=' + better + '\n$$');
        setTimeout(routerOffTest, 600);
      }
    }, {
      caption: "Not now",
      cls: "js-dialog-close",
      onclick: function() {}
    }]
  });
}

function routerOffTest() {
  metroTopDialog({
    clsDialog: 'dark guide',
    title: "<i class='fas fa-clipboard-check'></i> Now Test It",
    content: `
      <p>Do this once, before the next job:</p>
      <ol style="list-style-type: decimal">
        <li>Raise the bit well clear of everything, and keep your hand near the router's own switch.</li>
        <li>Press <b>Tool On</b>. The router should start.</li>
        <li>Press <b>Abort</b>. The router should stop.</li>
      </ol>
      <p>If it doesn't stop, always use its own switch after an alarm, Stop or Abort.</p>`,
    actions: [{
      caption: "OK",
      cls: "js-dialog-close primary",
      onclick: function() {}
    }]
  });
}

// Before a job runs. Returns the lines for the checklist, all of them are problems
function routerOffProblems(source) {
  const problems = [];
  if (!laststatus || laststatus.comms.connectionStatus < 1) return problems;
  if (laststatus.machine.modals.positionLost && parseInt(grblParams.$22) > 0) {
    problems.push("An alarm may have made the machine lose its place. <b>Home the machine</b>, then check X0 Y0 and Z0.");
  }
  if (laststatus.machine.firmware.platform == 'grblHAL' && parseInt(grblParams.$9) & 2) {
    const line = RouterSpeed.startWithoutSpeed(source);
    if (line) problems.push("The job starts the router without a speed" + (jobGuardHasLines(source) ? " (line " + line + ")" : "") +
      ", so <b>the router would stay off</b> ($9). Add a speed, such as M3 S1000.");
  }
  return problems;
}

setInterval(routerOffTick, 1000);
