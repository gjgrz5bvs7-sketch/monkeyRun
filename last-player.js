// آخر لاعب: يرجع الوقت إلى دقيقتين ويشغل الصوت مرة وحدة في كل جولة
const lastPlayerMusic = new Audio('last-player.mp3');
let lastPlayerStarted = false;

// المتصفح يمنع الصوت قبل أول ضغطة، فنجهزه مع أول لمسة
addEventListener('pointerdown', () => {
  lastPlayerMusic.muted = true;
  lastPlayerMusic.play().then(() => {
    lastPlayerMusic.pause();
    lastPlayerMusic.currentTime = 0;
    lastPlayerMusic.muted = false;
  }).catch(() => { lastPlayerMusic.muted = false; });
}, { once: true });

// نادها كل ما تغير عدد الهاربين. setTime دالة تغير وقت لعبتك (بالثواني)
function checkLastPlayer(aliveRunners, setTime) {
  if (aliveRunners !== 1 || lastPlayerStarted) return;
  lastPlayerStarted = true;
  setTime(120);
  lastPlayerMusic.currentTime = 0;
  lastPlayerMusic.play().catch(() => {});
}

// نادها عند بداية أو نهاية الجولة
function resetLastPlayer() {
  lastPlayerStarted = false;
  lastPlayerMusic.pause();
  lastPlayerMusic.currentTime = 0;
}
