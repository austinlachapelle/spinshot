const elements = {
  video: document.querySelector("#video"),
  overlay: document.querySelector("#overlay"),
  emptyState: document.querySelector("#emptyState"),
  cameraStatus: document.querySelector("#cameraStatus"),
  startCamera: document.querySelector("#startCamera"),
  recordButton: document.querySelector("#recordButton"),
  videoUpload: document.querySelector("#videoUpload"),
  analyzeButton: document.querySelector("#analyzeButton"),
  modeButtons: [...document.querySelectorAll("[data-mode]")],
  speedLabel: document.querySelector("#speedLabel"),
  resultLabel: document.querySelector("#resultLabel"),
  distanceLabel: document.querySelector("#distanceLabel"),
  distanceFeet: document.querySelector("#distanceFeet"),
  frameRate: document.querySelector("#frameRate"),
  sensitivity: document.querySelector("#sensitivity"),
  spinAssist: document.querySelector("#spinAssist"),
  manualSpinWrap: document.querySelector("#manualSpinWrap"),
  manualSpin: document.querySelector("#manualSpin"),
  voiceToggle: document.querySelector("#voiceToggle"),
  mphValue: document.querySelector("#mphValue"),
  spinValue: document.querySelector("#spinValue"),
  pitchType: document.querySelector("#pitchType"),
  confidenceValue: document.querySelector("#confidenceValue"),
  traceList: document.querySelector("#traceList"),
};

const state = {
  mode: "pitch",
  stream: null,
  recorder: null,
  chunks: [],
  lastObjectUrl: null,
  lastAnalysis: null,
  distanceWasEdited: false,
};

const FT_PER_SECOND_TO_MPH = 0.6818181818;
const MAX_ANALYSIS_FRAMES = 560;

elements.startCamera.addEventListener("click", startCamera);
elements.recordButton.addEventListener("click", toggleRecording);
elements.videoUpload.addEventListener("change", handleUpload);
elements.analyzeButton.addEventListener("click", analyzeCurrentClip);
elements.distanceFeet.addEventListener("input", () => {
  state.distanceWasEdited = true;
  reclassifyFromInputs();
});
elements.frameRate.addEventListener("input", reclassifyFromInputs);
elements.manualSpin.addEventListener("input", reclassifyFromInputs);
elements.spinAssist.addEventListener("change", () => {
  elements.manualSpinWrap.classList.toggle("hidden", elements.spinAssist.value !== "manual");
  reclassifyFromInputs();
});
elements.video.addEventListener("loadedmetadata", () => {
  elements.analyzeButton.disabled = false;
  drawGuide();
});
window.addEventListener("resize", () => {
  if (state.lastAnalysis?.track?.length) {
    drawTrackOverlay(state.lastAnalysis.track);
  } else {
    drawGuide();
  }
});

elements.modeButtons.forEach((button) => {
  button.addEventListener("click", () => setMode(button.dataset.mode));
});

drawGuide();

function setMode(mode) {
  state.mode = mode;
  elements.modeButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === mode);
  });

  const isPitch = mode === "pitch";
  elements.speedLabel.textContent = isPitch ? "Pitch speed" : "Exit velocity";
  elements.resultLabel.textContent = isPitch ? "Pitch estimate" : "Contact grade";
  elements.distanceLabel.textContent = isPitch ? "Flight distance" : "Tracked distance";

  if (!state.distanceWasEdited) {
    elements.distanceFeet.value = isPitch ? "60.5" : "55";
  }

  if (!isPitch) {
    elements.spinValue.textContent = "--";
  }

  reclassifyFromInputs();
}

async function startCamera() {
  try {
    if (state.stream) {
      stopStream();
    }

    const constraints = {
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 240, min: 60 },
      },
    };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    state.stream = stream;
    elements.video.srcObject = stream;
    elements.video.controls = false;
    await elements.video.play();
    elements.emptyState.classList.add("hidden");
    elements.recordButton.disabled = !window.MediaRecorder;
    elements.analyzeButton.disabled = true;
    setStatus("Camera ready", "active");
    drawGuide();

    if (!window.MediaRecorder) {
      addTrace([
        ["Camera", "Live preview only"],
        ["Recording", "Use Upload on this browser"],
      ]);
    }
  } catch (error) {
    setStatus("Camera blocked", "");
    addTrace([
      ["Camera", "Permission needed"],
      ["Error", error.message || "Unable to start camera"],
    ]);
  }
}

