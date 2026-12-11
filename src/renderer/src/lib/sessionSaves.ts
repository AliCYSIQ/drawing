// Works out what to write when the sessions change: sessions.json (without
// marks) only when something other than marks changed, and the marks file of
// each session whose marks changed. A pen stroke then writes one small file.
//
// It remembers what it last saw per session (the object, and each pose's
// marks object), so unchanged sessions cost nothing.

import type { PoseResult, SessionRecord } from '@shared/types'
import { splitMarks, type MarksFile } from '@shared/marks'

interface Seen {
  obj: SessionRecord
  record: SessionRecord
  json: string
  marks: PoseResult['marks'][]
}

export interface SessionWrites {
  /** sessions.json content, or null when it needn't be written. */
  sessions: SessionRecord[] | null
  /** Marks files to write (null: remove the file, no marks left). */
  marks: [string, MarksFile | null][]
}

export class SessionSaver {
  private seen = new Map<string, Seen>()
  private order = ''

  /** What was loaded: nothing needs writing for it. */
  prime(list: SessionRecord[]): void {
    this.seen.clear()
    for (const s of list) this.remember(s)
    this.order = list.map((s) => s.id).join('|')
  }

  private remember(s: SessionRecord): Seen {
    const { record } = splitMarks(s)
    const seen = { obj: s, record, json: JSON.stringify(record), marks: s.poses.map((p) => p.marks) }
    this.seen.set(s.id, seen)
    return seen
  }

  next(list: SessionRecord[]): SessionWrites {
    const marks: [string, MarksFile | null][] = []
    let changed = false
    const records: SessionRecord[] = []
    const ids = new Set<string>()
    for (const s of list) {
      ids.add(s.id)
      const before = this.seen.get(s.id)
      if (before && before.obj === s) {
        records.push(before.record)
        continue
      }
      const { record, file } = splitMarks(s)
      const json = JSON.stringify(record)
      const now = s.poses.map((p) => p.marks)
      const marksChanged = !before || before.marks.length !== now.length || now.some((m, i) => m !== before.marks[i])
      if (marksChanged && (file || before?.marks.some(Boolean))) marks.push([s.id, file])
      if (!before || before.json !== json) changed = true
      this.seen.set(s.id, { obj: s, record, json, marks: now })
      records.push(record)
    }
    // Deleted sessions leave sessions.json; their marks file stays until the next start, so Undo can bring them back.
    for (const id of [...this.seen.keys()]) {
      if (!ids.has(id)) {
        this.seen.delete(id)
        changed = true
      }
    }
    const order = list.map((s) => s.id).join('|')
    if (order !== this.order) changed = true
    this.order = order
    return { sessions: changed ? records : null, marks }
  }
}
