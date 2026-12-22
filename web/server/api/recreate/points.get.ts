/** 积分余额与最近流水 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const [row, ledger] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: { points: true } }),
    prisma.pointsLedger.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 30 })
  ])
  return { points: row?.points ?? 0, ledger: ledger.map(l => ({ ...l, id: String(l.id) })) }
})
