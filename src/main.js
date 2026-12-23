/**
 * appsettings JSON Editor — single-file editor for .NET configuration files.
 *
 * Bundled by build.mjs into JsonEditor.html together with Monaco.
 * __WORKER_BASE__ / __WORKER_JSON__ are injected string constants containing
 * the bundled Monaco workers; they are started as Blob workers below.
 */
import './styles.css';
import * as monaco from 'monaco-editor';
import { jsonDefaults } from 'monaco-editor/language/json/monaco.contribution.js';
import appsettingsSchema from '../schema/appsettings.schema.json';

/* ------------------------------------------------------------------ */
/* Worker environment (must be set before any editor is created)       */
/* ------------------------------------------------------------------ */
const blobURL = (src) => URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
const WORKER_BASE_URL = blobURL(__WORKER_BASE__);
const WORKER_JSON_URL = blobURL(__WORKER_JSON__);

self.MonacoEnvironment = {
  getWorker(_workerId, label) {
    return new Worker(label === 'json' ? WORKER_JSON_URL : WORKER_BASE_URL);
  },
};

/* ------------------------------------------------------------------ */
/* JSON validation                                                      */
/* The .NET ConfigurationBuilder JSON provider parses with             */
/* CommentHandling.Skip + AllowTrailingCommas, so the editor accepts   */
/* both instead of reporting false errors.                             */
/* ------------------------------------------------------------------ */
const BASE_DIAGNOSTICS = {
  validate: true,
  allowComments: true,
  comments: 'ignore',
  trailingCommas: 'warning',
  schemaValidation: 'warning',
  schemaRequest: 'ignore',
  enableSchemaRequest: false,
  schemas: [], // filled per open tab by applySchemas()
};
jsonDefaults.setDiagnosticsOptions(BASE_DIAGNOSTICS);

/* ------------------------------------------------------------------ */
/* DOM references                                                       */
/* ------------------------------------------------------------------ */
const $ = (sel) => document.querySelector(sel);

const ui = {
  btnOpenFolder: $('#btn-open-folder'),
  btnOpenFiles: $('#btn-open-files'),
  btnSave: $('#btn-save'),
  btnFormat: $('#btn-format'),
  btnSaveAs: $('#btn-save-as'),
  btnTheme: $('#btn-theme'),
  filter: $('#filter'),
  btnRefresh: $('#btn-refresh'),
  tree: $('#tree'),
  sidebarHint: $('#sidebar-hint'),
  tabs: $('#tabs'),
  editorHost: $('#editor'),
  welcome: $('#welcome'),
  stPath: $('#st-path'),
  stMsg: $('#st-msg'),
  stSchema: $('#st-schema'),
  stProblems: $('#st-problems'),
  stPos: $('#st-pos'),
  fileInput: $('#file-input'),
};

/* ------------------------------------------------------------------ */
/* Editor                                                               */
/* ------------------------------------------------------------------ */
const editor = monaco.editor.create(ui.editorHost, {
  automaticLayout: true,
  theme: 'vs-dark',
  fontSize: 13,
  fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, 'Courier New', monospace",
  minimap: { enabled: true },
  tabSize: 2,
  insertSpaces: true,
  renderWhitespace: 'selection',
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  stickyScroll: { enabled: true },
  guides: { bracketPairs: true, indentation: true },
  formatOnPaste: true,
  folding: true,
  cursorBlinking: 'smooth',
});

/* ------------------------------------------------------------------ */
/* State                                                                */
/* ------------------------------------------------------------------ */
/**
 * @typedef {object} Tab
 * @property {number} id
 * @property {number} seq                     unique segment of the model URI, used for schema fileMatch
 * @property {string} name
 * @property {monaco.Uri} uri
 * @property {monaco.editor.ITextModel} model
 * @property {FileSystemFileHandle|null} handle  null = opened without FS access
 * @property {FileSystemDirectoryHandle|null} dirHandle  directory the file was opened from
 * @property {{uri:string, fileMatch:string[], schema:object, label:string}|null} schema
 * @property {string|null} schemaError        schema file that exists but is invalid JSON
 * @property {string} savedContent
 */
/** @type {Tab[]} */
const state = { tabs: [], active: null, dirHandle: null };
let nextTabId = 1;
let modelSeq = 0;

