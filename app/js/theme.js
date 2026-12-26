"use strict";

const ThemeData = {
  THEMES: {
    "light": {
      DESCRIPTION: 'Light Mode',
      ICON: 'sun',
      SCENE_BACKGROUND_COLOR: 0xFFFFFF,
      SPRITE_OPACITY: 0.6,
      SKY_TOP_COLOR: 0x0077ff,
      SKY_BOTTOM_COLOR: 0xffffff,
      HEMI_LIGHT_COLOR: {H: 0.6, S: 1.0, L: 0.6},
      GRID_STEP_10_COLOR: 0x888888,
      GRID_STEP_10_OPACITY: 0.15,
      GRID_STEP_100_COLOR: 0x666666,
      GRID_STEP_100_OPACITY: 0.3,
      RULER_COLOR: 0xBBBBBB,
      RULER_OPACITY: 0.30,
      X_RULER_NUMBER_COLOR: "#cc0000",
      X_RULER_LABEL_COLOR: "#ff0000",
      X_AXIS_LINE_COLOR: 0xcc0000,
      Y_RULER_NUMBER_COLOR: "#006600",
      Y_RULER_LABEL_COLOR: "#006600",
      Y_AXIS_LINE_COLOR: 0x00cc00,
      LINE_COLORS: [
        {R: 0, G: 1, B: 0},
        {R: 1, G: 0, B: 0},
        {R: 0, G: 0, B: 1},
        {R: 1, G: 0, B: 1}
      ],
      CONE_COLOR: 0x2845a7,
      CONE_SPECULAR: 0x081f70,
      SIM_CONE_COLOR: 0x28a745,
      SIM_CONE_SPECULAR: 0x08701f,
      HEIGHTMAP_GRID_COLOR1: 0xF6A91C,
      HEIGHTMAP_GRID_COLOR2: 0x1CB9F6,
      HEIGHTMAP_FACE_COLOR: 0x1CB9F6,
      HEIGHTMAP_FACE_OPACITY: 0.3,
    },
    "dark": {
      DESCRIPTION: 'Dark Mode',
      ICON: 'moon',
      SCENE_BACKGROUND_COLOR: 0x202020,
      SPRITE_OPACITY: 0.8,
      SKY_TOP_COLOR: 0x333333,
      SKY_BOTTOM_COLOR: 0x222222,
      HEMI_LIGHT_COLOR: {H: 0.6, S: 0.0, L: 0.1},
      GRID_STEP_10_COLOR: 0x555555,
      GRID_STEP_10_OPACITY: 0.15,
      GRID_STEP_100_COLOR: 0x666666,
      GRID_STEP_100_OPACITY: 0.3,
      RULER_COLOR: 0x555555,
      RULER_OPACITY: 0.30,
      X_RULER_NUMBER_COLOR: "#cc0000",
      X_RULER_LABEL_COLOR: "#ff0000",
      X_AXIS_LINE_COLOR: 0xcc0000,
      Y_RULER_NUMBER_COLOR: "#006600",
      Y_RULER_LABEL_COLOR: "#006600",
      Y_AXIS_LINE_COLOR: 0x00cc00,
      LINE_COLORS: [
        {R: 0, G: 1, B: 0},
        {R: 1, G: 0, B: 0},
        {R: 0, G: 0, B: 1},
        {R: 1, G: 0, B: 1}
       ],
      CONE_COLOR: 0x2845a7,
      CONE_SPECULAR: 0x081f70,
      SIM_CONE_COLOR: 0x28a745,
      SIM_CONE_SPECULAR: 0x08701f,
      HEIGHTMAP_GRID_COLOR1: 0xF6A91C,
      HEIGHTMAP_GRID_COLOR2: 0x1CB9F6,
      HEIGHTMAP_FACE_COLOR: 0x1CB9F6,
      HEIGHTMAP_FACE_OPACITY: 0.3,
    }
  },
  currentThemeId: "light",
  choice: "system", // what the user picked: a theme, or "system" to follow the computer
  SYSTEM: {
    DESCRIPTION: 'Same as the Computer',
    ICON: 'desktop',
  },
  systemDark: window.matchMedia('(prefers-color-scheme: dark)'),

  init: function init() {
    // Not the older "themeId": that was filled in with "light" when nobody had picked anything
    const choice = localStorage.getItem('themeChoice');
    ThemeData.choice = ThemeData.THEMES[choice] ? choice : "system";
    const themeId = ThemeData.resolve(ThemeData.choice);
    ThemeData.currentThemeId = themeId;
    for (let key in ThemeData.THEMES) {
      $('body').removeClass('theme_' + key);
    };
    $('body').addClass('theme_' + themeId);

    $('.theme_btn').removeClass('checked');
    $('.theme_btn_' + ThemeData.choice).addClass('checked');
  },

  resolve: function resolve(choice) {
    return choice == "system" ? (ThemeData.systemDark.matches ? "dark" : "light") : choice;
  },

  getColor: function getColor(key) {
    return ThemeData.THEMES[ThemeData.currentThemeId][key];
  },

  get: function get() {
    return ThemeData.currentThemeId;
  },

  // choice: a theme or "system"
  // quiet: without the splash screen, which covers the Abort button for a moment
  set: function set(choice, quiet) {
    if (choice == "system" || ThemeData.THEMES[choice]) {
      const oldThemeId = ThemeData.currentThemeId;
      localStorage.setItem('themeChoice', choice);
      ThemeData.init();
      if (ThemeData.currentThemeId == oldThemeId) return;

      // Update the 3D view (mostly, gcode movements will keep old colours until gcode is reloaded)
      pauseAnimation = true;
      if (!quiet) {
        resetSplash();
        $('#splash').show();
      }
      if (webgl) {
        while (scene.children.length > 0) {
          disposeGeometryAndRemove(scene.children[0]);
        }

        scene.background = new THREE.Color(Theme.SCENE_BACKGROUND_COLOR);
        cleanupWorkspace();
        drawWorkspace();
      }

      clearSceneFlag = true;
      pauseAnimation = false;
      if (!quiet) animateSplash();
    }
  }
};

const Theme = new Proxy(ThemeData, {
  get: function(theme, key) {
    if (key == "getColor") {
      return ThemeData.getColor;
    } else if (key == "lines") {
      return theme.getColor("LINE_COLORS");
    } else if (key == "get") {
      return theme.get;
    } else if (key == "set") {
      return theme.set;
    }
    return theme.getColor(key);
  }
});
ThemeData.init();

// The computer switched between light and dark. The 3D view is drawn again, so not in the middle of a job
function followSystemTheme() {
  if (ThemeData.choice != "system" || ThemeData.resolve("system") == ThemeData.currentThemeId) return;
  if (laststatus && laststatus.comms.connectionStatus > 2) {
    setTimeout(followSystemTheme, 5000);
    return;
  }
  Theme.set("system", true);
}

function themeDocReady() {
  ThemeData.systemDark.addEventListener('change', followSystemTheme);

  const choices = { system: ThemeData.SYSTEM, ...ThemeData.THEMES };
  for (let themeId in choices) {
    let theme = choices[themeId];
    let menuItem = $('<li><a href="#"><i class="fas fa-fw fa-' + theme.ICON + '"></i> ' + theme.DESCRIPTION + '</a></li>');
    $('#ddTheme').append($(menuItem).addClass(['theme_btn', 'theme_btn_' + themeId]).click(() => Theme.set(themeId)));
    if (themeId != "light" && themeId != "system") {
      $('head').append('<link rel="stylesheet" type="text/css" href="css/themes/' + themeId + '.css">');
    }
  }

  ThemeData.init();
}