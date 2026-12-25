// What all guide windows share. How they look is in css/guide.css

// Call this right after the window is made. body = something inside of it.
// Puts it at the top of the screen, and its Stop button in the bar at the bottom: that bar does not scroll away.
function guideReady(body) {
  var dialog = $(body).closest('.dialog');
  dialog.css('top', '10px');
  dialog.find('.dialog-actions').prepend(dialog.find('.guideStop'));
}
