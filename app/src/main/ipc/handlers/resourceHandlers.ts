import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import type { ResourceService } from '../../services/resourceService'
import { registerHandler } from '../router'
import {
  linkResourceSchema,
  resourceAddUrlSchema,
  resourceDeleteSchema,
  resourceListForItemSchema,
  resourceListLinksSchema,
  resourceListSchema,
  resourceOpenSchema,
  resourceSearchSchema,
} from './inputSchemas'

/** `resource.*` 通道：文件导入、网址添加、列表/检索、引用清单与删除。 */
export function registerResourceHandlers(resourceService: ResourceService): void {
  registerHandler(CHANNELS.resource.importDropped, z.array(z.string().min(1)).min(1).max(100), paths =>
    resourceService.importFiles(paths),
  )
  registerHandler(CHANNELS.resource.pickAndImport, z.void(), () =>
    resourceService.pickAndImport(),
  )
  registerHandler(CHANNELS.resource.addUrl, resourceAddUrlSchema, (input) =>
    resourceService.addUrl(input),
  )
  registerHandler(CHANNELS.resource.list, resourceListSchema, (input) =>
    resourceService.list(input),
  )
  registerHandler(CHANNELS.resource.search, resourceSearchSchema, (input) =>
    resourceService.search(input),
  )
  registerHandler(CHANNELS.resource.listLinks, resourceListLinksSchema, (input) =>
    resourceService.listLinks(input),
  )
  registerHandler(CHANNELS.resource.listForItem, resourceListForItemSchema, (input) =>
    resourceService.listForItem(input),
  )
  registerHandler(CHANNELS.resource.link, linkResourceSchema, (input) =>
    resourceService.link(input),
  )
  registerHandler(CHANNELS.resource.unlink, linkResourceSchema, (input) =>
    resourceService.unlink(input),
  )
  registerHandler(CHANNELS.resource.delete, resourceDeleteSchema, (input) =>
    resourceService.delete(input),
  )
  registerHandler(CHANNELS.resource.open, resourceOpenSchema, (input) => resourceService.open(input))
  registerHandler(CHANNELS.resource.export, resourceOpenSchema.strict(), (input) => resourceService.export(input))
}
