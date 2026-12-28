import { describe, expect, it } from 'vitest';
import { MemoryWorkspace } from '../storage/memory';
import { readText, writeText } from '../storage/provider';
import { createFromTemplate, duplicateDocument, removeTemplateField, saveAsTemplate, setTemplateField } from './templates';

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: any }): T {
  if (!result.ok) throw new Error(`Unexpected error: ${JSON.stringify(result.error)}`);
  return result.value;
}

const NDA_TEMPLATE = `---
title: Mutual NDA
counterparty:
  name:
  address:
term_months: 24
---
This agreement is made between {{ profile.name }} and {{ counterparty.name }}, {{ counterparty.address }}.
Confidentiality lasts {{ term_months }} months.
`;

const makeWorkspace = (files: Record<string, string> = {}) => {
  const workspace = new MemoryWorkspace(files);
  return { workspace, provider: workspace.open() };
};

describe('createFromTemplate', () => {
  it('returns missing-template when the template does not exist', async () => {
    const { provider } = makeWorkspace();
    const result = await createFromTemplate(provider, 'nonexistent', 'docs/test.md');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({ code: 'missing-template', path: 'templates/nonexistent.md' });
    }
  });

  it('copies the template byte-for-byte and adds template: <id> at the end of the frontmatter', async () => {
    const { provider } = makeWorkspace({ 'templates/nda.md': NDA_TEMPLATE });
    const result = await createFromTemplate(provider, 'nda', 'docs/test.md');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'docs/test.md')).text;
    const expectedText = NDA_TEMPLATE.replace('term_months: 24\n', 'term_months: 24\ntemplate: nda\n');
    expect(text).toBe(expectedText);
  });

  it('replaces an existing template: value', async () => {
    const { provider } = makeWorkspace({ 'templates/nda.md': '---\ntemplate: old\ntitle: X\n---\nBody' });
    const result = await createFromTemplate(provider, 'nda', 'docs/test.md');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'docs/test.md')).text;
    expect(text).toBe('---\ntemplate: nda\ntitle: X\n---\nBody');
  });

  it('creates a frontmatter block when the template has none', async () => {
    const { provider } = makeWorkspace({ 'templates/plain.md': '# Hello\n\nBody' });
    const result = await createFromTemplate(provider, 'plain', 'docs/plain.md');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'docs/plain.md')).text;
    expect(text).toBe('---\ntemplate: plain\n---\n# Hello\n\nBody');
  });

  it('preserves CRLF line endings', async () => {
    const { provider } = makeWorkspace({ 'templates/crlf.md': '---\r\ntitle: X\r\n---\r\nBody' });
    const result = await createFromTemplate(provider, 'crlf', 'docs/crlf.md');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'docs/crlf.md')).text;
    expect(text).toBe('---\r\ntitle: X\r\ntemplate: crlf\r\n---\r\nBody');
  });

  it('returns target-exists when the target already exists', async () => {
    const { provider } = makeWorkspace({ 'templates/nda.md': NDA_TEMPLATE, 'docs/test.md': 'existing' });
    const result = await createFromTemplate(provider, 'nda', 'docs/test.md');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({ code: 'target-exists', path: 'docs/test.md' });
    }
  });

  it('editing template after creation leaves the created document unchanged', async () => {
    const { provider } = makeWorkspace({ 'templates/nda.md': '---\ntitle: X\n---\nBody' });
    // Create document from template
    await createFromTemplate(provider, 'nda', 'docs/test.md');
    const originalContent = unwrap(await readText(provider, 'docs/test.md'));

    // Simulate editing the template file
    const templatePath = 'templates/nda.md';
    const templateContent = unwrap(await readText(provider, templatePath));
    const modifiedTemplate = templateContent.text.replace('nda', 'updated');
    await writeText(provider, templatePath, modifiedTemplate);

    // Document should remain unchanged
    const testDoc = unwrap(await readText(provider, 'docs/test.md'));
    expect(testDoc.text).toBe(originalContent.text);
  });
});