const isDirty = (tab) => tab.model.getValue() !== tab.savedContent;
const languageFor = (name) => (/\.jsonc?$/i.test(name) ? 'json' : 'plaintext');
const iconForName = (name) => (/\.jsonc?$/i.test(name) ? 'codicon-json' : 'codicon-file');

/* ------------------------------------------------------------------ */
/* Tabs                                                                 */
/* ------------------------------------------------------------------ */
function addTab({ name, handle, text, dirHandle = null }) {
  const seq = ++modelSeq;
  const model = monaco.editor.createModel(
    text,
    languageFor(name),
    monaco.Uri.parse(`inmemory://json-editor/${seq}/${encodeURIComponent(name)}`),
  );
  /** @type {Tab} */
  const tab = {
    id: nextTabId++,
    seq,
    name,
    uri: model.uri,
    model,
    handle,
    dirHandle,
    schema: null,
    schemaError: null,
    savedContent: text,
  };
  state.tabs.push(tab);
  model.onDidChangeContent(() => {
    const el = ui.tabs.querySelector(`[data-tab-id="${tab.id}"]`);
    if (el) el.classList.toggle('dirty', isDirty(tab));
    if (tab === state.active) {
      updateTitle();
      updateStatusBar();
    }
  });
  return tab;
}

async function activateTab(tab) {
  state.active = tab;
  editor.setModel(tab.model);
  editor.focus();
  renderTabs();
  updateStatusBar();
  updateTitle();
  markTreeSelection();
  await resolveSchema(tab);
  applySchemas();
  updateSchemaStatus();
}

async function closeTab(tab) {
  if (isDirty(tab) && !confirm(`"${tab.name}" has unsaved changes.\nClose without saving?`)) return;
  const idx = state.tabs.indexOf(tab);
  if (idx < 0) return;
  state.tabs.splice(idx, 1);
  tab.model.dispose();
  if (state.active === tab) {
    state.active = null;
    const next = state.tabs[Math.min(idx, state.tabs.length - 1)];
    if (next) activateTab(next);
    else {
      editor.setModel(null);
      renderTabs();
      updateStatusBar();
      updateTitle();
      updateWelcome();
      applySchemas();
      updateSchemaStatus();
      return;
    }
  }
  renderTabs();
  applySchemas();
  updateSchemaStatus();
}

function renderTabs() {
  ui.tabs.replaceChildren(
    ...state.tabs.map((tab) => {
      const el = document.createElement('div');
      el.className = 'tab';
      el.dataset.tabId = String(tab.id);
      if (tab === state.active) el.classList.add('active');
      if (isDirty(tab)) el.classList.add('dirty');

      const icon = document.createElement('span');
      icon.className = `codicon ${iconForName(tab.name)}`;

      const label = document.createElement('span');
      label.className = 'tab-label';
      label.textContent = tab.name;
      label.title = tab.name;

      const close = document.createElement('span');
      close.className = 'codicon codicon-close tab-close';
      close.title = 'Close';

      el.append(icon, label, close);
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (e.target.classList.contains('tab-close')) closeTab(tab);
        else activateTab(tab);
      });
      return el;
    }),
  );
  updateWelcome();
}

function updateWelcome() {
  ui.welcome.hidden = state.tabs.length > 0;
}

/* ------------------------------------------------------------------ */
/* Status bar / title / problems                                        */
/* ------------------------------------------------------------------ */
let statusTimer = null;
function setStatus(msg, sticky = false) {
  ui.stMsg.textContent = msg;
  clearTimeout(statusTimer);
  if (!sticky && msg) statusTimer = setTimeout(() => (ui.stMsg.textContent = ''), 5000);
}

function updateStatusBar() {
  const tab = state.active;
  ui.stPath.textContent = tab ? (isDirty(tab) ? `${tab.name} — modified` : tab.name) : '';
  updateProblems();
}

function updateTitle() {
  const tab = state.active;
  const dirty = tab && isDirty(tab) ? '● ' : '';
  document.title = tab ? `${dirty}${tab.name} — appsettings JSON Editor` : 'appsettings JSON Editor';
}

