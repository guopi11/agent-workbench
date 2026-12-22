import { cancelRun } from '../../../../../agent/recreate/runner'

export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const run = await cancelRun(getRouterParam(event, 'runId') ?? '', user.id)
  return { runId: run.id, threadId: run.threadId, status: run.status, cancelRequested: true }
})
