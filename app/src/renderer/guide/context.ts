import type { AppPage } from '../stores/page'

const sections: Record<string, string> = {
  关联资源:'attach', 优先级:'priority', 期限:'deadline', 状态:'status', 安排到日历:'plan',
  复盘:'review', 记录投入:'log',
}
export function contextTopic(page: AppPage) {
  const visible = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector))
    .find(el => el.getClientRects().length > 0 && !el.closest('[inert]'))
  if (visible('.course-box')) return 'courses'
  if (visible('[data-event-dialog]')) return 'event'
  if (visible('[data-rule-start]')) return 'rule'
  if (visible('[data-note-edit]')) return 'edit'
  if (visible('[data-doc-dialog]')) return 'new-document'
  if (visible('.create-dialog__panel')) {
    const type = visible('[data-note-type].is-active, [data-note-type][aria-pressed=true]')?.dataset.noteType
    return type ? 'new-' + type : 'new-plain'
  }
  if (visible('[data-timer-settings]')) return 'duration'
  if (visible('[data-ai-panel]')) return 'ai'
  if (visible('[data-bg-decor-tab]')) return 'decor'
  if (visible('[data-bg-zone-tab]')) return 'zones'
  if (visible('[data-task-menu]')) return 'menu'
  const section = visible('[data-detail-panel]')?.getAttribute('aria-label')
  if (section) return sections[section] ?? 'menu'
  if (visible('[data-book-view]')) return 'book'
  if (visible('.note-tray.is-visible')) return 'tray'
  if (visible('[data-settings-general]')) return 'tray-setting'
  if (visible('[data-timer-caption][data-expanded=true]')) return 'timer'
  if (page === 'calendar' && !visible('[data-calendar-week]')) return 'month'
  return page
}
