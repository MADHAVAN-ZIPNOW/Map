import { angleDelta, type LngLat } from './geo';

export interface Fix {
  lng: number;
  lat: number;
  t: number; // seconds
  accuracy?: number; // metres (1-sigma-ish, as reported by the OS)
  speed?: number; // m/s
  heading?: number; // degrees
}

export interface PositionState {
  lng: number;
  lat: number;
  speed: number;
  heading: number;
  t: number;
  accuracy: number;
  deadReckoned: boolean;
}

/** One axis of a constant-velocity Kalman filter: state [x, v], covariance 2x2. */
class Axis {
  x = 0;
  v = 0;
  p00 = 1e4;
  p01 = 0;
  p11 = 1e2;

  predict(dt: number, accelSigma: number) {
    this.x += this.v * dt;
    const q = accelSigma * accelSigma;
    const p00 = this.p00 + dt * (this.p01 + this.p01 + dt * this.p11) + (q * dt ** 4) / 4;
    const p01 = this.p01 + dt * this.p11 + (q * dt ** 3) / 2;
    const p11 = this.p11 + q * dt * dt;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
  }

  /** Position measurement. Returns the normalised innovation. */
  updatePos(z: number, r: number): number {
    const s = this.p00 + r;
    const y = z - this.x;
    const k0 = this.p00 / s;
    const k1 = this.p01 / s;
    this.x += k0 * y;
    this.v += k1 * y;
    const p00 = (1 - k0) * this.p00;
    const p01 = (1 - k0) * this.p01;
    const p11 = this.p11 - k1 * this.p01;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
    return Math.abs(y) / Math.sqrt(s);
  }

  /** Velocity measurement (from Doppler speed + heading, which is far less noisy than position). */
  updateVel(z: number, r: number) {
    const s = this.p11 + r;
    const y = z - this.v;
    const k0 = this.p01 / s;
    const k1 = this.p11 / s;
    this.x += k0 * y;
    this.v += k1 * y;
    const p00 = this.p00 - k0 * this.p01;
    const p01 = this.p01 - k0 * this.p11;
    const p11 = (1 - k1) * this.p11;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
  }
}

/**
 * Position smoother for 1 Hz+ fused GPS fixes. Runs in a local metric frame, uses Doppler speed/heading
 * as a velocity measurement, gates outliers, and dead-reckons (last velocity) when fixes stop arriving
 * (tunnels, under flyovers).
 */
export class PositionFilter {
  private ax = new Axis();
  private ay = new Axis();
  private lng0 = 0;
  private lat0 = 0;
  private kx = 111320;
  private ky = 110574;
  private t = 0;
  private acc = 10;
  private ready = false;
  private rejects = 0;

  constructor(private accelSigma = 2.5) {}

  private toXY(lng: number, lat: number): [number, number] {
    return [(lng - this.lng0) * this.kx, (lat - this.lat0) * this.ky];
  }

  update(f: Fix): PositionState {
    const acc = Math.max(f.accuracy ?? 8, 3);
    if (!this.ready) {
      this.lng0 = f.lng;
      this.lat0 = f.lat;
      this.kx = 111320 * Math.cos((f.lat * Math.PI) / 180);
      this.ax.x = this.ay.x = 0;
      this.ax.p00 = this.ay.p00 = acc * acc;
      this.t = f.t;
      this.ready = true;
      this.applyVelocity(f);
      this.acc = acc;
      return this.state(false);
    }
    const dt = Math.max(0, f.t - this.t);
    this.ax.predict(dt, this.accelSigma);
    this.ay.predict(dt, this.accelSigma);
    this.t = f.t;
    const [zx, zy] = this.toXY(f.lng, f.lat);
    // outlier gating: a fix far outside the predicted gate is down-weighted; repeated ones reset the track
    const gate = Math.hypot(zx - this.ax.x, zy - this.ay.x) / Math.sqrt(this.ax.p00 + acc * acc);
    let r = acc * acc;
    if (gate > 4) {
      this.rejects++;
      r *= 25;
      if (this.rejects >= 3) {
        this.ax.x = zx;
        this.ay.x = zy;
        this.ax.p00 = this.ay.p00 = acc * acc;
        this.rejects = 0;
        r = acc * acc;
      }
    } else this.rejects = 0;
    this.ax.updatePos(zx, r);
    this.ay.updatePos(zy, r);
    this.applyVelocity(f);
    this.acc = Math.sqrt(Math.max(this.ax.p00, 1));
    return this.state(false);
  }

  private applyVelocity(f: Fix) {
    if (f.speed === undefined || f.heading === undefined) return;
    const h = (f.heading * Math.PI) / 180;
    const rv = f.speed < 1 ? 1 : 0.6; // heading is meaningless when almost stopped
    if (f.speed < 1) {
      this.ax.updateVel(0, rv);
      this.ay.updateVel(0, rv);
      return;
    }
    this.ax.updateVel(f.speed * Math.sin(h), rv);
    this.ay.updateVel(f.speed * Math.cos(h), rv);
  }

  private state(dr: boolean): PositionState {
    const speed = Math.hypot(this.ax.v, this.ay.v);
    if (speed > 0.5) this.hdg = ((((Math.atan2(this.ax.v, this.ay.v) * 180) / Math.PI) % 360) + 360) % 360;
    return {
      lng: this.lng0 + this.ax.x / this.kx,
      lat: this.lat0 + this.ay.x / this.ky,
      speed,
      heading: this.hdg,
      t: this.t,
      accuracy: this.acc,
      deadReckoned: dr,
    };
  }
  private hdg = 0;

  /**
   * Where we are at time t, assuming the last velocity continues. Used for (a) dead reckoning when GPS
   * drops and (b) per-frame interpolation of the marker between 1 Hz fixes. Capped at 120 s.
   */
  predict(t: number): PositionState {
    if (!this.ready) throw new Error('no fix yet');
    const dt = Math.min(Math.max(0, t - this.t), 120);
    const s = this.state(dt > 2.5);
    return {
      ...s,
      lng: s.lng + (this.ax.v * dt) / this.kx,
      lat: s.lat + (this.ay.v * dt) / this.ky,
      t,
      accuracy: s.accuracy + dt * 1.5,
    };
  }
}

/** Heading smoothing for marker rotation (no spin at standstill, shortest-way wrap). */
export function smoothHeading(prev: number, next: number, alpha = 0.3): number {
  return (prev + angleDelta(prev, next) * alpha + 360) % 360;
}

export function lerpLngLat(a: LngLat, b: LngLat, t: number): LngLat {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
