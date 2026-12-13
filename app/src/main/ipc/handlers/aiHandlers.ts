import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import type { AiService } from '../../services/aiService'
import { registerHandler } from '../router'
import {
  aiConfirmSchema,
  aiRetryMessageSchema,
  aiSendSchema,
  aiSetApiKeySchema,
  aiStepSchema,
  memoryAddSchema,
  memoryIdSchema,
  memoryUpdateSchema,
} from './inputSchemas'

/** `ai.*` 通道：18 条命令（会话/计划确认/简报/Key/记忆）。 */
export function registerAiHandlers(aiService: AiService): void {
  registerHandler(CHANNELS.ai.state, z.void(), () => aiService.state())
  registerHandler(CHANNELS.ai.send, aiSendSchema, (input) => aiService.send(input))
  registerHandler(CHANNELS.ai.confirm, aiConfirmSchema, (input) => aiService.confirm(input))
  registerHandler(CHANNELS.ai.cancelStep, aiStepSchema, (input) => aiService.cancelStep(input))
  registerHandler(CHANNELS.ai.retryStep, aiStepSchema, (input) => aiService.retryStep(input))
  registerHandler(CHANNELS.ai.clearSession, z.void(), () => aiService.clearSession())
  registerHandler(CHANNELS.ai.retryMessage, aiRetryMessageSchema, (input) =>
    aiService.retryMessage(input),
  )
  registerHandler(CHANNELS.ai.brief, z.void(), () => aiService.brief())
  registerHandler(CHANNELS.ai.setApiKey, aiSetApiKeySchema, (input) =>
    aiService.setApiKey(input),
  )
  registerHandler(CHANNELS.ai.keyStatus, z.void(), () => aiService.keyStatus())
  registerHandler(CHANNELS.ai.clearApiKey, z.void(), () => aiService.clearApiKey())
  registerHandler(CHANNELS.ai.memoryList, z.void(), () => aiService.memoryList())
  registerHandler(CHANNELS.ai.memoryAdd, memoryAddSchema, (input) => aiService.memoryAdd(input))
  registerHandler(CHANNELS.ai.memoryUpdate, memoryUpdateSchema, (input) =>
    aiService.memoryUpdate(input),
  )
  registerHandler(CHANNELS.ai.memoryRemove, memoryIdSchema, (input) =>
    aiService.memoryRemove(input),
  )
  registerHandler(CHANNELS.ai.memoryClear, z.void(), () => aiService.memoryClear())
  registerHandler(CHANNELS.ai.memoryConfirmCandidate, memoryIdSchema, (input) =>
    aiService.memoryConfirmCandidate(input),
  )
  registerHandler(CHANNELS.ai.memorySkipCandidate, memoryIdSchema, (input) =>
    aiService.memorySkipCandidate(input),
  )
}
