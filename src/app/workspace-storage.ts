import { createContext } from 'react'

/** Prefix for persistent document state in the open workspace, if it has a safe identity. */
export const WorkspaceStorage = createContext<string | undefined>(undefined)
