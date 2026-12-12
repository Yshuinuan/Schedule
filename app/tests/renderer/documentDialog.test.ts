import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import DocumentDialog from '../../src/renderer/components/DocumentDialog.vue'
import { makeDocument } from './testDoubles'

const DOC = makeDocument({
  id: 'doc-1',
  title: '复习提纲',
  bodyMd: '# 第一章\n\n正文',
  version: 2,
  archived: false,
})

function mountDialog(overrides: Partial<{
  readonly: boolean
  readonlyReason: string
  saving: boolean
  error: string | null
  stale: boolean
  hint: string | null
  resetToken: number
  document: ReturnType<typeof makeDocument>
}> = {}) {
  const document = overrides.document ?? DOC
  return mount(DocumentDialog, {
    props: {
      document,
      revisions: [],
      readonly: overrides.readonly ?? false,
      readonlyReason: overrides.readonlyReason ?? '',
      saving: overrides.saving ?? false,
      error: overrides.error ?? null,
      stale: overrides.stale ?? false,
      hint: overrides.hint ?? null,
      resetToken: overrides.resetToken ?? 0,
    },
  })
}

describe('DocumentDialog：全文窗', () => {
  it('回填标题/正文；编辑切预览渲染 Markdown；字数与版本', async () => {
    const wrapper = mountDialog()
    expect((wrapper.find('[data-doc-dialog-title]').element as HTMLInputElement).value).toBe('复习提纲')
    expect((wrapper.find('[data-doc-dialog-body]').element as HTMLTextAreaElement).value).toContain('# 第一章')
    expect(wrapper.find('[data-doc-dialog-version]').text()).toBe('v2')
    expect(wrapper.find('[data-doc-dialog-count]').text()).toContain('字')

    await wrapper.find('[data-doc-mode="preview"]').trigger('click')
    expect(wrapper.find('[data-doc-dialog-body]').exists()).toBe(false)
    expect(wrapper.find('[data-doc-dialog-preview]').html()).toContain('<h1>第一章</h1>')
    wrapper.unmount()
  })

  it('保存发出标题/正文；关闭发出 close；存档按钮未归档时显示', async () => {
    const wrapper = mountDialog()
    await wrapper.find('[data-doc-dialog-title]').setValue('改后的标题')
    await wrapper.find('[data-doc-dialog-body]').setValue('# 改后的正文')
    await wrapper.find('[data-doc-dialog-save]').trigger('click')
    expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({
      title: '改后的标题',
      bodyMd: '# 改后的正文',
    })
    expect(wrapper.find('[data-doc-dialog-archive]').exists()).toBe(true)
    await wrapper.find('[data-doc-dialog-close]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('STALE：显示提示，输入保留，提供覆盖保存 / 放弃我的修改', async () => {
    const wrapper = mountDialog({ stale: true, error: '这篇文档已在别处更新，已刷新' })
    expect(wrapper.find('[data-doc-stale-text]').text()).toBe('这篇文档已在别处更新，已刷新')
    // 用户已输入但还没保存的内容不会被刷新掉。
    await wrapper.find('[data-doc-dialog-body]').setValue('我还没保存的内容')
    expect(await wrapper.find('[data-doc-dialog-body]').element).toBeTruthy()
    expect((wrapper.find('[data-doc-dialog-body]').element as HTMLTextAreaElement).value).toBe(
      '我还没保存的内容',
    )
    await wrapper.find('[data-doc-overwrite]').trigger('click')
    expect(wrapper.emitted('overwrite')?.[0]?.[0]).toEqual({
      title: '复习提纲',
      bodyMd: '我还没保存的内容',
    })
    await wrapper.find('[data-doc-discard]').trigger('click')
    expect(wrapper.emitted('discard')).toHaveLength(1)
    wrapper.unmount()
  })

  it('只读：显示原因、无编辑/保存入口；已归档无存入资源库按钮', () => {
    const readonly = mountDialog({
      readonly: true,
      readonlyReason: '未归档文档只能在所属白板（2026-12-11）编辑',
    })
    expect(readonly.find('[data-doc-readonly-reason]').text()).toContain('只读预览')
    expect(readonly.find('[data-doc-dialog-body]').exists()).toBe(false)
    expect(readonly.find('[data-doc-dialog-save]').exists()).toBe(false)
    expect(readonly.find('[data-doc-dialog-title]').element.tagName).toBe('H2')
    readonly.unmount()

    const archived = mountDialog({ document: { ...DOC, archived: true } })
    expect(archived.find('[data-doc-dialog-archive]').exists()).toBe(false)
    expect(archived.find('[data-doc-dialog-archived]').exists()).toBe(true)
    archived.unmount()
  })

  it('归档提示与 resetToken 重置本地输入（放弃修改后）', async () => {
    const wrapper = mountDialog({ hint: '已归档，可在其它日期引用' })
    expect(wrapper.find('[data-doc-dialog-hint]').text()).toBe('已归档，可在其它日期引用')
    await wrapper.find('[data-doc-dialog-title]').setValue('本地改动')
    await wrapper.setProps({ resetToken: 1 })
    expect((wrapper.find('[data-doc-dialog-title]').element as HTMLInputElement).value).toBe('复习提纲')
    wrapper.unmount()
  })

  it('保存中禁用保存/存档', () => {
    const wrapper = mountDialog({ saving: true })
    expect(wrapper.find('[data-doc-dialog-save]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-doc-dialog-archive]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
