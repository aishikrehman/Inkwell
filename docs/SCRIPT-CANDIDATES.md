# User scripts and gadgets: candidates for Wikimedia ToolKIT

Compiled 2026-12-21 from live pages: en.wikipedia `Wikipedia:User_scripts/Most_imported_scripts`, `Special:GadgetUsage` on enwiki, Commons, Wikidata, Meta, en.wiktionary, en.wikisource, en.wikivoyage, en.wikiquote, en.wikibooks; `Commons:Tools`, `Wikidata:Tools/User_scripts`, `Wikidata:Tools/Lexicographical_data`, `Wiktionary:User_scripts`, `Wikisource:Tools_and_scripts`. Descriptions are our own one-line summaries.

**Numbers.** Scripts: total installs / active installers (from Most_imported_scripts). Gadgets: users / active users from Special:GadgetUsage. For **default-on** gadgets (marked **D**) GadgetUsage only shows *opt-outs*, so the number is "opted out", not users.
Gadget names come from GadgetUsage, which lists the same internal names as each wiki's `MediaWiki:Gadgets-definition`. We did not open the definition pages one by one; the default flags come from GadgetUsage's "Default" marking.

**Verdict** = can it work as a standalone web tool on OAuth + the MediaWiki/Wikibase API?
- **yes**: it reads and edits pages, so a web tool can do the whole job (often better, in batch)
- **partly**: the editing core ports, but part of its value is in-page UI (inline buttons, hover)
- **no**: pure reading/UI tweak of the wiki page (skins, clocks, popups, dark mode, toolbar)

**Overlap** with existing ToolKIT tools: **LF** Link Fixer, **IMP** Importer, **KC** kitCat (CatSyncer + HotCat + Cat-a-lot), **PL** page lists (pywikibot-style generators).

---

## 1. English Wikipedia

### 1a. User scripts (top by installs)

