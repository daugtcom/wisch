import { Link } from '@tanstack/react-router'
import { Credit } from './Credit'
import { changelog } from './changelog-parse'
import { Preferences, useT } from './preferences'
import { WischMark } from './WischMark'
import './styles/changelog.css'

export function Changelog() {
  const t = useT()
  return (
    <div className="changelog-page">
      <header className="changelog-bar">
        <Link className="wordmark" to="/start"><WischMark />Wisch</Link>
        <span className="changelog-bar-label">{t('Changelog', 'Änderungen')}</span>
        <span className="changelog-bar-space" />
        <Link className="changelog-back" to="/start">{t('Back', 'Zurück')}</Link>
        <Preferences compact />
      </header>
      <main className="changelog-main">
        <header className="changelog-intro">
          <h1>{t('Changelog', 'Änderungen')}</h1>
          <p>
            {t('What is new, changed or fixed in Wisch. The same list lives in CHANGELOG.md in the repository.', 'Was in Wisch neu ist, sich geändert hat oder behoben wurde. Dieselbe Liste steht in der CHANGELOG.md im Repository.')}
          </p>
        </header>
        {changelog.map(release => (
          <article key={release.version} className="changelog-release" aria-labelledby={`release-${release.version}`}>
            <header className="changelog-release-head">
              <h2 id={`release-${release.version}`}>{release.version}</h2>
              {release.date && <time dateTime={release.date}>{new Date(`${release.date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</time>}
            </header>
            {release.sections.map(section => (
              <section key={section.title} className="changelog-section">
                <h3>{section.title}</h3>
                <ul>
                  {section.items.map((item, index) => <li key={index}>{item}</li>)}
                </ul>
              </section>
            ))}
          </article>
        ))}
      </main>
      <footer className="changelog-foot">
        <Credit />
        <span>{t('Local. No account.', 'Lokal. Kein Konto.')}</span>
      </footer>
    </div>
  )
}
