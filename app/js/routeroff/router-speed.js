// Finds out if a job starts the router without a speed. No user interface in here

(function() {
  // Returns the number of the first line with M3 or M4 while S is 0 or was never given, or 0 if there is none
  function startWithoutSpeed(gcode) {
    var speed = 0;
    var lines = gcode.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].split(';')[0].replace(/\([^)]*\)?/g, '').toUpperCase();
      if (line.trim()[0] == '$') continue;
      var word = line.match(/S\s*(\d*\.?\d+)/);
      if (word) speed = parseFloat(word[1]);
      if (!(speed > 0) && /M0*[34](?![\d.])/.test(line)) return i + 1;
    }
    return 0;
  }

  var api = { startWithoutSpeed: startWithoutSpeed };
  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.RouterSpeed = api;
  else module.exports = api;
})();