function updateProblems() {
  const tab = state.active;
  ui.stProblems.className = 'st-item';
  if (!tab) {
    ui.stProblems.textContent = '';
    return;
  }
  const markers = monaco.editor.getModelMarkers({ resource: tab.uri });
  const errors = markers.filter((m) => m.severity === monaco.MarkerSeverity.Error).length;
  const warnings = markers.filter((m) => m.severity === monaco.MarkerSeverity.Warning).length;
  if (errors || warnings) {
    const parts = [];
    if (errors) parts.push(`⛔ ${errors} error${errors > 1 ? 's' : ''}`);
    if (warnings) parts.push(`⚠ ${warnings} warning${warnings > 1 ? 's' : ''}`);
    ui.stProblems.textContent = parts.join('   ');
    ui.stProblems.classList.add(errors ? 'err' : 'warn');
  } else {
    ui.stProblems.textContent = '✓ No problems';
    ui.stProblems.classList.add('ok');
  }
}

monaco.editor.onDidChangeMarkers((uris) => {
  const tab = state.active;
  if (!tab) return;
  const key = tab.uri.toString();
  if (uris.some((u) => u.toString() === key)) updateProblems();
});

editor.onDidChangeCursorPosition((e) => {
  ui.stPos.textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
});

/* ------------------------------------------------------------------ */
/* Opening files                                                        */
/* ------------------------------------------------------------------ */
async function openFileHandle(handle, dirHandle = null) {
  const existing = state.tabs.find((t) => t.handle === handle);
  if (existing) {
    if (dirHandle && !existing.dirHandle) existing.dirHandle = dirHandle;
    return activateTab(existing);
  }

  let text;
  try {
    text = await (await handle.getFile()).text();
  } catch (err) {
    setStatus(`Cannot read "${handle.name}": ${err.message}`, true);
    return;
  }
  const tab = addTab({ name: handle.name, handle, text, dirHandle });
  activateTab(tab);
}

async function openFileObject(file) {
  const existing = state.tabs.find((t) => t.handle === null && t.name === file.name);
  if (existing) return activateTab(existing);
  const text = await file.text();
  const tab = addTab({ name: file.name, handle: null, text });
  activateTab(tab);
}

/* ------------------------------------------------------------------ */
/* Saving                                                               */
/* ------------------------------------------------------------------ */
async function ensureWritePermission(handle) {
  if (!handle) return false;
  try {
    if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
    return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
  } catch {
    return false;
  }
}

async function saveTab(tab) {
  if (!tab) return;
  if (!tab.handle) return downloadTab(tab);

  if (!(await ensureWritePermission(tab.handle))) {
    setStatus('Write permission denied — use "Save as…" to download a copy.', true);
    return;
  }
  const content = tab.model.getValue();
  try {
    const writable = await tab.handle.createWritable();
    await writable.write(content);
    await writable.close();
    tab.savedContent = content;
    const el = ui.tabs.querySelector(`[data-tab-id="${tab.id}"]`);
    if (el) el.classList.remove('dirty');
    updateStatusBar();
    updateTitle();
    setStatus(`Saved ${tab.name}`);
  } catch (err) {
    setStatus(`Save failed: ${err.message}`, true);
  }
}

const saveActive = () => saveTab(state.active);