| Script | Author | Page | What it does | Installs / active | Verdict | Overlap |
|---|---|---|---|---|---|---|
| Navigation popups | Lupin | [User:Lupin/popups.js](https://en.wikipedia.org/wiki/User:Lupin/popups.js) | Hover previews of links, diffs, user info | 8674 / 285 | no | – |
| Twinkle | AzaToth et al. | [User:AzaToth/twinkle.js](https://en.wikipedia.org/wiki/User:AzaToth/twinkle.js) (now gadget) | Tagging, CSD/XfD nominations, warnings, rollback, protection requests | 5524 / 288 | yes | – |
| recent2 (anti-vandal RC) | Lupin | [User:Lupin/recent2.js](https://en.wikipedia.org/wiki/User:Lupin/recent2.js) | Filtered live recent-changes feed with quick revert | 4110 / 245 | yes | PL |
| DYKcheck | Shubinator | [User:Shubinator/DYKcheck.js](https://en.wikipedia.org/wiki/User:Shubinator/DYKcheck.js) | Checks an article against Did-You-Know eligibility (age, expansion, length) | 2682 / 904 | yes | – |
| prosesize | Dr pda | [User:Dr pda/prosesize.js](https://en.wikipedia.org/wiki/User:Dr_pda/prosesize.js) | Counts readable prose size / words | 2448 / 415 | yes | – |
| Rater | Evad37 | [User:Evad37/rater.js](https://en.wikipedia.org/wiki/User:Evad37/rater.js) | Adds/updates WikiProject banners and quality ratings on talk pages | 2280 / 920 | yes | – |
| Edit counter (Interiot Tool2) | Interiot | [User:Interiot/Tool2/code.js](https://en.wikipedia.org/wiki/User:Interiot/Tool2/code.js) | Edit-count statistics for a user | 1966 / 90 | yes (read-only) | – |
| wikEd | Cacycle | [User:Cacycle/wikEd.js](https://en.wikipedia.org/wiki/User:Cacycle/wikEd.js) | Full in-browser wikitext editor with regex search/replace | 1858 / 69 | partly (regex find/replace only) | – |
| MOSNUM dates | Ohconfucius | [User:Ohconfucius/script/MOSNUM dates.js](https://en.wikipedia.org/wiki/User:Ohconfucius/script/MOSNUM_dates.js) | Normalises date formats to one style | 1509 / 605 | yes | – |
| RedWarn | RedWarn team | [User:RedWarn/.js](https://en.wikipedia.org/wiki/User:RedWarn/.js) | Revert + warn workflow for patrollers | 1473 / 337 | yes | – |
| Unreliable/predatory source detector | Headbomb | [User:Headbomb/unreliable.js](https://en.wikipedia.org/wiki/User:Headbomb/unreliable.js) | Highlights citations to unreliable sources | 1377 / 582 | partly (report: list bad refs per page) | – |
| DisamAssist | Qwertyytrewqqwerty | [User:Qwertyytrewqqwerty/DisamAssist.js](https://en.wikipedia.org/wiki/User:Qwertyytrewqqwerty/DisamAssist.js) | Walks links to a disambiguation page and retargets each one | 1183 / 478 | yes | LF |
| MoveToDraft | MPGuy2824 / Evad37 | [User:MPGuy2824/MoveToDraft.js](https://en.wikipedia.org/wiki/User:MPGuy2824/MoveToDraft.js) | Moves an article to Draft space, notifies the creator | 1011 / 545 (+582) | yes | – |
| Citation bot toolbox | Smith609 | [User:Smith609/toolbox.js](https://en.wikipedia.org/wiki/User:Smith609/toolbox.js) | Sends the page to Citation bot to complete references | 929 / 118 | yes | – |
| duplinks-alt / duplinks | Evad37 / Ucucha | [User:Evad37/duplinks-alt.js](https://en.wikipedia.org/wiki/User:Evad37/duplinks-alt.js) | Finds duplicate wikilinks in an article | 901 / 397 (+740) | yes | LF |
| Peer reviewer | AndyZ | [User:AndyZ/peerreviewer.js](https://en.wikipedia.org/wiki/User:AndyZ/peerreviewer.js) | Automatic MOS/style suggestions for an article | 855 / 86 | yes (report) | – |
| reFill / Reflinks | Zhaofeng Li | [User:Zhaofeng Li/Reflinks.js](https://en.wikipedia.org/wiki/User:Zhaofeng_Li/Reflinks.js) | Turns bare URL references into full citation templates | 842 / 258 | yes | – |
| PageCuration helper | Lourdes | [User:Lourdes/PageCuration.js](https://en.wikipedia.org/wiki/User:Lourdes/PageCuration.js) | New-page review shortcuts | 820 / 212 | partly | PL |
| linkclassifier | Anomie | [User:Anomie/linkclassifier.js](https://en.wikipedia.org/wiki/User:Anomie/linkclassifier.js) | Colours links by type (dab, redirect, stub, deletion) | 811 / 260 | partly (link report) | LF |
| reply-link | Enterprisey | [User:Enterprisey/reply-link.js](https://en.wikipedia.org/wiki/User:Enterprisey/reply-link.js) | Reply buttons on talk pages (now in core DiscussionTools) | 811 / 193 | no | – |
| dashes | GregU | [User:GregU/dashes.js](https://en.wikipedia.org/wiki/User:GregU/dashes.js) | Fixes hyphens/dashes per MOS | 788 / 211 | yes | – |
| CiteHighlighter | Novem Linguae | [User:Novem Linguae/Scripts/CiteHighlighter.js](https://en.wikipedia.org/wiki/User:Novem_Linguae/Scripts/CiteHighlighter.js) | Colours sources by reliability | 764 / 327 | partly | – |
| JWB (AWB in the browser) | Joeytje50 | [User:Joeytje50/JWB.js](https://en.wikipedia.org/wiki/User:Joeytje50/JWB.js) | Batch find/replace editing over a page list | 757 / 336 | yes | PL |
| GANReviewTool | Novem Linguae | [User:Novem Linguae/Scripts/GANReviewTool.js](https://en.wikipedia.org/wiki/User:Novem_Linguae/Scripts/GANReviewTool.js) | Passes/fails Good Article nominations and updates all pages | 664 / 392 | yes | – |
| OneClickArchiver | Elli / Technical 13 | [User:Elli/OneClickArchiver.js](https://en.wikipedia.org/wiki/User:Elli/OneClickArchiver.js) | Moves one talk section to the archive | 651 / 388 | yes | – |
| CiteUnseen | SuperHamster | [User:SuperHamster/CiteUnseen.js](https://en.wikipedia.org/wiki/User:SuperHamster/CiteUnseen.js) | Icons for source types (news, blog, state media…) | 637 / 297 | partly | – |
| cv-revdel | Enterprisey | [User:Enterprisey/cv-revdel.js](https://en.wikipedia.org/wiki/User:Enterprisey/cv-revdel.js) | Builds copyvio revision-deletion requests | 627 / 261 | yes | – |
| userinfo | PleaseStand | [User:PleaseStand/userinfo.js](https://en.wikipedia.org/wiki/User:PleaseStand/userinfo.js) | Shows user groups/edit count on user pages | 624 / 176 | no | – |
| HarvErrors | Trappist the monk | [User:Trappist the monk/HarvErrors.js](https://en.wikipedia.org/wiki/User:Trappist_the_monk/HarvErrors.js) | Flags broken Harvard/sfn citation links | 619 / 352 | yes (report) | – |
| StubSorter | SD0001 | [User:SD0001/StubSorter.js](https://en.wikipedia.org/wiki/User:SD0001/StubSorter.js) | Adds/changes stub templates | 607 / 244 | yes | KC (similar UX) |
| delsort | Enterprisey | [User:Enterprisey/delsort.js](https://en.wikipedia.org/wiki/User:Enterprisey/delsort.js) | Lists AfDs in deletion-sorting pages | 595 / 271 | yes | – |

### 1b. Gadgets (enwiki)

| Gadget | What it does | Users / active | Verdict | Overlap |
|---|---|---|---|---|
| dark-mode-toggle / dark-mode | Dark colour scheme | 89,654 / 1,369; 66,491 / 540 | no | – |
| Navigation_popups | Hover previews (see above) | 56,500 / 1,707 | no | – |
| HotCat | Add/remove/change categories inline | 56,174 / 4,347 | yes | **KC** |
| Twinkle | Maintenance/deletion/warning suite | 51,871 / 5,121 | yes | – |
| exlinks | Open external links in new tab | 46,421 / 1,663 | no | – |
| GoogleTrans | Translate selected text | 41,756 / 544 | no | IMP (translation engine) |
| edittop | Edit link for lead section | 40,866 / 2,460 | no | – |
| wikEd | Editor | 40,011 / 655 | partly | – |
| UTCLiveClock | Clock + purge | 39,505 / 1,482 | no | – |
| citations | Citation templates in toolbar (cite dialog) | 29,392 / 2,529 | partly | – |
| ImageAnnotator | Notes on images | 28,987 / 797 | no | – |
| defaultsummaries | Preset edit summaries | 25,992 / 1,725 | no | – |
| ProveIt | Reference manager in the editor | 25,893 / 1,562 | partly (ref list/edit per page) | – |
| purgetab | Purge tab | 24,137 / 1,487 | yes (trivial batch purge) | PL |
| CommentsInLocalTime | Local time on signatures | 23,755 / 1,168 | no | – |
| DotsSyntaxHighlighter | Wikitext syntax colouring | 21,777 / 1,169 | no | – |
| revisionjumper | Jump between revisions | 18,143 / 981 | no | – |
| XTools-ArticleInfo | Page statistics header | 14,380 / 1,288 | yes (read-only) | – |
| contribsrange | Contributions for IP ranges | 14,215 / 477 | yes (read-only) | – |
| markblocked | Strike links to blocked users | 13,725 / 1,642 | no | – |
| DisambiguationLinks | Highlights links to dab pages | 13,652 / 1,642 | partly | LF |
| RTRC | Real-time recent changes for patrol | 11,851 / 461 | yes | PL |
| Prosesize | Prose size | 11,797 / 1,949 | yes | – |
| afchelper | Accept/decline Articles-for-Creation drafts | 10,796 / 739 | yes | – |
| script-installer | Install user scripts | 10,387 / 2,047 | no | – |
| Shortdesc-helper | Edit short descriptions (local + Wikidata) | 10,059 / 1,670 | yes | – |
| find-archived-section | Find where a talk section was archived | 6,909 / 780 | yes (read-only) | – |
| XFDcloser | Closes deletion discussions and does the follow-up | 1,870 / 809 | yes | – |
| refToolbar **D** | Cite toolbar in source editor | 136,159 opted out | partly | – |
| ReferenceTooltips **D** | Reference hover | 6,183 opted out | no | – |
| charinsert **D** | Special character bar | 5,679 opted out | no | – |
| formWizard **D** | Guided forms for request pages | 4,741 opted out | partly | – |
| WikiMiniAtlas **D** | Map popup for coordinates | 628 opted out | no | – |

---

## 2. Wikimedia Commons

### 2a. User scripts / tools

| Script | Author | Page | What it does | Usage | Verdict | Overlap |
|---|---|---|---|---|---|---|
| VisualFileChange (VFC) | Rillke et al. | [Help:VisualFileChange.js](https://commons.wikimedia.org/wiki/Help:VisualFileChange.js) | Batch regex/text/category changes, mass deletion requests over a file set | gadget 1,419 / 690 | yes | KC, PL |
| DelReqHandler | Rillke et al. | Gadget | Closes deletion requests, deletes/keeps files | 536 / 123 | yes (admins) | – |
| AjaxQuickDelete / QuickDelete | Commons | Gadget | Nominate for deletion, no-source/no-permission tagging, notify uploader | QuickDelete 8,296 / 1,172; AjaxQuickDelete **D** | yes | – |
| ACDC | Magnus Manske-era / Commons | Gadget | Add the same category/description/structured statement to many files | 2,079 / 436 | yes | KC |
| CoolCat | – | [Commons:CoolCat](https://commons.wikimedia.org/wiki/Commons:CoolCat) | Mobile-friendly bulk category editing with diff preview | – | yes | **KC** |
| Commons Mass Description (CMD) | – | [Commons:Commons mass description tool](https://commons.wikimedia.org/wiki/Commons:Commons_mass_description_tool) | Adds descriptions to many files | – | yes | – |
| De-Grandparent (DGP) | – | [Commons:DGP](https://commons.wikimedia.org/wiki/Commons:DGP) | Removes a parent category when a subcategory is present | – | yes | **KC** |
| commons-listfiles-editor | Wilfredor | [link](https://commons.wikimedia.org/wiki/User:Wilfredor/commons-listfiles-editor) | Edit descriptions/categories of your uploads in a table | – | yes | KC |
| commons-licence-review | Wilfredor | [link](https://commons.wikimedia.org/wiki/User:Wilfredor/commons-licence-review) | Licence review cards, sign review in one click | – | yes | – |
| commons-nominator / fpc-voter / fpc-archiver | Wilfredor | [link](https://commons.wikimedia.org/wiki/User:Wilfredor/commons-nominator) | Nominate/vote/close FP, QI, VI | – | yes | – |
| Locator-tool | – | [iw.toolforge.org/locator-tool](https://iw.toolforge.org/locator-tool) | Add {{Location}} to many files on a map | gadget 2,997 / 589 | yes | – |
| MultiDesc / Add information | Magnus Manske | [multidesc](https://iw.toolforge.org/multidesc) | Multilingual descriptions; wrap free text into {{Information}} | AddInformation gadget 4,404 / 482 | yes | IMP (translation) |
| Twinkle (Commons) | – | [Commons:Twinkle](https://commons.wikimedia.org/wiki/Commons:Twinkle) | Maintenance/vandal fighting | 1,280 / 359 | yes | – |
| FileDupes / The Usual Suspects | Magnus Manske | [filedupes](https://iw.toolforge.org/filedupes) | Duplicate files; category cleanup list | – | yes | PL |

### 2b. Gadgets (Commons)

| Gadget | What it does | Users / active | Verdict | Overlap |
|---|---|---|---|---|
| CropTool | Crop/rotate a file and upload the result | 15,868 / 3,045 | yes (needs upload) | – |
| Cat-a-lot | Move/add/remove categories for many files | 13,825 / 2,605 | yes | **KC** |
| Gallerypreview | Larger gallery previews | 8,693 / 414 | no | – |
| QuickDelete | Deletion/no-permission tagging | 8,296 / 1,172 | yes | – |
| QInominator / QICvote | Quality-image nomination and voting | 4,576 / 677; 2,194 / 425 | yes | – |
| UserMessages | Templated user-talk messages | 4,446 / 493 | yes | – |
| AddInformation | Add {{Information}} to bare files | 4,404 / 482 | yes | – |
| CatScan2-link / DeepcatSearch / Searchnotincat | Category intersection searches | 4,126 / 622; 1,357; 3,096 | yes | **PL** |
| ThumbnailPurger | Purge thumbnails | 4,110 / 401 | yes | – |
| GlobalUsageUI | Where a file is used across wikis | 3,683 / 456 | yes (read-only) | – |
| Geocodecattodo / LocatorTool | Geocoding helpers | 3,404; 2,997 / 589 | yes | – |
| GoogleImagesTineye | Reverse image search links | 3,026 / 636 | partly | – |
| VIAFDataImporter | Fill {{Creator}} from VIAF | 2,736 / 238 | yes | – |
| ImageMapEdit | Draw imagemaps | 2,369 / 332 | partly | – |
| VideoCutTool | Trim/crop videos | 2,264 / 330 | yes (heavy) | – |
| ACDC | Bulk add categories/descriptions/SDC | 2,079 / 436 | yes | KC |
| PermissionOTRS | VRT permission tagging | 1,784 / 222 | yes (VRT agents) | – |
| VisualFileChange | Batch file changes | 1,419 / 690 | yes | KC, PL |
| Adiutor | Moderation suite (CSD, warnings) | 917 / 171 | yes | – |
| DelReqHandler / UdelReqHandler | Close (un)deletion requests | 536 / 123; 98 / 55 | yes | – |
| LicenseReview | Review Flickr/external licences | 264 / 151 | yes | – |
| Restore-a-lot | Mass undeletion | 54 / 34 | yes | – |
| SVGTranslate | Translate SVG text | 48 / 33 | yes | IMP |
| HotCat **D** | Inline categories | 27,238 opted out | yes | **KC** |
| Slideshow **D** | Category slideshow | 24,126 opted out | no | – |
| ImprovedUploadForm **D** | Upload form | 2,085 opted out | partly | – |
| RotateLink / RenameLink **D** | Request rotation / file rename | 1,044; 958 opted out | yes | – |
| fastcci **D** | Fast deep-category search | 1,029 opted out | yes | **PL** |
| AjaxQuickDelete **D** | Deletion workflows | 906 opted out | yes | – |

---

## 3. Wikidata (items)

### 3a. User scripts

| Script | Author | Page | What it does | Verdict | Overlap |
|---|---|---|---|---|---|
| Duplicate Item | Magnus Manske | [link](https://www.wikidata.org/wiki/User:Magnus_Manske/duplicate_item.js) | Copy an item as a new item | yes | – |
| quickpresets | MichaelSchoenitzer | [link](https://www.wikidata.org/wiki/User:MichaelSchoenitzer/quickpresets.js) | One-click sets of common statements | yes | – |
| Wikidata useful | Magnus Manske | [link](https://www.wikidata.org/wiki/User:Magnus_Manske/wikidata_useful.js) | Quick "add statement" side box | yes | – |
| Label Collector | YMS | [link](https://www.wikidata.org/wiki/User:YMS/labelcollect.js) | Import labels/aliases from Wikipedia titles | yes | LF/IMP (sitelinks) |
| namescript | Lucas Werkmeister, Harmonia Amanda | [link](https://www.wikidata.org/wiki/User:Harmonia_Amanda/namescript.js) | Labels/descriptions for name items in all Latin languages | yes | – |
| moreIdentifiers / UseAsRef | Bargioni | [link](https://www.wikidata.org/wiki/User:Bargioni/moreIdentifiers.js) | Add authority IDs from VIAF; references from IDs | yes | – |
| SuggestClaims | Teester | [link](https://www.wikidata.org/wiki/User:Teester/SuggestClaims.js) | Suggests names, places, images as claims | yes | – |
| WikidataCleanup | Difool | [link](https://www.wikidata.org/wiki/User:Difool/WikidataCleanup.js) | Scans items and proposes cleanup edits | yes | – |
| WikidataComplete | Data-Complete-Gadget | [link](https://www.wikidata.org/wiki/User:Data-Complete-Gadget/WikidataComplete.js) | Approve ML-extracted statements | yes | – |
| CiteWright | Audiodude | [link](https://www.wikidata.org/wiki/User:Audiodude/citewright.js) | Wikipedia cite templates → Wikidata references | yes | – |
| Property Proposal Manager | ZI Jony | [link](https://www.wikidata.org/wiki/User:ZI_Jony/PropertyProposalManager.js) | Manage property proposals end to end | yes | – |
| SpeedPatrolling | Lucas Werkmeister | [link](https://www.wikidata.org/wiki/User:Lucas_Werkmeister/SpeedPatrolling) | Fast patrol/rollback queue | yes | PL |

### 3b. Gadgets (Wikidata)

| Gadget | What it does | Users / active | Verdict | Overlap |
|---|---|---|---|---|
| Merge | Merge two items, leave redirect | 23,126 / 4,858 | yes | – |
| labelLister | View/edit labels in all languages | 6,998 / 1,563 | yes | IMP |
| Move | Move sitelinks between items | 6,360 / 1,222 | yes | LF/IMP (sitelinks) |
| DuplicateReferences | Copy a reference to other statements | 6,193 / 1,319 | yes | – |
| Recoin | Shows which properties an item is missing vs. similar items | 5,424 / 872 | yes (read + add) | – |
| RequestDeletion | File a deletion request | 5,422 / 1,321 | yes | – |
| currentDate | Pre-fill today's date | 5,252 / 1,119 | no | – |
| autoEdit | Labels from sitelinks, preset descriptions | 5,055 / 1,101 | yes | – |
| Descriptions | Auto-generated descriptions | 4,689 / 1,054 | yes | – |
| slurpInterwiki | Import all sitelinks from one Wikipedia article's interlanguage links | 4,429 / 858 | yes | **LF/IMP** |
| moveClaim | Move/copy statements, change property | 3,850 / 1,022 | yes | – |
| ReasonatorTools | Links to Reasonator etc. | 3,635 / 703 | no | – |
| HotCat | Categories on Wikidata pages | 3,402 / 692 | yes | KC |
| FindRedirectsForAliases | Wikipedia redirects → aliases | 3,127 / 648 | yes | LF (redirect data) |
| relateditems | Show items linking here | 3,064 / 661 | yes (read-only) | – |
| EasyQuery | Quick SPARQL "same value" queries | 3,050 / 674 | yes | **PL** |
| SitelinkCheck | Check sitelinks before adding | 2,981 / 597 | yes | LF |
| DragNDrop / DraggableSitelinks | Drag statements/sitelinks as references | 2,871; 2,151 | partly | – |
| enumItems | Navigate items of a query | 2,345 / 416 | partly | PL |
| PrimarySources | Review proposed statements | 2,126 / 357 | yes | – |
| RearrangeValues | Reorder statement values | 2,122 / 627 | yes | – |
| SimpleTransliterate | Transliterated labels | 2,100 / 404 | yes | IMP |
| CiteTool | References via Citoid from a URL | 1,959 / 632 | yes | – |
| FamilyAncestors | Family tree view | 1,821 / 344 | yes (read-only) | – |
| CoordinateDiffMap | Map diffs of coordinates | 1,564 / 352 | no | – |
| MismatchFinder | Review mismatches vs external DBs | 1,163 / 346 | yes | – |
| Mark_as_patrolled / UnpatrolledEdits | Patrol helpers | 1,047; 547 | yes | PL |
| AuthorityControl **D** | Links IDs to external sites | 526 opted out | no | – |
| SiteIdToInterwiki **D** | Show interwiki prefix for site IDs | 458 opted out | no | – |

## 4. Wikidata Lexemes

| Tool | Author | Page | What it does | Usage | Verdict | Overlap |
|---|---|---|---|---|---|---|
| lexeme-forms gadget / Wikidata Lexeme Forms | Lucas Werkmeister | [lexeme-forms.toolforge.org](https://lexeme-forms.toolforge.org/) | Create lexemes with all standard forms from templates | gadget 905 / 202 | yes (already a web tool) | – |
| addSenseImage | – | Gadget | Add image (P18) to senses | 587 / 127 | yes | – |
| copySenses | Jon Harald Søby | [link](https://www.wikidata.org/wiki/User:Jon_Harald_S%C3%B8by/copySenses.js) | Copy senses between lexemes with backlinks | – | yes | – |
| senseItemLabel | Jon Harald Søby | [link](https://www.wikidata.org/wiki/User:Jon_Harald_S%C3%B8by/senseItemLabel.js) | Use a lemma as label on its sense's item | – | yes | – |
| jsonLexeme / newentity | Okkn / GZWDer | [link](https://www.wikidata.org/wiki/User:Okkn/jsonLexeme.js) | Create/edit lexemes from JSON | – | yes | – |
| Create New Entity | Efly, So9q | [link](https://www.wikidata.org/wiki/User:So9q/CreateNewEntity.js) | Create items or lexemes from a selector | – | yes | – |
| Hangor / Orthohin | Vesihiisi | [hangor](https://hangor.toolforge.org/) | Lexemes per language; languages lacking senses | – | yes (web tools) | PL |
| Bodh | CIS-A2K | [bodh](https://bodh.toolforge.org/) | Add statements to lexemes/senses/forms | – | yes | – |
| Mishramilan | Mahir256 | [mishramilan](https://mishramilan.toolforge.org) | Match ID lists to lexemes / create them | – | yes | – |
| Luthor | Ijon | [luthor](https://luthor.toolforge.org) | Wikisource usage examples for senses | – | yes | – |
| Lexica / Broomstick | Wikicollabs | [lexica](https://lexica-tool.toolforge.org) | Small mobile lexeme tasks; find lexemes needing work | – | yes | PL |
| Ordia (+ text-to-lexemes) | Fnielsen | [ordia](https://tools.wmflabs.org/ordia/) | Lexeme browsing, find lexemes in a text | – | yes (read-only) | – |

---

## 5. Wikisource (en)

### 5a. Scripts

| Script | Author | Page | What it does | Verdict | Overlap |
|---|---|---|---|---|---|
| PageCleanUp | Samwilson (+ Jan.Kamenicek variant) | [link](https://en.wikisource.org/wiki/User:Samwilson/PageCleanUp.js) | Clean OCR text (line joins, hyphens, quotes) | yes | – |
| CurlyQuotes | Samwilson | [link](https://en.wikisource.org/wiki/User:Samwilson/CurlyQuotes.js) | Straight → typographic quotes/dashes | yes | – |
| typoscan | AuFCL | [section](https://en.wikisource.org/wiki/Wikisource:Tools_and_scripts#typoscript) | Highlights likely OCR errors | partly (report) | – |
| Index Preview | Inductiveload | [link](https://en.wikisource.org/wiki/User:Inductiveload/index_preview) | Grid of an Index's pages; mark blank/image pages | yes | – |
| LinkedLintErrors | Samwilson | [link](https://en.wikisource.org/wiki/User:Samwilson/LinkedLintErrors.js) | Lint errors for a page and its links | yes (read-only) | PL |
| Transclusion checker | iw tools | [checker](https://iw.toolforge.org/checker/) | Which Page: pages of an Index are not transcluded | yes | PL |
| IA Upload / url2commons | iw tools | [ia-upload](https://iw.toolforge.org/ia-upload/) | Internet Archive scan → Commons | yes (already web) | – |

### 5b. Gadgets (en.wikisource)

| Gadget | What it does | Users / active | Verdict | Overlap |
|---|---|---|---|---|
| TemplatePreloader | Insert common templates | 1,236 / 59 | no | – |
| HotCat | Categories | 1,213 / 76 | yes | KC |
| RegexMenuFramework | User-defined regex cleanup menu | 635 / 33 | yes | – |
| mark-proofread | Colour links by proofread status | 572 / 40 | partly | – |
| NopInserter | Insert {{nop}} between pages | 527 / 56 | yes | – |
| WhatLeavesHere | Outgoing links/transclusions of a page | 388 / 14 | yes (read-only) | – |
| RunningHeader | Fill running header from previous page | 269 / 37 | yes | – |
| ImportPagelist | Import page list for Index from IA/other wiki | 248 / 28 | yes | IMP |
| ImageUploader | Upload images cropped from scans | 200 / 23 | yes | – |
| WikidataInfo | Show Wikidata info | 199 / 13 | no | – |
| massdelete | Delete many pages | 16 / 5 | yes (admins) | PL |
| Easy_LST **D** | Labelled section transclusion helpers | 113 opted out | partly | – |
| IndexFormTools / Fill_Index **D** | Fill Index: page fields | 21 / 20 opted out | yes | – |
| transclusion-check **D** | Show whether a Page is transcluded | 16 opted out | yes | – |
| interwiki-transclusion **D** | Transclude from other language Wikisource | 14 opted out | partly | IMP |

---

## 6. Wiktionary (en)

### 6a. Scripts

| Script | Author | Page | What it does | Verdict | Overlap |
|---|---|---|---|---|---|
| Tbot (greenify) | Ruakh | [link](https://en.wiktionary.org/wiki/User:Ruakh/Tbot.js) | Mark translation red links for fast creation | yes | – |
| nymReferer | Dixtosa | [link](https://en.wiktionary.org/wiki/User:Dixtosa/nymReferer.js) | Pre-fill new entries from red links | yes | IMP |
| AddAudio | Yair rand | [link](https://en.wiktionary.org/wiki/User:Yair_rand/AddAudio.js) | Record and add pronunciation audio | partly | – |
| AjaxEdit | Dixtosa | [link](https://en.wiktionary.org/wiki/User:Dixtosa/AjaxEdit.js) | Inline section editing | no | – |
| Minor edits | Dixtosa | [link](https://en.wiktionary.org/wiki/User:Dixtosa/minorEdits.js) | Markup/heading cleanup | yes | – |
| TranslationAdder-InputFiller / FilterTranslations | So9q | [link](https://en.wiktionary.org/wiki/User:So9q/TranslationAdder-InputFiller.js) | Faster translation entry; hide unwanted languages | partly | – |
| catwatch | Ais523 / Dixtosa | [link](https://en.wiktionary.org/wiki/User:Dixtosa/catwatch.js) | Watch pages added to categories | yes | KC/PL |
| WhoDidThat? | Dixtosa | [link](https://en.wiktionary.org/wiki/User:Dixtosa/WhoDidThat.js) | Find the revision that introduced text (blame) | yes (read-only) | – |

### 6b. Gadgets (en.wiktionary)

| Gadget | What it does | Users / active | Verdict | Overlap |
|---|---|---|---|---|
| WiktCountryFlags | Flags next to languages | 1,760 / 121 | no | – |
| HotCat | Categories | 1,479 / 205 | yes | KC |
| OrangeLinks | Colour links whose language section is missing | 1,272 / 210 | partly (report) | LF |
| AcceleratedFormCreation | One-click creation of inflected-form entries | 925 / 219 | yes | – |
| QQ / DefSideBoxes / TabbedLanguages | Reading UI | 909; 889; 865 | no | – |
| FastRevert | Quick revert | 881 / 88 | yes | – |
| RegexMenuFramework | Regex cleanup menu | 771 / 60 | yes | – |
| AjaxEdit | Inline section editing | 437 / 105 | no | – |
| ChangesByLanguage | Recent changes filtered by language section | 117 / 34 | yes | PL |
| TranslationAdder **D** | Add translations in a translation table | 135 opted out | yes | IMP (translation) |
| RhymesAdder **D** | Add entries to rhymes pages | 164 opted out | yes | – |
| TargetedTranslations **D** | Show chosen translation languages first | 133 opted out | no | – |
| FlagMovedPageForDeletion **D** | Tag redirect after move | 29 opted out | yes | – |
| PatrollingEnhancements **D** | Patrol helpers | 19 opted out | partly | – |

---

## 7. Meta / cross-wiki

### 7a. Gadgets (Meta)

| Gadget | What it does | Users / active | Verdict | Overlap |
|---|---|---|---|---|
| Hotcat | Categories | 4,563 / 351 | yes | KC |
| Navigation_popups / UTCLiveClock / edittop | UI | 3,787; 3,908; 3,142 | no | – |
| dictionaryLookupHover | Wiktionary lookup on hover | 3,135 / 75 | no | – |
| markblocked / markAdmins | Mark users | 2,817; 1,706 | no | – |
| contribsrange / rightsfilter | Range contribs; filter rights log | 2,676; 2,514 | yes (read-only) | – |
| XTools-ArticleInfo | Page stats | 2,356 / 178 | yes | – |
| WikidataInfo | Wikidata info box | 2,042 / 85 | no | – |
| MoreMenu | Extra links menu (user/page tools) | 1,865 / 92 | no | – |
| SBHandler | Handle spam-blacklist requests | 294 / 37 | yes (admins) | – |
| massblock | Block many users | 271 / 26 | yes (stewards) | – |
| Cat-a-lot | Bulk categories | 201 / 78 | yes | **KC** |
| addMe **D** | Join a project/grant page | 591 opted out | yes | – |
| formWizard **D** | Guided request forms | 539 opted out | partly | – |
| CentralAuthInterlinkFixer **D** | Fix links on CentralAuth pages | 522 opted out | no | – |

### 7b. Cross-wiki scripts in wide use (not in a single list)

| Script | Author | What it does | Verdict | Overlap |
|---|---|---|---|---|
| SWViewer | Iluvatar et al. (Toolforge) | Cross-wiki anti-vandalism queue | yes (already web) | PL |
| Global Twinkle / Twinkle ports | various | Maintenance on small wikis | yes | – |
| MassMessage / AWB-style JWB | – | Batch edits | yes | PL |

---

## 8. Other projects

| Wiki | Gadget | What it does | Users / active | Verdict | Overlap |
|---|---|---|---|---|---|
| Wikivoyage | ErrorHighligter | Highlights listing/markup errors | 286 / 64 | yes (report) | – |
| Wikivoyage | RTRC | Real-time RC | 239 / 6 | yes | PL |
| Wikivoyage | DisambiguationLinks | Dab links | 117 / 13 | partly | LF |
| Wikivoyage | ListingEditor2023 **D** | Form to add/edit listings (sleep/eat/see) | 10 opted out | yes | – |
| Wikivoyage | TripPlanner / MapFrame / Maptool **D** | Maps | 33/26/5 opted out | no | – |
| Wikiquote | HotCat / Cat-a-lot | Categories | 899 / 29; 194 / 15 | yes | KC |
| Wikiquote | userMessages | Templated warnings | 287 / 6 | yes | – |
| Wikiquote | VfDHelper / VfDcloser | Deletion discussions | 8; 5 | yes | – |
| Wikibooks | GetCollection | Collect book chapters | 558 / 2 | partly | PL |
| Wikibooks | subject-pages / BookCat | Book categorisation | 619 / 4; 112 / 5 | yes | KC |
| Wikibooks | navpop / wiked / background-awesomeness | UI | 848; 673; 792 | no | – |

---

## 9. Tool families and build order

Value = usage across projects + how much a web tool beats the in-page script (batch, page lists, any wiki). Effort = new core code beyond what ToolKIT already has (OAuth edit, page lists, Wikidata reads, MinT).

| # | Family | Members (source) | Value | Effort | Notes |
|---|---|---|---|---|---|
| 1 | **Batch editor (JWB/AWB-like)** | JWB, VisualFileChange (text part), RegexMenuFramework, MOSNUM dates, dashes, CurlyQuotes, PageCleanUp, Minor edits | very high | low | Page-list generators exist (PL). Add regex rules + preset rule packs per wiki, diff preview, save. Almost every "fix X style" script becomes a rule pack. |
| 2 | **Wikidata item tools** | Merge, Move (sitelinks), slurpInterwiki, moveClaim, DuplicateReferences, labelLister, autoEdit/Descriptions, Label Collector, FindRedirectsForAliases, SitelinkCheck, RequestDeletion | very high (Merge 23k) | low–medium | LF/IMP already resolve sitelinks; slurpInterwiki + Move + Merge is a natural "Sitelink manager". Labels in many languages via MinT fits IMP's translation. |
| 3 | **Maintenance tagging (Twinkle-like)** | Twinkle, RedWarn, QuickDelete/AjaxQuickDelete, Adiutor, MoveToDraft, StubSorter, Rater, UserMessages | very high (Twinkle 52k) | medium | Needs per-wiki config (template names, CSD criteria). Make config a wiki-editable JSON page so it works on any wiki (bnwiki first). |
| 4 | **Reference tools** | reFill, Citation bot toolbox, CiteTool, CiteWright, ProveIt (list/edit), HarvErrors, unreliable/CiteHighlighter (report) | high | medium | Citoid API gives metadata for bare URLs; per-wiki cite template mapping via Wikidata (same trick as LF's interlanguage-link templates). |
| 5 | **File/Commons tools** | Cat-a-lot (done in KC), VisualFileChange, ACDC, CMD/MultiDesc/AddInformation, DGP, DelReqHandler, LicenseReview, Locator, RotateLink/RenameLink, CropTool | high (CropTool 16k, Cat-a-lot 14k) | medium | VFC/ACDC/DGP extend KC directly. CropTool needs upload-by-chunk; later. |
| 6 | **Link tools** | DisamAssist, duplinks, linkclassifier/DisambiguationLinks, OrangeLinks | medium–high | low | Lives next to Link Fixer: "Disambiguation fixer" tab and duplicate-link remover. |
| 7 | **Discussion/process closers** | XFDcloser, afchelper, GANReviewTool, OneClickArchiver, delsort, VfDcloser | medium (enwiki-centric) | medium–high | Process pages differ per wiki; do generic archiver first. |
| 8 | **Patrol feeds** | recent2, RTRC, SpeedPatrolling, Mark_as_patrolled, ChangesByLanguage, FastRevert | medium | medium | Real-time via EventStreams; overlap with SWViewer, so lower priority. |
| 9 | **Lexeme tools** | lexeme-forms gadget, copySenses, senseItemLabel, addSenseImage, jsonLexeme, Bodh | medium | medium | Strong for bnwiki/Bangla lexemes: bulk lexeme creation from a word list + forms templates; link senses to items. |
| 10 | **Wikisource proofreading/index tools** | IndexFormTools/Fill_Index, ImportPagelist, Index Preview, transclusion checker, RunningHeader, NopInserter, PageCleanUp | medium | medium | Index creation from a Commons PDF/DjVu + pagelist + transclusion check works well as one wizard. |
| 11 | **Wiktionary entry tools** | AcceleratedFormCreation, TranslationAdder, RhymesAdder, Tbot, nymReferer | medium | high | Heavily tied to enwiktionary modules; generalise only with per-wiki templates. |
| 12 | **Read-only reports** | prosesize, DYKcheck, XTools-ArticleInfo, contribsrange, GlobalUsageUI, relateditems, Recoin, find-archived-section, WhoDidThat | medium | low | Cheap add-ons on the page view; no OAuth needed. |
| – | Not portable | popups, dark mode, clocks, edittop, wikEd, syntax highlighter, ReferenceTooltips, charinsert, WikiMiniAtlas, Slideshow, markblocked, CommentsInLocalTime | – | – | In-page UI only. |

**Suggested order:** 1 Batch editor → 2 Wikidata item tools (Sitelink manager + Merge) → 6 Link tools (with LF) → 5 File tools extending kitCat (VFC/ACDC/DGP) → 3 Maintenance tagging → 4 Reference tools → 12 reports → 9 Lexemes → 10 Wikisource → 7 closers → 8 patrol → 11 Wiktionary.
