# Wikisource OCR (`wsocr`)

Runs OCR on `Page:` pages through the Wikimedia OCR service, shows the scan and the text side by side for editing and clean-up, and creates or updates the pages as "not proofread" (level 1).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/wsocr/index?wiki=…&index=… | – | index or file name, prefix optional | `{index, file, pages: OcrPage[], truncated}` (max 1,000 pages); `OcrPage` = `{title, n, label, exists, quality, wanted}` |
| POST | /api/wsocr/range | – | `{wiki, file, from, to}` | `{pages: OcrPage[]}` for `Page:<file>/<from…to>` (max 1,000) |
| POST | /api/wsocr/status | – | `{wiki, titles}` (≤500) | `{pages: OcrPage[], skipped}`; titles outside the Page namespace are skipped |
| POST | /api/wsocr/image | – | `{wiki, title, width?}` | `{title, file, page, url, width, height}`; `url` is the page thumbnail |
| POST | /api/wsocr/ocr | – | `{wiki, title, engine?: 'tesseract'\|'google', langs?: string[], width?}` | `{image, text}`; 502 `{code:'ocr'}` when the service fails |
| POST | /api/wsocr/plan | – | `{wiki, title, body, header?, footer?, overwrite?}` | `{title, exists, level, text, diff}`; `diff` is the compare HTML for an existing page (or null); 4xx `{code:'proofread'}` for proofread/without-text pages unless `overwrite` |
| POST | /api/wsocr/save | yes | `{wiki, title, body, header?, footer?, summary?, engine?, overwrite?}` | `{title, revid, nochange, created}`; logged with tool `wsocr` |

How it works:
- Pages: from an Index (`indexStatus` of `wsindex`: `list=proofreadpagesinindex`, or the file's page count), a range of the file, or any list from the page-list picker; quality from `prop=proofread`. `wanted` (picked by default) = page missing or quality 1.
- Image: `prop=imageinfo&iiprop=url|size|mime&iiurlparam=page<N>-<width>px` on the file of `Page:<file>/<N>` (`iiurlwidth` for single-image pages), so Commons files work through the shared repository.
- OCR: `GET https://ocr.wmcloud.org/api.php?engine=…&langs[]=…&image=<thumb url>`, read `{text}` (or `{error}`). Done by the API, only for images it looked up itself. The web runs two pages at a time.
- Clean-up (in the browser, `apps/web/src/components/wsocr/clean.ts`): join hyphenated line ends, unwrap lines inside paragraphs (not lines starting with wiki markup), tidy spaces; then the user's own find/replace rules (plain or regex), kept per wiki in localStorage (`wi-wsocr-rules:<wiki>`). No language rules are built in.
- Saving: reads the page; existing pages keep their header and footer, new pages get the header/footer typed by the user (kept per wiki). The text is `<noinclude><pagequality level="1" user="<you>" />header</noinclude>body<noinclude>footer</noinclude>`, sent with `action=edit&contentmodel=proofread-page&contentformat=text/x-wiki` (retried without the model params if the wiki refuses them), `createonly` for new pages and `nocreate` + `baserevid` for existing ones. Pages at level 0, 2, 3 or 4 are refused unless "overwrite" is on.
- Batch: OCR all picked pages (Pause/Stop), review each, then "Save and next" or save all OCR'd pages with Pause/Stop and a delay (default 5 s).
