// keepAwake.js stops the computer from going to sleep by itself while a machine is connected. Sleep cuts the USB
// connection in the middle of a job. Closing the lid of a laptop can't be prevented, so sleep is written to the console

import {
  app as electronApp,
  powerMonitor,
  powerSaveBlocker,
} from 'electron';

import {
  debug_log,
  status,
} from './core.js';

import {
  serverEmitOutput
} from './server.js';

import {
  addPortOpenHandler,
  addPortCloseHandler,
} from './grblPort.js';

let blocker = undefined;

function allowSleep() {
  if (blocker !== undefined) {
    powerSaveBlocker.stop(blocker);
    blocker = undefined;
    debug_log("The computer may sleep again");
  }
}

function preventSleep() {
  allowSleep();
  blocker = powerSaveBlocker.start('prevent-app-suspension');
  debug_log("Keeping the computer awake");
}

function report(text) {
  if (status.comms.connectionStatus > 0) {
    serverEmitOutput({
      command: 'computer',
      response: text,
      type: 'error'
    });
  }
}

function initKeepAwake() {
  addPortOpenHandler(preventSleep);
  addPortCloseHandler(allowSleep);
  electronApp.whenReady().then(() => {
    powerMonitor.on('suspend', () => report("The computer goes to sleep. That can cut the connection to the machine"));
    powerMonitor.on('resume', () => report("The computer woke up"));
  });
}

export {
  initKeepAwake,
};
