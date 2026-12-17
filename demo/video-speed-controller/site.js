// The demo course page's own player code (part of the test page, not of the extension).
(function () {
  var v = document.getElementById('lecture'), seen = 0;
  document.getElementById('playBtn').addEventListener('click', function () { v.play(); });
  document.getElementById('siteSpeed').addEventListener('change', function (e) { v.playbackRate = +e.target.value; });
  // Like many players moving to the next part: a new source in the same video element.
  document.getElementById('nextPart').addEventListener('click', function () { var t = v.currentTime; v.src = 'lecture.webm?part=2'; v.play(); });
  document.getElementById('addBonus').addEventListener('click', function () {
    var b = document.createElement('video'); b.id = 'bonusClip'; b.src = 'lecture.webm?bonus=1'; b.muted = true; b.width = 480; b.height = 270;
    document.getElementById('bonus').appendChild(b); b.play();
  });
  document.addEventListener('keydown', function (e) { seen++; document.getElementById('keysSeen').textContent = 'Keys the page saw: ' + seen; });
})();
