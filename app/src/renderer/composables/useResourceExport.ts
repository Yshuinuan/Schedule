import { onScopeDispose, ref } from 'vue'
import type { ResourceDto } from '../../shared/api'
import { resourceDataSource } from '../data'

/** 反馈仅出现在发起导出的面板，取消另存为时保持安静。 */
export function useResourceExport() {
  const exporting = ref<string | null>(null)
  const exportMessage = ref('')
  const exportFailed = ref(false)
  let timeout: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    clearTimeout(timeout)
  })

  async function exportResource(resource: ResourceDto): Promise<void> {
    if (exporting.value) return
    clearTimeout(timeout)
    exporting.value = resource.id
    exportMessage.value = ''
    exportFailed.value = false
    try {
      if (await resourceDataSource.export({ resourceId: resource.id })) {
        exportMessage.value = '已导出「' + resource.name + '」'
      }
    } catch (error) {
      exportFailed.value = true
      exportMessage.value = error instanceof Error ? error.message : '导出失败，请重试'
    } finally {
      exporting.value = null
      if (!disposed && exportMessage.value) {
        timeout = setTimeout(() => { exportMessage.value = '' }, exportFailed.value ? 6000 : 3000)
      }
    }
  }
  return { exporting, exportResource, exportMessage, exportFailed }
}
