import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import ResourceLinkPicker from '../../src/renderer/components/ResourceLinkPicker.vue'
import type { ResourceDto } from '../../src/shared/api'
import type { ResourceTarget } from '../../src/renderer/stores/resources'
import { makeResource } from './testDoubles'

const RESOURCE: ResourceDto = makeResource({ id: 'r1', name: '讲义.pdf' })

const TARGETS: ResourceTarget[] = [
  { id: 'task-1', name: '复习', kind: 'task', parentTitle: null },
  { id: 'child-1', name: '子任务甲', kind: 'child', parentTitle: '数学本' },
  { id: 'book-1', name: '英语本', kind: 'book', parentTitle: null },
]

function mountPicker(overrides: Partial<{
  mode: 'link' | 'unlink'
  loading: boolean
  saving: boolean
  error: string | null
  targets: ResourceTarget[]
  resource: ResourceDto
}> = {}) {
  return mount(ResourceLinkPicker, {
    props: {
      mode: overrides.mode ?? 'link',
      resource: overrides.resource ?? RESOURCE,
      targets: overrides.targets ?? TARGETS,
      loading: overrides.loading ?? false,
      saving: overrides.saving ?? false,
      error: overrides.error ?? null,
    },
  })
}

describe('ResourceLinkPicker：关联/解除目标选择', () => {
  it('按类型分组显示任务/子任务/便签本；子任务带本名', async () => {
    const wrapper = mountPicker()
    const groups = wrapper.findAll('[data-link-group]')
    expect(groups.length).toBe(3)
    const child = wrapper.find('[data-link-target][data-target-kind="child"]')
    expect(child.text()).toContain('子任务甲')
    expect(child.text()).toContain('来自「数学本」')
    await wrapper.find('[data-link-target][data-target-id="task-1"]').trigger('click')
    await wrapper.find('[data-link-picker-confirm]').trigger('click')
    expect(wrapper.emitted('confirm')?.[0]?.[0]).toEqual(TARGETS[0])
    wrapper.unmount()
  })

  it('解除模式显示契约缺口说明与总数', () => {
    const wrapper = mountPicker({
      mode: 'unlink',
      resource: { ...RESOURCE, linkedItemCount: 3 },
    })
    expect(wrapper.find('[data-link-picker-title]').text()).toBe('解除关联')
    expect(wrapper.find('[data-unlink-gap-note]').text()).toContain('当前共有 3 条关联')
    expect(wrapper.find('[data-unlink-gap-note]').text()).toContain('契约暂不支持查询关联清单')
    wrapper.unmount()
  })

  it('搜索名称/本名；未选中不能确认', async () => {
    const wrapper = mountPicker()
    expect(wrapper.find('[data-link-picker-confirm]').attributes('disabled')).toBeDefined()
    await wrapper.find('[data-link-target-search]').setValue('数学')
    expect(wrapper.findAll('[data-link-target]')).toHaveLength(1)
    expect(wrapper.find('[data-link-target]').text()).toContain('子任务甲')
    wrapper.unmount()
  })

  it('加载中/空态/错误/保存中禁用', () => {
    const loading = mountPicker({ loading: true })
    expect(loading.find('[data-link-targets-loading]').exists()).toBe(true)
    loading.unmount()

    const empty = mountPicker({ targets: [] })
    expect(empty.find('[data-link-targets-empty]').exists()).toBe(true)
    empty.unmount()

    const error = mountPicker({ error: '数据库忙，请重试', saving: true })
    expect(error.find('[data-link-picker-error]').text()).toBe('数据库忙，请重试')
    expect(error.find('[data-link-picker-confirm]').attributes('disabled')).toBeDefined()
    error.unmount()
  })
})
