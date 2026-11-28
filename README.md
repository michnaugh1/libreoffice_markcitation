# LibreOffice Mark Citation

A LibreOffice Writer extension for attorneys that replicates the Table of Authorities workflow found in Microsoft Word. Mark citations throughout your brief, then generate a properly formatted Table of Authorities with dot leaders, page numbers, and *passim* notation — all without leaving LibreOffice.

## Features

- **Mark citations** with long form, short form, and category metadata
- **Re-mark the same citation quickly** — a "Based on:" picker lets you select any previously marked case; Long Form, Short Form, and Category fill in automatically so you just click OK
- **Edit or remove** existing citation marks
- **Edit once, update everywhere** — editing a citation's metadata updates every mark of that citation in one step
- **Toggle highlight visibility** — light-blue highlights show marks during drafting; hide them before exporting to PDF
- **Build Table of Authorities** — inserts a formatted table at the cursor with dot leaders and page numbers, grouped by category
- **Passim** — citations appearing on more pages than a configurable threshold (default: 5) show *passim* instead of individual page numbers
- **Rebuild warning** — alerts you if a table has already been inserted so you don't accidentally create a duplicate
- **Manage custom categories** — the six standard legal categories are built in; add your own (e.g., *Treatises*, *Secondary Sources*) per document

### Standard categories

1. Cases
2. Constitutional Provisions
3. Statutes
4. Regulations
5. Rules
6. Other Authorities

## Requirements

- LibreOffice 4.0 or later (developed and tested on LibreOffice 26.2)
- Linux, macOS, or Windows

## Installation

