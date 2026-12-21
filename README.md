# VDV

**VDV** is a fully offline, local-first document vault web app (PWA). It runs entirely in your browser, keeps your files in local storage, and installs on iPhone, iPad, Android, and desktop — with no account, no server, and no cloud sync.

> Imported files are copied into VDV's local storage (IndexedDB), so they stay in the vault even if the originals are moved or deleted from your device.

## Features

- **Fully local/offline** — no sign-in, no backend, no sync.
- **Local vault storage** — files are copied into IndexedDB on the device/browser.
- **Responsive, installable PWA** — desktop, tablet, and phone layouts.
- **Organize**
  - Folders (create, open, move)
  - **Files** — every file imported into VDV storage
  - **Device** — scan a folder you choose, preview supported files, and import them
  - Recents, Favorites, Search, list/grid view, sorting and sort direction
  - Sidebar filters by type, date, tag, owner, location, and favorites, plus a storage summary
  - Tags, local undo/redo, and a local activity log
- **View and edit (by file type)**
  - PDF: bounded rendering, text selection/search, local highlights/comments/form fields, page tools, and offline OCR
  - Images: in-app viewing, offline OCR, and local rotate/flip/resize/crop/draw/annotate tools
  - Text/Markdown/CSV/JSON and similar: editing, Find & Replace, autosave, Markdown preview/source, syntax highlighting, validation, and a rich editor for Markdown/HTML/text/RTF/DOCX/ODT
  - Practical offline conversion MVP for DOCX/XLSX/PPTX/RTF/ODT/ODS/ODP
  - Everything else: export/download fallback
- **Local sharing and review** — Web Share/export, local comments and change records, file version snapshots, and activity history. No account, server, or real-time collaboration.
- **Trash** — restore, permanent delete, and automatic purge after 30 days.
- **Encrypted Hidden folder** — password-protected area with local AES-GCM encryption (PBKDF2-SHA-256, 250,000 iterations); hidden items are excluded from all normal views and search.
- **Backup / Restore** — export/import a local `.vault.json` file, including encrypted hidden data, version snapshots, and activity, to move your vault between devices manually.
- **Export/share** — save files back to your device.

## Navigation

- **Desktop/tablet:** the sidebar has On My Device, Files, Folders, Recents, Favorites, Hidden, Trash; a Tools section (New Document, Move, Favorite, Tags, Undo/Redo, Activity Log, sort direction, Empty Trash); Filters; Storage; and VDV Storage with Backup/Restore.
- **Phone:** the bottom bar has Device, Files, Favorites, Hidden, and Search. It is unchanged; new actions live in the sidebar and in the bottom-corner bubble when a document is open.

**Device** scanning is user-initiated: VDV cannot silently read your whole device. Pick a folder (or files) and VDV lists supported files; nothing is copied into the vault until you choose **Import to Vault**. Folder-picker support varies by browser — iOS Safari typically uses the file-picker fallback.

## Run locally

OCR uses Web Workers, so serve the app over HTTP rather than opening `index.html` directly:

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

Then open:

```text
http://localhost:8000
```

Press `Ctrl+C` in the terminal to stop the server. `http://localhost` and HTTPS are secure contexts, which Web Crypto (Hidden folder) requires; plain `file://` will not work for those features.

## Install (PWA)

Host the app over HTTPS (for example, GitHub Pages), then:

- **iPhone / iPad (Safari):** open the URL → Share → **Add to Home Screen**. The home-screen name is **VDV**.
- **Android (Chrome):** open the URL → menu → **Install app** / **Add to Home screen**.
- **Desktop (Chrome/Edge):** open the URL → install icon in the address bar.

After the first online load, the service worker caches the app shell and vendor assets so VDV works offline. Documents always stay in local IndexedDB on that device.

When VDV is updated (currently app-shell cache `vdv-shell-v7`), previously installed iPadOS/home-screen PWAs may keep serving the old cached shell. Reinstall/remove the home-screen app or clear its website data to pick up the new version. Export a backup first if the vault matters.

