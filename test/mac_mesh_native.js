// Called by test/mac_mesh_native.py through WKWebView.callAsyncJavaScript.
async function inspectFleet() {
  const hosts = JSON.parse(inventory)
  const wait = async (step, read) => {
    for (let i = 0; i < (step === 'download' ? 3800 : 320); i++) {
      if (read()) return
      await new Promise((resolve) => setTimeout(resolve, 16))
    }
    throw Error('timeout ' + step)
  }
  const check = (v, step) => {
    if (!v) throw Error(step)
  }
  const clip = (s) => document.querySelector('#docslot ' + s)
  const issues = new Set()
  const originalBridge = bridge
  let lastSave,
    normalized = 0
  bridge = async (q) => {
    const reply = await originalBridge(q)
    if (q.op === 'file_save') lastSave = reply
    return reply
  }
  let viewed = 0,
    at = 'joining'
  try {
    await window.coveHostStarted()
    nativeGo('pair')
    await wait('prompt', () => document.getElementById('join-code'))
    document.getElementById('join-code').value = invite
    await pairHost()
    await refreshAll()
    await wait('peers', () => ls.peers.length === hosts.length && ls.runs.length === hosts.length)
    for (const [i, item] of hosts.entries()) {
      at = 'open Mac ' + i
      const chat = ls.runs.find((v) => v.hostId === item.key && v.remote === 'chat-same')
      check(chat, 'missing chat')
      switchChat(chat.id)
      closePanel()
      draw()
      await wait('references', () => resultList(chat).length === Object.keys(item.index).length)
      check((i === 0) === !peer().via, 'routing')
      for (const [id, [name, sha, size]] of Object.entries(item.index)) {
        const ext = name.split('.').pop()
        at = i + ' ' + id + ' ' + ext
        const d = presentDoc(chat, id, false)
        await wait('download', () => d.blob || d.error)
        check(!d.error && d.blob?.size === size && d.name === name, 'size/name')
        check(current() === chat || current()?.id === chat.id, 'switched chats')
        check(selectedDoc() === d, 'focus')
        const digest = await crypto.subtle.digest('SHA-256', await d.blob.arrayBuffer())
        check(
          Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('') === sha,
          'file hash',
        )
        const media = () => clip('video') || clip('audio')
        const contents = () => clip('.doc-view')?.textContent || ''
        if (['html', 'htm'].includes(ext)) {
          await wait(
            'sandbox',
            () =>
              clip('iframe')?.getAttribute('sandbox') === '' &&
              clip('iframe')?.srcdoc.includes(item.mark),
          )
        } else if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'pages', 'numbers'].includes(ext)) {
          await wait('image', () => clip('img')?.naturalWidth > 0)
        } else if (ext === 'pdf') {
          await wait('pdf', () => d.pages === 2 && clip('.doc-paper img')?.naturalWidth > 0)
          const page1 = clip('img').src
          await action('doc-next:' + id)
          await wait(
            'next',
            () => d.page === 2 && clip('.doc-paper img')?.naturalWidth > 0 && clip('img').src !== page1,
          )
        } else if (['mp4', 'm4v', 'mov', 'webm', 'mp3', 'm4a', 'ogg', 'wav'].includes(ext)) {
          await wait('metadata', () => media()?.duration > 0 || clip('.save-agent'))
          if (!media()) {
            check(ext === 'ogg' || ext === 'webm', 'missing codec')
            issues.add(ext)
          } else {
            check(Math.abs(media().duration - 1) < 0.25 && media().paused, 'duration or autoplay')
            if (media().tagName === 'VIDEO') check(media().videoWidth === 192, 'resolution')
          }
        } else if (['gz', 'tar', 'apk', 'zip'].includes(ext)) {
          await wait('archive', () => clip('td'))
        } else if (!size) {
          await wait('empty', () => clip('pre')?.textContent === '')
        } else {
          await wait('unique content', () => contents().includes(item.mark))
          if (['csv', 'tsv', 'xlsx'].includes(ext)) check(clip('td'), 'table')
          if (['md', 'markdown', 'docx', 'pptx'].includes(ext)) check(clip('.doc-article'), 'document')
          if (size > 192 * 1024) {
            await action('doc-text-last:' + id)
            await wait(
              'last part',
              () => d.chunk && d.textPage === d.chunk.pages && contents().includes(item.mark),
            )
          }
        }
        check(!clip('.file-message') || issues.has(ext), 'unexpected fallback')
        check(recentDocs.size <= 8, 'excess cached files')
        lastSave = null
        await exportDoc(chat, id, false)
        check(lastSave?.digest === sha, 'saved digest')
        check(lastSave?.name?.normalize('NFC') === name.normalize('NFC'), 'saved filename')
        if (lastSave.name !== name) normalized++
        viewed++
      }
      check(workspaceFor(chat).items.length === Object.keys(item.index).length, 'lost tabs')
      await action('doc-focus:D1')
      await wait('reload evicted tab', () => clip('article')?.textContent.includes(item.mark))
      check(document.querySelectorAll('.choose-tab .result-ref').length === 2, 'duplicate filenames')
    }
    for (const item of hosts) {
      const chat = ls.runs.find((v) => v.hostId === item.key)
      switchChat(chat.id)
      draw()
      await wait('return to Mac', () => clip('article')?.textContent.includes(item.mark))
    }
    return (
      'PASS native · ' +
      viewed +
      ' previews and saved copies, SHA-256 matched, ' +
      hosts.length +
      ' Macs · normalized filenames ' +
      normalized +
      ' · download fallback ' +
      ([...issues].join(',') || 'none')
    )
  } catch (e) {
    return 'FAIL ' + at + ' after ' + viewed + ' · ' + e.message.slice(0, 115)
  }
}
