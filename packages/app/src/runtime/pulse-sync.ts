import {
  currentTransfers,
  observeTransfers,
  type Transfer,
} from "@/push-notifications/pulse-transfer";

export type SyncStatus = "idle" | "starting" | "started" | "unavailable" | "failed" | "ended";
export interface SyncEvent {
  token: string;
  state: "started" | "failed" | "ended" | "stopped" | "check";
}
export interface SyncPower {
  syncCurrent(token: string): boolean;
  startSync(token: string, title: string, stop: string): boolean;
  syncSignal(token: string, signal: "progress" | "ack" | "stop"): void;
}

// An RN timeout finishes only the native task. Resolve its JS promise separately,
// including when the notification is stopped before AppRegistry dispatches.
export class PulseSync {
  private status: SyncStatus = "idle";
  private listeners = new Set<() => void>();
  private run?: {
    token: string;
    power: SyncPower;
    items: Set<Transfer>;
    eligible: (item: Transfer) => boolean;
    done: Promise<void>;
    finish: () => void;
    lastProgress: number;
  };
  private sequence = 0;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.status;
  private set(state: SyncStatus) {
    this.status = state;
    for (const listener of this.listeners) listener();
  }
  start(power: SyncPower, eligible: (item: Transfer) => boolean, title: string, stop: string) {
    if (this.run) return;
    const items = new Set(currentTransfers().filter(eligible));
    if (!items.size) return this.set("unavailable");
    const token = String(Date.now()) + "-" + String(++this.sequence);
    let resolve = () => {};
    const done = new Promise<void>((accept) => {
      resolve = accept;
    });
    const unwatch = observeTransfers((item, progress) => {
      const run = this.run;
      if (!run || run.token !== token || !items.has(item)) return;
      if (!progress) items.delete(item);
      if (!items.size) return this.stop();
      const now = Date.now();
      if (progress && now - run.lastProgress >= 2000) {
        run.lastProgress = now;
        this.signal("progress");
      }
    });
    this.run = {
      token,
      power,
      items,
      eligible,
      done,
      finish: () => {
        unwatch();
        resolve();
      },
      lastProgress: 0,
    };
    this.set("starting");
    try {
      if (!power.startSync(token, title, stop)) this.end("failed");
    } catch {
      this.end("failed");
    }
  }
  task(token: string) {
    return this.run?.token === token ? this.run.done : Promise.resolve();
  }
  refresh() {
    const run = this.run;
    if (!run) return;
    for (const item of run.items)
      if (!item.current() || !run.eligible(item)) run.items.delete(item);
    if (!run.items.size) this.stop();
  }
  receive = ({ token, state }: SyncEvent) => {
    const run = this.run;
    if (!run || run.token !== token) return;
    if (state !== "check" && state !== "started")
      return this.end(state === "failed" ? "failed" : "ended");
    try {
      if (!run.power.syncCurrent(token)) return this.stop();
      this.refresh();
      if (this.run !== run) return;
      if (state === "started") {
        if (this.status !== "starting") return;
        this.set("started");
        for (const item of run.items) item.refresh();
        return;
      }
      for (const verify of new Set([...run.items].map((item) => item.verify))) verify();
      this.signal("ack");
    } catch {
      this.stop();
    }
  };
  private signal(signal: "progress" | "ack" | "stop") {
    const run = this.run;
    if (!run) return;
    try {
      run.power.syncSignal(run.token, signal);
    } catch {
      this.end("failed");
    }
  }
  stop = () => {
    if (this.run) {
      this.signal("stop");
      if (this.run) this.end("ended");
    }
  };
  private end(state: SyncStatus) {
    const run = this.run;
    this.run = undefined;
    run?.finish();
    this.set(state);
  }
}
export const pulseSync = new PulseSync();