function toggleRecording() {
  if (!state.stream || !window.MediaRecorder) {
    return;
  }

  if (state.recorder?.state === "recording") {
    state.recorder.stop();
    return;
  }

  const mimeType = getSupportedMimeType();
  state.chunks = [];
  state.recorder = new MediaRecorder(state.stream, mimeType ? { mimeType } : undefined);

  state.recorder.addEventListener("dataavailable", (event) => {
    if (event.data?.size) {
      state.chunks.push(event.data);
    }
  });

  state.recorder.addEventListener("stop", () => {
    const blob = new Blob(state.chunks, { type: state.recorder.mimeType || "video/webm" });
    loadVideoBlob(blob);
    elements.recordButton.classList.remove("recording");
    elements.recordButton.querySelector("span").textContent = "Record";
    setStatus("Clip ready", "active");
  });

  state.recorder.start();
  elements.recordButton.classList.add("recording");
  elements.recordButton.querySelector("span").textContent = "Stop";
  setStatus("Recording", "recording");
  addTrace([
    ["Recording", "Active"],
    ["Target clip", "2 to 5 seconds"],
  ]);
}

function handleUpload(event) {
  const [file] = event.target.files;
  if (!file) {
    return;
  }

  stopStream();
  loadVideoBlob(file);
  setStatus("Clip loaded", "active");
}

function loadVideoBlob(blob) {
  if (state.lastObjectUrl) {
    URL.revokeObjectURL(state.lastObjectUrl);
  }

  state.lastObjectUrl = URL.createObjectURL(blob);
  elements.video.srcObject = null;
  elements.video.src = state.lastObjectUrl;
  elements.video.controls = true;
  elements.emptyState.classList.add("hidden");
  elements.analyzeButton.disabled = false;
  state.lastAnalysis = null;
  resetMetrics();
  drawGuide();
}

