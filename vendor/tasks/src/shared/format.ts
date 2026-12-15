import { tr, language } from './i18n.ts'
// Времена, числа и подписи карточек — перенос client/tasks/cards/format.ts из Better Paseo
// (MIT, © 2026 ABorakati) на русский язык. Чистые функции: их делят панель, воркер и тесты.

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const THINKING_LABELS = new Map([
  ['none', 'n'], ['minimal', 'min'], ['low', 'l'], ['medium', 'm'],
  ['high', 'h'], ['xhigh', 'xh'], ['extra high', 'xh'], ['max', 'max']
])

/** Короткая метка усилия рядом с моделью; подсказки сохраняют полное имя. */
export function formatThinkingLevel(label: string): string {
  return THINKING_LABELS.get(label.trim().toLowerCase()) ?? label
}

/** Идущий ход: «45 с», «12 мин 30 с», «1 ч 5 мин». */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / SECOND))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return minutes > 0 ? tr('{0} ч {1} мин', hours, minutes) : tr('{0} ч', hours)
  if (minutes > 0) return seconds > 0 ? tr('{0} мин {1} с', minutes, seconds) : tr('{0} мин', minutes)
  return tr('{0} с', seconds)
}

/** Целые минуты: «30 с», «4 мин», «1 ч 5 мин». */
function coarse(ms: number): string {
  const safe = Math.max(0, ms)
  if (safe < MINUTE) return tr('{0} с', Math.floor(safe / SECOND))
  const minutes = Math.floor(safe / MINUTE)
  if (minutes < 60) return tr('{0} мин', minutes)
  const rest = minutes % 60
  return rest > 0 ? tr('{0} ч {1} мин', Math.floor(minutes / 60), rest) : tr('{0} ч', Math.floor(minutes / 60))
}

/** Ожидание без слова «ждёт» (рядом уже значок часов): «4 мин». */
export function formatWaitLength(ms: number): string {
  return coarse(ms)
}

/** Подсказка: «Ждёт уже 4 мин». */
export function formatWaited(ms: number): string {
  return tr('Ждёт уже {0}', coarse(ms))
}

/** Сколько ждёт запрос: «Ждёт 4 мин». */
export function formatWait(ms: number): string {
  return tr('Ждёт {0}', coarse(ms))
}

/** Округлённая длина последнего хода: «~8 мин»; не меньше минуты. */
export function formatApprox(ms: number): string {
  const minutes = Math.max(1, Math.round(Math.max(0, ms) / MINUTE))
  const body = minutes < 60 ? tr('{0} мин', minutes) : minutes % 60 ? tr('{0} ч {1} мин', Math.floor(minutes / 60), minutes % 60) : tr('{0} ч', minutes / 60)
  return `~${body}`
}

/** Как давно: «только что», «5 мин назад», «3 ч назад», «2 дн. назад». */
export function formatRelative(ms: number): string {
  const safe = Math.max(0, ms)
  if (safe < MINUTE) return tr('только что')
  if (safe < HOUR) return tr('{0} мин назад', Math.floor(safe / MINUTE))
  if (safe < DAY) return tr('{0} ч назад', Math.floor(safe / HOUR))
  return tr('{0} дн. назад', Math.floor(safe / DAY))
}

const pad = (value: number) => String(value).padStart(2, '0')

