import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import AddUrlDialog from '../../src/renderer/components/AddUrlDialog.vue'

function mountDialog(overrides: { saving?: boolean; error?: string | null } = {}) {
  return mount(AddUrlDialog, {
    props: { saving: overrides.saving ?? false, error: overrides.error ?? null },
  })
}

describe('AddUrlDialog：名称必填、URL 仅 http/https', () => {
  it('合法 http/https 提交 payload', async () => {
    const wrapper = mountDialog()
    await wrapper.find('[data-add-url-name]').setValue(' 复习资料 ')
    await wrapper.find('[data-add-url-url]').setValue('https://example.com/a')
    await wrapper.find('[data-add-url-submit]').trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      name: '复习资料',
      url: 'https://example.com/a',
    })
    wrapper.unmount()
  })

  it('ftp:// 与非法网址就地给原因且禁用提交', async () => {
    const wrapper = mountDialog()
    await wrapper.find('[data-add-url-name]').setValue('FTP')
    await wrapper.find('[data-add-url-url]').setValue('ftp://example.com/file')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-add-url-url-error]').text()).toBe('仅支持 http:// 或 https:// 网址')
    expect(wrapper.find('[data-add-url-submit]').attributes('disabled')).toBeDefined()

    await wrapper.find('[data-add-url-url]').setValue('not a url')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-add-url-url-error]').text()).toBe('网址格式不合法')
    wrapper.unmount()
  })

  it('名称为空不能提交；保存中禁用；外部错误就地显示', async () => {
    const wrapper = mountDialog({ saving: true, error: '名称不能为空' })
    expect(wrapper.find('[data-add-url-submit]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-add-url-error]').text()).toBe('名称不能为空')
    wrapper.unmount()
  })

  it('取消发 close', async () => {
    const wrapper = mountDialog()
    await wrapper.find('[data-add-url-cancel]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })
})
