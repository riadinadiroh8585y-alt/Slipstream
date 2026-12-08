import { defineNitroPlugin } from 'nitropack/runtime'
import { boot, shutdown } from '../lib/boot.ts'
import { ConfigError } from '../lib/env.ts'
import { logError } from '../lib/log.ts'

/** Starts the database, dependencies and background jobs with the server; stops them on close. */
export default defineNitroPlugin((nitroApp) => {
  boot().catch((error) => {
    if (error instanceof ConfigError) console.error(error.message)
    else logError('boot_failed', error)
    process.exit(1)
  })
  nitroApp.hooks.hook('close', shutdown)
})
