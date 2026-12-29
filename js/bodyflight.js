/**
 * Body flight: the laptop camera reads the player.
 *
 * Adapted from Firn's pose tracker and tracking panel (`src/input/pose.ts`,
 * `src/ui/tracking-view.ts`, MIT © the Firn authors). The camera and model
 * plumbing, the skeleton drawing and the failure messages are theirs; the
 * controls it feeds are `BodyFlight` in shared/body.js, which is this project's
 * mapping from a body to a paper plane.
 *
 * Nothing here is needed for keyboard or phone play: if the camera is refused,
 * missing or the model cannot load, the game carries on without it.
 */
import { BodyFlight, JOINT } from '/AhadHashmani/shared/body.js';

const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22';
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';

const CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [0, 11], [0, 12],
];

export class PoseError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

/** Reads the webcam and keeps the newest body landmarks. */
class PoseTracker {
  constructor(video) {
    this.video = video;
    this.landmarks = null;
    this.frameTime = 0;
    this.running = false;
    this.landmarker = null;
    this.stream = null;
    this.lastVideoTime = -1;
  }

  get aspect() {
    return this.video.videoWidth > 0 ? this.video.videoWidth / this.video.videoHeight : 16 / 9;
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new PoseError('unsupported', 'This browser cannot open a camera.');
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new PoseError('denied', 'Camera permission was not given.');
      }
      throw new PoseError('no-camera', 'No camera could be opened.');
    }
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play().catch(() => undefined);

    try {
      const vision = await import(`${VISION}/vision_bundle.mjs`);
      const files = await vision.FilesetResolver.forVisionTasks(`${VISION}/wasm`);
      const create = (delegate) =>
        vision.PoseLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: MODEL, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      try {
        this.landmarker = await create('GPU');
      } catch {
        this.landmarker = await create('CPU');
      }
    } catch (err) {
      this.stop();
      throw new PoseError(
        'model',
        err instanceof Error && /fetch|network|load/i.test(err.message)
          ? 'The pose model could not be downloaded. Body play needs an internet connection the first time.'
          : 'The pose model failed to start.',
      );
    }
    this.running = true;
  }

  poll() {
    if (!this.running || !this.landmarker) return;
    const video = this.video;
    if (video.readyState < 2 || video.videoWidth === 0) return;
    if (video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = video.currentTime;
    try {
      const started = performance.now();
      const result = this.landmarker.detectForVideo(video, started);
      this.landmarks = result.landmarks.length > 0 ? result.landmarks[0] : null;
      this.frameTime = performance.now() / 1000;
    } catch {
      this.landmarks = null;
    }
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.landmarker?.close();
    this.landmarker = null;
    this.landmarks = null;
    this.lastVideoTime = -1;
  }
}

/**
 * One body mode for the game: start/stop the camera, keep the panel drawn and
 * hand the latest controls to `IslesGame` on demand.
 */
export class BodyPilot {
  constructor({ video, canvas, onStatus = () => {} }) {
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.onStatus = onStatus;
    this.tracker = new PoseTracker(video);
    this.body = new BodyFlight();
    this.on = false;
    this.controls = null;
    this.drawnAt = 0;
    this.status = 'off';
  }

  async start() {
    if (this.on) return true;
    this.on = true;
    this.onStatus('starting', 'Allow the camera, then stand two to three metres back.');
    try {
      await this.tracker.start();
      this.status = 'ready';
      this.onStatus('ready', 'Stand still while the ring fills: that is your neutral.');
      return true;
    } catch (err) {
      this.on = false;
      this.tracker.stop();
      const text = err instanceof PoseError ? err.message : 'The camera could not start.';
      this.status = 'error';
      this.onStatus('error', text);
      return false;
    }
  }

  stop() {
    this.on = false;
    this.status = 'off';
    this.tracker.stop();
    this.controls = null;
    this.body.reset();
    this.onStatus('off', '');
    if (this.ctx) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  recalibrate() {
    this.body.recalibrate();
    this.onStatus('ready', 'Stand still for two seconds to capture your stance.');
  }

  /** Poll the camera and return the current controls, or null when not tracking. */
  read(now) {
    if (!this.on) return null;
    this.tracker.poll();
    const landmarks = this.tracker.landmarks;
    if (!landmarks) {
      this.controls = null;
      this.draw(null);
      if (this.status !== 'searching') {
        this.status = 'searching';
        this.onStatus('searching', 'Nobody in view: step back so the camera sees your knees and shoulders.');
      }
      return null;
    }
    const controls = this.body.update(landmarks, this.tracker.aspect, now);
    this.controls = controls;
    this.draw(landmarks);
    if (controls.calibrated && this.status !== 'flying') {
      this.status = 'flying';
      this.onStatus('flying', 'Lean to bank, arms up to climb, arms down to dive, push down to boost.');
    }
    return controls;
  }

  /** The tracking panel: a mirrored stick figure over the live frame. */
  draw(landmarks) {
    if (!this.ctx) return;
    const now = performance.now();
    if (now - this.drawnAt < 55) return;
    this.drawnAt = now;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(80, Math.round(rect.width || 240));
    const h = Math.max(60, Math.round(rect.height || 135));
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const x = this.ctx;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, w, h);
    if (!landmarks) return;

    const px = (p) => [(1 - p.x) * w, p.y * h];
    x.lineCap = 'round';
    x.lineWidth = 3;
    for (const [a, b] of CONNECTIONS) {
      const pa = landmarks[a];
      const pb = landmarks[b];
      if (!pa || !pb) continue;
      if ((pa.visibility ?? 1) < 0.35 || (pb.visibility ?? 1) < 0.35) continue;
      const [ax, ay] = px(pa);
      const [bx, by] = px(pb);
      const vis = Math.min(pa.visibility ?? 1, pb.visibility ?? 1);
      x.strokeStyle = vis > 0.6 ? 'rgba(129, 255, 176, 0.9)' : 'rgba(255, 201, 77, 0.7)';
      x.beginPath();
      x.moveTo(ax, ay);
      x.lineTo(bx, by);
      x.stroke();
    }
    for (const index of [JOINT.leftShoulder, JOINT.rightShoulder, JOINT.leftWrist, JOINT.rightWrist, JOINT.leftHip, JOINT.rightHip]) {
      const p = landmarks[index];
      if (!p || (p.visibility ?? 1) < 0.35) continue;
      const [ax, ay] = px(p);
      const warm = index === JOINT.leftWrist || index === JOINT.rightWrist || index === JOINT.leftShoulder || index === JOINT.rightShoulder;
      x.fillStyle = warm ? '#ffd166' : '#8ce8ff';
      x.beginPath();
      x.arc(ax, ay, 4.5, 0, Math.PI * 2);
      x.fill();
    }
  }
}