function getSupportedMimeType() {
  const types = [
    "video/mp4;codecs=h264",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  return types.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

async function analyzeCurrentClip() {
  if (!Number.isFinite(elements.video.duration) || elements.video.duration <= 0) {
    addTrace([
      ["Analysis", "Record or upload a clip"],
      ["Duration", "Unavailable"],
    ]);
    return;
  }

  const settings = getSettings();
  elements.analyzeButton.disabled = true;
  elements.analyzeButton.querySelector("span").textContent = "Scanning";
  setStatus("Analyzing", "recording");
  resetMetrics("...");
  addTrace([
    ["Analysis", "Scanning frames"],
    ["Mode", state.mode === "pitch" ? "Pitch" : "Exit velocity"],
  ]);

  try {
    const analysis = await analyzeVideo(elements.video, settings, (progress) => {
      addTrace([
        ["Analysis", `${Math.round(progress * 100)}%`],
        ["Frames", "Tracking ball"],
      ]);
    });

    state.lastAnalysis = analysis;
    renderAnalysis(analysis);
    setStatus("Analysis ready", "active");
  } catch (error) {
    setStatus("Analysis failed", "");
    resetMetrics();
    addTrace([
      ["Analysis", "Could not finish"],
      ["Error", error.message || "Unknown error"],
    ]);
  } finally {
    elements.analyzeButton.disabled = false;
    elements.analyzeButton.querySelector("span").textContent = "Analyze";
  }
}

function getSettings() {
  const distanceFeet = clamp(parseFloat(elements.distanceFeet.value) || 60.5, 1, 150);
  const requestedFps = parseFloat(elements.frameRate.value);
  const spinAssist = elements.spinAssist.value;
  const manualSpin = parseFloat(elements.manualSpin.value);

  return {
    mode: state.mode,
    distanceFeet,
    requestedFps: Number.isFinite(requestedFps) ? clamp(requestedFps, 24, 480) : null,
    sensitivity: parseFloat(elements.sensitivity.value) || 32,
    spinAssist,
    manualSpin: Number.isFinite(manualSpin) ? clamp(manualSpin, 0, 5000) : null,
  };
}

async function analyzeVideo(video, settings, onProgress) {
  await waitForMetadata(video);
  video.pause();

  const originalTime = video.currentTime || 0;
  const width = video.videoWidth;
  const height = video.videoHeight;
  const duration = Math.min(video.duration, 12);

  if (!width || !height) {
    throw new Error("Video dimensions are unavailable");
  }

  const targetWidth = Math.min(640, width);
  const scale = targetWidth / width;
  const targetHeight = Math.round(height * scale);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const sampleFps = chooseSampleRate(duration, settings.requestedFps);
  const step = 1 / sampleFps;
  const frameCount = Math.min(Math.ceil(duration / step), MAX_ANALYSIS_FRAMES);
  const adjustedStep = duration / frameCount;
  const observations = [];
  let previousGray = null;

  for (let index = 0; index <= frameCount; index += 1) {
    const time = Math.min(duration, index * adjustedStep);
    await seekTo(video, time);
    context.drawImage(video, 0, 0, targetWidth, targetHeight);
    const image = context.getImageData(0, 0, targetWidth, targetHeight);
    const gray = toGray(image.data);

    let candidate = null;
    if (previousGray) {
      candidate = detectBall(image.data, gray, previousGray, targetWidth, targetHeight, settings);
      if (candidate) {
        const spinSignal = estimateSpinSignal(image.data, targetWidth, targetHeight, candidate, settings);
        candidate = {
          ...candidate,
          time,
          nx: candidate.x / targetWidth,
          ny: candidate.y / targetHeight,
          nr: candidate.radius / targetWidth,
          angle: spinSignal.angle,
          seamScore: spinSignal.score,
        };
      }
    }

    observations.push({ time, candidate });
    previousGray = gray;

    if (index % 18 === 0) {
      onProgress?.(index / frameCount);
      await yieldToBrowser();
    }
  }

  await seekTo(video, Math.min(originalTime, video.duration || 0));

  const track = selectTrack(observations, settings);
  const speed = estimateSpeed(track, settings);
  const spin = estimateSpin(track, settings, sampleFps);
  const classification = classifyResult(speed.mph, spin.rpm, settings.mode);
  const confidence = estimateConfidence(track, speed, spin, classification, settings);

  return {
    settings,
    duration,
    sampleFps,
    observations,
    track,
    speed,
    spin,
    classification,
    confidence,
  };
}

function chooseSampleRate(duration, requestedFps) {
  const preferred = requestedFps || (duration <= 4 ? 160 : 120);
  return clamp(preferred, 24, 240);
}

function toGray(data) {
  const gray = new Uint8Array(data.length / 4);
  for (let index = 0, pixel = 0; index < data.length; index += 4, pixel += 1) {
    gray[pixel] = (data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114) | 0;
  }
  return gray;
}

function detectBall(data, gray, previousGray, width, height, settings) {
  const size = width * height;
  const mask = new Uint8Array(size);
  const visited = new Uint8Array(size);
  const threshold = settings.sensitivity;
  const minArea = Math.max(5, Math.round(size * 0.000035));
  const maxArea = Math.round(size * (settings.mode === "pitch" ? 0.012 : 0.018));

  for (let index = 0, offset = 0; index < size; index += 1, offset += 4) {
    const diff = Math.abs(gray[index] - previousGray[index]);
    if (diff <= threshold) {
      continue;
    }

    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const brightEnough = gray[index] > 72 || (gray[index] > 48 && diff > threshold * 1.7);
    const ballLikeColor = chroma < 95 || gray[index] > 145;

    if (brightEnough && ballLikeColor) {
      mask[index] = 1;
    }
  }

  let best = null;
  const queue = new Int32Array(size);

  for (let start = 0; start < size; start += 1) {
    if (!mask[start] || visited[start]) {
      continue;
    }

    let head = 0;
    let tail = 0;
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let sumGray = 0;
    let sumDiff = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;

    queue[tail] = start;
    tail += 1;
    visited[start] = 1;

    while (head < tail) {
      const point = queue[head];
      head += 1;

      const x = point % width;
      const y = (point / width) | 0;
      const diff = Math.abs(gray[point] - previousGray[point]);

      area += 1;
      sumX += x;
      sumY += y;
      sumGray += gray[point];
      sumDiff += diff;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);

      const left = point - 1;
      const right = point + 1;
      const up = point - width;
      const down = point + width;

      if (x > 0 && mask[left] && !visited[left]) {
        visited[left] = 1;
        queue[tail] = left;
        tail += 1;
      }
      if (x < width - 1 && mask[right] && !visited[right]) {
        visited[right] = 1;
        queue[tail] = right;
        tail += 1;
      }
      if (y > 0 && mask[up] && !visited[up]) {
        visited[up] = 1;
        queue[tail] = up;
        tail += 1;
      }
      if (y < height - 1 && mask[down] && !visited[down]) {
        visited[down] = 1;
        queue[tail] = down;
        tail += 1;
      }
    }

    if (area < minArea || area > maxArea) {
      continue;
    }

    const boxWidth = maxX - minX + 1;
    const boxHeight = maxY - minY + 1;
    const ratio = boxWidth / Math.max(1, boxHeight);
    const fill = area / Math.max(1, boxWidth * boxHeight);

    if (boxWidth < 2 || boxHeight < 2 || boxWidth > width * 0.24 || boxHeight > height * 0.24) {
      continue;
    }

    if (ratio < 0.38 || ratio > 2.65 || fill < 0.12) {
      continue;
    }

    const x = sumX / area;
    const y = sumY / area;
    const radius = Math.sqrt(area / Math.PI);
    const avgGray = sumGray / area;
    const avgDiff = sumDiff / area;
    const roundness = 1 - Math.min(1, Math.abs(Math.log(ratio)));
    const fillScore = clamp(fill / 0.62, 0, 1);
    const brightnessScore = clamp(avgGray / 210, 0, 1);
    const motionScore = clamp(avgDiff / 96, 0, 1.25);
    const laneScore =
      settings.mode === "pitch"
        ? 1 - Math.min(0.38, Math.abs(x - width * 0.5) / (width * 0.5) * 0.28)
        : 1;
    const score = (roundness * 0.24 + fillScore * 0.18 + brightnessScore * 0.2 + motionScore * 0.3) * laneScore;

    if (!best || score > best.score) {
      best = {
        x,
        y,
        radius,
        area,
        score,
        avgGray,
        avgDiff,
        box: { minX, minY, maxX, maxY },
      };
    }
  }

  return best;
}

function estimateSpinSignal(data, width, height, candidate, settings) {
  if (settings.spinAssist === "manual") {
    return { angle: null, score: 0 };
  }

  const multiplier = settings.spinAssist === "marked" ? 3.2 : 2.4;
  const radius = clamp(candidate.radius * multiplier, 5, 32);
  const minX = Math.max(1, Math.floor(candidate.x - radius));
  const maxX = Math.min(width - 2, Math.ceil(candidate.x + radius));
  const minY = Math.max(1, Math.floor(candidate.y - radius));
  const maxY = Math.min(height - 2, Math.ceil(candidate.y + radius));

  let totalWeight = 0;
  let m20 = 0;
  let m02 = 0;
  let m11 = 0;
  let contrast = 0;
  let samples = 0;

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x - candidate.x;
      const dy = y - candidate.y;
      if (dx * dx + dy * dy > radius * radius) {
        continue;
      }

      const index = (y * width + x) * 4;
      const left = (y * width + x - 1) * 4;
      const right = (y * width + x + 1) * 4;
      const up = ((y - 1) * width + x) * 4;
      const down = ((y + 1) * width + x) * 4;
      const gx = luminance(data[right], data[right + 1], data[right + 2]) - luminance(data[left], data[left + 1], data[left + 2]);
      const gy = luminance(data[down], data[down + 1], data[down + 2]) - luminance(data[up], data[up + 1], data[up + 2]);
      const edge = Math.hypot(gx, gy);
      const lum = luminance(data[index], data[index + 1], data[index + 2]);
      const weight = edge * (settings.spinAssist === "marked" ? 1.25 : 1);

      totalWeight += weight;
      m20 += weight * dx * dx;
      m02 += weight * dy * dy;
      m11 += weight * dx * dy;
      contrast += Math.abs(lum - candidate.avgGray);
      samples += 1;
    }
  }

  if (!samples || totalWeight < 10) {
    return { angle: null, score: 0 };
  }

  const angle = 0.5 * Math.atan2(2 * m11, m20 - m02);
  const anisotropy = Math.hypot(m20 - m02, 2 * m11) / Math.max(1, m20 + m02);
  const contrastScore = clamp((contrast / samples) / 38, 0, 1);
  const sizeScore = clamp(candidate.radius / 8, 0, 1);
  const score = clamp(anisotropy * 0.55 + contrastScore * 0.3 + sizeScore * 0.15, 0, 1);

  return { angle, score };
}

