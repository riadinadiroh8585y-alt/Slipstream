import { onBeforeUnmount } from 'vue'

/** Subscribes to a Server-Sent Events stream for the component's lifetime (same-origin cookie auth). */
export function useSse(url: string, handlers: Record<string, (data: any) => void>) {
  const source = new EventSource(url, { withCredentials: true })
  for (const [event, fn] of Object.entries(handlers)) {
    source.addEventListener(event, (e) => {
      try {
        fn(JSON.parse((e as MessageEvent).data))
      } catch {
        // Ignore malformed frames; the next one will do.
      }
    })
  }
  onBeforeUnmount(() => source.close())
  return source
}
