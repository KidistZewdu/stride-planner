import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const entries = [
  ['--watch', 'server/index.mjs'],
  ['node_modules/vite/bin/vite.js', ...process.argv.slice(2)],
]
const processes = entries.map((args) => spawn(process.execPath, args, { cwd: root, stdio: 'inherit' }))

function stop(code = 0) {
  process.exitCode = code
  for (const child of processes) {
    if (child.exitCode === null && !child.killed) child.kill()
  }
}

process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())
for (const child of processes) {
  child.on('error', (error) => {
    console.error(error.message)
    stop(1)
  })
  child.on('exit', (code) => stop(process.exitCode || code || 0))
}
