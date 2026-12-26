// What all guide windows share. How they look is in css/guide.css

// Large or compact text, for all guide windows together. Without an argument: true if it is compact
function guideCompact(change) {
  if (change !== undefined) {
    localStorage.setItem('guideTextSize', change ? 'compact' : 'large');
    guideShowTextSize();
  }
  return localStorage.getItem('guideTextSize') == 'compact';
}

function guideShowTextSize() {
  $('html').toggleClass('guide-compact', guideCompact());
  $('.guideTextSize').html("<i class='fas fa-fw fa-text-height'></i> " + (guideCompact() ? 'Larger text' : 'Smaller text'));
}

// Call this right after the window is made. body = something inside of it.
// Puts it at the top of the screen, and its Stop button in the bar at the bottom: that bar does not scroll away.
function guideReady(body) {
  var dialog = $(body).closest('.dialog');
  dialog.css('top', '10px');
  dialog.find('.dialog-actions').prepend(dialog.find('.guideStop'));
  $('<button type="button" class="button small guideTextSize"></button>').appendTo(dialog.find('.dialog-title')).on('click', function() {
    guideCompact(!guideCompact());
  });
  guideShowTextSize();
}

guideShowTextSize();
