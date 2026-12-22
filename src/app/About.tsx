import { Link } from '@tanstack/react-router'
import { Credit } from './Credit'
import { Preferences, useT } from './preferences'
import { WischMark } from './WischMark'

/** What Wisch is, set like the colophon of a well-printed essay: entry, specimen, sum, plates. */
export function About() {
  const t = useT()

  const plates = [
    {
      figure: <span className="plate-glyph plate-glyph-code" data-glyph="#" />,
      title: t('Write plainly', 'Einfach schreiben'),
      text: t('Markdown or plain text, by hand or by assistant.', 'Markdown oder reiner Text, von Hand oder vom Assistenten.'),
    },
    {
      figure: (
        <>
          <span className="plate-glyph" data-glyph="0" />
          <span className="plate-note">{t('uploads', 'Uploads')}</span>
        </>
      ),
      title: t('Kept on your device', 'Bleibt auf deinem Gerät'),
      text: t('In this browser or a folder you choose. No account.', 'In diesem Browser oder einem Ordner deiner Wahl. Kein Konto.'),
    },
    {
      figure: (
        <svg className="plate-versions" viewBox="0 0 240 72">
          <path className="line" d="M4 60h232" />
          <path className="arc" d="M228 50C200 6 100 6 66 50M74.3 46.6 66 50l1.2-8.9" />
          {[12, 66, 120, 174, 228].map(x => <circle key={x} cx={x} cy={60} r={4.5} />)}
        </svg>
      ),
      title: t('Every draft kept', 'Jeder Entwurf bleibt'),
      text: t('Compare any two. Bring back a sentence.', 'Zwei Fassungen vergleichen. Einen Satz zurückholen.'),
    },
    {
      figure: (
        <span className="plate-file">
          <b>AGENTS.md</b>
          <i /><i /><i style={{ width: '64%' }} />
        </span>
      ),
      title: t('Ready for assistants', 'Bereit für Assistenten'),
      text: t('The rules in every folder. Live edits through WebMCP.', 'Die Regeln in jedem Ordner. Live-Änderungen über WebMCP.'),
    },
  ]

  return (
    <div className="about">
      <header className="about-bar">
        <Link className="wordmark" to="/"><WischMark />Wisch</Link>
        <span className="about-bar-label">{t('About', 'Über Wisch')}</span>
        <Link className="about-back" to="/">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M11.5 7h-9M6 3.5 2.5 7 6 10.5" />
          </svg>
          {t('Back', 'Zurück')}
        </Link>
        <Preferences compact />
      </header>

      <main className="about-main">
        <section className="about-entry" aria-labelledby="about-title">
          <p className="about-kicker">{t('About', 'Über')}</p>
          <h1 className="about-headword" id="about-title">
            <span className="visually-hidden">{t('About ', 'Über ')}</span>Wisch
          </h1>
          <p className="about-grammar">
            <span>[vɪʃ]</span>
            <i>{t('noun, Austrian, colloquial', 'der; österreichisch, umgangssprachlich')}</i>
          </p>
          <ol className="about-senses">
            <li>{t('A piece of paperwork: a sheet, a form, a letter. Usually said with a shrug.', 'Ein Stück Papier: ein Blatt, ein Formular, ein Schreiben. Meist mit einem Schulterzucken gesagt.')}</li>
            <li>{t('A quick stroke; a swipe of the hand.', 'Ein schneller Strich; eine flüchtige Handbewegung.')}</li>
          </ol>
          <p className="about-lead">
            {t(
              'Wisch is a small tool for the first sense, made in the spirit of the second. You write plain text, and with one quick stroke it becomes a properly typeset PDF: letters, offers, proposals and agreements, for yourself or for a small business.',
              'Wisch ist ein kleines Werkzeug für die erste Bedeutung, gemacht im Sinn der zweiten. Du schreibst reinen Text, und mit einem schnellen Strich wird daraus ein sauber gesetztes PDF: Briefe, Angebote, Konzepte und Verträge, privat oder für ein kleines Unternehmen.',
            )}
          </p>
        </section>

        <Specimen />

        <section className="about-does" aria-labelledby="does-title">
          <h2 className="about-kicker" id="does-title">{t('What Wisch does', 'Was Wisch macht')}</h2>

          <div className="about-formula">
            <p className="visually-hidden">
              {t(
                'Plain text you write, plus a profile, a theme and a layout you set once, makes a PDF you send.',
                'Text, den du schreibst, plus Profil, Theme und Layout, einmal eingerichtet, ergibt ein PDF, das du verschickst.',
              )}
            </p>
            <div className="formula" aria-hidden="true">
              <span className="formula-term">
                <span className="formula-word">Text</span>
                <span className="formula-note">{t('you write', 'du schreibst')}</span>
              </span>
              <span className="formula-op" data-glyph="+" />
              <span className="formula-term">
                <span className="formula-stack">
                  <span>{t('Profile', 'Profil')}</span>
                  <span>Theme</span>
                  <span>Layout</span>
                </span>
                <span className="formula-note">{t('set once', 'einmal eingerichtet')}</span>
              </span>
              <span className="formula-op" data-glyph="=" />
              <span className="formula-term">
                <span className="formula-word">PDF</span>
                <span className="formula-note">{t('you send', 'du verschickst')}</span>
              </span>
            </div>
          </div>

          <ol className="about-plates">
            {plates.map((plate, index) => (
              <li key={plate.title}>
                <span className="plate-number" aria-hidden="true">{['i', 'ii', 'iii', 'iv'][index]}</span>
                <div className="plate-figure" aria-hidden="true">{plate.figure}</div>
                <h3>{plate.title}</h3>
                <p>{plate.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="about-colophon" aria-labelledby="colophon-title">
          <WischMark />
          <h2 className="about-kicker" id="colophon-title">{t('Colophon', 'Kolophon')}</h2>
          <p className="about-motto" lang="de">Jeder Wisch ein Meisterwerk.</p>
          <p className="about-imprint">{t('Typeset with Typst in your browser. Works offline; local use is free.', 'Mit Typst direkt im Browser gesetzt. Funktioniert offline; die lokale Nutzung ist kostenlos.')}</p>
          <Link className="button" data-variant="primary" to="/start">{t('Start a document', 'Dokument beginnen')}</Link>
        </section>
      </main>

      <footer className="about-foot">
        <Credit />
        <span className="about-foot-links">
          <Link to="/changelog">{t('Changelog', 'Änderungen')}</Link>
          <span>{t('Local. No account.', 'Lokal. Kein Konto.')}</span>
        </span>
      </footer>
    </div>
  )
}

/** Plain text on the left, the typeset page on the right, joined by one stroke. */
function Specimen() {
  const t = useT()
  return (
    <figure className="about-specimen" aria-labelledby="specimen-caption">
      <div className="about-desk" aria-hidden="true">
        <div className="about-source">
          <span className="about-file">{t('offer.md', 'angebot.md')}</span>
          <pre>
            <span className="syntax">---</span>{'\n'}
            <span className="key">to:</span> Orchard &amp; Co.{'\n'}
            <span className="key">date:</span> {t('21 December 2026', '21. Dezember 2026')}{'\n'}
            <span className="syntax">---</span>{'\n'}
            {'\n'}
            <span className="syntax"># </span>{t('Offer for a new website', 'Angebot für eine neue Website')}{'\n'}
            {'\n'}
            {t('Dear Ms Berger,', 'Liebe Frau Berger,')}{'\n'}
            {'\n'}
            {t('thank you for the brief.', 'danke für das Briefing.')}{'\n'}
            {t('We propose ', 'Wir schlagen ')}<span className="syntax">**</span>{t('two phases', 'zwei Phasen')}<span className="syntax">**</span>{t(':', ' vor:')}{'\n'}
            {'\n'}
            <span className="syntax">- </span>{t('Discovery and drafts', 'Konzept und Entwürfe')}{'\n'}
            <span className="syntax">- </span>{t('Build and launch', 'Umsetzung und Start')}
          </pre>
        </div>

        <svg className="about-stroke" viewBox="0 0 120 60" fill="none" preserveAspectRatio="xMidYMid meet">
          <path pathLength="1" d="M6 40 C 24 14, 44 12, 58 28 S 92 46, 112 20" />
          <path pathLength="1" className="about-stroke-tip" d="M101 18.5 112 20 108.5 30.5" />
        </svg>

        <div className="about-page">
          <div className="about-paper">
            <div className="paper-letterhead">
              <span>Studio Hofer</span>
              <span>Wien</span>
            </div>
            <div className="paper-meta">
              <span>Orchard &amp; Co.</span>
              <span>{t('21 December 2026', '21. Dezember 2026')}</span>
            </div>
            <p className="paper-title">{t('Offer for a new website', 'Angebot für eine neue Website')}</p>
            <p className="paper-text">{t('Dear Ms Berger,', 'Liebe Frau Berger,')}</p>
            <p className="paper-text">
              {t('thank you for the brief. We propose ', 'danke für das Briefing. Wir schlagen ')}
              <b>{t('two phases', 'zwei Phasen')}</b>{t(':', ' vor:')}
            </p>
            <ul className="paper-list">
              <li>{t('Discovery and drafts', 'Konzept und Entwürfe')}</li>
              <li>{t('Build and launch', 'Umsetzung und Start')}</li>
            </ul>
            <div className="paper-rules">
              <span /><span /><span /><span style={{ width: '62%' }} />
            </div>
            <div className="paper-rules">
              <span /><span style={{ width: '78%' }} />
            </div>
            <div className="paper-foot"><span>1 / 2</span></div>
          </div>
          <span className="about-file">{t('offer.pdf', 'angebot.pdf')}</span>
        </div>
      </div>
      <figcaption id="specimen-caption" className="about-caption">
        {t('Fig. 1. The same words, before and after a Wisch.', 'Abb. 1. Dieselben Worte, vor und nach einem Wisch.')}
      </figcaption>
    </figure>
  )
}
