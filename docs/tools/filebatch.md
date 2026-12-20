# Batch file changes (`filebatch`)

VisualFileChange / ACDC / DGP-style edits on many file description pages at once. Works on Commons and on any wiki with local files.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/filebatch/info | – | `{wiki, titles: string[] /* ≤500, File: prefix optional */}` | `{files: FileInfo[]}` (`title, missing, thumb /* 200px */, url, page, width, height, size, mime, user, timestamp, shared`), in the given order |
| POST | /api/filebatch/subcats | – | `{wiki, category, depth?: 1–5 /* default 3 */}` | `{category, prefix, subcats: string[]}` (names without prefix) |
| POST | /api/filebatch/plan | – | `{wiki, titles: string[] /* ≤100 */, actions: FileAction[] /* ≤20 */, subcats?: {[parent]: string[]}}` | `{plans: FilePlan[]}` (`title, revid, oldText, text, changed, notes: string[], error?: 'missing' \| message`) |
| POST | /api/filebatch/save | yes | `{wiki, title, text, baseRevid, detail?, note?, summary?, changes?}` | `{revid, nochange, title}`; logged with tool `filebatch` |

`FileAction` (core `filebatch.ts`):
- `{type:'addcat'|'removecat', names: string[]}` — through kitCat's `applyCatOps` / `catSyntax`.
- `{type:'replace', find, replace, regex: boolean, flags /* i m s u */}` — plain text replaces every occurrence; regex is always global.
- `{type:'template', text: '{{Name|…}}', mode: 'add'|'replace', replaces: string[], position: 'top'|'bottom'}` — `replace` swaps the first call of `Name` or any listed template (others are removed), `add` leaves files that already have `Name`. When none is found the call goes at the top or just above the category block.
- `{type:'append', text, position}` — skipped when the text is already on the page.
- `{type:'degrandparent', category}` — removes `category` from files that are also in one of its subcategories (subcategories found with `list=categorymembers&cmtype=subcat`, up to the given depth; the web client fetches them once with `/subcats` and passes them to every `/plan` call).

How it works: the web page gets files from `PageListPicker` or pasted names (titles in other namespaces are dropped), loads thumbnails in chunks of 200, and shows a grid (click, shift-click range, all/none/invert, filter, drop). "Review" plans the selected files in chunks of 50, showing a table of planned changes with per-file diffs on demand (`/api/diff`) and an include box. Saving runs one file at a time with Pause/Stop and a delay (default 5 s), using `baseRevid` so edit conflicts fail instead of overwriting. Summary: `Batch file change: {changes} (Wikimedia ToolKIT)` (local helper until the lead adds a `filebatch` summary kind).
