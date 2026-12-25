// update.js handles the changelog and the setting for the update check. The check itself is in app/js/updates.js

const MAX_CHANGELOG_LINES = 16;

// System dependencies
import fs from 'fs';
import path from 'path';

// App dependencies
import {
  rootDir,
  debug_log,
  status,
  persistentConfig,
  savePersistentConfig,
} from './core.js';

import {
  addConnectionHandler,
  addDocReadyHandler,
} from './server.js';


// Global variables
var changelogText = "";

function onConnection(socket) {
  socket.on('enableUpdates', function(enable) {
    persistentConfig.enableUpdates = enable;
    status.misc.enableUpdates = enable;
    savePersistentConfig();
  });
}

function onDocReady(result) {
  result.changelogText = changelogText;
}

export function initUpdate() {
  addConnectionHandler(onConnection);
  addDocReadyHandler(onDocReady);
  status.misc.enableUpdates = persistentConfig.enableUpdates;

  try {
    const changelog = path.join(rootDir, "CHANGELOG.txt");
    let text = fs.readFileSync(changelog, 'utf8');
    text = text.split(/\r?\n/, MAX_CHANGELOG_LINES + 10);

    // cut off the line count at next new section after the first MAX_CHANGELOG_LINES lines, trim empty lines at the end
    let length = MAX_CHANGELOG_LINES;
    for (let i = MAX_CHANGELOG_LINES; i < text.length; i++) {
      if (text[i][0] == 'v') {
        break;
      }
      if (text[i].length > 0) {
        length = i + 1;
      }
    }
    text.length = length;

    changelogText = text.join('\n');
  } catch (err) {
    debug_log(err);
  }
}
