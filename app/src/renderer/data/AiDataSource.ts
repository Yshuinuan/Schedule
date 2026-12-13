/** AI 助手数据源端口（面板只依赖接口；写操作只能走 confirm）。 */
import type {
  AiKeyStatusDto,
  AiPlanDto,
  AiRetryMessageResult,
  AiSendResult,
  AiStateDto,
  DailyBriefDto,
  MemoryCandidateDto,
  MemoryDto,
} from '../../shared/api'

export interface AiDataSource {
  state(): Promise<AiStateDto>
  send(input: { text: string }): Promise<AiSendResult>
  confirm(input: { planId: string; stepIds?: string[] }): Promise<AiPlanDto>
  cancelStep(input: { stepId: string }): Promise<AiPlanDto>
  retryStep(input: { stepId: string }): Promise<AiPlanDto>
  clearSession(): Promise<void>
  retryMessage(input: { messageId: string }): Promise<AiRetryMessageResult>
  brief(): Promise<DailyBriefDto>
  setApiKey(input: { key: string }): Promise<{ configured: boolean }>
  keyStatus(): Promise<AiKeyStatusDto>
  clearApiKey(): Promise<void>
  memoryList(): Promise<MemoryDto[]>
  memoryAdd(input: { text: string; topic: string }): Promise<MemoryDto>
  memoryUpdate(input: { id: string; text: string }): Promise<MemoryDto>
  memoryRemove(input: { id: string }): Promise<void>
  memoryClear(): Promise<void>
  memoryConfirmCandidate(input: { id: string }): Promise<MemoryDto>
  memorySkipCandidate(input: { id: string }): Promise<MemoryCandidateDto | void>
}
