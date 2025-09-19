const video = document.getElementById('video');
const overlay = document.getElementById('overlay');
const ctx = overlay.getContext('2d');

let emotionChart;
let frameCounter = 0;
const miniChartsMap = {};
const faceDotPositions = {};
const SMOOTH_FACTOR = 0.25;
const DETECTION_INTERVAL = 200;
let lastDetectionTime = 0;
const SESSION_CHART_MAX = 30;
const MINI_CHART_MAX = 20;

const EMOTION_COLORS = {
  happy: '#f7e24c',
  sad: '#3b82f6',
  angry: '#ef4444',
  surprised: '#fb923c',
  neutral: '#ffffff',
  fearful: '#8b5cf6',
  disgusted: '#10b981'
};

function updateOverlaySize() {
  const rect = video.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;
  overlay.width = w;
  overlay.height = h;
}

Promise.all([
  faceapi.nets.tinyFaceDetector.loadFromUri('./models'),
  faceapi.nets.faceLandmark68Net.loadFromUri('./models'),
  faceapi.nets.faceExpressionNet.loadFromUri('./models')
]).then(startVideo);

function startVideo() {
  navigator.mediaDevices.getUserMedia({ video: true })
    .then(stream => {
      video.srcObject = stream;
      video.addEventListener('loadedmetadata', updateOverlaySize);
      window.addEventListener('resize', updateOverlaySize);
    })
    .catch(err => console.error(err));
}

video.addEventListener('play', () => {
  updateOverlaySize();
  setupSessionChart();

  (function loop() {
    detectFaces();
    requestAnimationFrame(loop);
  })();
});

async function detectFaces() {
  const now = Date.now();
  if (now - lastDetectionTime < DETECTION_INTERVAL) return;
  lastDetectionTime = now;

  const detections = await faceapi
    .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
    .withFaceLandmarks()
    .withFaceExpressions();

  ctx.clearRect(0, 0, overlay.width, overlay.height);

  if (!detections.length) {
    updateLeaderboard([]);
    return;
  }

  const resized = faceapi.resizeResults(detections, {
    width: overlay.width,
    height: overlay.height
  });

  ctx.save();

  // ✅ Flip canvas horizontally (mirrors shapes, not text)
  ctx.translate(overlay.width, 0);
  ctx.scale(-1, 1);

  faceapi.draw.drawDetections(overlay, resized);
  faceapi.draw.drawFaceLandmarks(overlay, resized);

  ctx.restore();

  frameCounter++;

  resized.forEach((det, i) => {
    const box = det.detection.box;
    const emotions = det.expressions || {};
    const dominant = Object.keys(emotions).reduce((a, b) => emotions[a] > emotions[b] ? a : b, 'neutral');

    const faceId = `Face${i + 1}`;
    const targetX = overlay.width - (box.x + box.width / 2); // ✅ mirror X manually
    const targetY = Math.max(12, box.y - 14);

    if (!faceDotPositions[faceId]) faceDotPositions[faceId] = { x: targetX, y: targetY };
    else {
      faceDotPositions[faceId].x += (targetX - faceDotPositions[faceId].x) * SMOOTH_FACTOR;
      faceDotPositions[faceId].y += (targetY - faceDotPositions[faceId].y) * SMOOTH_FACTOR;
    }

    const { x, y } = faceDotPositions[faceId];

    // Dot
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fillStyle = EMOTION_COLORS[dominant] || '#fff';
    ctx.fill();

    // Label (normal orientation)
    ctx.font = '14px Arial';
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText(dominant, x, y - 12);
  });

  updateLeaderboard(resized);
  updateSessionChart(resized);
  updateMiniCharts(resized);
}

function updateLeaderboard(detections) {
  const list = document.getElementById('leaderboard-list');
  list.innerHTML = '';
  detections.forEach((det, i) => {
    const emotions = det.expressions || {};
    const dominant = Object.keys(emotions).reduce((a, b) => emotions[a] > emotions[b] ? a : b, 'neutral');
    const li = document.createElement('li');
    li.textContent = `Face ${i + 1}: ${dominant}`;
    list.appendChild(li);
  });
}

