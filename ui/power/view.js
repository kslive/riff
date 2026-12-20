// Hardware view. Only sampled counters can produce a line or an animation.
const powerView = (() => {
  const { hw, ic, route } = powerArt
  const uiLabel = (ru, en) => (appLanguage === 'en' ? en : ru)
  const n = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)
  const fmt = (v) => Math.floor(n(v) / 60) + ':' + String(n(v) % 60).padStart(2, '0')
  const decimal = (v) => Number(v).toLocaleString(appLocale(), { maximumFractionDigits: 1 })
  function coreCount(value) {
    const count = n(value)
    const plural = new Intl.PluralRules(appLocale()).select(count)
    const unit = {
      one: uiLabel('ядро', 'core'),
      few: uiLabel('ядра', 'cores'),
      many: uiLabel('ядер', 'cores'),
    }
    return count + ' ' + (unit[plural] || uiLabel('ядра', 'cores'))
  }
  const memory = (stats) => decimal(n(stats.memoryMb) / 1024) + ' ' + uiLabel('ГБ', 'GB')
  const heat = (stats) =>
    [
      uiLabel('норма', 'nominal'),
      uiLabel('умеренный', 'fair'),
      uiLabel('высокий', 'high'),
      uiLabel('критический', 'critical'),
    ][n(stats.heat)] || '—'
  const percent = (v) => (Number.isFinite(v) && v <= 100 && v >= 0 ? n(v) + '%' : '—')
  const button = (key, title, body, cls = '', attrs = '') =>
    `<button type="button" class="${cls}" data-action="${key}" title="${esc(title)}" aria-label="${esc(title)}" ${attrs}>${body}</button>`
  const chip = (label) => esc(String(label || 'Mac').slice(0, 96))
  function status(code) {
    const labels = {
      idle: uiLabel('Подключён', 'Connected'),
      source: uiLabel('Мак проекта', 'Project Mac'),
      preparing: uiLabel('Проверка файлов', 'Validating inputs'),
      checking: uiLabel('Оценка', 'Assessing'),
      measuring: uiLabel('Пробный запуск', 'Local sample'),
      assessing: uiLabel('Оценка Маков', 'Checking Macs'),
      assessed: uiLabel('Оценка готова', 'Assessment ready'),
      local: uiLabel('Только здесь', 'Local only'),
      sharing: uiLabel('Распределено', 'Sharing'),
      working: uiLabel('Помогает', 'Helping'),
      verifying: uiLabel('Сверка файлов', 'Verifying outputs'),
      done: uiLabel('Завершено', 'Complete'),
      failed: uiLabel('Ошибка', 'Failed'),
      cancelled: uiLabel('Отменено', 'Cancelled'),
      limited: uiLabel('Лимит Маков', 'Peer limit'),
      released: uiLabel('Освобождён', 'Released'),
      free: uiLabel('Свободен', 'Available'),
      unused: uiLabel('В резерве', 'On standby'),
      active: uiLabel('За Маком работают', 'In use'),
      disabled: uiLabel('Помощь выкл.', 'Sharing off'),
      occupied: uiLabel('Уже помогает', 'Already helping'),
      busy: uiLabel('Занят', 'Busy'),
      power: uiLabel('Режим питания', 'Power settings'),
      heat: uiLabel('Нагрев', 'Too warm'),
      memory: uiLabel('Мало памяти', 'Low memory'),
      capacity: uiLabel('Нет запаса', 'At capacity'),
      disk: uiLabel('Мало места', 'Low storage'),
      stale: uiLabel('Оценка устарела', 'Expired'),
      revoked: uiLabel('Доступ отозван', 'Revoked'),
      lan: uiLabel('Вне локальной сети', 'Outside LAN'),
      network: uiLabel('Нет связи', 'Disconnected'),
      unavailable: uiLabel('Нет ответа', 'Unavailable'),
      compiler: uiLabel('Нет Clang', 'No Clang'),
      incompatible: uiLabel('Несовместим', 'Incompatible'),
      integrity: uiLabel('Ошибка сверки', 'Invalid output'),
      size: uiLabel('Лимит размера', 'Too large'),
      compile: uiLabel('Ошибка сборки', 'Build failed'),
      unsupported: uiLabel('Нет поддержки', 'Unsupported'),
      object: uiLabel('Ошибка файла', 'Invalid object file'),
      unit: uiLabel('Ошибка операции', 'Operation failed'),
      timeout: uiLabel('Время истекло', 'Timed out'),
      lost: uiLabel('Связь потеряна', 'Connection lost'),
      project: uiLabel('Нет конфигурации', 'Missing project configuration'),
      revision: uiLabel('Проверь версию Git', 'Check the Git revision'),
      untrusted: uiLabel('Нет доверенной копии', 'No trusted checkout'),
      toolchain: uiLabel('Нет инструментов', 'Missing tools'),
      setupRequired: uiLabel('Установка не разрешена', 'Setup not allowed'),
      setup: uiLabel('Сбой подготовки', 'Setup failed'),
      artifact: uiLabel('Нет свежего результата', 'No fresh output'),
      destination: uiLabel('Нет свободного устройства', 'Device unavailable'),
      build: uiLabel('Сбой задания', 'Task failed'),
      partial: uiLabel('Готово частично', 'Partly complete'),
      skipped: uiLabel('Пропущено', 'Skipped'),
      uncertain: uiLabel('Итог не подтверждён', 'Outcome unknown'),
      unprofitable: uiLabel('Выгоды нет', 'No advantage'),
      noHelp: uiLabel('Нет помощника', 'No helper'),
      noMatch: uiLabel('Нет подходящих Маков', 'No matching Macs'),
      queued: uiLabel('В очереди', 'Queued'),
      receiving: uiLabel('Передача', 'Transferring'),
      unknown: uiLabel('Нет замеров', 'No readings'),
    }
    return Object.hasOwn(labels, code) ? labels[code] : uiLabel('Нет замеров', 'No readings')
  }
  function explanation(job, available) {
    if (!available)
      return uiLabel(
        'Проверь подключение Маков к одной локальной сети и обнови Riff на каждом из них.',
        'Check that your Macs share one LAN and run an up-to-date version of Riff.',
      )
    if (!job)
      return uiLabel(
        'Попроси агента отдать сборку свободному Маку или разнести прогоны по устройствам. Для заданий проекта нужна доверенная копия. Замеры начинаются по запросу.',
        'Ask the agent to offload a build or split tests across devices. Project tasks need a trusted checkout. Riff checks availability only when asked.',
      )
    if (job.kind === 'project' && !job.assessment) {
      if (job.localOnly && !job.finished) return uiLabel('Останавливаю удалённые задания.','Stopping remote tasks.')
      if (job.phase === 'cancelled') return uiLabel('Запуск отменён. Результаты не опубликованы.', 'Cancelled. No results were published.')
      if (job.phase === 'done') return uiLabel('Результаты проверены и сохранены в проекте.', 'Verified results saved in the project.')
      if (job.reason === 'partial' || job.reason === 'local') return uiLabel('Сохранены только проверенные результаты. Повторного запуска не было.', 'Only verified outputs were kept. Tasks were not repeated.')
      if (job.phase === 'failed') return status(job.reason || 'failed')
      if (job.phase === 'sharing') return uiLabel('Работают доверенные копии проекта на свободных Маках.', 'Idle Macs are running tasks in trusted project copies.')
      if (job.phase === 'verifying') return uiLabel('Проверяю результаты перед сохранением.', 'Verifying outputs before saving.')
      return uiLabel('Сверяю версии, инструменты и запас памяти.', 'Checking revisions, tools and memory headroom.')
    }
    if (job.phase === 'cancelled')
      return uiLabel(
        'Партия отменена. Незавершённые результаты удалены.',
        'Batch cancelled. Unfinished outputs were discarded.',
      )
    if (job.phase === 'failed') {
      const reasons = {
        path: uiLabel(
          'Проверь относительные пути и типы файлов. Ссылки не поддерживаются.',
          'Check relative paths and file types. Links are unsupported.',
        ),
        duplicate: uiLabel('В списке есть повторяющиеся файлы.', 'The batch contains duplicate files.'),
        manifest: uiLabel('Проверь JSON со списком путей.', 'Check the JSON list of input paths.'),
        disk: uiLabel('Освободи место на Маке проекта.', 'Free up space on the project Mac.'),
        write: uiLabel(
          'Не удалось сохранить результат в проекте.',
          'Could not save the output in the project folder.',
        ),
        integrity: uiLabel('Результат не прошёл проверку.', 'The output failed verification.'),
        object: uiLabel('Некорректный объектный файл.', 'Invalid object file.'),
        unsupported: uiLabel(
          'Этот Мак не поддерживает операцию.',
          'This Mac does not support this operation.',
        ),
        private: uiLabel(
          'В исходнике обнаружен приватный путь или закрытый ключ.',
          'A source contains a private path or key.',
        ),
        changed: uiLabel(
          'Исходные файлы изменились. Пакет результатов не сохранён.',
          'The inputs changed. No result was published.',
        ),
        preprocess: uiLabel(
          'Нужны файлы после препроцессора с параметрами -E -P.',
          'Use sources preprocessed with -E -P.',
        ),
        count: uiLabel(
          'Нужно от 2 до 4096 независимых файлов.',
          'Supply between 2 and 4096 independent files.',
        ),
        size: uiLabel('Превышен размер файла или всей партии.', 'The file or batch size limit was exceeded.'),
        compiler: uiLabel(
          'Нужен совместимый Apple Clang на Apple Silicon.',
          'A compatible Apple Clang on Apple silicon is required.',
        ),
        compile: uiLabel('Локальная компиляция завершилась с ошибкой.', 'Local compilation failed.'),
        image: uiLabel('Не удалось прочитать статический PNG.', 'Unable to read a static PNG.'),
        animation: uiLabel('Анимированные PNG не поддерживаются.', 'Animated PNGs are unsupported.'),
        timeout: uiLabel('Время выполнения истекло.', 'The execution limit was reached.'),
      }
      return Object.hasOwn(reasons, job.reason)
        ? reasons[job.reason]
        : uiLabel(
            'Операция прервана. Проверь входные файлы в чате.',
            'Operation interrupted. Check the batch inputs in chat.',
          )
    }
    if (job.phase === 'assessing')
      return uiLabel(
        'Сверяем загрузку за 12 секунд, активность владельца, питание, нагрев и запас памяти.',
        'Checking power, temperature, memory and recent activity while sampling CPU usage for 12 seconds.',
      )
    if (job.assessment)
      return uiLabel(
        'Только оценка. Файлы проекта остались на Маке проекта. Перед запуском Riff проверит доступность заново.',
        'Assessment only. All files stayed on the project Mac. Riff will check availability again before sharing work.',
      )
    if (job.reason === 'local' || job.localOnly)
      return uiLabel(
        'Оставшаяся работа передана Маку проекта.',
        'Remaining work was returned to the project Mac.',
      )
    if (job.reason === 'small')
      return uiLabel(
        'По пробному запуску вся оставшаяся партия займёт меньше 30 секунд. Передача не окупится.',
        'The first file took so little time that the rest should take under 30 seconds on the project Mac.',
      )
    if (job.reason === 'noHelp' || job.reason === 'noPeers')
      return job.finished
        ? uiLabel(
            'Свободных Маков не было. Мак проекта обработал все файлы.',
            'No helpers were available. The project Mac processed all files.',
          )
        : uiLabel(
            'Подходящих свободных Маков нет. Партия обрабатывается локально.',
            'No helpers are available. The project Mac is processing the batch.',
          )
    if (job.reason === 'unprofitable')
      return uiLabel(
        'С учётом передачи ожидаемый выигрыш меньше 30 секунд или 15%. Выбрана локальная обработка.',
        'After transfers, the estimated savings fall below 30 seconds or 15%. Work stays on the project Mac.',
      )
    if (job.retries)
      return uiLabel(
        'Часть работы вернулась на Мак проекта. Готовые файлы приняты один раз.',
        'Some work returned to the project Mac. Each result was accepted once.',
      )
    if (job.phase === 'done')
      return uiLabel(
        'Файлы проверены. Итоговый индекс находится в папке проекта.',
        'Files verified. The result index is in the project folder.',
      )
    if (job.phase === 'sharing')
      return uiLabel(
        'Маки получают по одному файлу на процесс. Если владелец вернётся, оставшаяся работа продолжится здесь.',
        'Each process handles one file at a time. If an owner returns, the project Mac takes over unfinished work.',
      )
    return uiLabel(
      'Проверяем независимые файлы и измеряем время локальной обработки.',
      'Checking independent files and measuring local processing time.',
    )
  }
  function shape(p) {
    const name = p.name || ''
    if (p.identity?.kind === 'mini' || /mini/i.test(name)) return 1
    if (/air/i.test(name)) return 3
    if (p.identity?.kind === 'notebook' || /book/i.test(name)) return 2
    return 0
  }
  function caption(node, job) {
    if (node.id === 0 && !job) return status('source')
    if (job?.kind === 'project') {
      if (!node.id) return status('source')
      if (node.status === 'working') {
        const count = job.tasks?.filter((t) => t.peer === node.id - 1 && ['working', 'receiving'].includes(t.status)).length
        return count ? uiLabel('Заданий · ', 'Tasks · ') + count : status(node.status)
      }
      if (node.completed) return uiLabel('Готово · ', 'Done · ') + n(node.completed)
      return status(node.status)
    }
    const slots = node.id ? n(node.stats?.slots) : n(job?.localSlots)
    if (node.status === 'working' || (!node.id && job && !job.assessment && !job.finished && slots > 0))
      return uiLabel('Процессов · ', 'Processes · ') + slots
    if (!node.id && job?.finished && !job.assessment)
      return uiLabel('Файлов · ', 'Files · ') + n(node.completed)
    return status(node.id ? node.status : 'source')
  }
  function topology(nodes, job, selected) {
    const count = nodes.length - 1
    const links = nodes
      .slice(1)
      .map((node, i) => {
        const active = node.status === 'working' && !job?.finished && !job?.localOnly
        return route(i + 1, count, active || node.completed > 0 || node.status === 'free', active)
      })
      .join('')
    const pins = nodes
      .map((node, i) => {
        const hardware = `<span class="machine-art">${hw(shape(node))}<i class="led"></i></span>`
        const title = caption(node, job)
        const text = `<b>${chip(node.name)}</b><small>${esc(title)}</small>`
        const focus = selected === node.id
        const pos = i ? `style="left:${((i - 0.5) * 100) / count - 16.5}%"` : ''
        const checking = node.status === 'checking'
        const muted = i && !['working', 'free', 'checking'].includes(node.status) && !node.completed
        return button(
          'node-' + node.id,
          node.name + ' · ' + title,
          i ? hardware + text : text + hardware,
          `machine pos-${i} hue-${i} ${focus ? 'focused' : ''} ${muted ? 'muted' : ''} ${checking ? 'scanning' : ''}`,
          `aria-pressed="${focus}" ${pos}`,
        )
      })
      .join('')
    return `<div class="mesh"><div class="topology"><svg class="fabric" viewBox="0 0 344 204" aria-hidden="true">${links}</svg>${pins}</div></div>`
  }
  function chart(node, live, full = false) {
    const values = Array.isArray(node.history)
      ? node.history.slice(-60).filter((v) => Number.isFinite(v) && v >= 0 && v <= 100)
      : []
    if (values.length < 2) return ''
    const h = full ? 72 : 54
    const points = values.map((v, i) => [
      +((320 * i) / (values.length - 1)).toFixed(2),
      +(h - 4 - (v * (h - 9)) / 100).toFixed(2),
    ])
    const [x, y] = points.at(-1)
    return `<svg class="load-chart" viewBox="-4 0 328 ${h + 3}" aria-hidden="true">
      <path class="grid" d="M0 5H320M0 ${h / 2}H320M0 ${h}H320"/>
      <polygon class="area" points="0,${h} ${points.join(' ')} 320,${h}"/>
      <polyline class="curve" points="${points.join(' ')}"/>
      ${live ? `<circle class="beacon" cx="${x}" cy="${y}" r="5"/>` : ''}
      <circle cx="${x}" cy="${y}" r="2.5" fill="currentColor"/></svg>`
  }
  function inspect(node, job) {
    const { stats } = node
    const live = job && !job.finished && (node.id === 0 || node.status === 'working')
    const previous = node.history?.length > 2 ? node.history[0] : null
    const before =
      previous != null && live ? `<span class="old-value">${percent(previous)}</span>${ic('arrow', 13)}` : ''
    const metric = stats
      ? `<div class="meter-text"><span>${uiLabel('ЦП', 'CPU')}</span>${before}<strong>${percent(stats.cpu)}</strong></div>`
      : ''
    const readings = stats
      ? `<div class="inline-measures"><span>${uiLabel('Запас памяти', 'Available memory')} <b>${memory(stats)}</b></span><span>${uiLabel('Нагрев', 'Thermals')} <b>${heat(stats)}</b></span></div>`
      : ''
    const link =
      node.id && node.roundTripMs
        ? `<div class="inline-measures"><span>${uiLabel('Обмен', 'Round trip')} <b>${n(node.roundTripMs)} ${uiLabel('мс', 'ms')}</b></span><span>${uiLabel('Передано', 'Transferred')} <b>${decimal(n(node.bytes) / 1048576)} ${uiLabel('МБ', 'MB')}</b></span></div>`
        : ''
    const detail =
      node.status === 'disabled'
        ? uiLabel(
            'На этом Маке владелец пока не разрешил помощь.',
            'The owner has not enabled sharing on this Mac.',
          )
        : node.status === 'power'
          ? uiLabel(
              'Для помощи подключи Мак к питанию и отключи энергосбережение.',
              'To help, this Mac needs external power and Low Power Mode turned off.',
            )
          : node.status === 'active'
            ? uiLabel(
                'Владелец пользуется Маком. Новая работа сюда не отправляется.',
                'The owner is using this Mac. No new work is sent here.',
              )
            : node.status === 'lan'
              ? uiLabel(
                  'Нужна прямая связь в одной локальной сети.',
                  'A direct connection on the same local network is required.',
                )
              : node.status === 'incompatible'
                ? uiLabel('Версия инструментов сборки отличается.', 'The build tools do not match.')
                : ''
    return `<div class="inspect hue-${node.hue}" data-keep="meter-${node.id}"><div class="inspect-top"><div><strong>${chip(node.name)}</strong><span>${node.id ? status(node.status) : status('source')}${stats ? ' · ' + coreCount(stats.cores) : ''}</span></div>${metric}</div>
    ${chart(node, live)}${readings}${link}${detail ? `<div class="node-why">${detail}</div>` : ''}</div>`
  }

  function size(bytes) {
    return n(bytes) >= 1073741824
      ? decimal(bytes / 1073741824) + uiLabel(' ГБ', ' GB')
      : n(bytes) >= 1048576
        ? decimal(bytes / 1048576) + uiLabel(' МБ', ' MB')
        : n(bytes) >= 1024 ? decimal(bytes / 1024) + uiLabel(' КБ', ' KB') : n(bytes) + uiLabel(' Б', ' B')
  }
  function taskList(nodes, job) {
    if (!Array.isArray(job.tasks) || !job.tasks.length) return ''
    const kind = { web: 'Web', ios: 'iOS', 'ios-simulator': 'iOS Simulator', android: 'Android',
      'android-device': 'Android Emulator', tool: uiLabel('Инструмент', 'Tool') }
    const items = job.tasks.slice(0, 64).map((t) => {
      const mac = t.peer != null ? nodes.find((p) => p.id === t.peer + 1) : null
      const active = !job.finished && ['working', 'receiving'].includes(t.status)
      const duration = active ? n(job.elapsedSeconds) - n(t.startedAt) : t.elapsedSeconds
      const title = Object.hasOwn(kind, t.runner) ? kind[t.runner] : 'Riff'
      const state = t.status === 'working' ? uiLabel('В работе', 'Running') : status(t.reason || t.status)
      const meta = [title, mac?.name, t.needsSetup && uiLabel('С подготовкой', 'With setup')].filter(Boolean).join(' · ')
      const time = duration == null ? '~' + fmt(t.seconds) : fmt(duration)
      return `<div class="build-row hue-${mac?.hue || 0} ${active ? 'live' : ''} ${t.reason ? 'issue' : ''}">
        <i></i><div><b>${esc(String(t.id))}</b><small>${esc(meta)}</small></div>
        <div><span>${esc(state)}</span><small>${time}${n(t.bytes) ? ' · ' + size(t.bytes) : ''}</small></div></div>`
    }).join('')
    return `<div class="build-tasks"><div class="section-title"><span>${uiLabel('Задания', 'Tasks')}</span><b>${n(job.completed)} / ${n(job.total)}</b></div>${items}</div>`
  }
  function storageList(storage, local) {
    const title = uiLabel('Хранилище', 'Storage')
    const entry = button('storage', title, `<b>${title}</b>${ic('right', 13)}`, 'storage-open', `aria-expanded="${!!storage}"`)
    const projects = local?.manage && Array.isArray(local.projects)
      ? `<p>${uiLabel('Доверенные проекты на этом Маке', 'Trusted projects on this Mac')} · ${local.projects.length} · ⌘I</p>` : ''
    if (!storage) return `<div class="build-space">${entry}${projects}</div>`
    const kinds = { outputs: uiLabel('Результаты', 'Outputs'), work: uiLabel('Временные файлы', 'Temporary files'), cache: uiLabel('Кэш', 'Cache'), tools: uiLabel('Инструменты', 'Tools') }
    const rows = storage.rows.map(({peer, usage}, i) => {
      const cells = Object.entries(kinds).map(([key, label]) => {
        if (key === 'outputs' && !Number.isFinite(usage?.outputs)) return ''
        const id = i + '-' + key
        const title = uiLabel('Очистить', 'Clear') + ' · ' + label
        const clear = storage.confirm === id
          ? button('keep', uiLabel('Отмена', 'Cancel'), uiLabel('Отмена', 'Cancel'), 'space-keep') +
            button('clear-' + id, title, uiLabel('Удалить', 'Delete'), 'space-clear')
          : button('ask-' + id, title, uiLabel('Очистить', 'Clear'), 'space-ask')
        return `<div class="storage-category"><span>${label}</span><b>${size(usage?.[key])}</b>${n(usage?.[key]) && !storage.busy ? clear : ''}</div>`
      }).join('')
      return `<div class="storage-host"><strong>${chip(peer.name)}</strong>${!usage ? `<p>${uiLabel('Подсчёт…','Measuring…')}</p>` : usage.error ? `<p>${uiLabel('Мак занят или недоступен','Busy or unavailable')}</p>` : cells}
        ${usage?.protected ? `<p>${uiLabel('Сохранено изменённых результатов', 'Changed outputs kept')} · ${n(usage.protected)}</p>` : ''}
        ${usage?.cleared ? `<p role="status">${uiLabel('Удалено', 'Removed')} · ${size(usage.cleared)}</p>` : ''}</div>`
    }).join('')
    const tip = uiLabel('Удаляются только данные «Мощностей». Изменённые результаты сохранятся. Инструменты после удаления потребуется установить заново.', 'Only Compute data can be removed. Changed outputs are kept. Removed tools will need to be installed again.')
    return `<div class="build-space">${entry}<p>${tip}</p>${rows}${projects}</div>`
  }
  function allocation(nodes, job) {
    if (job?.kind === 'project') return taskList(nodes, job)
    if (!job || job.assessment || ['preparing', 'measuring', 'cancelled', 'failed'].includes(job.phase))
      return ''
    const finished = job.finished
    const parts = nodes
      .map((node) => {
        const slots = node.id ? (node.status === 'working' ? n(node.stats?.slots) : 0) : n(job.localSlots)
        return { ...node, value: finished ? n(node.completed) : Math.min(4, slots) }
      })
      .filter((p) => p.value)
    if (parts.length < 2) return ''
    const total = parts.reduce((sum, p) => sum + p.value, 0)
    const label = finished
      ? uiLabel('Готовые файлы', 'Completed files')
      : uiLabel('Параллельные процессы', 'Parallel processes')
    const cells = parts
      .map(
        (p) =>
          `<div class="chunk hue-${p.hue}" style="flex:${p.value}" title="${chip(p.name)} · ${p.value}">${'<i></i>'.repeat(finished ? 1 : p.value)}</div>`,
      )
      .join('')
    const legend = parts
      .map((p) => `<span class="hue-${p.hue}"><i></i><span>${chip(p.name)}</span><b>${p.value}</b></span>`)
      .join('')
    return `<div class="allocation"><div class="section-title"><span>${label}</span><b>${total}</b></div><div class="squares" aria-hidden="true">${cells}</div><div class="slot-legend">${legend}</div></div>`
  }
  function decision(job, available, detail) {
    const why = explanation(job, available)
    const estimate = job?.estimate
    if (!job)
      return `<div class="impact intro"><strong>${available ? uiLabel('Запуск по просьбе в чате', 'Start with a chat request') : uiLabel('Нет связи с другими Маками', 'No Compute connection')}</strong><p>${why}</p></div>`
    if (job.finished && !job.assessment && job.phase === 'done') {
      const used = (job.peers || []).filter((p) => p.completed > 0).length
      return `<div class="impact"><div class="section-title"><strong>${uiLabel('Помогали', 'Helpers')} · ${used}</strong><span>${uiLabel('Время', 'Elapsed')} ${fmt(job.elapsedSeconds)}</span></div><p>${why}</p></div>`
    }
    if (!estimate?.savedSeconds || job.localOnly || job.finished || job.reason)
      return `<div class="impact"><p>${why}</p></div>`
    const forecast = `<span><small>${uiLabel('Прогноз для остатка', 'Estimated time left')}</small><b><s>${fmt(estimate.localSeconds)}</s>${ic('arrow', 13)}${fmt(estimate.sharedSeconds)}</b></span><span><small>${uiLabel('Экономия', 'Est. savings')}</small><b class="benefit">${fmt(estimate.savedSeconds)}</b></span>${ic('right', 13)}`
    return `<div class="impact">${button('detail', uiLabel('Как рассчитан прогноз', 'How the forecast works'), forecast, 'effect', 'aria-expanded="' + detail + '"')}${detail ? `<p>${uiLabel('Сравниваем пробную операцию на Маке проекта с работой в несколько потоков с учётом времени передачи. Минимальный выигрыш — 30 секунд и 15%.', 'The forecast compares the local sample against parallel work including transfer time. Sharing requires savings of at least 30 seconds and 15%.')}</p>` : ''}</div>`
  }
  function rack(nodes, job, available) {
    const items = nodes
      .map((node) => {
        const { stats } = node
        const title = button(
          'node-' + node.id,
          node.name,
          `<i class="swatch"></i><b>${chip(node.name)}</b>${ic('right', 13)}`,
          'device-link',
        )
        const facts = stats
          ? `<div class="core-data"><div><span>${uiLabel('ЦП', 'CPU')}</span><strong>${percent(stats.cpu)}</strong></div><div><span>${uiLabel('Запас', 'Memory')}</span><strong>${memory(stats)}</strong></div><div><span>${uiLabel('Нагрев', 'Thermals')}</span><strong>${heat(stats)}</strong></div></div>`
          : ''
        const plot = chart(node, job && !job.finished && (!node.id || node.status === 'working'), true)
        const hint =
          plot ||
          `<p class="no-probe">${!job ? uiLabel('Замеры выключены', 'Sampling off') : node.status === 'checking' ? uiLabel('Ожидание замеров', 'Waiting for measurements') : stats ? uiLabel('Разовый замер', 'Single reading') : uiLabel('Нагрузка не измерялась', 'No measurements')}</p>`
        return `<div class="rack-device hue-${node.hue}">${title}${facts}${hint}<div class="readout"><b>${caption(node, job)}</b>${node.completed && job?.kind !== 'project' ? `<span>${uiLabel('Файлов', 'Files')} · ${n(node.completed)}</span>` : ''}</div></div>`
      })
      .join('')
    return `<div class="rack"><div class="rack-title"><b>${uiLabel('Нагрузка на Маки', 'Mac activity')}</b><span>${job?.finished ? uiLabel('Последние замеры', 'Last readings') : uiLabel('ЦП · память · сеть', 'CPU · memory · network')}</span></div><div class="rack-grid">${items}</div><div class="reasoning"><strong>${job ? uiLabel('Решение', 'Work distribution') : uiLabel('Поддерживаемые операции', 'Supported operations')}</strong><p>${job ? explanation(job, available) : uiLabel('Сборки сайтов и приложений, тесты на симуляторах, другие разрешённые задания проекта, компиляция C/C++ и превью PNG.', 'Website and app builds, simulator tests, other approved project tasks, C/C++ compilation and PNG previews.')}</p></div></div>`
  }
  function permission(local) {
    if (!local?.manage) return ''
    const on = !!local.helper?.enabled
    const title = uiLabel('Помогать с этого Мака', 'Share while idle')
    const note = local.helper?.helping
      ? uiLabel('Сейчас помогает. Активных процессов · ', 'Helping now. Active processes · ') +
        n(local.helper.running)
      : on
        ? uiLabel(
            'Только в простое и от сети. Владелец всегда в приоритете.',
            'Only while idle and plugged in. The owner takes priority.',
          )
        : uiLabel(
            'Разрешить сопряжённым Макам передавать сюда отдельные операции в простое.',
            'Allow paired Macs to send work to this Mac while it is idle.',
          )
    return `<div class="sharing-option">${button(on ? 'disable' : 'enable', title, `<span><b>${title}</b><small>${note}</small></span><i></i>`, 'power-switch', `role="switch" aria-checked="${on}"`)}</div>`
  }
  function render(view, mac, connected, local, selection, storage) {
    const job = view?.job
    const available = !!view?.coordinator
    const active = !!job && !job.finished
    const localNode = {
      ...job?.local,
      name: mac.name,
      identity: mac.identity,
      id: 0,
      hue: 0,
      status: 'source',
    }
    const rows =
      Array.isArray(job?.peers) && job.peers.length
        ? job.peers
        : connected
            .filter((p) => p.host !== mac.host)
            .map((p) => ({ name: p.name, identity: p.identity, status: 'idle' }))
    const peers = rows
      .slice(0, 64)
      .map((p, i) => ({ ...p, name: String(p.name || 'Mac').slice(0, 96), id: i + 1 }))
    const rank = (node) =>
      node.status === 'working' ? 0 : node.completed ? 1 : node.status === 'free' ? 2 : 3
    peers.sort((a, b) => rank(a) - rank(b) || a.id - b.id)
    const nodes = [localNode, ...peers.map((p, i) => ({ ...p, hue: (i % 3) + 1 }))]
    const selected = nodes.find((node) => node.id === selection.index) || localNode
    const primary = nodes.slice(0, 4)
    const title = job
      ? { project: uiLabel('Задания проекта', 'Project tasks'), png: uiLabel('Превью PNG', 'PNG previews'), c: 'Clang · C17', cpp: 'Clang · C++20' }[job.kind] ||
        'Riff'
      : uiLabel('Локальная сеть', 'Local network')
    const helpers = peers.filter((p) => p.status === 'working').length
    const state = view?.error
      ? uiLabel('Нет связи', 'Offline')
      : !view
        ? uiLabel('Загрузка', 'Loading')
        : !job
          ? uiLabel('Подключено · ', 'Connected · ') + connected.length
          : helpers && active
            ? uiLabel('Помогают · ', 'Helping · ') + helpers
            : status(job.phase)
    const end = active
      ? button(
          'cancel',
          job.assessment
            ? uiLabel('Прервать оценку', 'Cancel assessment')
            : uiLabel('Отменить всю партию', 'Cancel entire batch'),
          ic('stop', 13),
          'net-stop',
        )
      : ''
    const head = `<div class="net-head"><span class="net-job">${esc(title)}</span><span role="status" class="net-condition ${helpers && active ? 'online' : ''}"><i></i>${esc(state)}</span>${end}</div>`
    const extra = nodes
      .slice(4)
      .map((p) =>
        button(
          'node-' + p.id,
          p.name,
          `<b>${chip(p.name)}</b><small>${caption(p, job)}</small>${ic('right', 12)}`,
          'more-mac',
        ),
      )
      .join('')
    const stop =
      active && !job.localOnly && !job.assessment && ['sharing', 'assessing', 'measuring'].includes(job.phase)
        ? button(
            'local',
            job.kind === 'project' ? uiLabel('Остановить задания и сохранить полученное', 'Stop tasks and keep verified outputs') : uiLabel('Продолжить на Маке проекта', 'Continue on the project Mac'),
            ic('recall', 13) + (job.kind === 'project' ? uiLabel('Сохранить готовое', 'Keep completed') : uiLabel('Вернуть на Мак проекта', 'Return to project Mac')),
            'recall',
          )
        : ''
    const details = selected.id || job ? inspect(selected, job) : ''
    const body = view?.error
      ? `<div class="impact"><p>${uiLabel('Не удалось получить состояние. Повторяем подключение.', 'Unable to read the current state. Reconnecting.')}</p></div>`
      : decision(job, available, selection.detail)
    const footer = `<div class="control-line"><span>${uiLabel('Только локальная сеть', 'Local network only')}</span>${stop}</div>`
    const wide = s.full && !small()
    return `<div class="lb-scope ${s.dark ? 'dark' : ''} ${wide ? 'lb-wide' : ''}" data-phase="${esc(job?.phase || 'idle')}" ${macLayout() ? 'data-mac="panel"' : ''}>
      <div class="lb-side"><div class="lb-scroll"><div class="power" data-keep="power">${head}${topology(primary, job, selected.id)}${extra}${details}${allocation(nodes, job)}${body}${footer}${permission(local)}${view?.storageVersion === 1 ? storageList(storage, local) : ''}</div></div></div>
      ${wide ? rack(nodes, job, available) : ''}</div>`
  }
  return { render }
})()
