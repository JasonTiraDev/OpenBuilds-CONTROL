// Watches if the machine settings were read completely. If not, it reads them again, and until they are complete the
// guided tools don't move the machine and no backup is made. Calculations are in settings-check.js

const SETTINGS_CHECK_TRIES = 3;

var settingsCheck = {
  tries: 0,
  since: 0, // when the list was first seen incomplete
};

function settingsCheckKnown() {
  const known = getSettingObject('knownGrblSettings', { id: '', keys: [] });
  const firmware = laststatus.machine.firmware;
  const id = firmware.platform + ' ' + firmware.version;
  return known.id == id ? known : { id: id, keys: [] };
}

// Returns the settings that are missing or garbled, empty if all are there
function settingsCheckMissing() {
  if (!laststatus || laststatus.comms.connectionStatus < 1 || laststatus.machine.firmware.platform == 'FluidNC') return [];
  return SettingsCheck.missing(grblParams, settingsCheckKnown().keys);
}

function settingsCheckProblem() {
  const missing = settingsCheckMissing();
  const what = missing.length ? 'Part of the machine settings did not arrive: ' + SettingsCheck.describe(missing) + '. ' :
    'The machine travel ($130, $131, $132) is not known. ';
  return what + (settingsCheck.tries < SETTINGS_CHECK_TRIES ? 'Reading them again...' :
    'Try another USB cable, straight into the computer. Then disconnect and connect again.');
}

function settingsCheckTick() {
  if (!laststatus || laststatus.comms.connectionStatus < 1) {
    settingsCheck.tries = 0;
    settingsCheck.since = 0;
    return;
  }
  if (laststatus.comms.connectionStatus != 2 || laststatus.comms.runStatus != 'Idle') return;

  const missing = settingsCheckMissing();
  const known = settingsCheckKnown();
  const keys = SettingsCheck.numbered(grblParams);
  if (!missing.length) {
    if (keys.some((key) => !known.keys.includes(key))) {
      setSettingObject('knownGrblSettings', { id: known.id, keys: keys });
    }
    if (settingsCheck.tries > 0) {
      printLogModern('', 'settings', 'All machine settings are here now', 'fg-darkGreen');
      if (Object.keys(editedGrblParams).length == 0) grblPopulate();
    }
    settingsCheck.tries = 0;
    settingsCheck.since = 0;
    return;
  }

  // The first reading after connecting may still be under way
  const now = Date.now();
  if (!settingsCheck.since) settingsCheck.since = now;
  if (now - settingsCheck.since < 3000) return;
  if (settingsCheck.tries < SETTINGS_CHECK_TRIES) {
    settingsCheck.tries++;
    settingsCheck.since = now;
    printLogModern('', 'settings', 'Part of the machine settings did not arrive (' + SettingsCheck.describe(missing) + '). Reading them again', 'fg-red');
    sendGcode('$$');
  } else if (!missing.some(SettingsCheck.isEssential)) {
    // Never there in several readings, so this firmware no longer has them
    setSettingObject('knownGrblSettings', { id: known.id, keys: keys });
  }
}

setInterval(settingsCheckTick, 1000);
