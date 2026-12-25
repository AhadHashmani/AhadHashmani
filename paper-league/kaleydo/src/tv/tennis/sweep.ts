import { COURT } from './court';

type Point = { x: number; y: number; z: number };
type Sample = { at: number; local: Point; ball: Point; shaft: number[] };

// Both endpoints are in the strings' moving frame. Expand the oval by the ball
// radius and find the closest approach, even if neither frame shows overlap.
export class RacketSweep {
  private prev?: Sample;
  reset() { this.prev = undefined; }

  step(at: number, local: Point, ball: Point, shaft: number[]) {
    const a = this.prev;
    this.prev = { at, local, ball: { ...ball }, shaft: [...shaft] };
    if (!a || at <= a.at || at - a.at > 100) return;
    const hz = 1000 / (at - a.at);
    const dx = (shaft[0] - a.shaft[0]) * hz;
    const dy = (shaft[2] - a.shaft[2]) * hz;
    const speed = Math.hypot(dx, dy, (shaft[1] - a.shaft[1]) * hz);
    if (speed < 0.8) return; // player movement alone cannot swing the racket
    const rx = 0.133 + COURT.ballR, ry = 0.133 * 1.27 + COURT.ballR, rz = COURT.ballR + 0.015;
    const x = a.local.x / rx, y = a.local.y / ry, z = a.local.z / rz;
    const u = local.x / rx - x, v = local.y / ry - y, w = local.z / rz - z;
    const t = Math.max(0, Math.min(1, -(x*u + y*v + z*w) / (u*u + v*v + w*w || 1)));
    if (Math.hypot(x + u*t, y + v*t, z + w*t) > 1) return;
    const mix = (k: keyof Point) => a.ball[k] + (ball[k] - a.ball[k]) * t;
    return {
      pos: { x: mix('x'), y: mix('y'), z: mix('z') },
      face: { x: (x + u*t) * rx / 0.133, y: (y + v*t) * ry / (0.133 * 1.27) },
      dx, dy, speed,
    };
  }
}
