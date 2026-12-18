// Only live, owned timeline subscriptions can be selected. A replacement subscription
// (even on the same host) never inherits the user's earlier request.
export interface Transfer {
  serverId: string;
  agentId: string;
  turn: string;
  current(): boolean;
  verify(): void;
  refresh(): void;
}
const available = new Set<Transfer>();
const listeners = new Set<(transfer: Transfer, progress: boolean) => void>();
export function observeTransfers(listener: (transfer: Transfer, progress: boolean) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function currentTransfers() {
  return [...available].filter((item) => item.current());
}
export function transferSource(
  serverId: string,
  current: () => boolean,
  verify: () => void,
  refresh: (agentId: string) => void,
) {
  const active = new Set<Transfer>();
  function remove(agentId?: string, keep?: Set<string>) {
    for (const old of active) {
      if ((agentId !== undefined && old.agentId !== agentId) || keep?.has(old.turn)) continue;
      active.delete(old);
      available.delete(old);
      for (const listener of listeners) listener(old, false);
    }
  }
  return {
    update(agentId: string, tasks: { turn?: string; result?: unknown }[]) {
      const ids = new Set(tasks.flatMap((t) => (t.turn && !t.result ? [t.turn] : [])));
      remove(agentId, ids);
      if (!current()) return;
      for (const item of active) if (item.agentId === agentId) ids.delete(item.turn);
      for (const turn of ids) {
        const item = { serverId, agentId, turn, current, verify, refresh: () => refresh(agentId) };
        active.add(item);
        available.add(item);
      }
    },
    progress(agentId: string, turn?: string) {
      if (!turn || !listeners.size || !current()) return;
      for (const item of active)
        if (item.agentId === agentId && item.turn === turn)
          for (const listener of listeners) listener(item, true);
    },
    remove,
    stop() {
      remove();
    },
  };
}
