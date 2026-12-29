import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import process from 'node:process'

const project = 'store-test-' + randomUUID()
const env = { ...process.env }
for (const key of ['ADMIN_PASSWORD', 'ADMIN_TOKEN', 'POSTGRES_PASSWORD', 'PAYMENT_DB_PASSWORD']) {
  env[key] = randomBytes(32).toString('hex')
}
const args = ['compose', '-p', project, '--env-file', '.env.example', '-f', 'compose.yaml', '-f', 'web/test/compose.yaml']
function compose(...command) {
  return execFileSync('docker', [...args, ...command], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}

try {
  compose('up', '-d', '--build', '--wait', '--wait-timeout', '150')
  compose('exec', '-T', 'product', 'npm', 'run', 'seed')
  compose('exec', '-T', 'order', 'npm', 'run', 'seed:stock')
  const address = compose('port', 'bff', '4173').trim()
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Expected an isolated loopback endpoint')
  execFileSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', 'web/test', '--workers=1'], {
    stdio: 'inherit',
    env: { ...process.env, STORE_TEST_PROJECT: project, STORE_TEST_URL: 'http://' + address, ADMIN_PASSWORD: env.ADMIN_PASSWORD },
  })
} finally {
  compose('down')
}
