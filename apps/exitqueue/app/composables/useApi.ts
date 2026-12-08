import { ref, watchEffect, type Ref } from 'vue'
import { ApiRequestError } from '~/utils/client.ts'

/** Loads data reactively; re-runs when reactive values read inside `load` change. */
export function useApi<T>(load: () => Promise<T>) {
  const data = ref<T | null>(null) as Ref<T | null>
  const error = ref<ApiRequestError | null>(null)
  const loading = ref(true)
  let run = 0
  const reload = async () => {
    const mine = ++run
    loading.value = true
    error.value = null
    try {
      const value = await load()
      if (mine === run) data.value = value
    } catch (err) {
      if (mine === run) error.value = err instanceof ApiRequestError ? err : new ApiRequestError(String(err), 0, 'error')
    } finally {
      if (mine === run) loading.value = false
    }
  }
  watchEffect(() => void reload())
  return { data, error, loading, reload }
}
