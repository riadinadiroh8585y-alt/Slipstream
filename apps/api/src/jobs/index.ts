import { accuracyJob } from './accuracy.ts'
import { guardJob } from './guard.ts'
import { paperFillsJob } from './paperFills.ts'
import type { Job } from './types.ts'

/** Background jobs. Each one only calls CoinGecko when there is work (active plans) or once an hour. */
export const JOBS: Job[] = [paperFillsJob, guardJob, accuracyJob]
