/**
 * Zero-allocation rolling frame-time tail & system-cost telemetry.
 * Tracks p50, p95, p99, 1% low FPS, and slow-frame ownership per opengame-performance.
 */

const WINDOW_SIZE = 240;

export interface PerfSnapshot {
  fps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  onePercentLowFps: number;
  framesOver2xMedian: number;
  sampleCount: number;
  simMs: number;
  renderMs: number;
  uiMs: number;
  drawCalls: number;
  triangles: number;
  programs: number;
  programsAtReady: number;
  latePrograms: number;
}

export class PerfMonitor {
  private readonly frameDts = new Float64Array(WINDOW_SIZE);
  private readonly sorted = new Float64Array(WINDOW_SIZE);
  private cursor = 0;
  private filled = 0;
  private lastFrameTs = 0;
  private warmupFrames = 20;
  private framesOver2x = 0;

  private simMs = 0;
  private renderMs = 0;
  private uiMs = 0;
  private drawCalls = 0;
  private triangles = 0;
  private programs = 0;
  private programsAtReady = 0;

  readonly snapshot: PerfSnapshot = {
    fps: 60,
    p50Ms: 16.67,
    p95Ms: 16.67,
    p99Ms: 16.67,
    onePercentLowFps: 60,
    framesOver2xMedian: 0,
    sampleCount: 0,
    simMs: 0,
    renderMs: 0,
    uiMs: 0,
    drawCalls: 0,
    triangles: 0,
    programs: 0,
    programsAtReady: 0,
    latePrograms: 0,
  };

  private lastRecomputeTs = 0;

  markReadyPrograms(count: number): void {
    this.programsAtReady = count;
    this.snapshot.programsAtReady = count;
  }

  recordFrame(
    nowMs: number,
    simMs: number,
    renderMs: number,
    uiMs: number,
    drawCalls: number,
    triangles: number,
    programs: number
  ): void {
    this.simMs = this.simMs * 0.85 + simMs * 0.15;
    this.renderMs = this.renderMs * 0.85 + renderMs * 0.15;
    this.uiMs = this.uiMs * 0.85 + uiMs * 0.15;
    this.drawCalls = drawCalls;
    this.triangles = triangles;
    this.programs = programs;

    if (this.lastFrameTs > 0) {
      const dtMs = nowMs - this.lastFrameTs;
      // Ignore tab-backgrounded gaps > 250ms
      if (dtMs > 0.5 && dtMs < 250) {
        if (this.warmupFrames > 0) {
          this.warmupFrames--;
        } else {
          this.frameDts[this.cursor] = dtMs;
          this.cursor = (this.cursor + 1) % WINDOW_SIZE;
          if (this.filled < WINDOW_SIZE) this.filled++;
          if (this.filled >= 30 && dtMs > this.snapshot.p50Ms * 2.0) {
            this.framesOver2x++;
          }
        }
      }
    }
    this.lastFrameTs = nowMs;

    if (nowMs - this.lastRecomputeTs >= 250 && this.filled >= 10) {
      this.lastRecomputeTs = nowMs;
      this.recompute();
    }
  }

  private recompute(): void {
    const n = this.filled;
    for (let i = 0; i < n; i++) this.sorted[i] = this.frameDts[i];
    // Sort subarray in place (tiny 240-element insertion/typed sort)
    const slice = this.sorted.subarray(0, n);
    slice.sort();

    const p50 = slice[Math.floor(n * 0.5)];
    const p95 = slice[Math.min(n - 1, Math.floor(n * 0.95))];
    const p99 = slice[Math.min(n - 1, Math.floor(n * 0.99))];

    // 1% low = average FPS of the slowest 1% (at least 1 frame)
    const slowCount = Math.max(1, Math.ceil(n * 0.01));
    let slowSum = 0;
    for (let i = n - slowCount; i < n; i++) slowSum += slice[i];
    const slowAvgMs = slowSum / slowCount;

    let totalMs = 0;
    for (let i = 0; i < n; i++) totalMs += slice[i];
    const avgMs = totalMs / n;

    this.snapshot.fps = Math.round(1000 / Math.max(1, avgMs));
    this.snapshot.p50Ms = Math.round(p50 * 100) / 100;
    this.snapshot.p95Ms = Math.round(p95 * 100) / 100;
    this.snapshot.p99Ms = Math.round(p99 * 100) / 100;
    this.snapshot.onePercentLowFps = Math.round(1000 / Math.max(1, slowAvgMs));
    this.snapshot.framesOver2xMedian = this.framesOver2x;
    this.snapshot.sampleCount = n;
    this.snapshot.simMs = Math.round(this.simMs * 100) / 100;
    this.snapshot.renderMs = Math.round(this.renderMs * 100) / 100;
    this.snapshot.uiMs = Math.round(this.uiMs * 100) / 100;
    this.snapshot.drawCalls = this.drawCalls;
    this.snapshot.triangles = this.triangles;
    this.snapshot.programs = this.programs;
    this.snapshot.latePrograms = Math.max(0, this.programs - this.programsAtReady);
  }
}
