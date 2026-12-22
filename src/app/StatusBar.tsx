import { Dialog } from '@base-ui/react/dialog'
import { Popover } from '@base-ui/react/popover'
import { useState } from 'react'
import type { HistoryEntry } from '../core/history'
import { AgentActivityList } from './agent/AgentControls'
import type { AgentActivityEntry } from './agent/bridge'
import { Credit } from './Credit'
import { HistoryIcon } from './icons'
import { ProblemsPopover } from './ProblemsPopover'
import type { Problem } from './problems'
import { sentEntryDate } from './sent'
import type { SaveState } from './useDocument'
import { Preferences, useT } from './preferences'

function saveLabel(state: SaveState, t: ReturnType<typeof useT>) {
  switch (state) {
    case 'saved': return t('Saved', 'Gespeichert')
    case 'unsaved': return t('Unsaved', 'Ungespeichert')
    case 'saving': return t('Saving…', 'Speichern…')
    case 'updated-outside': return t('Updated outside Wisch', 'Außerhalb von Wisch geändert')
    case 'conflict': return t('Conflict', 'Konflikt')
    case 'deleted': return t('Deleted outside Wisch', 'Außerhalb von Wisch gelöscht')
    case 'failed': return t('Not saved', 'Nicht gespeichert')
  }
}

export interface AgentStatus {
  connected: boolean
  activity: readonly AgentActivityEntry[]
}

function AgentStatusView({ agent }: { agent?: AgentStatus }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const connected = Boolean(agent?.connected)
  return (
    <>
      <button
        className="status-agent status-agent-button"
        type="button"
        data-connected={connected ? '' : undefined}
        title={t('AI agents and WebMCP', 'KI-Agenten und WebMCP')}
        onClick={() => setOpen(true)}
      >
        {connected ? t('Agent connected', 'Agent verbunden') : t('No agent connected', 'Kein Agent verbunden')}
      </button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup className="dialog agent-dialog" aria-labelledby="agent-dialog-title">
            <div>
              <p className="preferences-kicker">{t('WebMCP', 'WebMCP')}</p>
              <Dialog.Title className="dialog-title" id="agent-dialog-title">
                {connected ? t('Agent activity', 'Agent-Aktivität') : t('AI agents', 'KI-Agenten')}
              </Dialog.Title>
            </div>
            {connected ? (
              <>
                <Dialog.Description className="dialog-text">
                  {t('Connected through WebMCP. Every edit is recorded in history and can be undone.', 'Über WebMCP verbunden. Jede Änderung landet im Verlauf und kann rückgängig gemacht werden.')}
                </Dialog.Description>
                <AgentRunStats activity={agent?.activity ?? []} />
                <section className="agent-dialog-section">
                  <h3>{t('Recent actions', 'Letzte Aktionen')}</h3>
                  <div className="agent-dialog-activity">
                    <AgentActivityList activity={agent?.activity ?? []} />
                  </div>
                </section>
              </>
            ) : (
              <>
                <Dialog.Description className="dialog-text">
                  {t('Wisch can work with AI assistants in two ways. Nothing is uploaded either way.', 'Wisch kann auf zwei Arten mit KI-Assistenten zusammenarbeiten. In beiden Fällen wird nichts hochgeladen.')}
                </Dialog.Description>
                <section className="agent-dialog-section">
                  <h3>{t('In this tab with WebMCP', 'In diesem Tab mit WebMCP')}</h3>
                  <p>
                    {t('Open Wisch in a browser or extension that supports WebMCP and ask your assistant to use the tools offered by this tab. It can read and edit the workspace files with 12 version-checked tools. Every action appears here, and edits can be undone.', 'Öffne Wisch in einem Browser oder einer Erweiterung mit WebMCP und bitte deinen Assistenten, die Werkzeuge dieses Tabs zu verwenden. Er kann die Dateien des Arbeitsbereichs mit 12 versionsgeprüften Werkzeugen lesen und bearbeiten. Jede Aktion erscheint hier, und Änderungen lassen sich rückgängig machen.')}
                  </p>
                </section>
                <section className="agent-dialog-section">
                  <h3>{t('In a local folder (Chromium only)', 'In einem lokalen Ordner (nur Chromium)')}</h3>
                  <p>
                    {t('This is the best setup for coding agents: the plain Markdown files live on disk, so the assistant can read the whole workspace directly and has the full context. Set up for agents writes an AGENTS.md with the Wisch format guide and tells the assistant to inspect profiles, templates, layouts, themes and wisch.json directly, so the file stays valid as the workspace changes. Opening local folders uses the File System Access API, which currently works only in Chromium browsers such as Chrome and Edge.', 'Das ist die beste Umgebung für Programmier-Agenten: Die einfachen Markdown-Dateien liegen auf der Festplatte, sodass der Assistent den ganzen Arbeitsbereich direkt lesen und den vollen Kontext nutzen kann. „Für Agenten einrichten“ schreibt eine AGENTS.md mit der Wisch-Formatbeschreibung und weist den Assistenten an, Profile, Vorlagen, Layouts, Designs und wisch.json direkt zu prüfen, damit die Datei gültig bleibt, wenn sich der Arbeitsbereich ändert. Das Öffnen lokaler Ordner nutzt die File System Access API, die derzeit nur in Chromium-Browsern wie Chrome und Edge funktioniert.')}
                  </p>
                </section>
                <section className="agent-dialog-section">
                  <h3>{t('Copy for AI and Paste from AI', 'Für KI kopieren und von KI einfügen')}</h3>
                  <p>
                    {t('Works in every browser: Copy for AI hands the document, its fields and the format guide to any assistant, and Paste from AI brings the answer back after validation.', 'Funktioniert in jedem Browser: „Für KI kopieren“ übergibt Dokument, Felder und Formatbeschreibung an jeden Assistenten, und „Von KI einfügen“ holt die Antwort nach der Prüfung zurück.')}
                  </p>
                </section>
              </>
            )}
            <div className="dialog-actions">
              <Dialog.Close className="button" type="button">{t('Close', 'Schließen')}</Dialog.Close>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}

function AgentRunStats({ activity }: { activity: NonNullable<AgentStatus['activity']> }) {
  const t = useT()
  const edits = activity.filter(entry => ['create_document', 'write_document', 'replace_text', 'set_field'].includes(entry.tool)).length
  const failed = activity.filter(entry => entry.status === 'error').length
  const last = activity.reduce<number | undefined>((latest, entry) => latest === undefined || entry.at > latest ? entry.at : latest, undefined)
  const lastLabel = last === undefined ? t('None yet', 'Noch keine') : new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(last))
  return (
    <dl className="agent-stats">
      <div><dt>{t('Actions', 'Aktionen')}</dt><dd>{activity.length}</dd></div>
      <div><dt>{t('Document edits', 'Dokumentänderungen')}</dt><dd>{edits}</dd></div>
      <div><dt>{t('Failed', 'Fehlgeschlagen')}</dt><dd>{failed}</dd></div>
      <div><dt>{t('Last action', 'Letzte Aktion')}</dt><dd>{lastLabel}</dd></div>
    </dl>
  )
}

