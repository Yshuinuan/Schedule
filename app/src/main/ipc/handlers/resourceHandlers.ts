import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import type { ResourceService } from '../../services/resourceService'
import { registerHandler } from '../router'
import { linkResourceSchema, resourceAddUrlSchema, resourceListSchema } from './inputSchemas'

/** `resource.*` 通道：文件导入、网址添加、列表与事项关联。 */
export function registerResourceHandlers(resourceService: ResourceService): void {
  registerHandler(CHANNELS.resource.pickAndImport, z.void(), () =>
    resourceService.pickAndImport(),
  )
  registerHandler(CHANNELS.resource.addUrl, resourceAddUrlSchema, (input) =>
    resourceService.addUrl(input),
  )
  registerHandler(CHANNELS.resource.list, resourceListSchema, (input) =>
    resourceService.list(input),
  )
  registerHandler(CHANNELS.resource.link, linkResourceSchema, (input) =>
    resourceService.link(input),
  )
  registerHandler(CHANNELS.resource.unlink, linkResourceSchema, (input) =>
    resourceService.unlink(input),
  )
}
