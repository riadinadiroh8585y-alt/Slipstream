import { isSolanaAddress } from '@slipstream/core'

/** A /t/:mint page with something that is not a Solana address shows the not-found page. */
export default defineNuxtRouteMiddleware((to) => {
  const mint = to.params.mint
  if (typeof mint === 'string' && !isSolanaAddress(mint)) {
    return abortNavigation(createError({ statusCode: 404, statusMessage: 'Not a Solana token address' }))
  }
})
