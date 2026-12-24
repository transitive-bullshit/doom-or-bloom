import { parseArgs } from 'node:util'
import { restoreSimulation, simulationHistory } from '../lib/personas/rollback'
import { targetPool } from './persona-target'

const {
  positionals,
  values: { env, slug, to, token }
} = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: 'string' },
    slug: { type: 'string' },
    to: { type: 'string' },
    token: { type: 'string' }
  }
})

const [mode] = positionals

if (
  !env ||
  !slug ||
  positionals.length !== 1 ||
  (mode !== 'list' && mode !== 'plan' && mode !== 'write') ||
  (mode === 'list' ? to !== undefined : !to) ||
  (mode === 'write' ? !token : token !== undefined)
)
  throw new Error(
    'Use list|plan|write --env <file> --slug <slug> [--to <assessment UUID>] [--token <plan token>]'
  )

const pool = targetPool(env, mode === 'write')

try {
  if (mode === 'list') console.table(await simulationHistory(pool, slug))
  else console.log(mode, await restoreSimulation(pool, slug, to!, token))
} finally {
  await pool.end()
}