## GitHub Pages

1. Push this folder's contents to a GitHub repository (for example, named `VDV`).
2. In **Settings → Pages**, publish from the branch/root that contains `index.html`.
3. Open `https://<username>.github.io/<repo>/` and install it on your devices.

Use VDV's **Backup** and **Restore** to move a vault between devices — data does not sync automatically.

## Hidden folder

Open **Hidden** from the sidebar (tablet/desktop) or bottom bar (phone). On first use, set a local password. Hidden files/folders live in separate IndexedDB stores and are encrypted with AES-GCM; the key is derived from your password with PBKDF2-SHA-256.

- Hidden items never appear in On My Device, Files, Recents, Favorites, Search, or Trash.
- Locking clears the decrypted key and removes decrypted metadata from memory.
- **Change Password** verifies your current password first, then re-encrypts every hidden record and blob with a new salt/key.
- Deleting inside Hidden is permanent. There is **no password recovery** — keep your password safe.

## Local sharing, versions, and comments

These features are deliberately local-only:

- **Share** uses the device share sheet when available, otherwise it exports the file.
- **Comments & Changes** are stored on the file record in this browser; they are not sent anywhere.
- **Version History** keeps up to 20 snapshots per file in IndexedDB. Restoring a version creates a new file; it does not overwrite the original.
- **Activity Log** records local actions on this device. Hidden files never get plaintext snapshots or drafts.

## PDF and document tools

When a PDF is open, the bottom-corner bubble provides search, copy page text, highlight selection, comments, form fields, reorder/merge/split, annotations, version history, and activity. PDF rendering remains bounded and cancelable so iPadOS does not exhaust canvas memory.

For text-like files, the viewer toolbar adds Rich Edit, Validate, Comments, Versions, and Activity. Rich Edit supports headings, bold/italic/underline, lists, links, tables, images, and code. Validation covers JSON, XML, CSV, JavaScript, and CSS where applicable; JSON/XML/HTML/JS/CSS also get syntax highlighting. Image files get local edit tools and conversion.

Office-format support is a practical offline MVP: VDV can extract readable text for preview and write simple DOCX/XLSX/PPTX/RTF/ODT/ODS/ODP files. It is not a full Office editor.

## Backup / Restore

Use **Backup** in the VDV Storage card to download a `.vault.json` file; use **Restore** to replace the current vault with one.

- Backups include normal items/files, hidden encrypted records/metadata (hidden data stays encrypted), version snapshots, and activity.
- Restore replaces everything in the current vault on this device — make a fresh backup first if needed.
- Backups are JSON with base64 file data, so large vaults produce large backups.

Backups written by the earlier name still restore in VDV.

## OCR

OCR assets are bundled locally under `vendor/`:

- `vendor/tesseract/` — Tesseract.js worker, core, licenses, English language data.
- `vendor/pdfjs/` — PDF rendering for scanned PDF pages.

No network is needed once the files are present; only English is bundled by default. Extracted text is stored on the document record — the original file is never modified. Use **Copy**, **Copy All**, **Save as .txt**, and **Clear** in the OCR panel.

## Project structure

```text
VDV/
  index.html          # App UI shell
  styles.css          # Responsive styling
  app.js              # Vault, UI, editor, OCR, encryption, backup/restore
  sw.js               # Offline app-shell service worker
  manifest.webmanifest
  icons/              # PWA icons
  vendor/             # Bundled PDF/OCR libraries and licenses
  serve.ps1           # Local static server (Windows)
```

## Notes

- Browser storage limits apply; available space depends on the device/browser.
- Editing support depends on file type — some formats are view/export only.
- Device scan requires your folder/file selection and browser support.
- Clearing site data removes locally stored vault data unless you have a backup.
- VDV migrated from the earlier local storage name on first launch, so existing vaults, hidden passwords, and older backups continue to work.
