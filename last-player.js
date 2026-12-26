// آخر لاعب: يرجع الوقت إلى دقيقتين ويشغل الصوت مرة وحدة في كل جولة
const lastPlayerMusic = new Audio('last-player.mp3');
let lastPlayerStarted = false;

// الجوال والآيباد ما يسمحون بالصوت إلا بعد لمسة كاملة (touchend أو click)، مو pointerdown
let lastPlayerUnlocked = false;
function unlockLastPlayer() {
  if (lastPlayerStarted) {            // الصوت المفروض شغال: إذا المتصفح منعه، شغله مع هذي اللمسة
    if (lastPlayerMusic.paused && !lastPlayerMusic.ended) lastPlayerMusic.play().catch(() => {});
    return;
  }
  if (lastPlayerUnlocked) return;
  lastPlayerMusic.muted = true;
  lastPlayerMusic.play().then(() => {
    lastPlayerUnlocked = true;
    if (!lastPlayerStarted) { lastPlayerMusic.pause(); lastPlayerMusic.currentTime = 0; }
    lastPlayerMusic.muted = false;
  }).catch(() => { lastPlayerMusic.muted = false; });
}
for (const type of ['click', 'touchend', 'keydown']) addEventListener(type, unlockLastPlayer, true);

// نادها كل ما تغير عدد الهاربين. setTime دالة تغير وقت لعبتك (بالثواني)
function checkLastPlayer(aliveRunners, setTime) {
  if (aliveRunners !== 1 || lastPlayerStarted) return;
  lastPlayerStarted = true;
  setTime(120);
  lastPlayerMusic.muted = false;
  lastPlayerMusic.currentTime = 0;
  lastPlayerMusic.play().catch(() => {});
}

// نادها عند بداية أو نهاية الجولة
function resetLastPlayer() {
  lastPlayerStarted = false;
  lastPlayerMusic.pause();
  lastPlayerMusic.currentTime = 0;
}
