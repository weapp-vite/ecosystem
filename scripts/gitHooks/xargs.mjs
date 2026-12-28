import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

/** 解析 lefthook 使用的有限 xargs 参数子集，并保留命令原有参数。 */
function parseArgs(argv) {
  let maxArgs = 0
  let nullDelimited = false
  let noRunIfEmpty = false
  let index = 0
  for (; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--') {
      index += 1
      break
    }
    if (arg === '-0' || arg === '--null') {
      nullDelimited = true
      continue
    }
    if (arg === '-r' || arg === '--no-run-if-empty') {
      noRunIfEmpty = true
      continue
    }
    if (arg === '-n' || arg === '--max-args') {
      maxArgs = Number(argv[++index])
      continue
    }
    if (arg.startsWith('--max-args=')) {
      maxArgs = Number(arg.slice('--max-args='.length))
      continue
    }
    if (arg.startsWith('-n') && arg.length > 2) {
      maxArgs = Number(arg.slice(2))
      continue
    }
    break
  }
  if (!Number.isFinite(maxArgs) || maxArgs < 0) {
    throw new Error(`invalid max-args: ${argv.join(' ')}`)
  }
  return { command: argv.slice(index), maxArgs, noRunIfEmpty, nullDelimited }
}

const { command, maxArgs, noRunIfEmpty, nullDelimited } = parseArgs(process.argv.slice(2))
if (command.length === 0) {
  throw new Error('xargs helper requires a command')
}

const input = fs.readFileSync(0, 'utf8')
const delimiter = nullDelimited ? '\0' : '\n'
const items = input.split(delimiter).filter(Boolean)
if (items.length === 0 && noRunIfEmpty) {
  process.exit(0)
}

/** Windows 下 pnpm 等命令以 .CMD 包装存在，直接 spawn 会 ENOENT；解析到其 Node 或 exe 入口。 */
function resolveWindowsCommand(argv) {
  if (process.platform !== 'win32' || argv[0].includes('/') || argv[0].includes('\\') || /\.[a-z]+$/i.test(argv[0])) {
    return argv
  }
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) {
      continue
    }
    const executable = path.join(directory, `${argv[0]}.exe`)
    if (fs.existsSync(executable)) {
      return [executable, ...argv.slice(1)]
    }
    const candidate = path.join(directory, `${argv[0]}.cmd`)
    if (!fs.existsSync(candidate)) {
      continue
    }
    const targets = [...fs.readFileSync(candidate, 'utf8').matchAll(/"%~dp0\\([^"]+)"/gi)]
      .map(match => path.resolve(path.dirname(candidate), match[1]))
    const script = targets.find(file => !/\.exe$/i.test(file) && fs.existsSync(file))
    if (script) {
      return [process.execPath, script, ...argv.slice(1)]
    }
    const binary = targets.find(file => /\.exe$/i.test(file) && fs.existsSync(file))
    if (binary) {
      return [binary, ...argv.slice(1)]
    }
  }
  return argv
}

const resolvedCommand = resolveWindowsCommand(command)
const prefixLength = resolvedCommand.join(' ').length + 1
const maxCommandLength = process.platform === 'win32' ? 6000 : 60_000

/** 按参数数量与命令行长度双重上限分批，避免 Windows 命令行超长。 */
function* batches(values) {
  let batch = []
  let length = prefixLength
  for (const value of values) {
    const nextLength = length + value.length + 3
    if (batch.length > 0 && (nextLength > maxCommandLength || (maxArgs > 0 && batch.length >= maxArgs))) {
      yield batch
      batch = []
      length = prefixLength
    }
    batch.push(value)
    length += value.length + 3
  }
  if (batch.length > 0) {
    yield batch
  }
}

for (const batch of batches(items)) {
  const result = spawnSync(resolvedCommand[0], [...resolvedCommand.slice(1), ...batch], {
    stdio: 'inherit',
    env: process.env,
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== null && result.status !== 0) {
    process.exit(result.status)
  }
  if (result.signal) {
    process.kill(process.pid, result.signal)
  }
}
