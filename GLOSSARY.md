# Wisch

Wisch helps people and their assistants prepare personal and business documents.

## Language

**Profile**:
The facts about a person or organization who sends documents, such as name, address and legal numbers. It suggests a theme. A draft keeps its chosen profile and reflects updates to that profile’s details.

**Workspace**:
A folder of documents, profiles, themes, layouts and templates. It can live in the browser or on disk, with the same files either way.

**Storage provider**:
Where a workspace's files live, such as the browser, a local folder or a cloud service. It only lists, reads, writes, deletes and watches files.

**Version tag**:
A token for a file's current content. Wisch saves only if the file still has the tag it last read, so changes from outside are never overwritten.

**Recovery draft**:
An unsaved edit kept in browser storage until it can be safely saved to the workspace.

**History entry**:
A saved snapshot of a document's exact source at a meaningful moment.
_Avoid_: Revision, version, checkpoint

**Sent**:
A history entry marking that the document went to someone, with a date and a note.
_Avoid_: Issued, final, done

**Agent**:
An assistant that works on a workspace through Wisch's tools or directly on its files.
_Avoid_: Bot, AI

**Format guide**:
The instructions that teach an agent how to write Wisch documents, templates, profiles, themes and layouts.

**Stamp**:
The "passt" mark Wisch shows when a document has no problems and presses onto it on export.

**Workspace defaults**:
The profile, theme, layout and locale used when a document has no selection of its own.

**Template**:
Reusable wording that a new document copies, placeholders included. Later template edits do not reach existing documents.
_Avoid_: Text template

**Layout**:
The page structure a document uses, such as a letter's address block or an invoice's totals. Documents reference it live.
_Avoid_: Document template

**Theme**:
The look of the page, including the brand: logo, colors, fonts and spacing. One profile can use several themes.

**Placeholder**:
A reference to a field, such as `{{ counterparty.name }}`, that Wisch fills in when rendering. A blank placeholder blocks export.
_Avoid_: Variable

**Formula**:
A frontmatter value that Wisch computes from other fields, such as a total.

**Directive**:
A Markdown extension for something that isn't text, such as a page break or a signature block.

**Document title**:
The name used to identify a document. It can differ from the heading a recipient sees.
