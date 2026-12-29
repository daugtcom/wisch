import { useEffect, useState, type ReactNode } from 'react'
import { LOCAL_UI, startSession } from '../storage/local-ui'
import { LoadingScreen } from './LoadingScreen'
import { useT } from './preferences'

/**
 * In `wisch ui`, shows the app only once this tab may use the folder, so that
 * nothing is read from browser storage before the folder is known.
 */
export function LocalSession({ children }: { children: ReactNode }) {
  const t = useT()
  const [access, setAccess] = useState<boolean | undefined>(LOCAL_UI ? undefined : true)

  useEffect(() => {
    if (LOCAL_UI) void startSession().then(setAccess)
  }, [])

  if (access) return children
  if (access === undefined) return <LoadingScreen />
  return (
    <main className="notice">
      <h1 className="notice-title">{t('This tab has no access to the folder', 'Dieser Tab hat keinen Zugriff auf den Ordner')}</h1>
      <p className="notice-text">{t('Each address from Wisch works once, in one tab. Run “wisch ui” again and use the address it prints.', 'Jede Adresse von Wisch funktioniert einmal, in einem Tab. Starte „wisch ui“ erneut und verwende die ausgegebene Adresse.')}</p>
    </main>
  )
}
