import { forbidden } from '../../../../lib/errors.ts'
import { api, param } from '../../../../lib/http.ts'
import { getPlan } from '../../../../lib/services/plans.ts'

export default api(async (event, deps) => {
  const { wallet } = deps.auth.wallet(event)
  const plan = await getPlan(deps, param(event, 'id'))
  if (plan.wallet !== wallet) throw forbidden('This plan belongs to another wallet.')
  return plan
})
