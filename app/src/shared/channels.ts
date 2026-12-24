/**
 * IPC 通道名。
 *
 * 命名规则：`域.动作`，与 `shared/api.ts` 的 `AppApi` 方法一一对应。
 * 主进程 `registerHandler`、preload 与渲染器只使用这里声明的常量，
 * 禁止手写通道名字符串；新增 AppApi 方法必须同时补 `CHANNELS`、`ALL_CHANNELS`。
 */
export const CHANNELS = {
  app: {
    today: 'app.today',
  },
  item: {
    createPlainNote: 'item.createPlainNote',
    createTask: 'item.createTask',
    listTray: 'item.listTray',
    transition: 'item.transition',
    record: 'item.record',
    detail: 'item.detail',
    listArchived: 'item.listArchived',
    restore: 'item.restore',
    delete: 'item.delete',
    updateDeadline: 'item.updateDeadline',
    updateContent: 'item.updateContent',
  },
  board: {
    get: 'board.get',
    place: 'board.place',
    move: 'board.move',
    remove: 'board.remove',
    placeDocument: 'board.placeDocument',
    removeDocument: 'board.removeDocument',
    resizeCard: 'board.resizeCard',
  },
  book: {
    create: 'book.create',
    addChild: 'book.addChild',
    listTray: 'book.listTray',
    detail: 'book.detail',
    confirmDone: 'book.confirmDone',
  },
  series: {
    create: 'series.create',
    skip: 'series.skip',
    updateTaskRule: 'series.updateTaskRule',
    createEvent: 'series.createEvent',
  },
  calendar: {
    range: 'calendar.range',
    recognizeCourses: 'calendar.recognizeCourses',
    importCourses: 'calendar.importCourses',
    saveEvent: 'calendar.saveEvent',
    deleteEvent: 'calendar.deleteEvent',
    candidates: 'calendar.candidates',
  },
  event: {
    linkCandidates: 'event.linkCandidates',
    linkNote: 'event.linkNote',
    linkedNotes: 'event.linkedNotes',
    createLinkedNote: 'event.createLinkedNote',
    unlinkNote: 'event.unlinkNote',
  },
  block: {
    save: 'block.save',
    delete: 'block.delete',
  },
  document: {
    create: 'document.create',
    save: 'document.save',
    detail: 'document.detail',
    archive: 'document.archive',
  },
  resource: {
    pickAndImport: 'resource.pickAndImport',
    importDropped: 'resource.importDropped',
    addUrl: 'resource.addUrl',
    list: 'resource.list',
    search: 'resource.search',
    listLinks: 'resource.listLinks',
    listForItem: 'resource.listForItem',
    link: 'resource.link',
    unlink: 'resource.unlink',
    delete: 'resource.delete',
    open: 'resource.open',
    export: 'resource.export',
  },
  timer: {
    get: 'timer.get',
    start: 'timer.start',
    pause: 'timer.pause',
    resume: 'timer.resume',
    stop: 'timer.stop',
    skip: 'timer.skip',
    setDurations: 'timer.setDurations',
    setToggles: 'timer.setToggles',
  },
  ai: {
    state: 'ai.state',
    send: 'ai.send',
    confirm: 'ai.confirm',
    cancelStep: 'ai.cancelStep',
    retryStep: 'ai.retryStep',
    clearSession: 'ai.clearSession',
    retryMessage: 'ai.retryMessage',
    brief: 'ai.brief',
    setApiKey: 'ai.setApiKey',
    keyStatus: 'ai.keyStatus',
    clearApiKey: 'ai.clearApiKey',
    memoryList: 'ai.memoryList',
    memoryAdd: 'ai.memoryAdd',
    memoryUpdate: 'ai.memoryUpdate',
    memoryRemove: 'ai.memoryRemove',
    memoryClear: 'ai.memoryClear',
    memoryConfirmCandidate: 'ai.memoryConfirmCandidate',
    memorySkipCandidate: 'ai.memorySkipCandidate',
  },
  zone: {
    list: 'zone.list',
    replaceDay: 'zone.replaceDay',
  },
  preset: {
    list: 'preset.list',
    save: 'preset.save',
    remove: 'preset.remove',
    applyToDay: 'preset.applyToDay',
  },
  settings: {
    get: 'settings.get',
    setDefaultPreset: 'settings.setDefaultPreset',
    setCloseToTray: 'settings.setCloseToTray',
  },
  decor: {
    list: 'decor.list',
    pickImage: 'decor.pickImage',
    saveToday: 'decor.saveToday',
  },
} as const

/**
 * 单向事件通道（主进程 → 渲染器推送计时快照）。
 * **不在 `ALL_CHANNELS`（invoke 白名单）里**；preload 用 `ipcRenderer.on` 订阅并通过
 * `api.timer.onChange(listener)` 暴露，返回退订函数。
 */
