import { describe, expect, it } from 'vitest';
import { recordSettings } from './record';
import { parseDocument } from './index';
import { readFileSync } from 'fs';

describe('recordSettings', () => {
  const readFile = (path: string) => readFileSync(path, 'utf8');

  it('no frontmatter at all', () => {
    const source = '# Hello\n\nSome text';
    const result = recordSettings(source, 'hello.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(true);
    expect(result.source).toBe('---\nprofile: null\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\n# Hello\n\nSome text');
  });

  it('empty frontmatter block', () => {
    const source = '---\n---\n# Title\nBody';
    const result = recordSettings(source, 'empty.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(true);
    expect(result.source).toBe('---\nprofile: null\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\n# Title\nBody');
  });

  it('partially filled frontmatter, profile missing', () => {
    const source = '---\nprofile: daugt\n---\n# Title\nBody';
    const result = recordSettings(source, 'partial.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(true);
    expect(result.source).toBe('---\nprofile: daugt\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\n# Title\nBody');
  });

  it('fully filled frontmatter, unchanged', () => {
    const source = '---\nprofile: daugt\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\n# Title\nBody';
    const result = recordSettings(source, 'full.md', {
      profile: 'daugt',
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(false);
    expect(result.source).toBe(source);
  });

  it('profile: null preserved', () => {
    const source = '---\nprofile: null\n---\n# Title\nBody';
    const result = recordSettings(source, 'null-profile.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(true);
    expect(result.source).toBe('---\nprofile: null\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\n# Title\nBody');
  });

  it('preserves CRLF line endings', () => {
    const source = '---\r\ntitle: "Offer: Alex"\r\n# comment\r\n\r\ntheme: classic\r\n---\r\nBody\r\n';
    const result = recordSettings(source, 'crlf.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(true);
    expect(result.source).toBe('---\r\ntitle: "Offer: Alex"\r\n# comment\r\n\r\ntheme: classic\r\nprofile: null\r\nlayout: plain\r\nlocale: en-GB\r\n---\r\nBody\r\n');
  });

  it('preserves comments and blank lines', () => {
    const source = '---\n# Comment\n\ntitle: "Offer: Alex"\n---\n# Another comment\n\nBody with --- markers\n';
    const result = recordSettings(source, 'comments.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(true);
    expect(result.source).toBe('---\n# Comment\n\ntitle: "Offer: Alex"\nprofile: null\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\n# Another comment\n\nBody with --- markers\n');
  });

  it('preserves key order and quoting', () => {
    const source = '---\n# Title\n\ntitle: "Offer: Alex"\n# Inline comment\n---\n# Body\nBody text\n';
    const result = recordSettings(source, 'order.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(true);
    expect(result.source).toBe('---\n# Title\n\ntitle: "Offer: Alex"\n# Inline comment\nprofile: null\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\n# Body\nBody text\n');
  });

  it('invalid YAML is untouched', () => {
    const source = '---\ntitle: [unclosed\n---\nBody';
    const result = recordSettings(source, 'bad.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(false);
    expect(result.source).toBe(source);
  });

  it('malformed YAML returns unchanged', () => {
    const source = '---\n- a\n- b\n---\nBody';
    const result = recordSettings(source, 'list.md', {
      profile: null,
      theme: 'classic',
      layout: 'plain',
      locale: 'en-GB',
    });
    expect(result.changed).toBe(false);
    expect(result.source).toBe(source);
  });

  it('quotes names YAML would read as numbers or booleans', () => {
    const { source } = recordSettings('Body', 'a.md', { profile: '2026', theme: 'yes', layout: 'plain', locale: 'en-GB' });
    const reparsed = parseDocument(source, 'a.md');
    expect(reparsed.data.profile).toBe('2026');
    expect(reparsed.data.theme).toBe('yes');
  });
});
