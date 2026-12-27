import { useCallback, useEffect, useRef, useState } from 'react'
import type { StorageProvider } from '../../core/storage'
import type { WorkspaceIndex } from '../../core-wasm/workspace'
import {
  createWebMcpBridge,
  type AgentEditEvent,
  type BridgeState,
  type UndoResult,
  type WebMcpBridge,
} from './bridge'
import { createAgentEngine } from './render'

const EMPTY: BridgeState = {
  supported: false,
  connected: false,
  activity: [],
  lastEdit: null,
  preparedExport: null,
}

export interface AgentBridgeView extends BridgeState {
  undoLastEdit: () => Promise<UndoResult>
  expirePreparedExport: () => boolean
  subscribeEdits: (listener: (edit: AgentEditEvent) => void) => () => void
  /** Lets the open document save pending edits before an agent tool runs. */
  registerFlush: (flush: (() => Promise<unknown>) | null) => void
}

/**
 * Keeps one WebMCP bridge alive while a workspace is open. Without WebMCP the
 * bridge still exists (unsupported) and everything else keeps working.
 */
export function useAgentBridge(provider: StorageProvider, index: WorkspaceIndex): AgentBridgeView {
  const [state, setState] = useState<BridgeState>(EMPTY)
  const bridgeRef = useRef<WebMcpBridge | null>(null)
  const editListeners = useRef(new Set<(edit: AgentEditEvent) => void>())
  const flushRef = useRef<(() => Promise<unknown>) | null>(null)

  const subscribeEdits = useCallback((listener: (edit: AgentEditEvent) => void) => {
    editListeners.current.add(listener)
    return () => { editListeners.current.delete(listener) }
  }, [])

  const registerFlush = useCallback((flush: (() => Promise<unknown>) | null) => {
    flushRef.current = flush
  }, [])

  useEffect(() => {
    const bridge = createWebMcpBridge({
      provider,
      index,
      ...createAgentEngine(provider, typeof navigator === 'undefined' ? 'en' : navigator.language),
      browserLocale: typeof navigator === 'undefined' ? undefined : navigator.language,
      beforeToolCall: async () => { await flushRef.current?.() },
    })
    bridgeRef.current = bridge
    setState(bridge.getSnapshot())
    const unsubscribe = bridge.subscribe(() => setState(bridge.getSnapshot()))
    const stopEdits = bridge.subscribeEdits(edit => {
      for (const listener of editListeners.current) listener(edit)
    })
    return () => {
      unsubscribe()
      stopEdits()
      bridge.dispose()
      bridgeRef.current = null
    }
  }, [provider, index])

  const undoLastEdit = useCallback(() => {
    const bridge = bridgeRef.current
    return bridge
      ? bridge.undoLastEdit()
      : Promise.resolve({ ok: false, message: 'There is no agent edit to undo.' })
  }, [])

  const expirePreparedExport = useCallback(() => bridgeRef.current?.expirePreparedExport() ?? false, [])

  return { ...state, undoLastEdit, expirePreparedExport, subscribeEdits, registerFlush }
}