1. Download `toa.oxt` from the [Releases](https://github.com/michnaugh1/libreoffice_markcitation/releases) page.
2. In LibreOffice, go to **Tools → Extension Manager → Add…**
3. Select `toa.oxt` and click **Open**.
4. Restart LibreOffice.

A **TOA** menu will appear in the menu bar whenever a Writer document is open.

## Usage

### Mark a citation

1. Select the full citation text in your document.
2. Choose **TOA → Mark Citation…**

**First citation in the document:** Fill in the Long Form, Short Form, and Category fields, then click **OK**.

**Subsequent citations:** A **Based on:** dropdown appears at the top of the dialog. If the case has been marked before, select it from the list — the fields fill in automatically and the mark reuses the same definition. Choose **-- New citation --** to enter a new case from scratch.

The selected text receives a light-blue highlight indicating it is marked.

### Edit a citation

1. Place your cursor anywhere inside a marked citation.
2. Choose **TOA → Edit Citation…**
3. Update the fields and click **OK**.

Because all marks of the same citation share one definition, editing it updates every occurrence in the document at once — you do not need to edit each mark individually.

### Remove a citation

1. Place your cursor anywhere inside a marked citation.
2. Choose **TOA → Remove Citation**.
3. Confirm the removal. The underlying text is preserved; only the mark is removed.

If the same citation is marked elsewhere in the document, a note tells you how many other marks remain.

### Build the Table of Authorities

1. Position your cursor where you want the table inserted (typically after a page break at the start of the TOA section).
2. Choose **TOA → Build Table of Authorities**.
3. Set the *passim* threshold in the options dialog and click **OK**.

The table is inserted immediately, grouped by category, with dot leaders and page numbers.

To update the table after editing, run **Build Table of Authorities** again from anywhere in the document and confirm **Update in-place**. This works in `.odt` and `.docx` and from either editor (desktop or Collabora/iPad).

### Toggle highlights

Choose **TOA → Toggle Citation Highlights** to show or hide the light-blue marks. Turn them off before exporting to PDF for a clean final document.

### Manage custom categories

Choose **TOA → Manage Categories…** to add, remove, or reorder custom categories. Custom categories are saved in the document and appear after the six standard ones in the TOA.

## Collabora Online / iPad

### What it is

A sidebar panel for Collabora Online (as used in Nextcloud), so you can mark citations and build a Table of Authorities from an iPad or any browser. It offers all six commands (Mark, Edit, Remove, Manage categories, Build table, Toggle highlights), plus Undo and a "Needs attention" list. Documents are fully interoperable with the desktop extension: citation data (`TOA_DATA`), `TOA_<id>` bookmarks, and the highlight style use the same format, so you can mark on the iPad and build on the desktop, or the reverse.

Everything runs on your own server. The panel makes no external requests; document content never leaves the Collabora/Nextcloud machine.

### Requirements

- Collabora Online (CODE) 26.04 or later with experimental features enabled. The extension framework is experimental, and its API may change in later Collabora releases.
- The document must be opened editable (extensions are not loaded for read-only documents or ones with copy/export/print disabled).

### Install / deploy

1. Mount the extension into the Collabora container (docker-compose):
   - `./collabora/extensions/toa` to `/usr/share/coolwsd/browser/dist/extensions/toa:ro`
   - `./collabora/extensions/index.json` to `/usr/share/coolwsd/browser/dist/extensions/index.json:ro`, containing `["toa"]`
2. From the repo, run `collabora/deploy.sh`. It runs the tests, rsyncs the files to the server, restarts the Collabora container, waits for it to be healthy, and verifies over HTTPS. Put your server details in `collabora/deploy.env` (copy `collabora/deploy.env.example`; the file is git-ignored so private host names stay out of the repository).
3. A deploy restarts Collabora (about 30 seconds); open documents reconnect afterwards.

Layout and why: Collabora serves extension files with a 128-day cache, so deploys never overwrite files in place. Each deploy publishes the real files into `extensions/toa/v<version>/` behind a permanent loader (`index.html`) that reads `version.json` / `ver.js` and loads the matching versioned panel (`panel.html`). The three newest versions are kept. `dev.html` (developer checks) stays in the repo but is never published.

### Opening the panel

Open a document in Nextcloud, then choose **Extensions menu > Table of Authorities**.

### Differences from desktop and known limitations

- The toolbar Undo cannot undo TOA actions. Use the panel's Undo, which is session-only: its history is cleared when the panel or the document is closed.
- Copy/paste in Collabora keeps the highlight but drops the citation bookmark. Such text appears under Needs attention, where you can Link it to a citation or Unmark it.
- Saving as `.docx` from desktop LibreOffice clears the highlight style. The panel notices and offers "Tap to restore".
- Page numbers follow the pagination of the editor that builds the table. Build the final TOA in the editor that produces the final PDF.
- Nextcloud locks a document that is open elsewhere. If it is open in desktop LibreOffice (through the sync client), the iPad opens it read-only and saving fails. Close it on the desktop first.
- A "legacy UNO API" banner may appear once when the panel first loads. It is harmless.
- Only body text is scanned for highlighted-but-unmarked text; tables, headers, footers, and footnotes are not.

## Building from source

```bash
git clone https://github.com/michnaugh1/libreoffice_markcitation.git
cd libreoffice_markcitation
python3 create_icons.py   # only needed if icons/ are missing
bash build.sh
```

This produces `toa.oxt` in the project root.

## Data storage

Citation metadata is stored as a JSON blob in the document's user-defined properties under the key `TOA_DATA`. It travels with the `.odt` file automatically — no sidecar files or external database required.

Documents created with version 1.0.0 are migrated automatically the first time they are opened with version 1.1.0 or later. No manual conversion is needed.

## Changelog

### 1.4.0
- **Rebuild in place everywhere, including `.docx`** — the table is now marked by a bookmark spanning the whole table instead of a named section, which `.docx` could not store. Rebuilding updates the existing table in `.odt` and `.docx`, from the desktop or the iPad, and tables built in one editor are rebuilt in place by the other. New tables no longer add hidden section breaks to `.docx` files. Tables built with 1.2.0/1.3.0 in `.odt` are converted automatically on their next rebuild; a table whose marker was lost in a `.docx` save under 1.2.0/1.3.0 gets one "Table Already Exists" warning — delete it once and build again.
- **Safer data handling** — unreadable or malformed citation data now stops a command with an explanation instead of being overwritten; blank Long/Short Form is rejected; marking inside an existing citation is refused; edits are grouped into single undo steps.
- **Collabora/iPad fixes** — the Needs attention list no longer counts an emptied citation as two problems; 1.0.0 documents migrate identically to the desktop; Undo of the first mark removes the citation data entirely; the table groups citations by definition and sorts by long form; soft page breaks, tracked changes and comments no longer confuse the scan for unmarked highlights; fewer stale-state races in the panel.
- Fixed the extension's minimum-version declaration so it installs on current LibreOffice.

### 1.3.0
- **New: Collabora Online / iPad version** — mark citations and build the Table of Authorities in Nextcloud with Collabora Online, including on an iPad. A sidebar panel offers all the desktop commands plus a panel Undo and a "Needs attention" list that flags and repairs citation marks that have drifted out of sync (including citations pasted in Collabora, which keep their highlight but lose their mark). Documents work in both editors. See [Collabora Online / iPad](#collabora-online--ipad) for setup and known limitations.
- **Fixed Manage Categories** — the dialog no longer fails with `AttributeError: ActionCommand` when opened.
- Known gap (fixed in 1.4.0): tables built on the iPad use the pre-1.2.0 table marker, so the desktop's in-place rebuild doesn't recognise them yet (it warns and inserts a new table); tables built on the desktop are likewise not rebuilt in place from the iPad.

### 1.2.0
- **Rebuild in place** — running Build Table of Authorities again now updates the existing table instead of inserting a duplicate. (A table built under 1.1.0 or earlier still gets one old-style "insert a second table" warning the first time it's rebuilt under 1.2.0.)
- **Fixed Remove Citation** — Remove Citation no longer fails with an error dialog; it was crashing on every use in recent LibreOffice versions.
- **Cleaner citation text** — selecting text that wraps across lines no longer carries stray line breaks into the Long Form / Short Form fields.
- **Faster table generation** — page numbers for all citations are now looked up in a single pass, noticeably speeding up Build Table in longer documents.

### 1.1.0
- **Re-mark citations easily** — the Mark Citation dialog now shows a "Based on:" picker listing every citation already in the document. Selecting one fills in all fields instantly; the new mark shares the same definition so edits propagate everywhere.
- **Edit once, update all** — editing a citation's long form, short form, or category now updates every mark of that citation in the document simultaneously.
- **Remove citation feedback** — the Remove Citation confirmation now tells you how many other marks of the same citation will remain after removal.
- **Automatic migration** — documents saved with v1.0.0 open and work normally; their data is silently upgraded to the new format on first save.

### 1.0.0
- Initial release: Mark Citation, Edit Citation, Remove Citation, Toggle Highlights, Build Table of Authorities, Manage Categories.

## License

MIT — see [LICENSE](LICENSE).