function selectTrack(observations, settings) {
  const points = observations
    .map((item) => item.candidate)
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);

  if (!points.length) {
    return [];
  }

  const groups = [];
  const maxGap = settings.mode === "pitch" ? 0.16 : 0.2;
  let current = [];

  points.forEach((point) => {
    const previous = current[current.length - 1];
    if (!previous || point.time - previous.time <= maxGap) {
      current.push(point);
      return;
    }

    groups.push(current);
    current = [point];
  });

  if (current.length) {
    groups.push(current);
  }

  const scored = groups.map((group) => {
    const cleaned = smoothTrack(group);
    const duration = cleaned.length > 1 ? cleaned[cleaned.length - 1].time - cleaned[0].time : 0;
    const scoreSum = cleaned.reduce((sum, point) => sum + point.score, 0);
    const radiusTrend = cleaned.length > 2 ? cleaned[cleaned.length - 1].radius - cleaned[0].radius : 0;
    const pitchTrend = settings.mode === "pitch" ? clamp((radiusTrend + 2) / 8, 0.55, 1.15) : 1;
    return {
      group: cleaned,
      score: scoreSum + duration * 8 + Math.min(cleaned.length, 18) * 0.55 * pitchTrend,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.group || [];
}

function smoothTrack(points) {
  if (points.length <= 3) {
    return points;
  }

  const cleaned = [points[0]];
  for (let index = 1; index < points.length; index += 1) {
    const previous = cleaned[cleaned.length - 1];
    const point = points[index];
    const dt = Math.max(0.001, point.time - previous.time);
    const distance = Math.hypot(point.nx - previous.nx, point.ny - previous.ny);
    const speed = distance / dt;

    if (speed < 5.4 || point.score > 0.92) {
      cleaned.push(point);
    }
  }

  return cleaned.length >= 3 ? cleaned : points;
}

function estimateSpeed(track, settings) {
  if (track.length < 2) {
    return {
      mph: null,
      flightTime: null,
      distanceFeet: settings.distanceFeet,
    };
  }

  const flightTime = track[track.length - 1].time - track[0].time;
  const mph = flightTime > 0 ? (settings.distanceFeet / flightTime) * FT_PER_SECOND_TO_MPH : null;

  return {
    mph,
    flightTime,
    distanceFeet: settings.distanceFeet,
  };
}

function estimateSpin(track, settings, sampleFps) {
  if (settings.mode !== "pitch") {
    return { rpm: null, confidence: 0, source: "not used" };
  }

  if (settings.spinAssist === "manual") {
    return {
      rpm: settings.manualSpin,
      confidence: settings.manualSpin == null ? 0 : 0.82,
      source: "manual",
    };
  }

  const threshold = settings.spinAssist === "marked" ? 0.26 : 0.38;
  const anglePoints = track.filter((point) => Number.isFinite(point.angle) && point.seamScore >= threshold);

  if (anglePoints.length < 5) {
    return { rpm: null, confidence: 0, source: settings.spinAssist === "marked" ? "marked ball" : "seam estimate" };
  }

  let unwrapped = anglePoints[0].angle;
  let previous = anglePoints[0].angle;

  for (let index = 1; index < anglePoints.length; index += 1) {
    let delta = anglePoints[index].angle - previous;
    while (delta > Math.PI / 2) {
      delta -= Math.PI;
    }
    while (delta < -Math.PI / 2) {
      delta += Math.PI;
    }
    unwrapped += delta;
    previous = anglePoints[index].angle;
  }

  const elapsed = anglePoints[anglePoints.length - 1].time - anglePoints[0].time;
  const rotations = Math.abs((unwrapped - anglePoints[0].angle) / (Math.PI * 2));
  const rpm = elapsed > 0 ? (rotations / elapsed) * 60 : null;
  const avgSeamScore = average(anglePoints.map((point) => point.seamScore));
  const cadenceScore = clamp((sampleFps - 90) / 130, 0, 1);
  const pointScore = clamp(anglePoints.length / 12, 0, 1);
  const plausibleScore = rpm != null && rpm >= 250 && rpm <= 3800 ? 1 : 0.45;
  const confidence = clamp(avgSeamScore * 0.45 + cadenceScore * 0.25 + pointScore * 0.3, 0, 1) * plausibleScore;

  return {
    rpm: rpm == null ? null : clamp(rpm, 0, 5000),
    confidence,
    source: settings.spinAssist === "marked" ? "marked ball" : "seam estimate",
  };
}

function classifyResult(mph, rpm, mode) {
  if (mph == null) {
    return {
      name: mode === "pitch" ? "Waiting" : "No read",
      confidence: 0,
      alternatives: [],
    };
  }

  if (mode === "exit") {
    const grades = [
      { name: "Barrel", min: 98, max: 125 },
      { name: "Hard hit", min: 90, max: 104 },
      { name: "Solid contact", min: 80, max: 94 },
      { name: "Playable contact", min: 68, max: 84 },
      { name: "Soft contact", min: 0, max: 72 },
    ];

    const scored = grades
      .map((grade) => ({ ...grade, score: rangeScore(mph, grade.min, grade.max) }))
      .sort((a, b) => b.score - a.score);

    return {
      name: scored[0].name,
      confidence: scored[0].score,
      alternatives: scored.slice(1, 3).map((grade) => grade.name),
    };
  }

  const pitchTypes = [
    { name: "Four-seam fastball", speed: [86, 103], spin: [2000, 2850] },
    { name: "Sinker / two-seam", speed: [82, 98], spin: [1450, 2350] },
    { name: "Cutter", speed: [84, 96], spin: [1900, 2700] },
    { name: "Slider", speed: [75, 91], spin: [2150, 3300] },
    { name: "Curveball", speed: [64, 84], spin: [2200, 3500] },
    { name: "Changeup", speed: [68, 88], spin: [1050, 2150] },
    { name: "Splitter", speed: [76, 93], spin: [500, 1750] },
    { name: "Knuckleball", speed: [45, 76], spin: [0, 700] },
  ];

  const scored = pitchTypes
    .map((pitch) => {
      const speedScore = rangeScore(mph, pitch.speed[0], pitch.speed[1]);
      const spinScore = rpm == null ? 0.52 : rangeScore(rpm, pitch.spin[0], pitch.spin[1]);
      return {
        name: pitch.name,
        score: speedScore * (rpm == null ? 0.78 : 0.62) + spinScore * (rpm == null ? 0.22 : 0.38),
      };
    })
    .sort((a, b) => b.score - a.score);

  if (mph < 68 && rpm != null && rpm > 1600) {
    scored.unshift({ name: "Breaking ball", score: 0.66 });
  }

  return {
    name: scored[0].name,
    confidence: clamp(scored[0].score, 0, 1),
    alternatives: scored.slice(1, 3).map((pitch) => pitch.name),
  };
}

function rangeScore(value, min, max) {
  if (value == null) {
    return 0;
  }

  if (value >= min && value <= max) {
    const center = (min + max) / 2;
    const half = (max - min) / 2;
    return 1 - Math.abs(value - center) / Math.max(half * 2.8, 1);
  }

  const distance = value < min ? min - value : value - max;
  const falloff = Math.max((max - min) * 0.65, 8);
  return clamp(1 - distance / falloff, 0, 0.72);
}

function estimateConfidence(track, speed, spin, classification, settings) {
  if (speed.mph == null || track.length < 2) {
    return 0;
  }

  const avgTrackScore = average(track.map((point) => point.score));
  const pointScore = clamp(track.length / 10, 0, 1);
  const timeScore = clamp((speed.flightTime || 0) / (settings.mode === "pitch" ? 0.36 : 0.42), 0, 1);
  const plausible =
    settings.mode === "pitch"
      ? speed.mph >= 35 && speed.mph <= 120
      : speed.mph >= 20 && speed.mph <= 125;
  const speedConfidence =
    clamp(avgTrackScore * 0.5 + pointScore * 0.28 + timeScore * 0.22, 0, 1) * (plausible ? 1 : 0.45);

  if (settings.mode === "exit") {
    return clamp(speedConfidence * 0.82 + classification.confidence * 0.18, 0, 1);
  }

  const spinConfidence = spin.rpm == null ? 0.18 : spin.confidence;
  const overall = speedConfidence * 0.58 + spinConfidence * 0.25 + classification.confidence * 0.17;
  return clamp(spin.rpm == null ? Math.min(overall, 0.64) : overall, 0, 1);
}

function renderAnalysis(analysis) {
  const { speed, spin, classification, confidence, track, sampleFps, settings } = analysis;
  const mphText = speed.mph == null ? "--" : Math.round(speed.mph).toString();
  const spinText = spin.rpm == null ? "--" : Math.round(spin.rpm).toString();

  elements.mphValue.textContent = mphText;
  elements.spinValue.textContent = settings.mode === "pitch" ? spinText : "--";
  elements.pitchType.textContent = classification.name;
  elements.confidenceValue.textContent = `Confidence ${Math.round(confidence * 100)}%`;

  addTrace([
    ["Tracked points", track.length.toString()],
    ["Tracked time", speed.flightTime ? `${speed.flightTime.toFixed(3)} sec` : "--"],
    ["Distance", `${settings.distanceFeet.toFixed(1)} ft`],
    ["Sample rate", `${Math.round(sampleFps)} fps`],
    ["Spin source", spin.source],
    ["Next best", classification.alternatives.join(", ") || "--"],
  ]);

  drawTrackOverlay(track);
  speakAnalysis(analysis);
}

function reclassifyFromInputs() {
  if (!state.lastAnalysis?.speed?.mph) {
    return;
  }

  const settings = getSettings();
  const speed = estimateSpeed(state.lastAnalysis.track, settings);
  const spin =
    settings.spinAssist === "manual"
      ? estimateSpin(state.lastAnalysis.track, settings, state.lastAnalysis.sampleFps)
      : state.lastAnalysis.spin;
  const classification = classifyResult(speed.mph, spin.rpm, settings.mode);
  const confidence = estimateConfidence(state.lastAnalysis.track, speed, spin, classification, settings);
  state.lastAnalysis = {
    ...state.lastAnalysis,
    settings,
    speed,
    spin,
    classification,
    confidence,
  };
  renderAnalysis(state.lastAnalysis);
}

function drawGuide() {
  const canvas = elements.overlay;
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  const context = canvas.getContext("2d");
  context.scale(dpr, dpr);
  context.clearRect(0, 0, rect.width, rect.height);

  const centerX = rect.width / 2;
  const top = rect.height * 0.17;
  const bottom = rect.height * 0.86;
  context.save();
  context.strokeStyle = "rgba(183, 243, 93, 0.38)";
  context.lineWidth = 1.5;
  context.setLineDash([8, 8]);
  context.beginPath();
  context.moveTo(centerX, top);
  context.lineTo(centerX, bottom);
  context.stroke();
  context.setLineDash([]);
  context.strokeStyle = "rgba(246, 241, 232, 0.2)";
  context.strokeRect(centerX - rect.width * 0.16, rect.height * 0.28, rect.width * 0.32, rect.height * 0.34);
  context.restore();
}

function drawTrackOverlay(track) {
  drawGuide();
  if (!track.length) {
    return;
  }

  const canvas = elements.overlay;
  const rect = canvas.getBoundingClientRect();
  const context = canvas.getContext("2d");
  const mapping = getObjectFitMapping(rect.width, rect.height);
  const points = track.map((point) => ({
    x: mapping.offsetX + point.nx * mapping.width,
    y: mapping.offsetY + point.ny * mapping.height,
    radius: clamp(point.nr * mapping.width, 4, 18),
  }));

  context.save();
  context.lineWidth = 3;
  context.strokeStyle = "rgba(78, 205, 196, 0.95)";
  context.shadowColor = "rgba(78, 205, 196, 0.55)";
  context.shadowBlur = 12;
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) {
      context.moveTo(point.x, point.y);
    } else {
      context.lineTo(point.x, point.y);
    }
  });
  context.stroke();

  points.forEach((point, index) => {
    const alpha = 0.22 + (index / Math.max(1, points.length - 1)) * 0.68;
    context.fillStyle = `rgba(183, 243, 93, ${alpha})`;
    context.beginPath();
    context.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
    context.fill();
  });
  context.restore();
}