export function StatusBar({ workspace, problems, save, sent, agent, problemsOpen = false, onProblemsOpenChange, onSelectProblem, onOpenHistory }: {
  workspace?: string
  problems?: readonly Problem[]
  save?: SaveState
  /** Latest `sent` history entry, shown as "Sent <date>". */
  sent?: HistoryEntry | null
  agent?: AgentStatus
  problemsOpen?: boolean
  onProblemsOpenChange?: (open: boolean) => void
  onSelectProblem?: (problem: Problem) => void
  /** Opens the History panel; omitted on screens without an open document. */
  onOpenHistory?: () => void
}) {
  const t = useT()
  const errors = problems?.filter(problem => problem.severity === 'error').length ?? 0
  const count = problems?.length ?? 0
  return (
    <footer className="statusbar">
      <div className="status-left">
        <span className="status-save" role="status" data-state={save}>
          {save ? saveLabel(save, t) : ''}
        </span>
        {problems !== undefined && count > 0 && (
          <Popover.Root open={problemsOpen} onOpenChange={onProblemsOpenChange}>
            <Popover.Trigger
              className="status-count status-count-button"
              data-severity={errors ? 'error' : 'warning'}
              title={t('Open problems', 'Probleme öffnen')}
            >
              <span className="status-dot" aria-hidden="true" />
              {count === 1 ? t('1 problem', '1 Problem') : t(`${count} problems`, `${count} Probleme`)}
            </Popover.Trigger>
            <ProblemsPopover
              open={problemsOpen}
              problems={problems}
              onSelect={problem => onSelectProblem?.(problem)}
              side="top"
              align="start"
            />
          </Popover.Root>
        )}
        {sent && (
          <span className="status-sent" title={sent.note ?? sent.name}>
            {sentEntryDate(sent) ? t(`Sent ${sentEntryDate(sent)}`, `Gesendet am ${sentEntryDate(sent)}`) : t('Sent', 'Gesendet')}
          </span>
        )}
        {onOpenHistory && (
          <button
            className="status-history"
            type="button"
            title={t('History', 'Verlauf')}
            onClick={onOpenHistory}
          >
            <HistoryIcon />
            <span className="status-history-label">{t('History', 'Verlauf')}</span>
          </button>
        )}
      </div>
      <div className="status-right">
        <AgentStatusView agent={agent} />
        <span className="status-divider" aria-hidden="true" />
        <Credit />
        <span className="status-divider" aria-hidden="true" />
        <Preferences compact workspace={workspace} />
      </div>
    </footer>
  )
}
