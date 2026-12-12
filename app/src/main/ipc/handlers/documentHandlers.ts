import { CHANNELS } from '../../../shared/channels'
import type { DocumentService } from '../../services/documentService'
import { registerHandler } from '../router'
import { archiveDocumentSchema, itemIdSchema, saveDocumentSchema } from './inputSchemas'

/** `document.*` 通道：白板文档新建/保存（版本历史）/详情/归档。 */
export function registerDocumentHandlers(documentService: DocumentService): void {
  registerHandler(CHANNELS.document.create, saveDocumentSchema, (input) =>
    documentService.create(input),
  )
  registerHandler(CHANNELS.document.save, saveDocumentSchema, (input) =>
    documentService.save(input),
  )
  registerHandler(CHANNELS.document.detail, itemIdSchema, (docId) =>
    documentService.detail(docId),
  )
  registerHandler(CHANNELS.document.archive, archiveDocumentSchema, (input) =>
    documentService.archive(input),
  )
}