function getObjectFitMapping(boxWidth, boxHeight) {
  const videoWidth = elements.video.videoWidth || 16;
  const videoHeight = elements.video.videoHeight || 9;
  const videoRatio = videoWidth / videoHeight;
  const boxRatio = boxWidth / boxHeight;

  if (boxRatio > videoRatio) {
    const width = boxWidth;
    const height = width / videoRatio;
    return { width, height, offsetX: 0, offsetY: (boxHeight - height) / 2 };
  }

  const height = boxHeight;
  const width = height * videoRatio;
  return { width, height, offsetX: (boxWidth - width) / 2, offsetY: 0 };
}

function addTrace(items) {
  elements.traceList.innerHTML = items
    .map(
      ([label, value]) => `
        <div class="trace-item">
          <span>${escapeHtml(label)}</span>
          <strong>${escapeHtml(value)}</strong>
        </div>
      `,
    )
    .join("");
}

function resetMetrics(placeholder = "--") {
  elements.mphValue.textContent = placeholder;
  elements.spinValue.textContent = placeholder;
  elements.pitchType.textContent = placeholder === "..." ? "Scanning" : "Waiting";
  elements.confidenceValue.textContent = "Confidence --";
}

function setStatus(text, mode) {
  elements.cameraStatus.classList.remove("active", "recording");
  if (mode) {
    elements.cameraStatus.classList.add(mode);
  }
  elements.cameraStatus.querySelector("span:last-child").textContent = text;
}