function setupSessionChart() {
  const ctxChart = document.getElementById('emotionChart').getContext('2d');
  emotionChart = new Chart(ctxChart, {
    type: 'line',
    data: {
      labels: [],
      datasets: [
        { label: 'Happy', borderColor: EMOTION_COLORS.happy, data: [], fill: false },
        { label: 'Sad', borderColor: EMOTION_COLORS.sad, data: [], fill: false },
        { label: 'Angry', borderColor: EMOTION_COLORS.angry, data: [], fill: false },
        { label: 'Surprised', borderColor: EMOTION_COLORS.surprised, data: [], fill: false },
        { label: 'Neutral', borderColor: EMOTION_COLORS.neutral, data: [], fill: false }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      scales: { y: { beginAtZero: true, max: 1 } }
    }
  });
}

function updateSessionChart(detections) {
  if (!detections.length || !emotionChart) return;
  const emotions = detections[0].expressions || {};
  const t = frameCounter;

  emotionChart.data.labels.push(t);
  emotionChart.data.datasets[0].data.push(emotions.happy || 0);
  emotionChart.data.datasets[1].data.push(emotions.sad || 0);
  emotionChart.data.datasets[2].data.push(emotions.angry || 0);
  emotionChart.data.datasets[3].data.push(emotions.surprised || 0);
  emotionChart.data.datasets[4].data.push(emotions.neutral || 0);

  if (emotionChart.data.labels.length > SESSION_CHART_MAX) {
    emotionChart.data.labels.shift();
    emotionChart.data.datasets.forEach(ds => ds.data.shift());
  }
  emotionChart.update('none');
}

function updateMiniCharts(detections) {
  const container = document.getElementById('mini-charts');

  Object.keys(miniChartsMap).forEach(faceId => {
    const idx = parseInt(faceId.replace('Face', ''), 10);
    if (idx > detections.length) {
      miniChartsMap[faceId].chart.destroy();
      miniChartsMap[faceId].container.remove();
      delete miniChartsMap[faceId];
    }
  });

  detections.forEach((det, i) => {
    const faceId = `Face${i + 1}`;
    if (!miniChartsMap[faceId]) {
      const div = document.createElement('div');
      div.className = 'mini-chart-container';
      const canvas = document.createElement('canvas');
      div.appendChild(canvas);
      container.appendChild(div);

      const chartObj = new Chart(canvas.getContext('2d'), {
        type: 'line',
        data: {
          labels: [],
          datasets: [
            { label: 'Happy', borderColor: EMOTION_COLORS.happy, data: [], fill: false },
            { label: 'Sad', borderColor: EMOTION_COLORS.sad, data: [], fill: false },
            { label: 'Angry', borderColor: EMOTION_COLORS.angry, data: [], fill: false },
            { label: 'Surprised', borderColor: EMOTION_COLORS.surprised, data: [], fill: false },
            { label: 'Neutral', borderColor: EMOTION_COLORS.neutral, data: [], fill: false }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false, animation: false, scales: { y: { beginAtZero: true, max: 1 } } }
      });

      miniChartsMap[faceId] = { chart: chartObj, container: div };
    }

    const emotions = det.expressions || {};
    const c = miniChartsMap[faceId].chart;

    c.data.labels.push(frameCounter);
    c.data.datasets[0].data.push(emotions.happy || 0);
    c.data.datasets[1].data.push(emotions.sad || 0);
    c.data.datasets[2].data.push(emotions.angry || 0);
    c.data.datasets[3].data.push(emotions.surprised || 0);
    c.data.datasets[4].data.push(emotions.neutral || 0);

    if (c.data.labels.length > MINI_CHART_MAX) {
      c.data.labels.shift();
      c.data.datasets.forEach(ds => ds.data.shift());
    }
    c.update('none');
  });
}
