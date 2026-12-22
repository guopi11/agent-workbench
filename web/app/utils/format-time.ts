const pad = (n: number) => String(n).padStart(2, '0')

/** yyyy-MM-dd（本地时区） */
export function formatYmd(value: number | string | Date): string {
  const d = new Date(value)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** yyyy-MM-dd HH:mm（本地时区，精确到分钟） */
export function formatMinute(value: number | string | Date): string {
  const d = new Date(value)
  return `${formatYmd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