describe('duplicateDocument', () => {
  it('copies the source byte-for-byte', async () => {
    const { provider } = makeWorkspace({ 'docs/a.md': 'Hello' });
    const result = await duplicateDocument(provider, 'docs/a.md', 'docs/b.md');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'docs/b.md')).text;
    expect(text).toBe('Hello');
  });

  it('keeps the template: field unchanged', async () => {
    const { provider } = makeWorkspace({ 'docs/a.md': '---\ntemplate: nda\ntitle: X\n---\nBody' });
    const result = await duplicateDocument(provider, 'docs/a.md', 'docs/b.md');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'docs/b.md')).text;
    expect(text).toBe('---\ntemplate: nda\ntitle: X\n---\nBody');
  });

  it('returns target-exists when the target already exists', async () => {
    const { provider } = makeWorkspace({ 'docs/a.md': 'Hello', 'docs/b.md': 'x' });
    const result = await duplicateDocument(provider, 'docs/a.md', 'docs/b.md');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({ code: 'target-exists', path: 'docs/b.md' });
    }
  });
});

describe('saveAsTemplate', () => {
  it('copies the document to templates/<id>.md and removes the template: line', async () => {
    const { provider } = makeWorkspace({ 'docs/a.md': '---\ntemplate: nda\ntitle: X\n---\nBody' });
    const result = await saveAsTemplate(provider, 'docs/a.md', 'nda');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'templates/nda.md')).text;
    expect(text).toBe('---\ntitle: X\n---\nBody');
  });

  it('removes only the template: line, keeping everything else', async () => {
    const { provider } = makeWorkspace({ 'docs/a.md': '---\n# Comment\ntitle: X\n---\nBody' });
    const result = await saveAsTemplate(provider, 'docs/a.md', 'nda');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'templates/nda.md')).text;
    expect(text).toBe('---\n# Comment\ntitle: X\n---\nBody');
  });

  it('returns target-exists when the template file already exists', async () => {
    const { provider } = makeWorkspace({ 'docs/a.md': 'Hello', 'templates/nda.md': 'x' });
    const result = await saveAsTemplate(provider, 'docs/a.md', 'nda');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({ code: 'target-exists', path: 'templates/nda.md' });
    }
  });
});

describe('setTemplateField and removeTemplateField (pure)', () => {
  it('setTemplateField adds template: at the end of existing frontmatter', async () => {
    const src = '---\ntitle: X\n---\nBody';
    expect(await setTemplateField(src, 'nda')).toBe('---\ntitle: X\ntemplate: nda\n---\nBody');
  });

  it('setTemplateField replaces existing template value', async () => {
    const src = '---\ntitle: X\ntemplate: old\n---\nBody';
    expect(await setTemplateField(src, 'nda')).toBe('---\ntitle: X\ntemplate: nda\n---\nBody');
  });

  it('setTemplateField creates frontmatter when none exists', async () => {
    expect(await setTemplateField('# Hello\n', 'nda')).toBe('---\ntemplate: nda\n---\n# Hello\n');
  });

  it('removeTemplateField removes only the template: line', async () => {
    const src = '---\ntitle: X\ntemplate: nda\n---\nBody';
    expect(await removeTemplateField(src)).toBe('---\ntitle: X\n---\nBody');
  });

  it('removeTemplateField does nothing when no template: line', async () => {
    const src = '---\ntitle: X\n---\nBody';
    expect(await removeTemplateField(src)).toBe('---\ntitle: X\n---\nBody');
  });
});

