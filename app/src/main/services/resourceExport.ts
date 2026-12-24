import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { AppErrorException, throwAppError } from '../../shared/validation'
import type { ResourceIndexSource } from '../db/repositories/resourceSearchRepository'
import { assetsDir } from '../storage/paths'

function suggestedName(source: ResourceIndexSource): string {
  const ext = source.kind === 'markdown' ? '.md' : source.kind === 'url' ? '.txt' : ''
  let name = source.name.replace(/[<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '') || '资源'
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = '_' + name
  return name.toLowerCase().endsWith(ext) ? name : name.slice(0, 240) + ext
}

/** 从库内副本或已保存正文导出。先写目标目录的临时文件，失败时保留已有目标。 */
export async function exportResource(
  source: ResourceIndexSource,
  userDataPath: string,
  pickDestination: (name: string) => Promise<string | null>,
): Promise<boolean> {
  let temporary: string | undefined
  try {
    let file: string | undefined
    let text = ''
    if (source.kind === 'file') {
      const key = source.assetStorageKey
      if (!key || !/^[a-f0-9]{64}(\.[a-z0-9]{1,10})?$/i.test(key)) {
        throwAppError('IO_FAILED', '库内副本不可用，请重新导入', false)
      }
      file = join(assetsDir(userDataPath), key)
      if (!(await lstat(file).catch(() => null))?.isFile()) {
        throwAppError('IO_FAILED', '找不到库内副本，请重新导入', false)
      }
    } else if (source.kind === 'markdown') {
      if (source.docBodyMd === null) throwAppError('IO_FAILED', '找不到文档正文', false)
      text = source.docBodyMd
    } else {
      if (!source.canonicalUrl) throwAppError('INVALID_INPUT', '网址为空，无法导出', false)
      text = source.canonicalUrl
    }

    const target = await pickDestination(suggestedName(source))
    if (!target) return false
    const directory = await realpath(dirname(target))
    const within = relative(await realpath(userDataPath), directory)
    if (!isAbsolute(within) && within !== '..' && !within.startsWith('..' + sep)) {
      throwAppError('INVALID_INPUT', '请选择应用数据目录以外的位置', false)
    }
    temporary = join(directory, '.schedule-' + randomUUID() + '.tmp')
    if (file) await copyFile(file, temporary, constants.COPYFILE_EXCL)
    else await writeFile(temporary, text, { encoding: 'utf8', flag: 'wx' })
    await rename(temporary, target)
    temporary = undefined
    return true
  } catch (error) {
    if (error instanceof AppErrorException) throw error
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') temporary = undefined
    return throwAppError('IO_FAILED', '导出失败，请检查磁盘空间、文件占用或更换保存位置', true)
  } finally {
    if (temporary) await unlink(temporary).catch(() => {})
  }
}
