// Adapt upstream copy at build time. Keep provider transcripts, plugin data,
// the window.orca compatibility API and the pinned upstream tree untouched.
import { readFileSync } from 'node:fs'

function replace(source, pattern, replacement) {
  if (!pattern.test(source)) throw Error('Review bundled panel text after upstream update: ' + pattern)
  return source.replace(pattern, () => replacement)
}
export function localPanel(path) {
  let code = readFileSync(path, 'utf8')
  // A workspace-sized board has room for empty lanes too. Keep explicit
  // folds and let upstream fitLanes prioritise actual work in a narrow pane.
  if (path.endsWith('/tasks/src/panel/render.ts')) {
    code = replace(
      code,
      /return isHistoryLane\(lane\) \|\| laneCount\(board, lane\) === 0/,
      'return false',
    )
    code = replace(
      code,
      /if \(!laneCollapsed\(board, lane, byRule\)\) add\(index\)/,
      'if (laneCount(board, lane) > 0) add(index)',
    )
  }
  // Route every published result through the panel's own current reply.
  // Its saved navigation state can lag a click in All Macs by a second.
  if (path.endsWith('/progress/src/view/main.ts')) {
    code = replace(
      code,
      /if \(data\.act === 'open-file' && data\.source !== undefined && current\.hostId\) \{[\s\S]*?\n      \}/,
      '',
    )
  }
  if (path.endsWith('/progress/src/view/render.ts')) {
    // Each segment needs 3px plus a 2px gap. Switch to the reducer's weighted
    // total before the gaps can crowd a narrow pane. Leave tickets, estimates
    // (also in the title) and the progressbar's accessible value intact.
    const maxSegments = 32
    code = replace(
      code,
      /const segments = d\.progress\.segments\n/,
      `const segments = d.progress.segments.length > ${maxSegments}
        ? \`<i data-flex="1"><b\${data({ w: d.progress.percent })}></b></i>\`
        : d.progress.segments
`,
    )
    code = replace(
      code,
      /<span class="hero-stats">\$\{esc\(stats\)\}/,
      `<span class="hero-stats">\${esc(p.segments.length > ${maxSegments} ? count : stats)}`,
    )
    code = replace(code, /  if \(isImage\(attachment\) \|\| textFormat\(path\)\) return [^\n]+\n/, '')
    // A snapshot is not the path on the user's Mac. Saving the original is
    // available from the tab's own toolbar on both local and remote hosts.
    code = replace(
      code,
      /\$\{path && !remote \? iconBtn\('folder', tr\('Показать в Finder'\)[^\n]*?: ''\}/,
      '',
    )
    code = replace(
      code,
      /html: `\$\{hello\(tr\('В этом чате пока нет прогона'[\s\S]*?reply\.file\)\n/,
      String.raw`html: hello(
        language() === 'ru' ? 'План пока не создан' : 'No plan yet',
        language() === 'ru' ? 'Здесь появятся шаги, вопросы и результаты этой задачи.' : 'Steps, questions and results for this task will appear here.'
      )
    },
    foot(reply.chat?.workspaceName || '')
`,
    )
    code = replace(
      code,
      /<p class="note">\$\{tr\('Каждый новый чат получает инструменты Progress[\s\S]*?orca-progress<\/span>\.<\/p>/,
      `<p class="note">\${language() === 'ru' ? 'Попроси агента вести прогресс. Когда он составит план, здесь появятся шаги, вопросы и результаты.' : 'Ask the agent to track progress. Once it creates a plan, steps, questions and results appear here.'}</p>`,
    )
  }
  if (path.endsWith('/render.ts')) {
    code = replace(
      code,
      /<p class="note">\$\{tr\('Пока (?:виден только этот Мак|на доске только этот Мак)[^\n]*?<\/p>/,
      `<p class="note">\${language() === 'ru' ? 'Другой Мак можно подключить через «+» рядом с «Маки».' : 'Use + next to Macs to connect another Mac.'}</p>`,
    )
  }
  return { contents: code.replace(/\bOrca\b/g, 'Riff'), loader: 'ts' }
}
export const panelCopy = {
  name: 'panel-copy',
  setup(build) {
    build.onLoad(
      {
        filter:
          /\/vendor\/(progress|tasks)\/src\/(view|panel|shared)\/(locale-panel|render|i18n|translations|whats-new|main)\.ts$/,
      },
      ({ path }) => localPanel(path),
    )
  },
}
