// Tells when a newer build of this version is out. It never installs anything by itself, and it does not look at the
// releases of OpenBuilds: their update would replace this version, with all its guides and checks.

$(document).ready(function() {
  setTimeout(checkUpdate, 3000);
});

// "1.0.390-test.12" or "test-12": 12. False for a version that was not built by GitHub
function buildNumber(text) {
  var match = /test[.-](\d+)$/.exec(text || '');
  return match ? parseInt(match[1]) : false;
}

function checkUpdate() {
  var current = laststatus ? buildNumber(laststatus.driver.version) : false;
  if (current === false) return;
  $.getJSON("https://api.github.com/repos/JasonTiraDev/OpenBuilds-CONTROL/releases?per_page=10").done(function(releases) {
    var newest = Math.max.apply(null, releases.map(function(release) {
      return buildNumber(release.tag_name) || 0
    }).concat(0));
    if (newest > current) {
      printLog("<span class='fg-darkRed'>[ update ] </span><span class='fg-green'>Test version " + newest + " is out, and you have " + current + ". Download it from https://github.com/JasonTiraDev/OpenBuilds-CONTROL/releases</span>");
    } else {
      printLog("<span class='fg-darkRed'>[ update ] </span><span class='fg-green'>This is the newest test version (" + current + ")</span>");
    }
  });
}
