import { desc, eq } from 'drizzle-orm'
import cron, { type ScheduledTask } from 'node-cron'
import type { JobStatus } from '@slipstream/shared'
import type { Deps } from '../deps.ts'
import { log, logError } from '../log.ts'
import type { Job } from './types.ts'

/**
 * Runs one job and records the run in job_runs. Idle runs (no active plans) are not recorded,
 * so the 15-second jobs don't fill the table. A job never overlaps with itself.
 * Adapted from Who Got Paid (apps/api/src/jobs/scheduler.ts).
 */
export async function runJob(deps: Deps, job: Job): Promise<void> {
  const { db, t } = deps.database
  const startedAt = new Date().toISOString()
  try {
    const stats = await job.run(deps)
    if (stats.plans === 0 || stats.skipped || job.quiet) return
    await db.insert(t.jobRuns).values({ job: job.name, startedAt, finishedAt: new Date().toISOString(), ok: true, statsJson: JSON.stringify(stats) })
    log('job_done', { job: job.name, ...stats })
  } catch (error) {
    logError('job_failed', error, { job: job.name })
    const message = error instanceof Error ? error.message : String(error)
    await db
      .insert(t.jobRuns)
      .values({ job: job.name, startedAt, finishedAt: new Date().toISOString(), ok: false, error: message.slice(0, 500) })
      .catch((err: unknown) => logError('job_run_record_failed', err, { job: job.name }))
  }
}

export class Scheduler {
  private readonly tasks: ScheduledTask[] = []
  private readonly running = new Set<string>()

  constructor(
    private readonly deps: Deps,
    readonly jobs: Job[],
  ) {}

  /** Schedules ready jobs when JOBS_ENABLED; otherwise does nothing (API-only mode). */
  start(): void {
    if (!this.deps.cfg.JOBS_ENABLED) {
      log('jobs_disabled', { hint: 'set JOBS_ENABLED=true for paper fills, the guard and accuracy sampling' })
      return
    }
    for (const job of this.jobs.filter((j) => j.ready)) {
      const task = cron.schedule(job.schedule, () => void this.trigger(job.name), { timezone: 'UTC', name: job.name })
      this.tasks.push(task)
    }
    log('jobs_started', { jobs: this.jobs.filter((j) => j.ready).map((j) => j.name) })
    // Catch up right away instead of waiting for the first tick, but only for the frequent
    // (seconds-level) jobs: the hourly accuracy sampler should not run on every restart or reload.
    for (const job of this.jobs.filter((j) => j.ready && j.schedule.trim().split(/s+/).length === 6)) void this.trigger(job.name)
  }

  /** Runs a job now unless it is already running. */
  async trigger(name: string): Promise<boolean> {
    const job = this.jobs.find((j) => j.name === name)
    if (!job || this.running.has(name)) return false
    this.running.add(name)
    try {
      await runJob(this.deps, job)
    } finally {
      this.running.delete(name)
    }
    return true
  }

  async stop(): Promise<void> {
    for (const task of this.tasks) await task.stop()
    this.tasks.length = 0
  }
}

export async function jobStatuses(deps: Deps, jobs: Job[]): Promise<JobStatus[]> {
  const { db, t } = deps.database
  return Promise.all(
    jobs.map(async (job) => {
      const [last] = await db
        .select()
        .from(t.jobRuns)
        .where(eq(t.jobRuns.job, job.name))
        .orderBy(desc(t.jobRuns.startedAt))
        .limit(1)
      return {
        name: job.name,
        enabled: deps.cfg.JOBS_ENABLED && job.ready,
        schedule: job.schedule,
        lastRunAt: last?.startedAt ?? null,
        lastOk: last?.ok ?? null,
        lastError: last?.error ?? null,
      }
    }),
  )
}
