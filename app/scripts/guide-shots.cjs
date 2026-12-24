// npm run build 后执行 electron scripts/guide-shots.cjs。只使用临时用户目录和演示数据。
/* eslint-disable @typescript-eslint/no-require-imports -- Electron 在 ready 前同步载入 CommonJS 主进程。 */
/* global $, b, cal -- 以下回调在渲染窗口中执行，使用该窗口初始化的测试数据。 */
const { app, dialog } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const root = fs.mkdtempSync(path.join(app.getPath('temp'), 'schedule-guide-'))
app.setPath('userData', root)
const output = path.resolve(__dirname, '../src/renderer/guide/shots')
fs.mkdirSync(output, { recursive: true })
const fixture = path.join(root, '展示提纲.txt')
fs.writeFileSync(fixture, '展示材料\n交互流程\n答辩提纲')
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.once('browser-window-created', (_, win) => {
  win.show = () => {}
  win.setContentSize(1240, 790)
  const c = win.webContents
  c.setBackgroundThrottling(false)
  c.once('did-finish-load', async () => {
    const run = fn => c.executeJavaScript('(' + fn.toString() + ')()')
    const click = async selector => {
      await c.executeJavaScript('$(' + JSON.stringify(selector) + ').click()')
      await wait(145)
    }
    // 实际控件位置决定截图范围和黄色标注。文字留在手册中，图片可按原尺寸放大。
    const shot = async (id, subject, focus, width = 780, height = 440) => {
      await wait(115)
      const rect = await c.executeJavaScript('(' + ((selector, focus, w, h) => {
        const node = $(selector)
        if (!node?.offsetWidth) throw Error('找不到截图目标 ' + selector)
        const a = node.getBoundingClientRect()
        const width = Math.min(innerWidth, Math.max(w, Math.ceil(a.width + 38)))
        const height = Math.min(innerHeight, Math.max(h, Math.ceil(a.height + 38)))
        if (focus) {
          const el = $(focus)
          if (!el?.offsetWidth) throw Error('找不到高亮目标 ' + focus)
          const r = el.getBoundingClientRect()
          const mark = document.createElement('div')
          mark.id = 'shot-mark'
          Object.assign(mark.style, {position:'fixed',zIndex:'2147483646',pointerEvents:'none',
            left:r.left-4+'px',top:r.top-4+'px',width:r.width+8+'px',height:r.height+8+'px',
            border:'3px solid #ffdc14',boxShadow:'0 0 0 1px #543e0066,0 0 0 2500px #10202520',borderRadius:'4px'})
          document.body.append(mark)
        }
        const fit = (n, limit) => Math.round(Math.max(0,Math.min(n,limit)))
        return {x:fit(a.x+(a.width-width)/2,innerWidth-width), y:fit(a.y+(a.height-height)/2,innerHeight-height), width,height}
      }).toString() + ')(...' + JSON.stringify([subject,focus,width,height]) + ')')
      await c.capturePage()
      await wait(85)
      const image = await c.capturePage(rect)
      fs.writeFileSync(path.join(output, id+'.jpg'),image.resize({width:rect.width}).toJPEG(92))
      await run(() => $('#shot-mark')?.remove())
      console.log(id)
    }
    try {
      await wait(630)
      await c.insertCSS('*{transition:none!important; animation:none!important}')
      await run(async () => {
        const skip = document.querySelector('[data-tour-skip]')
        if (skip) skip.click()
        const stores=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
        window.$ = s => document.querySelector(s)
        window.b = stores.get('board')
        window.cal = stores.get('calendar')
        await window.api.resource.pickAndImport()
        await window.api.resource.addUrl({name:'课程资料网站',url:'https://example.org/course'})
        await b.createPlainNote('**资料清单**\n- 交互流程图\n- 展示样张\n- 迭代记录',{x:.31,y:.17})
        await b.createTask({title:'准备设计课展示',dueDay:b.currentDay,priority:2,estimateMin:45,bodyMd:'检查原型，整理反馈意见。'},{x:.63,y:.17})
        await b.createPlainNote('带上学生证和演示文稿')
        await b.createBook({title:'课程项目',children:['规划结构','核对文稿']})
        b.closeTray()
        for (const [title,s,e] of [['提交项目海报'],['设计研讨','09:00','10:30'],['图书馆自习','14:30','16:00'],['整理提纲','20:00','21:00']]) {
          const d=b.currentDay
          await cal.saveEvent({title,eventDay:d,allDay:!s,...s&&{startLocal:d+'T'+s,endLocal:d+'T'+e}})
        }
        await cal.loadBoardDay(b.currentDay)
      })
      await shot('board','.app-shell','[data-board-schedule]')
      await shot('move','.board__card-slot','.board__card-slot [data-resize-handle]',740,400)
      await run(() => {
        const note = $('.board__card-slot')
        const a = note.getBoundingClientRect()
        const b = $('[data-tray-drop-target]').getBoundingClientRect()
        note.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true,clientX:a.x+a.width/2, clientY:a.y+a.height/2}))
        window.dispatchEvent(new PointerEvent('pointermove',{clientX:b.x+b.width/2,clientY:b.y+b.height/2}))
      })
      await shot('return','[data-tray-drop-target]',null,640,315)
      await run(()=>window.dispatchEvent(new PointerEvent('pointercancel')))
      await shot('dock','[data-board-dock]','[data-board-dock] button',620,300)
      for (const [id,mode] of [['menu'],['status','状态'],['log','记录投入'],['review','复盘'],['priority','优先级'],['deadline','期限'],['plan','安排到日历'],['edit','修改内容'],['attach','关联资源']]) {
        await click('[data-task-expand]')
        if (mode) await click('[data-task-option="'+mode+'"]')
        if (id==='attach') {
          await click('[data-detail-resources] [data-kind=file]')
          await click('[data-detail-resources] .link')
          await click('[data-linked-only]')
        }
        await shot(id, !mode?'.task-menu':id==='edit'?'[data-note-edit]':'.task-detail',
          id==='attach'?'.task-detail [data-resource-export]':id==='menu'?'[data-task-option="修改内容"]':null,620,380)
        if(!mode) await click('[data-task-option="优先级"]')
        if(id==='edit') await run(()=>$('.board__canvas [data-note-edit], [data-note-edit]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
        else await click('[data-detail-close]')
      }
      await click('[data-status-circle]')
      await click('[data-action=complete]')
      await shot('complete','.task-detail',null,620,380)
      await click('[data-detail-close]')
      await click('[data-tray-drop-target]')
      await shot('tray','.note-tray','[data-tray-view]',700)
      await click('[data-book-cover]')
      await shot('book','.note-tray','[data-book-front]',720)
      await click('.note-tray__close')
      await click('[data-board-dock] button')
      for(const [type,focus] of [['plain','[data-place-today]'],['task','[data-more-toggle]'],['repeat','[data-repeat-frequency=weekly]'],['book'],['document'],['event','[data-point-toggle]'],['eventSeries']]) {
        await click('[data-note-type='+type+']')
        if(type==='event') await run(()=>{if($('[data-event-allday]').checked)$('[data-event-allday]').click()})
        await shot('new-'+type,'.create-dialog__panel',focus)
      }
      await click('.create-dialog__overlay')
      await click('[data-background-edit]')
      await click('[data-bg-tab=decor]')
      await shot('decor','[data-bg-panel]','[data-bg-tab=decor]',690)
      await click('[data-bg-tab=zone]')
      await shot('zones','[data-bg-panel]','[data-bg-tab=zone]',690)
      await click('[data-bg-cancel]')
      await click('[data-timer-entry]')
      await run(()=>$('[data-timer-caption]').dispatchEvent(new MouseEvent('mouseenter')))
      await wait(330)
      await shot('timer','[data-timer-caption]','[data-timer-primary]',780,315)
      await click('[data-timer-settings-toggle]')
      await shot('duration','[data-timer-settings]','[data-timer-settings-save]',680,430)
      await click('[data-timer-settings-close]')
      await click('[data-timer-entry]')
      await click('[data-ai-entry]')
      await run(()=>{
        const ai=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('ai')
        ai.brief = null
        ai.briefError = null
        const field = $('[data-ai-input]')
        field.value = '请帮我安排明天下午 3 点的小组讨论，时长 45 分钟。'
        field.dispatchEvent(new Event('input',{bubbles:true}))
      })
      await shot('ai','[data-ai-panel]','[data-ai-key-config-toggle]',740)
      await click('[data-ai-memory-toggle]')
      await shot('memory','[data-ai-panel]','[data-ai-memory-toggle]',740)
      await click('[data-ai-close]')
      await click('[data-settings-open]')
      await shot('settings','[data-settings-open]',null,1240,790)
      await click('[data-settings-category=general]')
      await shot('tray-setting','[data-settings-general]','[data-close-to-tray]')
      await click('[data-page-switch=resources]')
      await wait(260)
      await shot('resources','.resources__toolbar','.resources__actions',1240,400)
      await shot('export','.resource-row__actions','.resources [data-resource-export]',830,365)
      await click('[data-page-switch=calendar]')
      await wait(360)
      await shot('calendar','[data-calendar-week]','[data-week-day-header]')
      await shot('axis','[data-axis-toggle]','[data-axis-toggle]',840,360)
      await click('[data-calendar-view-toggle]')
      await shot('month','[data-calendar-page]','[data-calendar-view-toggle]')
      await click('[data-calendar-view-toggle]')
      await click('[data-allday-event]')
      await shot('event','[data-event-dialog] [role=dialog]','[data-link-existing]')
      await click('.event-dialog__overlay')
      await click('[data-course-open]')
      await shot('courses','.course-box','[data-first-monday]')
      await click('.course-box .tools button')
      await shot('periods','.course-box','.course-box .tools button')
      await click('.course-box .tools button')
      await click('.course-box .tools .push')
      await run(()=>{
        function fill(el,value){el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}))}
        fill($('[data-first-monday]'),'2026-09-14')
        fill($('.course-box [placeholder=课程名]'),'交互设计')
        fill($('.course-box [placeholder="1-8,10"]'),'1-8,10')
        fill($('.course-box [placeholder=待核对]'),'A201')
      })
      await shot('course-entry','.course-box','.course-box .grid .line:not(.headings)')
      console.log('guide shots ready')
      app.exit(0)
    } catch(error) {
      console.error(error)
      console.error(await run(()=>document.body.innerText.slice(-490)))
      app.exit(1)
    }
  })
})
require('../out/main/index.js')
