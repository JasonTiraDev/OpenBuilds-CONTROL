// routerGuard.js keeps track of the router (or spindle), and switches it off after a reset that left it running.
//
// grblHAL for the ESP32 (BlackBox X32) from 2023-05-01 until 2023-05-10 has a bug: a reset (an alarm, Stop, Abort) no longer
// clears the output that switches the router's relay, but the controller does report M5. Another M5 does nothing then,
// because the state doesn't change. M3 followed by M5 does. With bit 1 of $9 set, a reset switches the output off as well.

const FIRST_BAD = 230501; // github.com/grblHAL/ESP32, commit 0c0db9a
const FIRST_GOOD = 230511; // commit c8e1736
const OFF_DELAY = 800; // ms after the reset. Clear Alarm sends $X after 500 ms
const OFF_TIMEOUT = 5000; // ms until the controller must have accepted it
const OFF_LINES = ["$X", "M3 S0", "M5"]; // the router is on already, so the M3 doesn't start anything
const ESTOP_ALARM = 10;

// The alarms that don't make the controller lose the position
const SAFE_ALARMS = [0, 2, 4, 5, 12];

// firmware = {driver, driverVersion, spindleFlags}, all as the controller sends them, undefined if not known
function resetLeavesRouterOn(firmware) {
  const version = parseInt(firmware.driverVersion);
  return firmware.driver == "ESP32" && version >= FIRST_BAD && version < FIRST_GOOD && !(parseInt(firmware.spindleFlags) & 2);
}

/*
actions = {
  send: function(lines) {}, // adds the lines to the queue
  canSend: function() {}, // true if the controller takes commands, and no job is running
  staysOn: function() {}, // true if a reset doesn't switch the router off
  onResult: function(off) {}, // after a reset with the router on. false: it may still be running
}
*/
function createRouterGuard(actions) {
  let on = false; // it may be on: M3 or M4 was sent, and nothing has switched it off since
  let seen = false; // the controller reported that it is on
  let modal = false; // what the controller thinks. It ignores M5 if it thinks that the router is off
  let left = false; // a reset left it on
  let stopping = false; // a reset is on its way, so the controller's reports about the router are no longer true
  let forcing = false; // OFF_LINES were sent
  let timer = undefined;

  function clear() {
    clearTimeout(timer);
    on = seen = modal = left = stopping = forcing = false;
  }

  function fail() {
    clearTimeout(timer);
    timer = undefined;
    forcing = false;
    actions.onResult(false);
  }

  function switchOff() {
    if (!left) return;
    if (!actions.canSend()) {
      fail();
      return;
    }
    forcing = true;
    timer = setTimeout(fail, OFF_TIMEOUT);
    actions.send(OFF_LINES);
  }

  return {
    // A line of GCODE is sent
    sent(gcode) {
      if (spindleWord(gcode) > 0) on = true;
    },

    // The controller accepted a line of GCODE, so everything before it is done
    accepted(gcode) {
      const word = spindleWord(gcode);
      if (word > 0) {
        modal = true;
        stopping = false;
        if (!forcing) left = false; // started again
      }
      if (word != 0) return;
      const forced = forcing;
      if (left && !modal) {
        // Somebody asks to switch it off, and the controller ignored it
        if (!timer) switchOff();
        return;
      }
      clear();
      if (forced) actions.onResult(true);
    },

    // A status report
    report(data) {
      const accessories = data.match(/\|A:([^|>]*)/);
      if (accessories && on && !left && !stopping) seen = /[SC]/.test(accessories[1]);
    },

    // An alarm, or a reset was sent
    stopping() {
      stopping = true;
    },

    // The controller was reset. alarm = number of the alarm, if there was one
    reset(alarm) {
      clearTimeout(timer);
      timer = undefined;
      modal = stopping = forcing = false;
      if (!on) return;
      if (!actions.staysOn()) {
        clear();
        return;
      }
      left = true;
      // Only if it did run: M3 must never start a router that was off
      if (seen && alarm != ESTOP_ALARM) timer = setTimeout(switchOff, OFF_DELAY);
      else fail();
    },

    // The port is closed
    closed: clear,
    isOn: () => on,
  };
}

// Returns 1 for M3 and M4, 0 for M5, -1 if there is none of them
function spindleWord(gcode) {
  if (!gcode || gcode.startsWith("$")) return -1;
  const match = gcode.match(/M0*([345])(?![\d.])/i);
  return match ? (match[1] == "5" ? 0 : 1) : -1;
}

export { createRouterGuard, resetLeavesRouterOn, SAFE_ALARMS, OFF_DELAY, OFF_TIMEOUT, OFF_LINES };
