const originPattern = /^(https?):\/\/([a-z\d.-]{1,253})(?::(\d{1,5}))?\/?$/i
const labelPattern = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/
const numericHostEnd = /^(?:\d+|0x[\da-f]*)$/
const octetPattern = /^(?:0|[1-9]\d{0,2})$/

/** 小游戏不依赖 URL 构造器；只接受域名或规范 IPv4，拒绝会被不同宿主重新解释的地址。 */
export function httpOrigin(endpoint: string, message: string) {
  const match = typeof endpoint === 'string' && originPattern.exec(endpoint)
  if (!match) {
    throw new TypeError(message)
  }
  const scheme = match[1].toLowerCase()
  const host = match[2].toLowerCase()
  const labels = host.split('.')
  const defaultPort = scheme === 'https' ? 443 : 80
  const port = match[3] ? Number(match[3]) : defaultPort
  if (
    port < 1 || port > 65535
    || (scheme === 'http' && host !== 'localhost' && host !== '127.0.0.1')
    || labels.some(label => !labelPattern.test(label))
    || (numericHostEnd.test(labels[labels.length - 1]) && (labels.length !== 4 || labels.some(label => !octetPattern.test(label) || Number(label) > 255)))
  ) {
    throw new TypeError(message)
  }
  return `${scheme}://${host}${port === defaultPort ? '' : `:${port}`}`
}