function speakAnalysis(analysis) {
  if (!elements.voiceToggle.checked || !("speechSynthesis" in window)) {
    return;
  }

  const mph = analysis.speed.mph == null ? null : Math.round(analysis.speed.mph);
  const rpm = analysis.spin.rpm == null ? null : Math.round(analysis.spin.rpm);
  const modeText = analysis.settings.mode === "pitch" ? "Pitch" : "Exit velocity";
  const spinText = rpm == null || analysis.settings.mode !== "pitch" ? "" : `, ${rpm} RPM`;
  const text = mph == null ? "No read" : `${modeText}: ${mph} miles per hour${spinText}. ${analysis.classification.name}.`;

  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

function stopStream() {
  if (!state.stream) {
    return;
  }

  state.stream.getTracks().forEach((track) => track.stop());
  state.stream = null;
  elements.recordButton.disabled = true;
  elements.recordButton.classList.remove("recording");
}

function waitForMetadata(video) {
  if (video.readyState >= 1) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    video.addEventListener("loadedmetadata", resolve, { once: true });
  });
}

function seekTo(video, time) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timeout);
      video.removeEventListener("seeked", finish);
      resolve();
    };
    const timeout = window.setTimeout(finish, 180);
    video.addEventListener("seeked", finish, { once: true });

    if (Math.abs(video.currentTime - time) < 0.001) {
      finish();
    } else {
      video.currentTime = time;
    }
  });
}

function yieldToBrowser() {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function luminance(r, g, b) {
  return r * 0.299 + g * 0.587 + b * 0.114;
}

function average(values) {
  if (!values.length) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
