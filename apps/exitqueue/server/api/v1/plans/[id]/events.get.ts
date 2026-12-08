import { createEventStream, defineEventHandler } from 'h3'
import { forbidden } from '../../../../lib/errors.ts'
import { param, toApiError, useDeps } from '../../../../lib/http.ts'
import { getPlan } from '../../../../lib/services/plans.ts'

/** Live plan events (guard alerts, fills, price ticks) as Server-Sent Events. */
export default defineEventHandler(async (event) => {
  let planId: string
  try {
    const deps = useDeps()
    const { wallet } = deps.auth.wallet(event)
    const plan = await getPlan(deps, param(event, 'id'))
    if (plan.wallet !== wallet) throw forbidden('This plan belongs to another wallet.')
    planId = plan.id
  } catch (error) {
    return toApiError(event, error)
  }
  const deps = useDeps()
  const stream = createEventStream(event)
  const off = deps.events.subscribe(planId, (e) => void stream.push({ event: e.name, data: JSON.stringify(e.data) }))
  // The heartbeat keeps proxies from closing an idle stream.
  const heartbeat = setInterval(() => void stream.push({ event: 'ping', data: '{}' }), 25_000)
  stream.onClosed(async () => {
    clearInterval(heartbeat)
    off()
    await stream.close()
  })
  void stream.push({ event: 'hello', data: JSON.stringify({ planId }) })
  return stream.send()
})
