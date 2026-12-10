import { accuracyJob } from './accuracy.ts'
import { guardJob } from './guard.ts'
import { paperFillsJob } from './paperFills.ts'
import type { Job } from './types.ts'
import { warmJob } from './warm.ts'

/**
 * Background jobs. Paper fills and the guard only call CoinGecko when plans are active, accuracy
 * runs hourly, and warmTrending keeps the top 3 trending tokens cached (WARM_TRENDING).
 */
export const JOBS: Job[] = [paperFillsJob, guardJob, accuracyJob, warmJob]
