/** AI 数据源 IPC 实现：解包 18 条 Result。 */
import type { AppApi } from '../../shared/api'
import { unwrapResult } from './ipcDataSource'
import type { AiDataSource } from './AiDataSource'

export function createIpcAiDataSource(api: AppApi): AiDataSource {
  return {
    async state() {
      return unwrapResult(await api.ai.state())
    },
    async send(input) {
      return unwrapResult(await api.ai.send(input))
    },
    async confirm(input) {
      return unwrapResult(await api.ai.confirm(input))
    },
    async cancelStep(input) {
      return unwrapResult(await api.ai.cancelStep(input))
    },
    async retryStep(input) {
      return unwrapResult(await api.ai.retryStep(input))
    },
    async clearSession() {
      return unwrapResult(await api.ai.clearSession())
    },
    async retryMessage(input) {
      return unwrapResult(await api.ai.retryMessage(input))
    },
    async brief() {
      return unwrapResult(await api.ai.brief())
    },
    async setApiKey(input) {
      return unwrapResult(await api.ai.setApiKey(input))
    },
    async keyStatus() {
      return unwrapResult(await api.ai.keyStatus())
    },
    async clearApiKey() {
      return unwrapResult(await api.ai.clearApiKey())
    },
    async memoryList() {
      return unwrapResult(await api.ai.memoryList())
    },
    async memoryAdd(input) {
      return unwrapResult(await api.ai.memoryAdd(input))
    },
    async memoryUpdate(input) {
      return unwrapResult(await api.ai.memoryUpdate(input))
    },
    async memoryRemove(input) {
      return unwrapResult(await api.ai.memoryRemove(input))
    },
    async memoryClear() {
      return unwrapResult(await api.ai.memoryClear())
    },
    async memoryConfirmCandidate(input) {
      return unwrapResult(await api.ai.memoryConfirmCandidate(input))
    },
    async memorySkipCandidate(input) {
      return unwrapResult(await api.ai.memorySkipCandidate(input))
    },
  }
}
