import type { Deps } from '../deps.ts'

/** Result of one job run; stored as JSON in job_runs.stats_json. */
export type JobStats = Record<string, number | string | boolean | undefined>

export interface Job {
  name: string
  /** node-cron expression (UTC). */
  schedule: string
  /** Only implemented jobs are scheduled; the rest show up in /status as not ready. */
  ready: boolean
  description: string
  /** Frequent housekeeping: successful runs are neither stored in job_runs nor logged. */
  quiet?: boolean
  run(deps: Deps): Promise<JobStats>
}
