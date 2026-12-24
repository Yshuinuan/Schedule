import { net } from 'electron'
import type { Database } from 'better-sqlite3'
import { z } from 'zod'
import { CHANNELS } from '../../../shared/channels'
import { courseImportSchema } from '../../../shared/courses'
import { registerHandler } from '../router'
import { importCourses } from '../../services/courseService'
import { recognizeCourses } from '../../services/ai/courseVision'
import type { SecretStore } from '../../services/ai/secretStore'

export function registerCourseHandlers(db: Database, store: SecretStore) {
  registerHandler(CHANNELS.calendar.recognizeCourses, z.object({ image: z.string().max(17 * 1024 * 1024).optional(), instruction: z.string().max(6000).optional() }),
    async input => recognizeCourses(input, await store.loadApiKey(), (url, options) => net.fetch(url, { ...options, credentials: 'omit' })))
  registerHandler(CHANNELS.calendar.importCourses, courseImportSchema, input => importCourses(db, input))
}
