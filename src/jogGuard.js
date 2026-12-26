// jogGuard.js keeps the machine from moving when nobody asked for it:
// - a jog that lasts as long as a button is held stops when the window no longer confirms that the button is held
// - a jog cancel is repeated until the machine has stopped
// - it recognizes a move that didn't come from this program

const HOLD_TIMEOUT = 400; // ms without a confirmation. The window confirms every 100 ms
const CANCEL_CHECK = 300; // ms between checks if the machine has stopped
const CANCEL_TRIES = 5;
const FOREIGN_QUIET = 1500; // ms without a command from us, after which a new move can't be ours

/*
actions = {
  stop: function() {}, // stops the jog and clears the queue
  cancel: function() {}, // only sends another jog cancel
  isJogging: function() {}, // true if the controller still reports a jog that isn't followed by other commands
}
*/
function createJogGuard(actions, now = Date.now) {
  let holder = undefined;
  let holdTimer = undefined;
  let cancelTimer = undefined;
  let lastSent = -Infinity;
  let lastState = "";

  function release() {
    clearTimeout(holdTimer);
    holder = undefined;
  }

  function expire() {
    release();
    actions.stop();
  }

  function checkCancel(tries) {
    clearTimeout(cancelTimer);
    cancelTimer = setTimeout(function() {
      if (tries > 0 && actions.isJogging()) {
        actions.cancel();
        checkCancel(tries - 1);
      }
    }, CANCEL_CHECK);
  }

  return {
    // The window with this id confirms that a jog button is held
    hold(id) {
      clearTimeout(holdTimer);
      holder = id;
      holdTimer = setTimeout(expire, HOLD_TIMEOUT);
    },

    // The connection to the window with this id is lost
    lost(id) {
      if (holder !== undefined && holder === id) expire();
    },

    // A jog cancel was sent
    canceled() {
      release();
      checkCancel(CANCEL_TRIES);
    },

    // Anything other than a status request was sent to the controller
    sent(text) {
      lastSent = now();
      if (text.startsWith("$J")) clearTimeout(cancelTimer); // a new jog, not the one that was canceled
    },

    // The controller reported its state. Returns true if it started a move that isn't ours.
    // busy: we have commands or a job that the controller hasn't finished
    onState(state, busy) {
      const started = lastState == "Idle" && ["Jog", "Run", "Home"].includes(state);
      lastState = state;
      return started && !busy && now() - lastSent > FOREIGN_QUIET;
    },

    // The port is closed
    reset() {
      release();
      clearTimeout(cancelTimer);
      lastState = "";
    },
  };
}

export {
  createJogGuard,
  HOLD_TIMEOUT,
}
