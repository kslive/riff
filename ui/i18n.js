// Only Riff-owned copy goes through tr. User text and provider output stay verbatim.
// The native shell supplies the OS language before the first frame. A manual
// choice belongs to this device, independently of the paired Mac and dictation.
const languageChoice = (value) => (value === 'ru' || value === 'en' ? value : 'auto')
const systemLanguage = () =>
  /^ru(?:[-_]|$)/i.test(document.querySelector('meta[name="riff-system"]')?.content || navigator.language) ? 'ru' : 'en'
let languageSetting = languageChoice(fromStore('language', document.querySelector('meta[name="riff-language"]')?.content))
let appLanguage = languageSetting === 'auto' ? systemLanguage() : languageSetting
document.documentElement.lang = appLanguage
const appLocale = () => appLanguage === 'ru' ? 'ru-RU' : 'en-US'
function tr(key, ...slots) {
  const pattern = appLanguage === 'en' && Object.hasOwn(englishStrings,key) ? englishStrings[key] : key
  return slots.length ? pattern.replace(/\{(\d+)\}/g, (_, i) => slots[i]) : pattern
}
// Servers of different versions can be paired to the same client. Their wire
// protocol carries some notices as text. Use exact matches only in known
// application fields, never on a transcript, command or piece of user content.
function hostLabel(value) {
  const dictionary = hostStrings[appLanguage]
  return typeof value === 'string' && Object.hasOwn(dictionary, value) ? dictionary[value] : value
}
function hostNotice(value) {
  if (appLanguage === 'en' && typeof value === 'string') {
    const continuing = /^Продолжает (.+)$/u.exec(value)
    if (continuing) return tr('Продолжает {0}', continuing[1])
    const [prefix, ...body] = value.split('\n')
    if (body.length) return [hostLabel(prefix), ...body].join('\n')
  }
  return hostLabel(value)
}
function toolLabel(value) {
  const failed = /^Ошибка · (.+)$/u.exec(value)
  if (failed) return tr('Ошибка · {0}', hostLabel(failed[1]))
  return hostLabel(value)
}
function syncNativeLanguage() {
  if (desktop()) window.webkit?.messageHandlers?.chrome?.postMessage('language:' + languageSetting)
  if (android()) window.CoveAndroid.language?.(nativeTicket, languageSetting)
}
function changeLanguage(choice) {
  languageSetting = languageChoice(choice)
  remember('language', languageSetting)
  syncNativeLanguage()
  const next = languageSetting === 'auto' ? systemLanguage() : languageSetting
  if (next !== appLanguage) {
    const before = edition === 'native' ? null : exampleChats()
    appLanguage = next
    document.documentElement.lang = next
    // Markdown buttons are cached along with the formatted provider text.
    markupCache.clear()
    markupSize = 0
    if (before) updateSampleCopy(before)
    for (const chat of chats()) {
      if (!(chat.local || (chat.sample && !chat.messages.length))) continue
      const title = chat.fromChat
        ? (chat.branchType === 'side' ? tr("Вопрос · ") : tr("Ветка · ")) + chat.branchTitle
        : tr("Новый чат")
      chat.baseTitle = title
      chat.title = org(hostOf(chat)).aliases?.[localKey(chat)] || title
    }
  }
  draw()
}
window.riffSystemLanguage = (language) => {
  const hint = document.querySelector('meta[name="riff-system"]')
  if (!hint || !['en', 'ru'].includes(language) || hint.content === language) return
  hint.content = language
  if (languageSetting === 'auto') changeLanguage('auto')
}
window.addEventListener('languagechange', () => {
  if (languageSetting === 'auto') changeLanguage('auto')
})
function languageRow() {
  const title = tr('Язык')
  const options = [['auto', tr('Как в системе')], ['ru', 'Русский'], ['en', 'English']]
  return `<label class="pref-static interface-language">${icon('globe', 18)}<span class="grow">${title}</span>
    <select id="app-language" aria-label="${title}">${options.map(([value, name]) =>
      `<option value="${value}"${value===languageSetting?' selected':''}>${name}</option>`
    ).join('')}</select>${icon('chevrons-up-down',14)}</label>`
}
