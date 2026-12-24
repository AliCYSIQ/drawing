import { useEffect, useMemo, useState } from 'react'
import { imageUrl, thumbUrl } from '@shared/api'
import type { SessionRecord, Stroke } from '@shared/types'
import { mistakeList, tagsFor } from '../lib/mistakes'
import { FixCropButton } from '../components/FixCrop'
import { Compare, drawingSources, ZoomPane, type DrawingSource } from '../components/Compare'
import { ArrowLeft, ArrowRight, Camera, Check, Play, Redo } from '../components/Icons'
import { Button, IconButton } from '../components/ui'
import { formatDuration, formatSeconds, poseTimeSummary } from '../lib/schedule'
import { filesInUse, removeSource, renameSource } from '../lib/review'
import { canResume } from '../lib/resume'
import { endedEarly } from '../lib/progress'
import { LinkedFiles } from '../components/LinkedFiles'
import { TimelapseButton } from '../components/Timelapse'
import { OverTime, timeLine } from '../components/OverTime'
import { ago, attemptKey, attemptsByReference, earlierAttempts, type Attempt } from '../lib/referenceHistory'
import { knownSkill } from '../lib/skills'
import { mistakeSummary } from '../lib/stats'
import { useApp } from '../store'

function uniqueBy<T>(list: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>()
  return list.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)))
}

/** An earlier drawing as a read-only pane: its first picture (capture or photo) with the marks on it. */
function earlierPane(a: Attempt, label: string): DrawingSource[] {
  const s = drawingSources(a.pose, a.session.pagePhotos, a.session.labels)[0]
  return s ? [{ ...s, label }] : []
}

export function Review({ sessionId, pose }: { sessionId: string; pose?: number }) {
  const session = useApp((s) => s.sessions.find((x) => x.id === sessionId))
  if (session?.plan.mode === 'free') return <FreeReview session={session} />
  return <PoseReview sessionId={sessionId} startAt={pose} />
}

/** Asks before a capture or photo is removed; Undo still works afterwards. */
function ConfirmRemove({ source, onRemove, onCancel }: { source: DrawingSource; onRemove: () => void; onCancel: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])
  const page = source.kind === 'page'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70" role="dialog" aria-label="Remove image" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="w-[min(440px,92vw)] rounded-lg bg-surface p-6 shadow-[0_12px_40px_rgba(0,0,0,0.4)] ring-1 ring-line">
        <h2 className="text-[17px] font-semibold">Remove “{source.label}”?</h2>
        <p className="mt-2 text-muted">
          {page ? 'This page photo goes from every pose of this session, with its marks.' : 'It goes from this drawing, with its marks.'} You can undo this for a
          few seconds afterwards.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <Button tone="ghost" onClick={onCancel}>
            Keep it
          </Button>
          <Button tone="danger" autoFocus onClick={onRemove}>
            Remove
          </Button>
        </div>
      </div>
    </div>
  )
}

