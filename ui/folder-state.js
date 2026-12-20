// The owning Mac keeps the confirmed state. Store only outstanding choices
// locally, including clicks on a disconnected or not-yet-updated Mac.
const pendingFolds = (() => {
  const rows = fromStore('pending-folds', [])
  return new Map(
    Array.isArray(rows)
      ? rows.filter(
          (entry) =>
            Array.isArray(entry) &&
            typeof entry[0] === 'string' &&
            typeof entry[1]?.collapsed === 'boolean' &&
            Number.isSafeInteger(entry[1].rev) &&
            entry[1].rev >= 0 &&
            (!entry[1].sent ||
              (typeof entry[1].sent.collapsed === 'boolean' &&
                /^[a-f0-9]{24}$/.test(entry[1].sent.change))),
        )
      : [],
  )
})()
const foldWrites = new Map()
const foldKey = (p, id) => p.host + '/' + id
const foldRev = (f) => f.fold?.rev || 0
const folderCollapsed = (p, f) =>
  (s.live ? pendingFolds.get(foldKey(p, f.id))?.collapsed : undefined) ?? !!f.fold?.collapsed
function saveFolds() {
  remember('pending-folds', [...pendingFolds])
}
function pruneFolds(p, folders) {
  const prefix = p.host + '/'
  const size = pendingFolds.size
  for (const key of pendingFolds.keys()) {
    if (key.startsWith(prefix) && !folders.has(key.slice(prefix.length))) {
      pendingFolds.delete(key)
      foldWrites.delete(key)
    }
  }
  if (size !== pendingFolds.size) saveFolds()
}
// A poll or a metadata edit started before an acknowledgement can arrive later.
function mergeFolds(p, data) {
  if (!s.live || p.organization === data) return
  const previous = new Map(org(p).folders.map((f) => [f.id, f]))
  for (const f of data.folders) {
    const old = previous.get(f.id)
    if (old && foldRev(old) > foldRev(f)) f.fold = old.fold
  }
  if (pendingFolds.size) pruneFolds(p, new Set(data.folders.map((f) => f.id)))
}
function toggleFolder(p, id) {
  const f = p && seenFolder(p, id)
  if (!f) return
  const collapsed = !folderCollapsed(p, f)
  if (!s.live) {
    f.fold = { collapsed }
    remember('organization.' + p.host, org(p))
    return
  }
  const key = foldKey(p, id)
  const edit = pendingFolds.get(key) || { rev: foldRev(f) }
  edit.collapsed = collapsed
  pendingFolds.set(key, edit)
  flushFolder(p, f, true)
}
// Only advance a queued second click over our *own* first write. A newer
// choice from a different device always beats a stale offline operation.
function flushFolder(p, f, clicked = false) {
  const key = foldKey(p, f.id)
  const edit = pendingFolds.get(key)
  if (!edit) return
  const rev = foldRev(f)
  let dirty = clicked
  if (edit.sent && rev === edit.rev + 1 && f.fold?.change === edit.sent.change) {
    edit.rev = rev
    delete edit.sent
    dirty = true
  }
  if (rev !== edit.rev || (!edit.sent && edit.collapsed === !!f.fold?.collapsed)) {
    pendingFolds.delete(key)
    foldWrites.delete(key)
    saveFolds()
    return
  }
  const write = foldWrites.get(key)
  if (
    write?.sending ||
    (!clicked && write?.retry > Date.now()) ||
    p.offline ||
    p.retrying ||
    p.disconnecting ||
    !p.snapshot?.folderSync ||
    (p.via && !ls.peers.find((m) => m.host === p.via)?.snapshot?.folderSync)
  ) {
    if (dirty) saveFolds()
    return
  }
  if (!edit.sent) {
    edit.sent = { change: randomId(), collapsed: edit.collapsed }
    dirty = true
  }
  if (dirty) saveFolds()
  const sent = edit.sent
  const flight = { sending: true }
  foldWrites.set(key, flight)
  rpc(p, {
    type: 'folder_fold',
    id: f.id,
    rev,
    change: sent.change,
    collapsed: sent.collapsed,
  })
    .then(({ fold, conflict }) => {
      if (
        !conflict &&
        (fold?.change !== sent.change || fold.rev !== rev + 1 || fold.collapsed !== sent.collapsed)
      )
        throw Error('Invalid folder acknowledgement')
      if (!ls.peers.includes(p) || foldWrites.get(key) !== flight) return
      const row = seenFolder(p, f.id)
      if (!row) return
      const before = folderCollapsed(p, row)
      if (fold && fold.rev >= foldRev(row)) row.fold = fold
      if (conflict && edit.sent === sent) {
        // The owner may have restored a backup with a lower revision.
        if (foldRev(row) === rev) row.fold = fold
        pendingFolds.delete(key)
        saveFolds()
        p.since = null
      }
      foldWrites.delete(key)
      flushFolder(p, row)
      if (s.live && before !== folderCollapsed(p, row) && $('#tree'))
        uiTree.patch($('#tree'), macs().map(macList).join(''))
    })
    .catch(() => {
      if (foldWrites.get(key) !== flight) return
      // An unknown outcome is safe to retry after a successful snapshot.
      const failures = (write?.failures || 0) + 1
      foldWrites.set(key, {
        failures,
        retry: Date.now() + Math.min(30000, 500 * 2 ** failures),
      })
    })
    .finally(() => {
      if (foldWrites.get(key) === flight) foldWrites.delete(key)
    })
}
