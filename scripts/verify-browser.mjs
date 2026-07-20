import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const port = 9337
const baseUrl = process.env.ARENA_URL ?? 'http://127.0.0.1:5173/'
const outputDir = new URL('../verification/', import.meta.url)
const profile = await mkdtemp(join(tmpdir(), 'seoul-arena-verify-'))

await mkdir(outputDir, { recursive: true })

const chrome = spawn(chromePath, [
  '--headless=new',
  '--no-sandbox',
  '--enable-unsafe-swiftshader',
  '--use-angle=swiftshader',
  '--hide-scrollbars',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  '--window-size=1440,1000',
  baseUrl,
], { stdio: ['ignore', 'ignore', 'pipe'] })

let browserErrors = ''
chrome.stderr.on('data', (chunk) => {
  const line = chunk.toString()
  if (/CONSOLE|Uncaught|TypeError|WebGL context lost/i.test(line)) browserErrors += line
})

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

async function connectTarget() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      const page = targets.find((target) => target.type === 'page' && target.url.startsWith(baseUrl))
      if (page) return page.webSocketDebuggerUrl
    } catch {
      // Chrome is still starting.
    }
    await delay(200)
  }
  throw new Error('Chrome DevTools target did not become available')
}

const socket = new WebSocket(await connectTarget())
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true })
  socket.addEventListener('error', reject, { once: true })
})

let commandId = 0
const pending = new Map()
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  if (!message.id || !pending.has(message.id)) return
  const { resolve, reject } = pending.get(message.id)
  pending.delete(message.id)
  if (message.error) reject(new Error(message.error.message))
  else resolve(message.result)
})

function command(method, params = {}) {
  commandId += 1
  return new Promise((resolve, reject) => {
    pending.set(commandId, { resolve, reject })
    socket.send(JSON.stringify({ id: commandId, method, params }))
  })
}

async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}

async function waitFor(expression, timeout = 12000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return
    await delay(150)
  }
  throw new Error(`Timed out waiting for: ${expression}`)
}

async function screenshot(name) {
  const result = await command('Page.captureScreenshot', { format: 'png', fromSurface: true })
  await writeFile(new URL(`${name}.png`, outputDir), Buffer.from(result.data, 'base64'))
}

async function clickTest(label, screenshotName, waitMilliseconds = 1800) {
  const clicked = await evaluate(`(() => {
    const button = [...document.querySelectorAll('button[aria-label]')].find((item) => item.getAttribute('aria-label') === '${label} 물리 테스트 실행')
    if (!button) return false
    button.click()
    return true
  })()`)
  if (!clicked) throw new Error(`${label} button was not found`)
  await delay(waitMilliseconds)
  const state = await evaluate(`(() => ({
    activeButton: document.querySelector('.test-grid button.active')?.getAttribute('aria-label'),
    currentTest: document.querySelector('.active-content strong')?.textContent,
    latestEvent: document.querySelector('.event-log p')?.textContent
  }))()`)
  if (state.activeButton !== `${label} 물리 테스트 실행`) throw new Error(`${label} did not become active`)
  await screenshot(screenshotName)
  return state
}

const report = { url: baseUrl, checks: {}, testStates: {} }

try {
  await command('Page.enable')
  await command('Runtime.enable')
  await waitFor(`document.querySelector('canvas') && document.querySelectorAll('.test-grid button').length === 6`)
  await delay(4500)

  report.checks.webgl = await evaluate(`(() => {
    const canvas = document.querySelector('canvas')
    return Boolean(canvas && (canvas.getContext('webgl2') || canvas.getContext('webgl')))
  })()`)
  report.checks.canvasSize = await evaluate(`(() => {
    const canvas = document.querySelector('canvas')
    return { width: canvas.width, height: canvas.height, clientWidth: canvas.clientWidth, clientHeight: canvas.clientHeight }
  })()`)
  await screenshot('01-overview')

  const rangesBefore = await evaluate(`[...document.querySelectorAll('.control-row output')].map((output) => output.textContent.trim())`)
  const rangeTargets = [-15, 11, 225, 3.2]
  const rangeGeometry = await evaluate(`[...document.querySelectorAll('.control-row input')].map((input) => {
    const rect = input.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, min: Number(input.min), max: Number(input.max) }
  })`)
  for (let index = 0; index < rangeTargets.length; index += 1) {
    const geometry = rangeGeometry[index]
    const fraction = (rangeTargets[index] - geometry.min) / (geometry.max - geometry.min)
    const x = geometry.x + 6 + fraction * (geometry.width - 12)
    const y = geometry.y + geometry.height / 2
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    await delay(120)
  }
  report.checks.rangeOutputs = await evaluate(`[...document.querySelectorAll('.control-row output')].map((output) => output.textContent.trim())`)
  if (report.checks.rangeOutputs.join('|') === rangesBefore.join('|')) throw new Error('Range controls did not update React state')

  const cameraClicked = await evaluate(`(() => {
    const button = [...document.querySelectorAll('.camera-bar button')].find((item) => item.textContent === '한강 근접')
    button?.click()
    return Boolean(button)
  })()`)
  if (!cameraClicked) throw new Error('River camera preset was not found')
  await delay(2600)
  const rect = await evaluate(`(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`)
  const startX = rect.x + rect.width * .54
  const startY = rect.y + rect.height * .48
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: startY, button: 'left', clickCount: 1 })
  for (let step = 1; step <= 5; step += 1) {
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX + step * 24, y: startY - step * 8, button: 'left', buttons: 1 })
  }
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: startX + 120, y: startY - 40, button: 'left', clickCount: 1 })
  await command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: startX, y: startY, deltaX: 0, deltaY: -360 })
  await delay(500)
  await screenshot('02-camera-interaction')
  report.checks.cameraInteraction = 'preset + rotate drag + wheel dispatched'

  report.testStates.water = await clickTest('물', '03-water')
  report.testStates.wind = await clickTest('바람', '04-wind')
  report.testStates.collision = await clickTest('충돌', '05-collision', 2400)
  report.testStates.drop = await clickTest('낙하', '06-drop', 1200)
  report.testStates.earthquake = await clickTest('지진', '07-earthquake', 3300)
  report.testStates.recovery = await clickTest('복구', '08-recovery', 1800)

  report.checks.consoleErrors = browserErrors.trim()
  if (!report.checks.webgl) throw new Error('WebGL context is unavailable')
  if (browserErrors.trim()) throw new Error(`Browser errors detected: ${browserErrors.trim()}`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
} finally {
  socket.close()
  chrome.kill('SIGTERM')
}