describe('template field only at the top of the frontmatter', () => {
  it('saveAsTemplate keeps body lines that start with template:', async () => {
    const body = 'Intro\ntemplate: keep this line\n  template: and this\n';
    const { provider } = makeWorkspace({ 'docs/a.md': `---\ntemplate: nda\ntitle: X\n---\n${body}` });
    const result = await saveAsTemplate(provider, 'docs/a.md', 'nda');
    expect(result.ok).toBe(true);
    const text = unwrap(await readText(provider, 'templates/nda.md')).text;
    expect(text).toBe(`---\ntitle: X\n---\n${body}`);
  });

  it('removeTemplateField keeps a nested template: key', async () => {
    const src = '---\nemail:\n  template: reminder\ntemplate: nda\n---\nBody\n';
    expect(await removeTemplateField(src)).toBe('---\nemail:\n  template: reminder\n---\nBody\n');
  });

  it('removeTemplateField removes every line of a multi-line value', async () => {
    const src = '---\ntemplate: >-\n  nda\n\n  long\ntitle: X\n---\nBody';
    expect(await removeTemplateField(src)).toBe('---\ntitle: X\n---\nBody');
    const list = '---\ntemplate:\n- a\n- b\ntitle: X\n---\nBody';
    expect(await removeTemplateField(list)).toBe('---\ntitle: X\n---\nBody');
  });

  it('removeTemplateField keeps CRLF line breaks', async () => {
    const src = '---\r\ntemplate: nda\r\ntitle: X\r\n---\r\ntemplate: body\r\n';
    expect(await removeTemplateField(src)).toBe('---\r\ntitle: X\r\n---\r\ntemplate: body\r\n');
  });

  it('setTemplateField leaves a nested template: key alone and adds the top-level field', async () => {
    const src = '---\nemail:\n  template: reminder\n---\nBody\n';
    expect(await setTemplateField(src, 'nda')).toBe('---\nemail:\n  template: reminder\ntemplate: nda\n---\nBody\n');
  });

  it('setTemplateField replaces a multi-line value completely', async () => {
    const src = '---\ntemplate: >-\n  old\n  name\ntitle: X\n---\nBody';
    expect(await setTemplateField(src, 'nda')).toBe('---\ntemplate: nda\ntitle: X\n---\nBody');
  });
});

describe('byte order mark preservation', () => {
  it('keeps the byte order mark in a document created from a template', async () => {
    const template = '\uFEFF---\ntitle: NDA\n---\nBody\n';
    const { provider } = makeWorkspace({ 'templates/nda.md': template });
    const result = await createFromTemplate(provider, 'nda', 'docs/test.md');
    expect(result.ok).toBe(true);
    expect(unwrap(await readText(provider, 'docs/test.md')).text).toBe('\uFEFF---\ntitle: NDA\ntemplate: nda\n---\nBody\n');
    const bytes = await provider.read('docs/test.md');
    expect(bytes.ok).toBe(true);
    if (bytes.ok) expect(Array.from(bytes.value.bytes.slice(0, 3))).toEqual([0xEF, 0xBB, 0xBF]);
  });

  it('keeps the byte order mark when duplicating and saving a template', async () => {
    const source = '\uFEFF---\ntitle: X\ntemplate: old\n---\nBody\n';
    const { provider } = makeWorkspace({ 'docs/a.md': source });

    const duplicated = await duplicateDocument(provider, 'docs/a.md', 'docs/b.md');
    expect(duplicated.ok).toBe(true);
    expect(unwrap(await readText(provider, 'docs/b.md')).text).toBe(source);

    const saved = await saveAsTemplate(provider, 'docs/a.md', 'nda');
    expect(saved.ok).toBe(true);
    expect(unwrap(await readText(provider, 'templates/nda.md')).text).toBe('\uFEFF---\ntitle: X\n---\nBody\n');
  });

  it('keeps the byte order mark in the pure template field helpers', async () => {
    expect(await setTemplateField('\uFEFF---\ntitle: X\n---\nBody', 'nda')).toBe('\uFEFF---\ntitle: X\ntemplate: nda\n---\nBody');
    expect(await setTemplateField('\uFEFFBody', 'nda')).toBe('\uFEFF---\ntemplate: nda\n---\nBody');
    expect(await removeTemplateField('\uFEFF---\ntemplate: nda\ntitle: X\n---\nBody')).toBe('\uFEFF---\ntitle: X\n---\nBody');
  });
});
