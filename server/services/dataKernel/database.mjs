import Database from 'better-sqlite3'

export function openKernelDatabase(path) {
  const db = new Database(path)
  try {
    db.pragma('busy_timeout = 5000')
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    db.pragma('synchronous = FULL')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}


export function openReadOnlyDatabase(path) {
  return new Database(path, { readonly: true, fileMustExist: true })
}

export function checkKernelDatabase(db) {
  return {
    integrityCheck: db.pragma('integrity_check', { simple: true }),
    foreignKeyViolation: Boolean(db.pragma('foreign_key_check', { simple: true }))
  }
}