function downloadTab(tab) {
  if (!tab) return;
  const blob = new Blob([tab.model.getValue()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = tab.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  setStatus(`Downloaded ${tab.name}`);
}

/* ------------------------------------------------------------------ */
/* Per-file JSON schemas                                                */
/* Lookup order for a file X.json opened from directory D:             */
/*   1. D/X.schema.json                                                */
/*   2. D/appsettings.schema.json                                      */
/*   3. the built-in schema (only for appsettings*.json files)         */
/* ------------------------------------------------------------------ */
const BUILTIN_SCHEMA_LABEL = 'appsettings (built-in)';

const escapeGlob = (s) => s.replace(/[[\]*?]/g, '\\$&');

/**
 * Bind a schema to exactly one tab: the model URI carries a unique seq
 * segment (inmemory://json-editor/<seq>/<name>), and Monaco matches
 * fileMatch globs with a glob-star prefix, so the pattern below is
 * unambiguous even when two open tabs share a file name.
 */
function fileMatchFor(tab) {
  return [`*/${tab.seq}/${escapeGlob(tab.name)}`];
}

async function resolveSchema(tab) {
  tab.schema = null;
  tab.schemaError = null;
  const base = tab.name.replace(/\.jsonc?$/i, '');
  if (tab.dirHandle) {
    for (const fname of [`${base}.schema.json`, 'appsettings.schema.json']) {
      let text;
      try {
        text = await (await tab.dirHandle.getFileHandle(fname)).getFile().then((f) => f.text());
      } catch {
        continue; // not present (or unreadable) -> try the next candidate
      }
      try {
        const schema = JSON.parse(text);
        if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
          throw new Error('not a JSON object');
        }
        tab.schema = {
          uri: `inmemory://schema/${tab.id}/${encodeURIComponent(fname)}`,
          fileMatch: fileMatchFor(tab),
          schema,
          label: fname,
        };
      } catch {
        // present but broken — report it instead of falling back silently
        tab.schemaError = fname;
      }
      return;
    }
  }
  if (/^appsettings.*\.jsonc?$/i.test(tab.name)) {
    tab.schema = {
      uri: `inmemory://schema/builtin-${tab.id}`,
      fileMatch: fileMatchFor(tab),
      schema: appsettingsSchema,
      label: BUILTIN_SCHEMA_LABEL,
    };
  }
}

function applySchemas() {
  const schemas = state.tabs
    .filter((t) => t.schema)
    .map((t) => ({ uri: t.schema.uri, fileMatch: t.schema.fileMatch, schema: t.schema.schema }));
  jsonDefaults.setDiagnosticsOptions({ ...BASE_DIAGNOSTICS, schemas });
}

function updateSchemaStatus() {
  const tab = state.active;
  ui.stSchema.className = 'st-item';
  if (!tab) {
    ui.stSchema.textContent = '';
  } else if (tab.schemaError) {
    ui.stSchema.textContent = `⚠ ${tab.schemaError}: invalid JSON`;
    ui.stSchema.classList.add('invalid');
  } else if (tab.schema) {
    ui.stSchema.textContent = `schema: ${tab.schema.label}`;
  } else {
    ui.stSchema.textContent = 'schema: none';
  }
}

/* ------------------------------------------------------------------ */
/* File tree                                                            */
/* ------------------------------------------------------------------ */
const SKIP_DIRS = new Set(['node_modules', '.git', '.vs', '.idea', 'bin', 'obj', 'packages', 'dist']);

/** @typedef {{name:string, kind:string, handle:any, children:any[]|null, expanded:boolean}} TreeNode */
let treeRoots = [];

async function listDir(handle) {
  /** @type {TreeNode[]} */
  const entries = [];
  try {
    for await (const [name, h] of handle.entries()) {
      entries.push({ name, kind: h.kind, handle: h, parent: handle, children: null, expanded: false });
    }
  } catch (err) {
    setStatus(`Cannot list folder: ${err.message}`, true);
  }
  entries.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === 'directory' ? -1 : 1) ||
      a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
  return entries;
}

async function buildTree() {
  if (!state.dirHandle) return;
  treeRoots = await listDir(state.dirHandle);
  ui.sidebarHint.hidden = true;
  await renderTreeContent();
}

async function toggleNode(node) {
  if (node.kind !== 'directory') return;
  if (node.expanded) {
    node.expanded = false;
  } else {
    if (!node.children) node.children = await listDir(node.handle);
    node.expanded = true;
  }
  await renderTreeContent();
}

function makeRow(node, depth) {
  const row = document.createElement('div');
  row.className = 'tree-row' + (node.kind === 'directory' ? ' dir' : '');
  row.style.paddingLeft = `${6 + depth * 14}px`;
  row.dataset.name = node.name;

  const caret = document.createElement('span');
  caret.className =
    'caret' +
    (node.kind === 'directory'
      ? ` codicon ${node.expanded ? 'codicon-chevron-down' : 'codicon-chevron-right'}`
      : '');

  const icon = document.createElement('span');
  icon.className =
    'codicon ' +
    (node.kind === 'directory'
      ? node.expanded ? 'codicon-folder-open' : 'codicon-folder'
      : iconForName(node.name));

  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = node.name;
  label.title = node.name;

  row.append(caret, icon, label);

  if (node.kind === 'directory') {
    row.addEventListener('click', () => toggleNode(node));
  } else {
    if (state.active && state.active.name === node.name) row.classList.add('selected');
    row.addEventListener('click', () => openFileHandle(node.handle, node.parent ?? null));
  }
  return row;
}

function appendNodeRows(node, depth, rows) {
  rows.push(makeRow(node, depth));
  if (node.kind === 'directory' && node.expanded && node.children) {
    for (const child of node.children) appendNodeRows(child, depth + 1, rows);
  }
}

