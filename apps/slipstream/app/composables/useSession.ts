import { computed, reactive, readonly, shallowRef } from 'vue'
import type { PublicConfig, SessionDto } from '@slipstream/shared'
import { api, bindSession } from '~/utils/client.ts'

/** One session per tab: the cookie identifies it, this mirrors what the server says about it. */
const state = reactive({
  wallet: null as string | null,
  csrf: '',
  loaded: false,
  /** True when the API could not be reached at bootstrap. */
  offline: false,
})
const config = shallowRef<PublicConfig | null>(null)

let readyPromise: Promise<void> | null = null
let refreshing: Promise<void> | null = null

function apply(dto: SessionDto): void {
  if (!dto || typeof dto.csrf !== 'string') throw new Error('The server sent an unreadable session.')
  state.wallet = typeof dto.wallet === 'string' ? dto.wallet : null
  state.csrf = dto.csrf
  state.loaded = true
  state.offline = false
}

function refresh(): Promise<void> {
  refreshing ??= api<SessionDto>('/session', { timeoutMs: 15_000 })
    .then(apply)
    .finally(() => {
      refreshing = null
    })
  return refreshing
}

async function loadConfig(): Promise<void> {
  try {
    config.value = await api<PublicConfig>('/config', { timeoutMs: 15_000 })
  } catch {
    config.value = null
  }
}

function bootstrap(): Promise<void> {
  bindSession(
    () => state.csrf,
    () => {
      state.wallet = null
      void refresh().catch(() => {})
    },
  )
  void loadConfig()
  // Never rejects: the router waits on this, and an unreachable API must still render the shell.
  return refresh().catch(() => {
    state.offline = true
  })
}

export function useSession() {
  readyPromise ??= bootstrap()
  return {
    ready: readyPromise,
    state: readonly(state),
    wallet: computed(() => state.wallet),
    csrf: computed(() => state.csrf),
    offline: computed(() => state.offline),
    config,
    apply,
    refresh,
  }
}
