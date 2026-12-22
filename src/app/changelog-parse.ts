import raw from '../../CHANGELOG.md?raw'

export interface ChangelogSection {
  title: string
  items: string[]
}

export interface ChangelogRelease {
  version: string
  date?: string
  sections: ChangelogSection[]
}

/** Parses the small Keep a Changelog markdown file into releases, sections and bullet items. */
export function parseChangelog(source: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = []
  let release: ChangelogRelease | undefined
  let section: ChangelogSection | undefined
  for (const line of source.split(/\r?\n/)) {
    const releaseMatch = /^##\s+(.+?)\s*$/.exec(line)
    if (releaseMatch) {
      const heading = releaseMatch[1]
      const parts = /^(.*?)\s*\((\d{4}-\d{2}-\d{2})\)\s*$/.exec(heading)
      release = parts ? { version: parts[1], date: parts[2], sections: [] } : { version: heading, sections: [] }
      releases.push(release)
      section = undefined
      continue
    }
    const sectionMatch = /^###\s+(.+?)\s*$/.exec(line)
    if (sectionMatch && release) {
      section = { title: sectionMatch[1], items: [] }
      release.sections.push(section)
      continue
    }
    const itemMatch = /^\s*[-*]\s+(.+?)\s*$/.exec(line)
    if (itemMatch && section) {
      section.items.push(itemMatch[1])
      continue
    }
    const continuation = /^\s{2,}(\S.*?)\s*$/.exec(line)
    if (continuation && section && section.items.length > 0) {
      section.items[section.items.length - 1] += ` ${continuation[1]}`
    }
  }
  return releases
}

export const changelog = parseChangelog(raw)
