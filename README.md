# appsettings JSON Editor

A **single self-contained HTML file** — an editor for .NET `appsettings*.json`
configuration files aimed at administrators. No server, no installation, no
network access: open `JsonEditor.html` in a browser and it works.

## Features

- **VS Code engine (Monaco)** — syntax highlighting, code folding of JSON
  nodes, search, minimap, sticky scroll showing the current object path
- **Formal validation** tuned to .NET:
  - comments and trailing commas are **allowed** (the .NET configuration
    provider accepts them — no false errors)
  - JSON Schema validation of `appsettings*.json` files as **warnings**:
    wrong types, invalid log levels, etc.
- **Built-in documentation** — hovering a parameter in `appsettings*.json`
  shows a tooltip; completions suggest documented keys
- **File panel** — open a folder (File System Access API, Chrome/Edge),
  browse the tree, edit and save in place with `Ctrl+S`; drag & drop files
  or folders; "Save as…" downloads a copy for browsers without folder access
- Tabs, dirty markers, problems counter in the status bar, light/dark theme

## Usage

1. Open `JsonEditor.html` (double-click, or put it on a share/web server).
2. Click **Open folder** and pick the application folder —
   `appsettings.json` at its root is opened automatically.
   Or drag & drop files / a folder onto the window.
3. Edit, hover parameters for docs, `Ctrl+S` to save in place.

## Dynamic schemas

When a JSON file is opened, the editor looks for a schema **in the same
directory**, in this order:

1. `<name>.schema.json` — e.g. `myservice.json` → `myservice.schema.json`
2. `appsettings.schema.json`
3. the built-in schema bundled in the HTML (only for `appsettings*.json`)

The active schema file is shown in the status bar (`schema: …`); a schema
file that exists but contains invalid JSON is reported there as well.

Directory-relative lookup requires the file to be opened from a folder
(**Open folder** / dropped folder / tree). Files opened by drag & drop of a
single file or via **Open files** have no known directory, so only the
built-in fallback applies.

Schemas are **lenient** by design: unknown top-level sections and extra keys
are allowed, so app-specific settings never trigger warnings. Extend the
`properties` block of `schema/appsettings.schema.json` (the built-in one) or
ship your own `<name>.schema.json` next to your configuration to document
your application's sections.

## Development

```sh
npm install
npm run build   # produces ./JsonEditor.html (single file, ~5.6 MB)
```

Build pipeline (`build.mjs`): esbuild bundles Monaco + the app, inlines both
Monaco workers (JSON language worker, base editor worker) as Blob-worker
sources, and injects CSS (including the codicon font) into
`src/template.html`.

| Path | Purpose |
|---|---|
| `src/main.js` | Application logic (tabs, file tree, saving, Monaco setup) |
| `src/template.html` | HTML skeleton with `/*__CSS__*/` and `/*__APP__*/` placeholders |
| `src/styles.css` | UI styles |
| `schema/appsettings.schema.json` | JSON Schema with parameter documentation |
| `build.mjs` | Single-file build script |