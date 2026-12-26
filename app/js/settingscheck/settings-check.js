// Is the list of machine settings ($$) complete? Part of the reply can get lost on the way from the machine.
// Calculations only, so it can run in the tests

(function() {
  // Without these the machine travel, homing and speeds are not known
  var essential = [20, 21, 22, 23, 24, 25, 27, 100, 101, 102, 110, 111, 112, 120, 121, 122, 130, 131, 132].map(function(n) { return '$' + n; });

  function numbered(params) {
    return Object.keys(params).filter(function(key) { return /^\$\d+$/.test(key); });
  }

  // params: the settings that were read, known: the keys that this firmware listed before.
  // Returns the keys that are missing or have no number where one belongs
  function missing(params, known) {
    var bad = essential.filter(function(key) { return !/^-?\d+(\.\d+)?$/.test(String(params[key]).trim()); });
    (known || []).forEach(function(key) {
      if (params[key] === undefined && bad.indexOf(key) < 0) bad.push(key);
    });
    return bad.sort(function(a, b) { return a.substr(1) - b.substr(1); });
  }

  function isEssential(key) {
    return essential.indexOf(key) >= 0;
  }

  // The text for a list like $37, $39, $40, ... $341
  function describe(keys) {
    return keys.length > 4 ? keys.length + ' settings between ' + keys[0] + ' and ' + keys[keys.length - 1] : keys.join(', ');
  }

  var api = { missing: missing, isEssential: isEssential, describe: describe, numbered: numbered };
  // The app window has a module object as well (nodeIntegration), so look for a window first
  if (typeof window !== 'undefined') window.SettingsCheck = api;
  else module.exports = api;
})();