/** Начало хода по местному времени: «14:32» сегодня, «20.10 14:32» в другой день. */
export function formatClockTime(at: number, now: number): string {
  const date = new Date(at)
  const today = new Date(now)
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const sameDay =
    date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
  if (sameDay) return time
  const year = date.getFullYear() === today.getFullYear() ? '' : `.${date.getFullYear()}`
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}${year} ${time}`
}

/** Полная отметка: «5 дек. 14:32:10», с годом, если не этот. */
export function formatFullStamp(at: Date, now: Date = new Date()): string {
  const months = [tr('янв.'), tr('февр.'), tr('мар.'), tr('апр.'), tr('мая'), tr('июн.'), tr('июл.'), tr('авг.'), tr('сент.'), tr('окт.'), tr('нояб.'), tr('дек.')]
  const year = at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`
  return `${at.getDate()} ${months[at.getMonth()]}${year} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
}

/** Короткая отметка для строки с названием: без секунд, без года в этом году. */
export function formatFooterStamp(at: Date, now: Date = new Date()): string {
  const sameDay = at.toDateString() === now.toDateString()
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  if (sameDay) return time
  const year = at.getFullYear() === now.getFullYear() ? '' : `.${at.getFullYear()}`
  return `${pad(at.getDate())}.${pad(at.getMonth() + 1)}${year} ${time}`
}

/** Миллисекунды с ISO-времени; null без него или для нечитаемого. */
export function since(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null
  const at = Date.parse(iso)
  return Number.isNaN(at) ? null : now - at
}

function trimDecimalZeros(text: string): string {
  return text.replace(/0+$/, '').replace(/\.$/, '')
}

/** Токены: «950», «182k», «1M», «1.2M», «1.25M». */
export function formatTokens(count: number): string {
  if (count >= 1e6) return `${trimDecimalZeros((count / 1e6).toFixed(2))}M`
  if (count >= 1e3) return `${Math.round(count / 1e3)}k`
  return String(Math.round(count))
}

/** Крупное число в три знака: 812k, 15.3M, 32M, 1.23B. */
export function formatTokenTotal(count: number): string {
  for (const [unit, size] of [['B', 1e9], ['M', 1e6], ['k', 1e3]] as const) {
    if (count >= size * 0.9995) {
      const scaled = count / size
      const text = scaled >= 99.95 ? String(Math.round(scaled)) : scaled >= 9.995 ? scaled.toFixed(1) : scaled.toFixed(2)
      return `${trimDecimalZeros(text)}${unit}`
    }
  }
  return String(Math.round(count))
}

export function formatCost(usd: number): string {
  return `$${usd.toFixed(2)}`
}

export type ContextTone = 'normal' | 'warning' | 'danger'

/** Цвет кольца контекста: выше 80% — предупреждение, выше 90% — опасно. */
export function contextTone(ratio: number): ContextTone {
  if (ratio > 0.9) return 'danger'
  if (ratio > 0.8) return 'warning'
  return 'normal'
}

export function contextRatio(context: { usedTokens: number; maxTokens: number } | null): number | null {
  if (!context || !(context.maxTokens > 0)) return null
  return Math.min(1, Math.max(0, context.usedTokens / context.maxTokens))
}

/** Домашняя папка как «~». */
export function tildePath(path: string, home?: string): string {
  if (!home || !path.startsWith(home)) return path
  const rest = path.slice(home.length)
  return rest === '' ? '~' : rest.startsWith('/') ? `~${rest}` : path
}

/** «1 подзадача», «2 подзадачи», «5 подзадач». */
export function plural(n: number, one: string, few: string, many: string): string {
  if (language() === 'en') return n === 1 ? one : many
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

/** Узнаваемые ошибки коротко (подробности целиком — в «Подробнее»), как formatCardError у Paseo. */
export function formatCardError(error: string, provider: string): string {
  const text = error.trim()
  const claude = provider === 'claude' ? 'Claude: ' : ''
  if (/monthly spend limit|org.s monthly usage limit|spend_limit_exceeded/i.test(text)) return tr('{0}достигнут лимит расходов', claude)
  if (/weekly limit/i.test(text)) return tr('{0}недельный лимит исчерпан', claude)
  if (/session limit|usage limit reached|usage_limit_exceeded|5-hour limit|out of extra usage|individual quota reached/i.test(text)) return tr('{0}лимит использования исчерпан', claude)
  if (/credit balance is too low|credit_balance_exhausted/i.test(text)) return tr('{0}на счёте мало средств', claude)
  if (/insufficient_quota/i.test(text)) return tr('{0}недостаточно квоты', claude)
  if (/rate_limit_exceeded|rate_limit_error|rate limit (?:reached|exceeded)|too many requests/i.test(text)) return tr('{0}слишком много запросов', claude)
  if (/context_length_exceeded|context window (?:is )?(?:full|exceeded)|prompt is too long|maximum context length/i.test(text)) return tr('{0}контекст переполнен', claude)
  if (/invalid api key|authentication_error|authentication failed|unauthorized|please authenticate|token_expired|\b(?:http|status|api error:)\s*401\b/i.test(text)) return tr('{0}нужно войти заново или проверить ключ API', claude)
  if (/permission_error|permission denied|forbidden|access denied|\b(?:http|status|api error:)\s*403\b/i.test(text)) return tr('{0}нет доступа', claude)
  if (/model_not_found|resource_not_found|model (?:is )?(?:not found|unavailable)/i.test(text)) return tr('Модель или ресурс недоступны')
  if (/request_timeout|api.?timeout|timed? ?out|connection_failed|connection (?:closed|failed|refused|reset)|network error|econnreset|econnrefused|enotfound/i.test(text)) return tr('Нет связи или истекло время ожидания')
  if (/overloaded_error|server_overloaded|(?:api error:|http|status)\s*(?:500|502|503|504|529)\b/i.test(text)) return provider === 'claude' ? tr('Claude временно недоступен') : tr('Сервис временно недоступен')
  return text
}
