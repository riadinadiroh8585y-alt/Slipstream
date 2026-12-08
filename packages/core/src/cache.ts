/**
 * In-memory result cache: TTL + LRU eviction, and identical requests that arrive while one is
 * already running share that run. Failures are never cached.
 *
 * Adapted from the author's earlier project larp-checker (api/src/cache.ts).
 */
export class ResultCache<T> {
  private readonly done = new Map<string, { at: number; value: T }>()
  private readonly running = new Map<string, Promise<T>>()

  constructor(
    private readonly maxEntries = 2_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns the cached value when it is younger than `ttlMs`, otherwise runs `produce`. */
  async get(key: string, ttlMs: number, produce: () => Promise<T>): Promise<T> {
    const hit = this.done.get(key)
    if (hit && this.now() - hit.at < ttlMs) return hit.value

    const pending = this.running.get(key)
    if (pending) return pending

    const run = produce().finally(() => this.running.delete(key))
    this.running.set(key, run)
    const value = await run
    if (ttlMs > 0) {
      this.done.delete(key)
      this.done.set(key, { at: this.now(), value })
      while (this.done.size > this.maxEntries) this.done.delete(this.done.keys().next().value!)
    }
    return value
  }

  clear(): void {
    this.done.clear()
  }

  get size(): number {
    return this.done.size
  }
}
