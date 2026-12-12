import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import DocumentCard from '../../src/renderer/components/DocumentCard.vue'
import { makeDocument } from './testDoubles'

const DOC = makeDocument({
  id: 'doc-1',
  title: '复习提纲',
  bodyMd: '# 第一章\n\n- 坐标变换\n- 矩阵',
  archived: false,
})

describe('DocumentCard：白纸文档卡', () => {
  it('白色纸张、标题与 Markdown 渲染；无任务属性行/完成勾/三角', () => {
    const wrapper = mount(DocumentCard, { props: { document: DOC } })
    expect(wrapper.find('[data-doc-title]').text()).toBe('复习提纲')
    expect(wrapper.find('[data-doc-body]').html()).toContain('<h1>第一章</h1>')
    expect(wrapper.find('[data-doc-body]').html()).toContain('<li>坐标变换</li>')
    expect(wrapper.find('[data-task-attrs]').exists()).toBe(false)
    expect(wrapper.find('[data-doc-done]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('✓')
    wrapper.unmount()
  })

  it('无标题显示「未命名文档」；归档后显示弱化标记', () => {
    const untitled = mount(DocumentCard, { props: { document: { ...DOC, title: '  ' } } })
    expect(untitled.find('[data-doc-title]').text()).toBe('未命名文档')
    untitled.unmount()

    const archived = mount(DocumentCard, {
      props: { document: { ...DOC, archived: true } },
    })
    expect(archived.find('[data-doc-archived-badge]').text()).toBe('已归档·可跨日引用')
    expect(archived.attributes('data-doc-archived')).toBe('true')
    archived.unmount()
  })

  it('正文溢出显示省略标识；卡内不滚动（body overflow hidden）', () => {
    const long = makeDocument({
      ...DOC,
      bodyMd: `${'# 标题\n\n'}${Array.from({ length: 30 }, (_, index) => `- 第 ${index + 1} 项内容`).join('\n')}`,
    })
    const wrapper = mount(DocumentCard, { props: { document: long } })
    expect(wrapper.find('[data-doc-overflow]').exists()).toBe(true)
    expect(wrapper.find('[data-doc-body]').classes()).toContain('doc-card__body')
    // 样式由 scoped CSS 提供 overflow:hidden；这里断言没有滚动容器属性。
    expect(wrapper.find('[data-doc-body]').attributes('style') ?? '').not.toContain('overflow-y: auto')
    wrapper.unmount()
  })

  it('空白文档与缺项有真实提示；ghost 模式只弱化', () => {
    const empty = mount(DocumentCard, { props: { document: makeDocument({ bodyMd: '' }) } })
    expect(empty.text()).toContain('空白文档')
    expect(empty.find('[data-doc-overflow]').exists()).toBe(false)
    empty.unmount()

    const missing = mount(DocumentCard, { props: { document: null } })
    expect(missing.text()).toContain('正文缺失')
    missing.unmount()

    const ghost = mount(DocumentCard, { props: { document: DOC, mode: 'ghost' } })
    expect(ghost.classes()).toContain('doc-card--ghost')
    ghost.unmount()
  })
})
