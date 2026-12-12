import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import ResourceDeleteDialog from '../../src/renderer/components/ResourceDeleteDialog.vue'
import { makeResource, makeResourceLink } from './testDoubles'

const RESOURCE = makeResource({ id: 'r1', name: '讲义.pdf', kind: 'file' })

function mountDialog(overrides: Partial<{
  links: ReturnType<typeof makeResourceLink>[]
  docCardDays: string[]
  loading: boolean
  saving: boolean
  error: string | null
  conflictMessage: string | null
}> = {}) {
  return mount(ResourceDeleteDialog, {
    props: {
      resource: RESOURCE,
      links: overrides.links ?? [],
      docCardDays: overrides.docCardDays ?? [],
      loading: overrides.loading ?? false,
      saving: overrides.saving ?? false,
      error: overrides.error ?? null,
      conflictMessage: overrides.conflictMessage ?? null,
    },
  })
}

const ARCHIVED_LINK = makeResourceLink({
  itemId: 'task-1',
  title: '复习',
  kind: 'task',
  archived: true,
  cardDays: ['2026-12-01', '2026-12-02'],
})

describe('ResourceDeleteDialog：引用清单与删除前核对', () => {
  it('有引用：确认禁用、显示已归档/kind/白板日期、每项可解除', async () => {
    const wrapper = mountDialog({ links: [ARCHIVED_LINK] })
    expect(wrapper.find('[data-delete-reference-count]').text()).toBe('还有 1 处引用')
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-delete-link-archived]').text()).toBe('已归档')
    expect(wrapper.find('[data-delete-link]').text()).toContain('任务')
    expect(wrapper.find('[data-delete-card-days]').text()).toContain('2026-12-01、2026-12-02')
    await wrapper.find('[data-delete-unlink]').trigger('click')
    expect(wrapper.emitted('unlink')?.[0]?.[0]).toEqual(ARCHIVED_LINK)
    wrapper.unmount()
  })

  it('多引用：总引用数包含文档卡日期；文档卡引用列出且本轮无解除按钮', () => {
    const wrapper = mountDialog({
      links: [ARCHIVED_LINK],
      docCardDays: ['2026-12-03'],
    })
    expect(wrapper.find('[data-delete-reference-count]').text()).toBe('还有 2 处引用')
    expect(wrapper.find('[data-delete-doc-days]').text()).toContain('2026-12-03')
    expect(wrapper.find('[data-delete-doc-days]').text()).toContain('暂不支持')
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('零引用：显示可删除、提示原始文件不被删除、确认可用并发出 confirm', async () => {
    const wrapper = mountDialog()
    expect(wrapper.find('[data-delete-reference-count]').text()).toBe('没有引用，可以删除')
    expect(wrapper.find('[data-delete-file-note]').text()).toContain('你的原始文件不会被删除')
    expect(wrapper.find('[data-delete-file-note]').text()).not.toContain('已释放')
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeUndefined()
    await wrapper.find('[data-delete-confirm]').trigger('click')
    expect(wrapper.emitted('confirm')).toHaveLength(1)
    wrapper.unmount()
  })

  it('REFERENCED 清单以弹窗信息展示（conflictMessage 不是错误 toast）；加载中禁用', () => {
    const wrapper = mountDialog({
      links: [ARCHIVED_LINK],
      conflictMessage: '还有 2 处引用，先解除关联再删除',
    })
    expect(wrapper.find('[data-delete-conflict-message]').text()).toBe(
      '还有 2 处引用，先解除关联再删除',
    )
    expect(wrapper.find('[data-delete-error]').exists()).toBe(false)
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeDefined()
    wrapper.unmount()

    const loading = mountDialog({ loading: true })
    expect(loading.find('[data-delete-loading]').exists()).toBe(true)
    expect(loading.find('[data-delete-confirm]').attributes('disabled')).toBeDefined()
    loading.unmount()
  })

  it('取消/保存中状态', async () => {
    const wrapper = mountDialog({ saving: true })
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeDefined()
    await wrapper.find('[data-delete-cancel]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })
})
