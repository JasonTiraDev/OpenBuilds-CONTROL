"use strict";

// Tells when a newer test version of Guided CNC is out. It never installs anything by itself, and it does not look at
// the releases of Groove Control: their update would replace this version, with all its guides and checks.

const RELEASES_URL = "github.com/JasonTiraDev/OpenBuilds-CONTROL/releases";

// "1.1.0-test.12" or "guided-cnc-12": 12. The other releases in that repository are of another app
function buildNumber(text) {
  const match = /^(?:\d+\.\d+\.\d+-test\.|guided-cnc-)(\d+)$/.exec(text);
  return match ? parseInt(match[1]) : undefined;
}

function checkForUpdate(current) {
  $.getJSON("https://api.github.com/repos/JasonTiraDev/OpenBuilds-CONTROL/releases?per_page=100", function(releases) {
    const newest = Math.max(0, ...releases.map((release) => buildNumber(release.tag_name) || 0));
    if (newest > current) {
      printLogModern('', "update", "Test version " + newest + " is out, and you have " + current + ". Download it from https://" + RELEASES_URL, "fg-darkRed");
    } else {
      printLogModern('', "update", "This is the newest test version (" + current + ")", "fg-darkGreen");
    }
  });
}

function setChangelog(changelogText) {
  let closeUl = false;
  let firstLine = false;
  let template = "";
  for (let line of changelogText.split('\n')) {
    if (line[0] == '*') {
      if (!closeUl) {
        template += firstLine ? '<ul style="padding-bottom:4px; padding-left:6px; margin:0px;">\n' : '<ul style="padding-top:4px; padding-bottom:4px; padding-left:6px; margin:0px;">\n';
        closeUl = true;
      }
      firstLine = false;
      line = line.substr(1);
      let colon = line.indexOf(':');
      if (colon >= 0 && colon < 20) {
        line = "<b>" + escapeHTML(line.slice(0, colon + 1)) + "</b>" + escapeHTML(line.slice(colon + 1));
      } else {
        line = escapeHTML(line);
      }
      template += '<li>' + line + '</li>\n';
      continue;
    }

    if (closeUl) {
      template += '</ul>\n';
      closeUl = false;
    }

    if (line[0] == 'v') {
      template += '<b style="line-height:2rem;">' + line + '</b><br>\n';
      firstLine = true;
    } else if (line.length > 0) {
      template += line + '<br>\n';
      firstLine = false;
    }
  }
  if (!closeUl) {
    template += '<ul><br>\n';
  }

  $('#changelog').html(template);
}

function updatesFirstStatus(status) {
  const current = buildNumber(status.driver.version);
  if (!status.misc.enableUpdates) {
    printLogModern('', "update", "The check for software updates is disabled.", "fg-darkRed");
  } else if (current) { // not for a version that runs from its source code
    checkForUpdate(current);
  }
}
