/** In-process pub/sub for plan events (guard alerts, fills, price ticks), streamed to the browser over SSE. */
export type PlanEventName = 'guard.alert' | 'order.filled' | 'price.tick' | 'plan.updated'

export interface PlanEvent {
  planId: string
  name: PlanEventName
  data: unknown
}

type Listener = (event: PlanEvent) => void

export class EventHub {
  private readonly listeners = new Map<string, Set<Listener>>()

  publish(planId: string, name: PlanEventName, data: unknown): void {
    for (const listener of this.listeners.get(planId) ?? []) listener({ planId, name, data })
  }

  subscribe(planId: string, listener: Listener): () => void {
    const set = this.listeners.get(planId) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(planId, set)
    return () => {
      set.delete(listener)
      if (set.size === 0) this.listeners.delete(planId)
    }
  }
}
