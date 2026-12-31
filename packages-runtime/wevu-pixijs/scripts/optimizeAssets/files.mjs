import { closeSync, openSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'

export const maxBytes = 128 * 1024 * 1024

export function check(ok, message) {
  if (!ok) {
    throw new TypeError(message)
  }
}

export function extension(path, ...allowed) {
  const ext = extname(path).toLowerCase()
  check(allowed.includes(ext), `Expected ${allowed.join(' or ')}: ${path}`)
  return ext
}

export function readBytes(path, limit = maxBytes) {
  const stat = statSync(path)
  check(stat.isFile() && stat.size > 0 && stat.size <= limit, `Invalid file or size exceeds ${limit} bytes: ${path}`)
  return readFileSync(path)
}

/** 模型中的 URI 只能读取模型目录内的本地文件，包括解析符号链接后。 */
export function localFile(root, uri) {
  const path = decodeURIComponent(uri)
  check(path && !isAbsolute(path) && !/[\\:?#]/.test(path) && !path.split('/').includes('..'), `Invalid local URI: ${uri}`)
  const file = realpathSync(resolve(root, path))
  const child = relative(root, file)
  check(!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`), `URI outside model directory: ${uri}`)
  return file
}

/** 独占创建，图集写入失败时只撤回本次新建的文件。 */
export function save(files) {
  const created = []
  let bytes = 0
  try {
    for (const [path, data] of files) {
      const fd = openSync(path, 'wx')
      created.push(path)
      try {
        writeFileSync(fd, data)
        bytes += data.byteLength
      }
      finally {
        closeSync(fd)
      }
    }
  }
  catch (error) {
    for (const path of created) {
      unlinkSync(path)
    }
    throw error
  }
  return bytes
}