export const TIMER_CHANGED = 'timer.changed' as const

type ChannelDomain = keyof typeof CHANNELS

/** 所有合法通道名的联合类型。 */
export type Channel = { [D in ChannelDomain]: (typeof CHANNELS)[D][keyof (typeof CHANNELS)[D]] }[ChannelDomain]

/** 通道归属域：app / item / board / book / series / calendar / event / block / document / resource / timer / ai / zone / preset / settings / decor。 */
export type ChannelDomainName = ChannelDomain

/** 所有已声明通道（用于测试与运行期白名单校验），顺序与 AppApi 方法顺序一致。 */
export const ALL_CHANNELS: readonly Channel[] = [
  CHANNELS.app.today,
  CHANNELS.item.createPlainNote,
  CHANNELS.item.createTask,
  CHANNELS.item.listTray,
  CHANNELS.item.transition,
  CHANNELS.item.record,
  CHANNELS.item.detail,
  CHANNELS.item.listArchived,
  CHANNELS.item.restore,
  CHANNELS.item.delete,
  CHANNELS.item.updateDeadline,
  CHANNELS.item.updateContent,
  CHANNELS.board.get,
  CHANNELS.board.place,
  CHANNELS.board.move,
  CHANNELS.board.remove,
  CHANNELS.board.placeDocument,
  CHANNELS.board.removeDocument,
  CHANNELS.board.resizeCard,
  CHANNELS.book.create,
  CHANNELS.book.addChild,
  CHANNELS.book.listTray,
  CHANNELS.book.detail,
  CHANNELS.book.confirmDone,
  CHANNELS.series.create,
  CHANNELS.series.skip,
  CHANNELS.series.updateTaskRule,
  CHANNELS.series.createEvent,
  CHANNELS.calendar.range,
  CHANNELS.calendar.recognizeCourses,
  CHANNELS.calendar.importCourses,
  CHANNELS.calendar.saveEvent,
  CHANNELS.calendar.deleteEvent,
  CHANNELS.calendar.candidates,
  CHANNELS.event.linkCandidates,
  CHANNELS.event.linkNote,
  CHANNELS.event.linkedNotes,
  CHANNELS.event.createLinkedNote,
  CHANNELS.event.unlinkNote,
  CHANNELS.block.save,
  CHANNELS.block.delete,
  CHANNELS.document.create,
  CHANNELS.document.save,
  CHANNELS.document.detail,
  CHANNELS.document.archive,
  CHANNELS.resource.pickAndImport,
  CHANNELS.resource.importDropped,
  CHANNELS.resource.addUrl,
  CHANNELS.resource.list,
  CHANNELS.resource.search,
  CHANNELS.resource.listLinks,
  CHANNELS.resource.listForItem,
  CHANNELS.resource.link,
  CHANNELS.resource.unlink,
  CHANNELS.resource.delete,
  CHANNELS.resource.open,
  CHANNELS.resource.export,
  CHANNELS.timer.get,
  CHANNELS.timer.start,
  CHANNELS.timer.pause,
  CHANNELS.timer.resume,
  CHANNELS.timer.stop,
  CHANNELS.timer.skip,
  CHANNELS.timer.setDurations,
  CHANNELS.timer.setToggles,
  CHANNELS.ai.state,
  CHANNELS.ai.send,
  CHANNELS.ai.confirm,
  CHANNELS.ai.cancelStep,
  CHANNELS.ai.retryStep,
  CHANNELS.ai.clearSession,
  CHANNELS.ai.retryMessage,
  CHANNELS.ai.brief,
  CHANNELS.ai.setApiKey,
  CHANNELS.ai.keyStatus,
  CHANNELS.ai.clearApiKey,
  CHANNELS.ai.memoryList,
  CHANNELS.ai.memoryAdd,
  CHANNELS.ai.memoryUpdate,
  CHANNELS.ai.memoryRemove,
  CHANNELS.ai.memoryClear,
  CHANNELS.ai.memoryConfirmCandidate,
  CHANNELS.ai.memorySkipCandidate,
  CHANNELS.zone.list,
  CHANNELS.zone.replaceDay,
  CHANNELS.preset.list,
  CHANNELS.preset.save,
  CHANNELS.preset.remove,
  CHANNELS.preset.applyToDay,
  CHANNELS.settings.get,
  CHANNELS.settings.setDefaultPreset,
  CHANNELS.settings.setCloseToTray,
  CHANNELS.decor.list,
  CHANNELS.decor.pickImage,
  CHANNELS.decor.saveToday,
]

const CHANNEL_SET: ReadonlySet<string> = new Set(ALL_CHANNELS)

/** 判断任意字符串是否为已声明通道。 */
export function isChannel(value: unknown): value is Channel {
  return typeof value === 'string' && CHANNEL_SET.has(value)
}
