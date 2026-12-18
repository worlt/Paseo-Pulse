import type { SessionState } from "@/stores/session-store";

export type PulseMode = "smartShort" | "smart" | "smartLong" | "save" | "always" | "stopped";
export type ConnectionActivity = "foreground" | "background" | "suspended";
export function smartMinutes(mode: PulseMode) {
  if (mode === "smartShort") return 1;
  if (mode === "smartLong") return 15;
  return mode === "smart" ? 5 : 0;
}

export function effectiveMode(mode: PulseMode, allowed: boolean, limited: boolean): PulseMode {
  return !allowed || limited ? "stopped" : mode;
}

// An unanswered question must not keep an otherwise idle phone online indefinitely.
export function hasWork(session: SessionState | undefined): boolean {
  if (!session) return false;
  const waiting = new Set(Array.from(session.pendingPermissions.values(), (item) => item.agentId));
  for (const agent of session.agents.values()) {
    if (
      agent.archivedAt ||
      agent.background ||
      waiting.has(agent.id) ||
      agent.pendingPermissions.length
    )
      continue;
    if (
      agent.turn.phase !== "idle" ||
      agent.status === "running" ||
      agent.status === "initializing"
    )
      return true;
  }
  return false;
}

export type Schedule = (callback: () => void, delay: number) => () => void;

const scheduleJs: Schedule = (callback, delay) => {
  const id = setTimeout(callback, delay);
  return () => clearTimeout(id);
};

// Share one non-waking Android callback across all hosts. No work is queued
// when every connection is suspended or has exhausted its retry budget.
export class PulseTimers {
  private pending = new Map<() => void, number>();
  private armed?: number;
  private fallback?: () => void;
  private dispatching = false;

  constructor(private readonly arm: (delay: number) => boolean) {}

  schedule: Schedule = (callback, delay) => {
    this.pending.set(callback, Date.now() + delay);
    this.update();
    return () => {
      this.pending.delete(callback);
      this.update();
    };
  };

  private update() {
    if (this.dispatching) return;
    const next = this.pending.size ? Math.min(...this.pending.values()) : undefined;
    if (next === this.armed) return;
    this.armed = next;
    this.fallback?.();
    this.fallback = undefined;
    const delay = next === undefined ? -1 : Math.max(0, next - Date.now());
    try {
      if (this.arm(delay)) return;
    } catch {
      // A bridge that is shutting down can reject a synchronous call.
    }
    if (delay >= 0) this.fallback = scheduleJs(this.flush, delay);
  }

  flush = () => {
    this.armed = undefined;
    this.dispatching = true;
    try {
      const now = Date.now();
      // Callbacks may reschedule their own deadline. Dispatch each entry at most once.
      const batch = Array.from(this.pending);
      for (const [callback, due] of batch) {
        if (due <= now && this.pending.delete(callback)) callback();
      }
    } finally {
      this.dispatching = false;
      this.update();
    }
  };
}

export class PulseBackground {
  private timer?: () => void;
  private working = false;
  private until = 0;
  private asleep = false;
  private previousMode?: PulseMode;

  constructor(
    private readonly apply: (activity: ConnectionActivity, schedule?: Schedule) => void,
  ) {}

  private retain(schedule?: Schedule) {
    if (schedule) this.apply("background", schedule);
    else this.apply("background");
  }

  update(visible: boolean, mode: PulseMode, working: boolean, schedule?: Schedule) {
    const now = Date.now();
    const minutes = smartMinutes(mode);
    if (mode !== this.previousMode) this.asleep = false;
    this.previousMode = mode;
    if (!minutes || working) this.until = 0;
    else if (this.working) this.until = now + minutes * 60000;
    this.working = working;
    if (!visible && !this.asleep && this.timer && this.until > now) {
      this.retain(schedule);
      return;
    }
    this.cancel();
    if (visible) {
      this.asleep = false;
      this.apply("foreground");
      return;
    }
    if (this.asleep) return;
    if (mode === "always" || (minutes && working)) {
      this.retain(schedule);
    } else if (minutes && this.until > now) {
      this.retain(schedule);
      this.timer = (schedule ?? scheduleJs)(() => this.sleep(), this.until - now);
    } else {
      this.sleep();
    }
  }

  cancel() {
    this.timer?.();
    this.timer = undefined;
  }

  private sleep() {
    this.timer = undefined;
    this.asleep = true;
    this.apply("suspended");
  }
}
