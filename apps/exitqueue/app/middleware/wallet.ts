import { useSession } from '~/composables/useSession.ts'
import { useWallet } from '~/composables/useWallet.ts'

/** Plans and the paper portfolio belong to a wallet: ask to connect before showing them. */
export default defineNuxtRouteMiddleware(async (to) => {
  const session = useSession()
  await session.ready
  if (session.wallet.value) return
  const ok = await useWallet().requestWallet()
  if (ok) return
  const mint = to.params.mint
  return navigateTo(typeof mint === 'string' ? `/t/${mint}` : '/')
})
