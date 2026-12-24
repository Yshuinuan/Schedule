import { app, nativeImage, shell } from 'electron'

import type { TrayPreference } from '../../lifecycle/tray'
import { getCurrentDatabase } from '../../db/connection'
import { createAiService } from '../../services/aiService'
import { registerCourseHandlers } from './courseHandlers'
import { createDeepSeekAdapter } from '../../services/ai/deepseekAdapter'
import { createSafeStorageSecretStore } from '../../services/ai/safeStorageSecretStore'
import { createArchiveService } from '../../services/archiveService'
import { createBoardService } from '../../services/boardService'
import { createBookService } from '../../services/bookService'
import { createCalendarService } from '../../services/calendarService'
import { createDecorService } from '../../services/decorService'
import { createDocumentService } from '../../services/documentService'
import { createEventNoteService } from '../../services/eventNoteService'
import { createItemService } from '../../services/itemService'
import { createPresetService } from '../../services/presetService'
import { createResourceService } from '../../services/resourceService'
import { createSchedulingService } from '../../services/schedulingService'
import { createSeriesService } from '../../services/seriesService'
import { createSettingsService } from '../../services/settingsService'
import { createSystemClock } from '../../services/clock'
import { createItemActivityService } from '../../services/transitionService'
import { createZoneService } from '../../services/zoneService'
import { pickResourceFiles, pickResourceDestination } from '../resourcePicker'
import { pickDecorImageFiles } from '../decorImagePicker'
import { registerAppHandlers } from './appHandlers'
import { registerAiHandlers } from './aiHandlers'
import { registerBlockHandlers } from './blockHandlers'
import { registerBoardHandlers } from './boardHandlers'
import { registerBookHandlers } from './bookHandlers'
import { registerCalendarHandlers } from './calendarHandlers'
import { registerDecorHandlers } from './decorHandlers'
import { registerDocumentHandlers } from './documentHandlers'
import { registerEventHandlers } from './eventHandlers'
import { registerItemHandlers } from './itemHandlers'
import { registerResourceHandlers } from './resourceHandlers'
import { registerSeriesHandlers } from './seriesHandlers'
import { registerTimerHandlers } from './timerHandlers'
import {
  registerPresetHandlers,
  registerSettingsHandlers,
  registerZoneHandlers,
} from './zoneHandlers'

/**
 * IPC handler 登记点（阶段 1 由 P1 接管）。
 *
 * 调用时机：宿主启动步骤（打开库 + 迁移）成功之后、窗口就绪之前。这里只组装
 * 「服务 + 通道注册」，业务规则全部在 `src/main/services/**`，错误由
 * `router.registerHandler` 统一包装成 `Result<T>`，绝不把异常抛给 renderer。
 *
 * 依赖注入：数据库句柄来自启动步骤登记的单写连接；时钟用系统实现（后续阶段
 * 可换成可注入时钟以支持测试）。
 */
export const registerAllHandlers = (tray: TrayPreference): void => {
  const { db } = getCurrentDatabase()
  const clock = createSystemClock()

  const itemService = createItemService({ db, clock })
  const boardService = createBoardService({ db, clock })
  const activityService = createItemActivityService({ db, clock })
  const bookService = createBookService({ db, clock })
  const seriesService = createSeriesService({ db, clock })
  const archiveService = createArchiveService({ db, clock })
  const calendarService = createCalendarService({ db })
  const schedulingService = createSchedulingService({ db })
  const documentService = createDocumentService({ db, clock })
  const resourceService = createResourceService({
    db,
    clock,
    userDataPath: app.getPath('userData'),
    pickFiles: pickResourceFiles,
    pickDestination: pickResourceDestination,
    // 打开交给系统：file 走库内副本（service 内解析路径），url 走系统浏览器。
    openPath: (absolutePath) => shell.openPath(absolutePath),
    openExternal: (url) => shell.openExternal(url),
  })

  registerAppHandlers(clock)
  registerItemHandlers(itemService, activityService, archiveService)
  registerBoardHandlers(boardService)
  registerBookHandlers(bookService)
  registerSeriesHandlers(seriesService)
  registerCalendarHandlers(calendarService)
  const eventNoteService = createEventNoteService({ db, clock })
  registerEventHandlers(eventNoteService)
  registerZoneHandlers(createZoneService({ db, clock }))
  registerPresetHandlers(createPresetService({ db, clock }))
  registerSettingsHandlers(createSettingsService({ db }), tray)
  registerDecorHandlers(
    createDecorService({
      db,
      clock,
      userDataPath: app.getPath('userData'),
      pickImageFiles: pickDecorImageFiles,
      readImageSize: (absolutePath) => {
        try {
          const image = nativeImage.createFromPath(absolutePath)
          if (image.isEmpty()) return null
          const size = image.getSize()
          return size.width > 0 && size.height > 0 ? size : null
        } catch {
          return null
        }
      },
    }),
  )
  registerBlockHandlers(schedulingService)
  registerDocumentHandlers(documentService)
  registerResourceHandlers(resourceService)
  registerTimerHandlers()

  // 阶段 6：AI 助手（Key 只经 safeStorage；适配器按 Key 是否存在选择真实 DeepSeek）。
  const secretStore = createSafeStorageSecretStore(app.getPath('userData'))
  registerCourseHandlers(db, secretStore)
  const aiService = createAiService({
    db,
    clock,
    services: {
      items: itemService,
      activity: activityService,
      boards: boardService,
      archives: archiveService,
      calendar: calendarService,
      blocks: schedulingService,
      documents: documentService,
      resources: resourceService,
      eventNotes: eventNoteService,
    },
    secretStore,
    getAdapter: () =>
      createDeepSeekAdapter({
        getApiKey: () => secretStore.loadApiKey(),
        model: 'deepseek-chat',
      }),
    model: 'deepseek-chat',
    requireApiKey: true,
  })
  registerAiHandlers(aiService)
}
