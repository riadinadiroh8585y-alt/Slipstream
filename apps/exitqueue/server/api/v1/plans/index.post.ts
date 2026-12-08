import { addressParam } from '../../../lib/api/params.ts'
import { PlanBody } from '../../../lib/api/plans.ts'
import { api, parseBody } from '../../../lib/http.ts'
import { createPlan } from '../../../lib/services/plans.ts'

/** Draft a plan: stop solved for the realistic fill, take-profit tranches, simulation snapshot. */
export default api(
  async (event, deps) => {
    const { wallet } = deps.auth.wallet(event)
    const req = await parseBody(event, PlanBody)
    return createPlan(deps, wallet, { ...req, mint: addressParam(req.mint, 'token address') })
  },
  { limited: true, status: 201 },
)