function PoseReview({ sessionId, startAt = 0 }: { sessionId: string; startAt?: number }) {
  const session = useApp((s) => s.sessions.find((x) => x.id === sessionId))
  const [confirmRemove, setConfirmRemove] = useState<DrawingSource | null>(null)
  const sessions = useApp((s) => s.sessions)
  const updatePose = useApp((s) => s.updatePose)
  const updateSession = useApp((s) => s.updateSession)
  const go = useApp((s) => s.go)
  const startRun = useApp((s) => s.startRun)
  const notify = useApp((s) => s.notify)
  const skills = useApp((s) => s.skills)
  const tagList = mistakeList(useApp((s) => s.settings))
  const [i, setI] = useState(startAt)
  const [summary, setSummary] = useState(false)
  // Which earlier drawing of the reference shows next to this one, per pose (null: none).
  const [compare, setCompare] = useState<Record<number, string | null>>({})
  const byRef = useMemo(() => attemptsByReference(sessions), [sessions])

  const count = session?.poses.length ?? 0
  const pose = session?.poses[Math.min(i, count - 1)]

  const toggleMistake = (m: string) => {
    if (!session || !pose) return
    const mistakes = pose.mistakes.includes(m) ? pose.mistakes.filter((x) => x !== m) : [...pose.mistakes, m]
    updatePose(session.id, i, { mistakes })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (summary || confirmRemove || e.ctrlKey || e.altKey) return
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return
      // The skill dropdown keeps focus after a pick. Review keys still work, and must not change the skill.
      if (e.target instanceof HTMLSelectElement) {
        if (!/^(ArrowLeft|ArrowRight|[1-9rRmM])$/.test(e.key)) return
        e.preventDefault()
      }
      if (e.key === 'ArrowRight') setI((v) => Math.min(count - 1, v + 1))
      else if (e.key === 'ArrowLeft') setI((v) => Math.max(0, v - 1))
      else if (e.key.toLowerCase() === 'r' && session && pose) updatePose(session.id, i, { redo: !pose.redo })
      else if (/^[1-9]$/.test(e.key) && Number(e.key) <= tagList.length) toggleMistake(tagList[Number(e.key) - 1])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!session || !pose) {
    return <div className="p-8 text-muted">This session has no poses to review.</div>
  }

  const flagged = session.poses.filter((p) => p.redo)

  // This reference over time: every attempt, the earlier ones, and which one is shown (then and now).
  const attempts = byRef.get(pose.imageId) ?? []
  const selfKey = `${session.id}:${i}`
  const earlier = earlierAttempts(attempts, session.id, i)
  const fromOtherSessions = earlier.filter((a) => a.session.id !== session.id && drawingSources(a.pose, a.session.pagePhotos).length)
  // Redoing or revisiting: show the drawing it went back to (the newest earlier one) unless you chose otherwise.
  const compareKey =
    compare[i] !== undefined ? compare[i] : session.redoOf || session.revisit ? (fromOtherSessions.length ? attemptKey(fromOtherSessions[fromOtherSessions.length - 1]) : null) : null
  const compared = earlier.find((a) => attemptKey(a) === compareKey)
  const earlierShown: DrawingSource[] = [
    // Memory mode: the tries before this one in the same session, as always.
    ...(pose.attempt ? earlier.filter((a) => a.session.id === session.id && a.pose.attempt).flatMap((a) => earlierPane(a, `Try ${a.pose.attempt}`)) : []),
    ...(compared && compared.session.id !== session.id
      ? earlierPane(compared, `Then: ${new Date(compared.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${ago(compared.at, Date.now())} (${timeLine(compared.pose)})`)
      : [])
  ]

  const finish = () => {
    updateSession(session.id, (s) => ({ ...s, reviewed: true }))
    go(session.challenge ? { name: 'challenges', challengeId: session.challenge.challengeId } : { name: 'practice' })
  }

  const redo = () => {
    updateSession(session.id, (s) => ({ ...s, reviewed: true }))
    startRun({
      plan: { ...session.plan, review: true },
      // Each reference once (memory mode keeps one pose per attempt), with the time it had: 0 stays untimed.
      slots: uniqueBy(flagged, (p) => p.imageId).map((p) => ({ imageId: p.imageId, imagePath: p.imagePath, fallbackPath: p.keptPath, seconds: p.plannedSeconds })),
      redoOf: session.id
    })
  }

  const keep = (paths: string[]) => Promise.all(paths.map((p) => window.api.keepPhoto(session.id, p)))

  const addPagePhotos = async () => {
    const picked = await window.api.pickPhotos()
    if (!picked.length) return
    const kept = await keep(picked)
    updateSession(session.id, (s) => ({ ...s, pagePhotos: [...s.pagePhotos, ...kept] }))
    notify(`Added ${kept.length} page ${kept.length === 1 ? 'photo' : 'photos'}. They show for every pose.`)
  }

  const addPosePhotos = async (paths: string[]) => {
    const kept = await keep(paths)
    const index = i
    updateSession(session.id, (s) => ({
      ...s,
      poses: s.poses.map((p, k) => (k === index ? { ...p, photos: [...(p.photos ?? []), ...kept] } : p))
    }))
  }

  const setMarks = (path: string, strokes: Stroke[]) => {
    // Read the newest marks: an Undo from a toast can run after other changes.
    const now = useApp.getState().sessions.find((x) => x.id === session.id)?.poses[i]
    updatePose(session.id, i, { marks: { ...now?.marks, [path]: strokes } })
  }

  /** Remove a capture or photo (after asking); Undo brings it back, and the app's copy is only deleted once Undo is gone. */
  const removeImage = (source: DrawingSource) => {
    if (!source.kind) return
    setConfirmRemove(null)
    const index = i
    const { session: next, undo } = removeSource(session, index, { kind: source.kind, path: source.path })
    updateSession(session.id, () => next)
    notify(source.kind === 'page' ? `${source.label} removed from this session.` : `${source.label} removed.`, {
      label: 'Undo',
      run: () => updateSession(session.id, undo)
    })
    setTimeout(() => {
      const current = useApp.getState().sessions.find((x) => x.id === session.id)
      if (!current || !filesInUse(current).has(source.path)) void window.api.deleteSessionFile(source.path)
    }, 10_000)
  }

  const renameImage = (source: DrawingSource, name: string) => updateSession(session.id, (s) => renameSource(s, source.path, name))
  // How long each pose was given (memory mode: study and draw times).
  const timeSummary = poseTimeSummary(session.poses, session.plan.mode === 'memory' ? session.plan.memory : undefined)

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div className="mr-auto">
          <h1 className="text-[17px] font-semibold">{session.redoOf ? 'Review: second try' : 'Review'}</h1>
          <div className="text-[12.5px] text-muted">
            {new Date(session.startedAt).toLocaleString(undefined, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit'
            })}
            {' · '}
            {session.poses.length} {session.poses.length === 1 ? 'pose' : 'poses'}
            {timeSummary && <span data-testid="pose-time">, {timeSummary}</span>}
            {' · '}
            {formatDuration(session.activeMs / 1000)} in all
          </div>
        </div>
        {skills.length > 0 && (
          <label className="flex items-center gap-2 text-muted">
            Skill
            <select
              value={knownSkill(skills, session.plan.skillId) ?? ''}
              onChange={(e) => {
                const skillId = e.target.value || undefined
                updateSession(session.id, (s) => ({ ...s, plan: { ...s.plan, skillId } }))
                e.currentTarget.blur()
              }}
              className="h-9 rounded-md bg-surface px-2.5 text-ink outline-none ring-1 ring-line focus:ring-blue"
            >
              <option value="">None</option>
              {skills.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button onClick={addPagePhotos} title="A photo of a whole paper page; it shows next to every pose">
          <Camera size={16} /> Add page photos
        </Button>
        {canResume(session) && (
          <Button onClick={() => useApp.getState().resumeSession(session.id)} title="Go on with the poses this session didn’t reach">
            <Play size={16} /> Resume · {session.remaining!.length} left
          </Button>
        )}
        <Button onClick={redo} disabled={!flagged.length}>
          <Redo size={16} /> Redo flagged{flagged.length ? ` (${flagged.length})` : ''}
        </Button>
        <Button tone="primary" onClick={() => setSummary(true)}>
          <Check size={16} /> Done
        </Button>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[92px_minmax(0,1fr)_300px]">
        <nav aria-label="Poses" className="min-h-0 overflow-y-auto border-r border-line p-2">
          {session.poses.map((p, k) => (
            <button
              key={k}
              type="button"
              aria-current={k === i ? 'true' : undefined}
              onClick={() => setI(k)}
              className={`relative mb-2 block aspect-[3/4] w-full overflow-hidden rounded-md ring-2 ${
                k === i ? 'ring-blue' : 'ring-transparent hover:ring-line'
              }`}
            >
              <img src={thumbUrl(p.imagePath, 200, p.keptPath)} alt={`Pose ${k + 1}`} className="h-full w-full object-cover" />
              <span className="tnum absolute bottom-1 left-1 rounded bg-bg/85 px-1 text-[11px] text-ink">
                {p.attempt ? `try ${p.attempt}` : k + 1}
              </span>
              {(p.mistakes.length > 0 || p.redo) && (
                <span className="absolute right-1 top-1 flex gap-0.5">
                  {p.mistakes.length > 0 && <span className="h-2 w-2 rounded-full bg-blue" />}
                  {p.redo && <span className="h-2 w-2 rounded-full bg-red" />}
                </span>
              )}
            </button>
          ))}
        </nav>

        <Compare
          key={i}
          referencePath={pose.imagePath}
          referenceFallback={pose.keptPath}
          sources={drawingSources(pose, session.pagePhotos, session.labels)}
          earlier={earlierShown}
          marks={pose.marks ?? {}}
          onMarks={setMarks}
          onAddPhotos={addPosePhotos}
          onRemoveSource={setConfirmRemove}
          onRenameSource={renameImage}
          sourceActions={(s) => s.kind === 'capture' && <FixCropButton sessionId={session.id} path={s.path} />}
          emptyHint="Hold your page next to the screen and check the main line first, then proportions and tilt. Or add a photo to see them side by side."
        />

        <aside aria-label="Notes for this pose" className="flex min-h-0 min-w-0 flex-col gap-5 overflow-y-auto overflow-x-hidden border-l border-line p-5">
          <div>
            <div className="text-[15px] font-semibold">
              Pose {i + 1} of {count}
            </div>
            <div className="text-[12.5px] text-muted">
              {pose.plannedSeconds
                ? `Drew ${formatSeconds(Math.round(pose.spentMs / 1000))} of ${formatSeconds(pose.plannedSeconds)}`
                : `Drew for ${formatSeconds(Math.round(pose.spentMs / 1000))}`}
              {pose.skipped && (endedEarly(pose) ? ', ended early' : ', skipped')}
              {!!pose.studyMs && `, after studying it ${formatSeconds(Math.round(pose.studyMs / 1000))}`}
            </div>
          </div>

          <TimelapseButton key={i} session={session} pose={i} className="shrink-0 self-start" />

          <div>
            <div className="pb-2 text-muted">What went wrong?</div>
            <div className="flex flex-wrap gap-1.5">
              {tagsFor(tagList, pose.mistakes).map((m, k) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={pose.mistakes.includes(m)}
                  onClick={() => toggleMistake(m)}
                  title={k < 9 ? `Key ${k + 1}` : undefined}
                  className={`h-8 rounded-full px-3 text-[13px] ring-1 transition-colors first-letter:uppercase ${
                    pose.mistakes.includes(m) ? 'bg-blue-soft text-blue ring-blue' : 'text-ink ring-line hover:ring-muted'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="block pb-2 text-muted">One thing to remember</span>
            <textarea
              value={pose.note ?? ''}
              onChange={(e) => updatePose(session.id, i, { note: e.target.value })}
              rows={3}
              placeholder="e.g. the ribcage tilts the other way"
              className="w-full resize-none rounded-md bg-surface p-2.5 text-ink outline-none ring-1 ring-line placeholder:text-muted/70 focus:ring-blue"
            />
          </label>

          <button
            type="button"
            aria-pressed={pose.redo}
            onClick={() => updatePose(session.id, i, { redo: !pose.redo })}
            className={`flex items-center gap-2.5 rounded-md px-3 py-2.5 text-left ring-1 transition-colors ${
              pose.redo ? 'bg-red/15 text-red ring-red' : 'text-ink ring-line hover:ring-muted'
            }`}
          >
            <Redo size={16} />
            <span>
              Draw this one again
              <span className="block text-[12px] opacity-75">Key R. Flagged poses go into “Redo flagged”.</span>
            </span>
          </button>

          <OverTime
            attempts={attempts}
            selfKey={selfKey}
            earlier={new Set(earlier.map(attemptKey))}
            compareKey={compareKey}
            onCompare={(key) => setCompare((c) => ({ ...c, [i]: key }))}
            pose={pose}
            onRevisit={(revisitAt) => updatePose(session.id, i, { revisitAt })}
          />

          <LinkedFiles links={session.links ?? []} update={(fn) => updateSession(session.id, (s) => ({ ...s, links: fn(s.links ?? []) }))} />

          <div className="mt-auto flex items-center justify-between">
            <IconButton label="Previous pose (←)" disabled={i === 0} onClick={() => setI(i - 1)}>
              <ArrowLeft size={18} />
            </IconButton>
            <span className="text-center text-[12.5px] text-muted">Keys 1–{Math.min(9, tagList.length)} tag, M marks</span>
            <IconButton label="Next pose (→)" disabled={i >= count - 1} onClick={() => setI(i + 1)}>
              <ArrowRight size={18} />
            </IconButton>
          </div>
        </aside>
      </div>

      {confirmRemove && <ConfirmRemove source={confirmRemove} onCancel={() => setConfirmRemove(null)} onRemove={() => removeImage(confirmRemove)} />}
      {summary && (
        <Summary
          session={session}
          sessions={sessions}
          flagged={flagged.length}
          onRedo={redo}
          onFinish={finish}
          onBack={() => setSummary(false)}
        />
      )}
    </div>
  )
}

/**
 * A free drawing session afterwards: how long it was, its skill and note,
 * and the drawing itself (the canvas capture, or photos you add of a paper
 * drawing). There is no reference, so nothing to compare or tag.
 */
function FreeReview({ session }: { session: SessionRecord }) {
  const updateSession = useApp((s) => s.updateSession)
  const go = useApp((s) => s.go)
  const notify = useApp((s) => s.notify)
  const skills = useApp((s) => s.skills)
  const [sel, setSel] = useState(0)
  const [confirmRemove, setConfirmRemove] = useState<DrawingSource | null>(null)
  const drawings = session.drawings ?? []
  const shown = drawings[Math.min(sel, drawings.length - 1)]
  const label = (p: string, i: number) => session.labels?.[p]?.trim() || (i === 0 && session.plan.capture && p.includes('captures') ? 'Canvas capture' : `Drawing ${i + 1}`)

  const addPhotos = async () => {
    const picked = await window.api.pickPhotos()
    if (!picked.length) return
    const kept = await Promise.all(picked.map((p) => window.api.keepPhoto(session.id, p)))
    updateSession(session.id, (s) => ({ ...s, drawings: [...(s.drawings ?? []), ...kept] }))
    setSel(drawings.length + kept.length - 1)
  }

  const remove = (path: string) => {
    setConfirmRemove(null)
    const at = drawings.indexOf(path)
    updateSession(session.id, (s) => ({ ...s, drawings: (s.drawings ?? []).filter((d) => d !== path) }))
    setSel((v) => Math.max(0, Math.min(v, drawings.length - 2)))
    notify('Drawing removed.', {
      label: 'Undo',
      run: () =>
        updateSession(session.id, (s) => {
          const list = (s.drawings ?? []).filter((d) => d !== path)
          list.splice(Math.min(at, list.length), 0, path)
          return { ...s, drawings: list }
        })
    })
    setTimeout(() => {
      const cur = useApp.getState().sessions.find((x) => x.id === session.id)
      if (!cur || !filesInUse(cur).has(path)) void window.api.deleteSessionFile(path)
    }, 10_000)
  }

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div className="mr-auto">
          <h1 className="text-[17px] font-semibold">Free drawing</h1>
          <div className="text-[12.5px] text-muted">
            {new Date(session.startedAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            {', '}
            {formatDuration(session.activeMs / 1000)} of drawing
          </div>
        </div>
        <Button onClick={addPhotos} title="A photo of your drawing, for example of a paper page">
          <Camera size={16} /> Add photo
        </Button>
        <Button tone="primary" onClick={() => go({ name: 'history' })}>
          <Check size={16} /> Done
        </Button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-h-0 min-w-0 flex-col gap-3 p-4">
          {drawings.length > 1 && (
            <div role="tablist" aria-label="Drawings" className="inline-flex flex-wrap self-start rounded-md bg-surface p-0.5 ring-1 ring-line">
              {drawings.map((p, i) => (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={p === shown}
                  onClick={() => setSel(i)}
                  className={`h-8 rounded-[5px] px-3 text-[13px] ${p === shown ? 'bg-raised text-ink shadow-[inset_0_-2px_0_var(--blue)]' : 'text-muted hover:text-ink'}`}
                >
                  {label(p, i)}
                </button>
              ))}
            </div>
          )}
          {shown ? (
            <ZoomPane label={label(shown, drawings.indexOf(shown))} src={imageUrl(shown)} />
          ) : (
            <button
              type="button"
              onClick={addPhotos}
              className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-line px-6 text-center text-muted hover:border-muted hover:text-ink"
            >
              <Camera size={26} />
              {session.plan.capture ? 'The canvas couldn’t be captured this time. ' : 'No picture of this drawing. '}
              Click to add a photo of it, if you like.
            </button>
          )}
        </div>
        <aside aria-label="About this session" className="flex min-h-0 flex-col gap-5 overflow-y-auto border-l border-line p-5">
          {skills.length > 0 && (
            <label className="block">
              <span className="block pb-2 text-muted">Skill</span>
              <select
                value={knownSkill(skills, session.plan.skillId) ?? ''}
                onChange={(e) => {
                  const skillId = e.target.value || undefined
                  updateSession(session.id, (s) => ({ ...s, plan: { ...s.plan, skillId } }))
                }}
                className="h-9 w-full rounded-md bg-surface px-2.5 text-ink outline-none ring-1 ring-line focus:ring-blue"
              >
                <option value="">None</option>
                {skills.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block">
            <span className="block pb-2 text-muted">Note</span>
            <textarea
              value={session.note ?? ''}
              onChange={(e) => updateSession(session.id, (s) => ({ ...s, note: e.target.value }))}
              rows={5}
              placeholder="What you drew, what went well, what to try next"
              className="w-full resize-none rounded-md bg-surface p-2.5 text-ink outline-none ring-1 ring-line placeholder:text-muted/70 focus:ring-blue"
            />
          </label>
          <LinkedFiles links={session.links ?? []} update={(fn) => updateSession(session.id, (s) => ({ ...s, links: fn(s.links ?? []) }))} />
          <TimelapseButton session={session} className="self-start" />
          {shown && <FixCropButton sessionId={session.id} path={shown} className="self-start" />}
          {shown && (
            <Button tone="ghost" className="self-start" onClick={() => setConfirmRemove({ path: shown, label: label(shown, drawings.indexOf(shown)), kind: 'photo' })}>
              Remove this picture…
            </Button>
          )}
        </aside>
      </div>
      {confirmRemove && <ConfirmRemove source={confirmRemove} onCancel={() => setConfirmRemove(null)} onRemove={() => remove(confirmRemove.path)} />}
    </div>
  )
}

/** What this review found, next to how often each mistake usually shows up. */
function Summary({
  session,
  sessions,
  flagged,
  onRedo,
  onFinish,
  onBack
}: {
  session: SessionRecord
  sessions: SessionRecord[]
  flagged: number
  onRedo: () => void
  onFinish: () => void
  onBack: () => void
}) {
  const rows = mistakeSummary(session, sessions)
  const hasHistory = sessions.some((s) => s.reviewed && s.id !== session.id && s.startedAt < session.startedAt)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack()
      else if (e.key === 'Enter') onFinish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack, onFinish])

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-bg/70" role="dialog" aria-label="Review summary">
      <div className="w-[min(460px,90vw)] rounded-lg bg-surface p-6 shadow-[0_12px_40px_rgba(0,0,0,0.4)] ring-1 ring-line">
        <h2 className="text-[17px] font-semibold">Review done</h2>
        {rows.length ? (
          <>
            <p className="mt-1 text-muted">What you tagged this session{hasHistory ? ', and how often it usually comes up' : ''}:</p>
            <table className="mt-4 w-full">
              <tbody>
                {rows.map((r) => (
                  <tr key={r.mistake} className="border-t border-line">
                    <td className="py-2 first-letter:uppercase">{r.mistake}</td>
                    <td className="tnum py-2 text-right font-semibold">{r.count}×</td>
                    {hasHistory && (
                      <td className={`tnum w-36 py-2 text-right text-[12.5px] ${r.count > r.usual ? 'text-red' : 'text-muted'}`}>
                        usually {r.usual}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <p className="mt-1 text-muted">No mistakes tagged this time.</p>
        )}
        {flagged > 0 && (
          <p className="mt-4 text-muted">
            {flagged} {flagged === 1 ? 'pose is' : 'poses are'} flagged to draw again.
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button tone="ghost" onClick={onBack}>
            Back to review
          </Button>
          {flagged > 0 && (
            <Button onClick={onRedo}>
              <Redo size={16} /> Redo flagged ({flagged})
            </Button>
          )}
          <Button tone="primary" onClick={onFinish}>
            Finish
          </Button>
        </div>
      </div>
    </div>
  )
}
