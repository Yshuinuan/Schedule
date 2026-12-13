/** 装饰数据源的 IPC 实现。 */
import type { AppApi, Day, DecorEntryDto, DecorInput, PickedImageDto } from '../../shared/api'
import type { DecorDataSource } from './DecorDataSource'
import { unwrapResult } from './ipcDataSource'

export function createIpcDecorDataSource(api: AppApi): DecorDataSource {
  return {
    async list(day: Day): Promise<DecorEntryDto[]> {
      return unwrapResult(await api.decor.list({ day }))
    },
    async pickImage(): Promise<PickedImageDto> {
      return unwrapResult(await api.decor.pickImage())
    },
    async saveToday(entries: DecorInput[]): Promise<DecorEntryDto[]> {
      return unwrapResult(await api.decor.saveToday({ entries }))
    },
  }
}
