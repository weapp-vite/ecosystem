import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
// eslint-disable-next-line e18e/ban-dependencies -- 使用跨平台执行器准备独立依赖，禁止借用 dirty workspace 链接。
import { execa } from 'execa'
import { verificationGitArgs } from '../git.ts'
import { hasCandidateDependencies } from './dependencies.ts'

export interface SnapshotOptions {
  root: string
  head: string
  env: Record<string, string | undefined>
  signal?: AbortSignal
  install?: (directory: string) => Promise<void>
  dependenciesReady?: (directory: string) => Promise<boolean>
}

interface SnapshotCleanupOptions {
  root: string
  owned: string
  directory: string
  attached: boolean
  env: Record<string, string | undefined>
}

function isRegisteredWorktree(inventory: string, directory: string) {
  return inventory.split('\0').some(field => field.startsWith('worktree ') && path.resolve(field.slice(9)) === directory)
}

/**
 * 回收本任务快照。Windows 上 git 可能先注销 worktree，再因目录树过大而删除失败；
 * 此时只要注册记录已消失，就继续用 Node 删除任务目录，不把可恢复的清理错误升级为推送失败。
 */
export async function cleanupPushSnapshot(options: SnapshotCleanupOptions): Promise<void> {
  const { root, owned, directory, attached, env } = options
  const git = (args: string[]) => execa('git', verificationGitArgs(args), { cwd: root, env })
  const inventory = await git(['worktree', 'list', '--porcelain', '-z'])
  const registered = isRegisteredWorktree(inventory.stdout, directory)
  let removeError: unknown
  if (attached || registered) {
    try {
      await git(['worktree', 'remove', '--force', directory])
    }
    catch (error) {
      removeError = error
    }
  }
  try {
    // Windows 上核心仓语料含超长路径，普通绝对路径会被 MAX_PATH 截断；用扩展长度前缀删除。
    const target = process.platform === 'win32' ? `\\\\?\\${owned.replaceAll('/', '\\')}` : owned
    // Windows 上刚退出的校验子进程可能短暂持有文件句柄，交给 fs.rm 做有限退避重试。
    await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    if (removeError) {
      const after = await git(['worktree', 'list', '--porcelain', '-z'])
      if (isRegisteredWorktree(after.stdout, directory)) {
        throw removeError
      }
    }
  }
  catch (error) {
    if (removeError) {
      throw new AggregateError([removeError, error], `候选快照清理失败: ${String(removeError)}; ${String(error)}`)
    }
    throw error
  }
}

/** 仅 clean 且身份相符时借用当前工作树；否则创建、安装并回收本任务快照。 */
export async function withPushSnapshot<T>(options: SnapshotOptions, work: (directory: string) => Promise<T>): Promise<T> {
  const { root, head, env, signal } = options
  const git = (args: string[], cwd = root, cancelSignal = signal) => execa('git', verificationGitArgs(args), { cwd, env, cancelSignal })
  const [current, status] = await Promise.all([
    git(['rev-parse', 'HEAD']),
    git(['status', '--porcelain', '--untracked-files=normal']),
  ])
  if (current.stdout.trim() === head && !status.stdout && await (options.dependenciesReady ?? hasCandidateDependencies)(root)) {
    return work(root)
  }
  const parent = path.join(root, '.tmp/pp')
  await mkdir(parent, { recursive: true })
  const owned = await realpath(await mkdtemp(path.join(parent, 'candidate-')))
  const directory = path.join(owned, 'workspace')
  let attached = false
  const failures: unknown[] = []
  let result!: T
  try {
    await git(['worktree', 'add', '--detach', directory, head])
    attached = true
    // 生态仓通过 submodule 消费核心仓；候选快照必须检出子模块，否则依赖安装与契约测试读不到核心包。
    if (existsSync(path.join(directory, '.gitmodules'))) {
      // 本地开发机可能把 submodule URL 覆盖为本地路径；仅在此次隔离快照检出中允许 file 传输。
      await git(['-c', 'protocol.file.allow=always', '-c', 'core.longpaths=true', 'submodule', 'update', '--init'], directory)
    }
    if (options.install) {
      await options.install(directory)
    }
    else {
      await execa('pnpm', ['install', '--frozen-lockfile'], { cwd: directory, env: { ...env, INIT_CWD: directory, PNPM_SCRIPT_SRC_DIR: undefined }, stdio: 'inherit', cancelSignal: signal })
    }
    const dirty = (await git(['status', '--porcelain', '--untracked-files=normal'], directory)).stdout
    if (dirty) {
      throw new Error(`冻结依赖安装修改了候选快照，不能作为待推提交验证:\n${dirty.slice(0, 2000)}`)
    }
    result = await work(directory)
  }
  catch (error) {
    failures.push(error)
  }
  try {
    // 取消后仍完成本任务 checkout 的定向清理，不传播已取消的 signal。
    await cleanupPushSnapshot({ root, owned, directory, attached, env })
  }
  catch (error) {
    failures.push(error)
  }
  if (failures.length > 1) {
    for (const failure of failures) {
      process.stderr.write(`${failure instanceof Error ? failure.message : String(failure)}\n`)
    }
    throw new AggregateError(failures, '候选验证失败，且本任务隔离快照清理未完成')
  }
  if (failures.length) {
    throw failures[0]
  }
  return result
}
