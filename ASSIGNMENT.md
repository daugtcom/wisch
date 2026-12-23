# Final project: where to look

Wisch turns Markdown into typeset PDFs, entirely in the browser. The project is large, so this page points to the parts that matter for the assignment.

**Web APIs from the course:** File System Access API and Document Picture-in-Picture.

**How they work together:** you open a real folder from your computer and pop the PDF preview out into a floating window. Then you edit the file in *any* program. Wisch notices the change on disk and the floating PDF updates while you work somewhere else.

## Try it (about 3 minutes)

Needs Node.js 24 and desktop Chrome or Edge.

```sh
npm install
npm run dev
```

Open the address it prints, usually <http://localhost:5173/start>.

| Step | What you should see |
|---|---|
| 1. Create a folder with a file `Letter.md` containing `# Hello` | |
| 2. Click **Open local folder**, choose it and allow access | The folder's files on the left |
| 3. Open `Letter.md` | Editor and PDF preview. The first PDF takes a moment, because the PDF engine loads once |
| 4. Click the **picture-in-picture** button above the preview | The PDF in a floating window that stays on top |
| 5. Change `Letter.md` in another program, such as VS Code or TextEdit (as plain text), and save | **The floating PDF updates by itself** |
| 6. Type in Wisch instead | The floating PDF follows, and the file on disk is saved after about a second |

To see the fallback, open the same address in Firefox or Safari. Opening local folders and the floating preview are not offered there, because those browsers lack the APIs. Everything else still works.

If a change does not show up, click into the Wisch tab once. It checks the folder again when it gets focus.

## Read these first

| File | What it shows |
|---|---|
| [src/storage/folder.ts](src/storage/folder.ts) | Picking a folder, checking and requesting permission, reopening it later |
| [src/storage/handles.ts](src/storage/handles.ts) | Reading, writing and watching files through directory handles |
| [src/app/PreviewPane.tsx](src/app/PreviewPane.tsx) | Opening the Picture-in-Picture window and rendering React into it: `togglePip`, `copyStylesTo`, `syncPipDocument`, `PipPreview` |
| [e2e/folder-preview.spec.ts](e2e/folder-preview.spec.ts) | Both APIs together, in one short test |

## File System Access API

- **Permission can disappear.** Every operation checks it first. If it is gone, the app shows an "Allow access" button, because the browser only prompts after a click ([workspaces.ts](src/app/workspaces.ts), [Workbench.tsx](src/app/Workbench.tsx)).
- **Folders are remembered.** Directory handles are kept in IndexedDB, and picking the same folder again is recognised with `isSameEntry` ([recent.ts](src/storage/recent.ts)).
- **Other programs can change files.** Wisch uses `FileSystemObserver` where available and falls back to polling (`detect` and `scan` in [handles.ts](src/storage/handles.ts)).
- **Nothing is overwritten silently.** Each save compares version tags and checks the file once more before replacing it (`writeFile` in [handles.ts](src/storage/handles.ts)). A conflict shows both versions side by side ([ConflictDialog.tsx](src/app/ConflictDialog.tsx)). The API has no atomic compare-and-replace, so a very small window remains; the code says so.

## Document Picture-in-Picture

- **The window is a separate document.** Styles are copied into it, and theme, language and title stay in sync with the main page.
- **It is live, not a copy.** A React portal renders into the window, so it shares state with the editor.
- **Observers belong to a window.** The page painter uses the `IntersectionObserver` and `ResizeObserver` of the window it draws in, and only paints visible pages ([usePagePainter.ts](src/app/usePagePainter.ts)).
- **Controls stay reachable** by mouse, keyboard and touch, and respect reduced motion (`.pip-preview` in [workbench.css](src/app/styles/workbench.css)).

## Without these APIs

Both features are progressive enhancements. Firefox and Safari support neither API, so Wisch does not offer local folders or the floating preview there. Documents live in the browser's private storage instead, and the normal preview works as usual.

## How it was tested

**By hand:** in Chrome on macOS with a real folder in iCloud Drive, including the live floating preview.

**Automatically:** the browser's folder picker cannot be automated, so these tests use a private browser folder in its place. It has the same kind of handle, but not the real permission prompt.

```sh
npx playwright install chromium                  # once
npx vitest run --project browser src/storage/folder.browser.test.ts
npm run test:e2e -- folder-preview preview
```

| Test | Covers |
|---|---|
| [folder.browser.test.ts](src/storage/folder.browser.test.ts) | Reading, writing, outside changes, lost and regained access, remembered folders |
| [folder-preview.spec.ts](e2e/folder-preview.spec.ts) | A change from outside reaches the floating preview |
| [preview.spec.ts](e2e/preview.spec.ts) | Opening, updating and closing the floating window |

## Also worth a look

**WebMCP** is not one of the two course APIs above, but it fits the theme: in browsers that support this experimental API, an AI agent can read, edit and check the open document through tools the page offers ([bridge.ts](src/app/agent/bridge.ts)). Its edits appear in the editor and the floating preview like any other change.

Everything else in the repository, such as layouts, formulas, history and the agent tools, belongs to the app around these two features. [README.md](README.md) has the overview.
