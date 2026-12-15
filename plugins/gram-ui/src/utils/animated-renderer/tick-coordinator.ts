export type TickFn = () => boolean;

interface TickEntry {
  fn: TickFn;
  hosts: Element[];
  hostVisibility: Map<Element, boolean>;
  wasVisible: boolean;
}

const tickEntries = new Set<TickEntry>();
const hostEntries = new Map<Element, Set<TickEntry>>();
const entriesByUnregister = new WeakMap<() => void, TickEntry>();
let tickRaf = 0;
let hostObserver: IntersectionObserver | null = null;

const VISIBILITY_MARGIN_PX = 320;

let scheduleImpl: ((cb: () => void) => number) | null = null;
let cancelImpl: ((id: number) => void) | null = null;

export function setTickScheduler(
  schedule: ((cb: () => void) => number) | null,
  cancel?: ((id: number) => void) | null,
): void {
  scheduleImpl = schedule;
  if (cancel !== undefined) cancelImpl = cancel;
}

function scheduleTickRaf(cb: () => void): number {
  if (scheduleImpl) return scheduleImpl(cb);
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(cb);
  return setTimeout(cb, 16) as unknown as number;
}

function cancelTickRaf(id: number): void {
  if (cancelImpl) {
    cancelImpl(id);
    return;
  }
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  else clearTimeout(id);
}

function getHostObserver(): IntersectionObserver | null {
  if (hostObserver) return hostObserver;
  if (typeof IntersectionObserver !== 'function') return null;
  try {
    hostObserver = new IntersectionObserver((ioEntries) => {
      let woke = false;
      for (const io of ioEntries) {
        const set = hostEntries.get(io.target);
        if (!set) continue;
        const visible = io.isIntersecting || io.intersectionRatio > 0;
        for (const entry of set) {
          entry.hostVisibility.set(io.target, visible);
          const nowVisible = isEntryRunnable(entry);
          if (nowVisible && !entry.wasVisible) woke = true;
          entry.wasVisible = nowVisible;
        }
      }
      if (woke) scheduleGlobalTick();
    }, { rootMargin: `${VISIBILITY_MARGIN_PX}px` });
  } catch {
    hostObserver = null;
  }
  return hostObserver;
}

function isEntryRunnable(entry: TickEntry): boolean {
  if (entry.hosts.length === 0) return true;
  for (const host of entry.hosts) {
    if (host.isConnected && entry.hostVisibility.get(host) !== false) return true;
  }
  return false;
}

function observeHost(host: Element, entry: TickEntry): void {
  let set = hostEntries.get(host);
  if (!set) {
    set = new Set();
    hostEntries.set(host, set);
    const obs = getHostObserver();
    if (obs && host.isConnected) {
      try { obs.observe(host); } catch {}
    }
  }
  set.add(entry);
}

function unobserveHost(host: Element, entry: TickEntry): void {
  const set = hostEntries.get(host);
  if (!set) return;
  set.delete(entry);
  if (set.size === 0) {
    hostEntries.delete(host);
    try { getHostObserver()?.unobserve(host); } catch {}
  }
}

function setEntryHosts(entry: TickEntry, hosts: Element[]): void {
  for (const old of entry.hosts) unobserveHost(old, entry);
  entry.hosts = [];
  entry.hostVisibility.clear();
  for (const host of hosts) {
    if (!host || entry.hosts.includes(host)) continue;
    entry.hosts.push(host);
    entry.hostVisibility.set(host, true);
    if (host.isConnected) observeHost(host, entry);
  }
  entry.wasVisible = isEntryRunnable(entry);
}

function deleteEntry(entry: TickEntry): void {
  tickEntries.delete(entry);
  for (const host of entry.hosts) unobserveHost(host, entry);
  entry.hosts = [];
  entry.hostVisibility.clear();
}

function globalTick(): void {
  tickRaf = 0;
  if (tickEntries.size === 0) return;
  let ran = 0;
  for (const entry of [...tickEntries]) {
    if (!isEntryRunnable(entry)) continue;
    ran++;
    let keep = false;
    try {
      keep = entry.fn();
    } catch {
      keep = false;
    }
    if (!keep) deleteEntry(entry);
  }
  if (ran > 0) scheduleGlobalTick();
}

function scheduleGlobalTick(): void {
  if (tickRaf !== 0 || tickEntries.size === 0) return;
  tickRaf = scheduleTickRaf(globalTick);
}

export function registerTickClient(fn: TickFn, host?: Element | Element[] | null): () => void {
  const entry: TickEntry = { fn, hosts: [], hostVisibility: new Map(), wasVisible: true };
  tickEntries.add(entry);
  const hosts = !host ? [] : (Array.isArray(host) ? host : [host]);
  setEntryHosts(entry, hosts);
  scheduleGlobalTick();
  let done = false;
  const unregister = () => {
    if (done) return;
    done = true;
    deleteEntry(entry);
    if (tickEntries.size === 0 && tickRaf !== 0) {
      cancelTickRaf(tickRaf);
      tickRaf = 0;
    }
  };
  entriesByUnregister.set(unregister, entry);
  return unregister;
}

export function setTickClientHost(unregister: () => void, host: Element | null): void {
  setTickClientHosts(unregister, host ? [host] : []);
}

export function setTickClientHosts(unregister: () => void, hosts: Element[]): void {
  const entry = entriesByUnregister.get(unregister);
  if (!entry) return;
  setEntryHosts(entry, Array.isArray(hosts) ? hosts : []);
  scheduleGlobalTick();
}

export function tickClientCount(): number {
  return tickEntries.size;
}

export function resetTickHostObserver(): void {
  if (hostObserver) {
    try {
      hostObserver.disconnect();
    } catch { }
  }
  hostObserver = null;
}

export function tickVisibilityStats(): { total: number; hidden: number } {
  let total = 0;
  let hidden = 0;
  for (const e of tickEntries) {
    total++;
    if (!isEntryRunnable(e)) hidden++;
  }
  return { total, hidden };
}

export function tickClientState(unregister: () => void): { registered: boolean; visible: boolean; hostConnected: boolean } | null {
  const entry = entriesByUnregister.get(unregister);
  if (!entry) return null;
  return {
    registered: true,
    visible: isEntryRunnable(entry),
    hostConnected: entry.hosts.some((host) => host.isConnected),
  };
}