async function collectMatches(handle, query, rows, depth) {
  if (!handle || depth > 8 || rows.length >= 300) return;
  const entries = await listDir(handle);
  for (const entry of entries) {
    if (entry.kind === 'file') {
      if (entry.name.toLowerCase().includes(query)) rows.push(makeRow(entry, 0));
    } else if (!SKIP_DIRS.has(entry.name.toLowerCase())) {
      if (entry.name.toLowerCase().includes(query)) rows.push(makeRow(entry, 0));
      await collectMatches(entry.handle, query, rows, depth + 1);
    }
  }
}

async function renderTreeContent() {
  const query = ui.filter.value.trim().toLowerCase();
  /** @type {HTMLElement[]} */
  const rows = [];
  if (query && state.dirHandle) {
    await collectMatches(state.dirHandle, query, rows, 0);
    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tree-row';
      empty.style.color = 'var(--fg-dim)';
      empty.textContent = 'No matches';
      rows.push(empty);
    }
  } else {
    for (const node of treeRoots) appendNodeRows(node, 0, rows);
  }
  ui.tree.replaceChildren(...rows);
}

function markTreeSelection() {
  for (const row of ui.tree.children) {
    row.classList.toggle('selected', !!state.active && row.dataset.name === state.active.name);
  }
}

/* ------------------------------------------------------------------ */
/* Toolbar wiring                                                       */
/* ------------------------------------------------------------------ */
ui.btnOpenFolder.addEventListener('click', async () => {
  if (!('showDirectoryPicker' in window)) {
    setStatus('Folder access needs Chrome or Edge — opening single files instead.', true);
    ui.fileInput.click();
    return;
  }
  let dirHandle;
  try {
    dirHandle = await window.showDirectoryPicker({ id: 'appsettings-json-editor', mode: 'read' });
  } catch (err) {
    if (err && err.name !== 'AbortError') setStatus(err.message, true);
    return;
  }
  state.dirHandle = dirHandle;
  await buildTree();
  // Convenience: auto-open appsettings.json when it sits in the picked folder.
  try {
    await openFileHandle(await dirHandle.getFileHandle('appsettings.json'), dirHandle);
  } catch {
    /* no appsettings.json at the root — fine */
  }
});

ui.btnOpenFiles.addEventListener('click', () => ui.fileInput.click());

ui.fileInput.addEventListener('change', () => {
  for (const file of ui.fileInput.files) openFileObject(file);
  ui.fileInput.value = '';
});

ui.btnRefresh.addEventListener('click', () => buildTree());

let filterTimer = null;
ui.filter.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(renderTreeContent, 120);
});

ui.btnSave.addEventListener('click', saveActive);
ui.btnSaveAs.addEventListener('click', () => downloadTab(state.active));
ui.btnFormat.addEventListener('click', () =>
  editor.getAction('editor.action.formatDocument')?.run(),
);

let dark = true;
ui.btnTheme.addEventListener('click', () => {
  dark = !dark;
  monaco.editor.setTheme(dark ? 'vs-dark' : 'vs');
  document.body.classList.toggle('light', !dark);
  ui.btnTheme.textContent = dark ? '☀' : '🌙';
});

/* ------------------------------------------------------------------ */
/* Drag & drop                                                          */
/* ------------------------------------------------------------------ */
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth += 1;
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) document.body.classList.remove('dragging');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  for (const item of e.dataTransfer?.items ?? []) {
    if (item.kind !== 'file') continue;
    let handle = null;
    try {
      if (item.getAsFileSystemHandle) handle = await item.getAsFileSystemHandle();
    } catch {
      /* permission or unsupported — fall back to plain File */
    }
    if (handle && handle.kind === 'directory') {
      state.dirHandle = handle;
      await buildTree();
    } else if (handle) {
      await openFileHandle(handle);
    } else {
      const file = item.getAsFile();
      if (file) await openFileObject(file);
    }
  }
});

/* ------------------------------------------------------------------ */
/* Global keys & lifecycle                                              */
/* ------------------------------------------------------------------ */
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveActive();
  }
});

window.addEventListener('beforeunload', (e) => {
  if (state.tabs.some(isDirty)) {
    e.preventDefault();
    e.returnValue = '';
  }
});

updateWelcome();

// Exposed for debugging / automation.
window.__jsonEditor = { editor, state, saveActive, openFileObject, openFileHandle, resolveSchema, applySchemas, updateSchemaStatus };