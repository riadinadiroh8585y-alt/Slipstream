import { TightenBody } from '../../../../lib/api/plans.ts'
import { api, param, parseBody } from '../../../../lib/http.ts'
import { tightenPlan } from '../../../../lib/services/plans.ts'

export default api(async (event, deps) => {
  const { wallet } = deps.auth.wallet(event)
  const { stopPriceUsd } = await parseBody(event, TightenBody)
  return tightenPlan(deps, wallet, param(event, 'id'), stopPriceUsd)
})
