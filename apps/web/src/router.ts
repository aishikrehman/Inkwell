import { toolByPath } from './lib/tools';
import { noteVisit } from './lib/toolprefs';
import { createRouter, createWebHistory, type RouteComponent } from 'vue-router';
import Home from './pages/Home.vue';
import Fixer from './pages/Fixer.vue';
import Importer from './pages/Importer.vue';
import SpecialPages from './pages/special/SpecialPages.vue';
import Preferences from './pages/special/Preferences.vue';
import NoSuchPage from './pages/special/NoSuchPage.vue';
import HelpContents from './pages/help/HelpContents.vue';

const optional = import.meta.glob<{ default: RouteComponent }>(['./pages/KitCat.vue', './pages/AllTools.vue', './pages/special/*.vue', './pages/Reader.vue', './pages/tools/*.vue', './pages/help/HelpApi.vue', './pages/GadgetInstall.vue']);
const lazy = (path: string) => optional[path] || (() => Promise.resolve(NoSuchPage));

export type PageKind = 'main' | 'tool' | 'special' | 'help';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    kind?: PageKind;
    chooser?: boolean;
    head?: boolean;
    bare?: boolean;
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'main',
      component: Home,
      meta: { title: 'Main Page', kind: 'main' },
      beforeEnter: (to) => (to.query.pages ? { path: '/tool/linkfixer', query: to.query } : true),
    },
    { path: '/tools', name: 'tools', component: lazy('./pages/AllTools.vue'), meta: { title: 'All tools', kind: 'special', head: false } },
    { path: '/tool/linkfixer', name: 'fixer', component: Fixer, meta: { title: 'Link Fixer', kind: 'tool' } },
    { path: '/tool/importer', name: 'importer', component: Importer, meta: { title: 'Importer', kind: 'tool' } },
    { path: '/tool/kitcat', name: 'kitcat', component: lazy('./pages/KitCat.vue'), meta: { title: 'Category Management (kitCat)', kind: 'tool' } },
    { path: '/tool/workflows', name: 'workflows', component: lazy('./pages/tools/Workflows.vue'), meta: { title: 'Workflows', kind: 'tool' } },
    { path: '/tool/scripts', name: 'scripts', component: lazy('./pages/tools/Scripts.vue'), meta: { title: 'Script & gadget manager', kind: 'tool' } },
    { path: '/tool/studio', name: 'studio', component: lazy('./pages/tools/Studio.vue'), meta: { title: 'Template & module studio', kind: 'tool' } },
    { path: '/tool/sdc', name: 'sdc', component: lazy('./pages/tools/SdcTagger.vue'), meta: { title: 'SDC tagger', kind: 'tool', chooser: false } },
    { path: '/tool/lexemes', name: 'lexemes', component: lazy('./pages/tools/Lexemes.vue'), meta: { title: 'Lexeme & Wiktionary lab', kind: 'tool' } },
    { path: '/tool/sparql', name: 'sparql', component: lazy('./pages/tools/Sparql.vue'), meta: { title: 'SPARQL editor', kind: 'tool' } },
    { path: '/tool/voice', name: 'voice', component: lazy('./pages/tools/Voice.vue'), meta: { title: 'Voice typing', kind: 'tool' } },
    { path: '/tool/avtrim', name: 'avtrim', component: lazy('./pages/tools/AvTrim.vue'), meta: { title: 'Audio and video cutter', kind: 'tool' } },
    { path: '/tool/shootme', name: 'shootme', component: lazy('./pages/tools/ShootMe.vue'), meta: { title: 'Photos needed nearby', kind: 'tool' } },
    { path: '/tool/gphotos', name: 'gphotos', component: lazy('./pages/tools/GPhotos.vue'), meta: { title: 'Google Photos import', kind: 'tool' } },
    { path: '/tool/flickr', name: 'flickr', component: lazy('./pages/tools/Flickr.vue'), meta: { title: 'Flickr → Commons', kind: 'tool', chooser: false } },
    { path: '/read/:domain/:title(.*)*', name: 'reader', component: lazy('./pages/Reader.vue'), meta: { title: 'Reader', kind: 'special', chooser: false, head: false } },
    { path: '/tool/blame', name: 'blame', component: lazy('./pages/tools/Blame.vue'), meta: { title: 'Text blame & history', kind: 'tool' } },
    { path: '/tool/missing', name: 'missing', component: lazy('./pages/tools/Missing.vue'), meta: { title: 'Missing articles', kind: 'tool' } },
    { path: '/tool/stubs', name: 'stubs', component: lazy('./pages/tools/Stubs.vue'), meta: { title: 'Stub expander', kind: 'tool' } },
    { path: '/tool/infobox', name: 'infobox', component: lazy('./pages/tools/Infobox.vue'), meta: { title: 'Infobox filler', kind: 'tool' } },
    { path: '/tool/typos', name: 'typos', component: lazy('./pages/tools/Typos.vue'), meta: { title: 'Spelling & typos', kind: 'tool' } },
    { path: '/tool/copyvio', name: 'copyvio', component: lazy('./pages/tools/Copyvio.vue'), meta: { title: 'Copyvio check', kind: 'tool' } },
    { path: '/tool/deletion', name: 'deletion', component: lazy('./pages/tools/Deletion.vue'), meta: { title: 'Deletion requests', kind: 'tool' } },
    { path: '/tool/patrol', name: 'patrol', component: lazy('./pages/tools/Patrol.vue'), meta: { title: 'Live patrol', kind: 'tool' } },
    { path: '/tool/campaign', name: 'campaign', component: lazy('./pages/tools/Campaign.vue'), meta: { title: 'Campaign kit', kind: 'tool' } },
    { path: '/tool/mentor', name: 'mentor', component: lazy('./pages/tools/Mentor.vue'), meta: { title: 'Mentor inbox', kind: 'tool' } },
    { path: '/tool/massmessage', name: 'massmessage', component: lazy('./pages/tools/MassMessage.vue'), meta: { title: 'Mass message', kind: 'tool' } },
    { path: '/tool/discussion', name: 'discussion', component: lazy('./pages/tools/Discussion.vue'), meta: { title: 'Discussion helper', kind: 'tool' } },
    { path: '/tool/archiver', name: 'archiver', component: lazy('./pages/tools/TalkArchiver.vue'), meta: { title: 'Talk page archiver', kind: 'tool' } },
    { path: '/tool/usersummary', name: 'usersummary', component: lazy('./pages/tools/UserSummary.vue'), meta: { title: 'User summary', kind: 'tool' } },
    { path: '/wiki/Special\\:Inbox', name: 'inbox', component: lazy('./pages/special/Inbox.vue'), meta: { title: 'Inbox', kind: 'special', chooser: false } },
    { path: '/wiki/Special\\:Me', name: 'me', component: lazy('./pages/special/Me.vue'), meta: { title: 'My dashboard', kind: 'special', chooser: false } },
    { path: '/wiki/Special\\:Batches', name: 'batches', component: lazy('./pages/special/Batches.vue'), meta: { title: 'Batches', kind: 'special', chooser: false } },
    { path: '/tool/translate', name: 'translate', component: lazy('./pages/tools/Translate.vue'), meta: { title: 'Translate', kind: 'tool' } },
    { path: '/tool/media', name: 'media', component: lazy('./pages/tools/Media.vue'), meta: { title: 'Media', kind: 'tool' } },
    { path: '/tool/worklists', name: 'worklists', component: lazy('./pages/tools/Worklists.vue'), meta: { title: 'Worklists', kind: 'tool', chooser: false } },
    { path: '/tool/health', name: 'health', component: lazy('./pages/tools/Health.vue'), meta: { title: 'Page health', kind: 'tool' } },
    { path: '/tool/recipes', name: 'recipes', component: lazy('./pages/tools/Recipes.vue'), meta: { title: 'Recipes', kind: 'tool' } },
    { path: '/tool/wikiedit', name: 'wikiedit', component: lazy('./pages/tools/WikiEdit.vue'), meta: { title: 'WikiEdit', kind: 'tool', chooser: false, bare: true } },
    { path: '/tool/fileusage', name: 'fileusage', redirect: (to) => ({ path: '/tool/media', query: { ...to.query, tab: 'rename' } }) },
    { path: '/tool/wsocr', name: 'wsocr', component: lazy('./pages/tools/WsOcr.vue'), meta: { title: 'Wikisource OCR', kind: 'tool' } },
    { path: '/tool/drafts', name: 'drafts', component: lazy('./pages/tools/Drafts.vue'), meta: { title: 'Move to draft', kind: 'tool' } },
    { path: '/tool/redirects', name: 'redirects', component: lazy('./pages/tools/Redirects.vue'), meta: { title: 'Redirect fixer', kind: 'tool' } },
    { path: '/tool/batchmove', name: 'batchmove', component: lazy('./pages/tools/BatchMove.vue'), meta: { title: 'Batch move', kind: 'tool' } },
    { path: '/tool/welcome', name: 'welcome', component: lazy('./pages/tools/Welcome.vue'), meta: { title: 'Welcome new users', kind: 'tool' } },
    { path: '/tool/pagecreator', name: 'pagecreator', component: lazy('./pages/tools/PageCreator.vue'), meta: { title: 'Bulk page creator', kind: 'tool' } },
    { path: '/tool/batchstatements', name: 'batchstatements', component: lazy('./pages/tools/BatchStatements.vue'), meta: { title: 'Batch statements', kind: 'tool', chooser: false } },
    { path: '/tool/disambig', name: 'disambig', component: lazy('./pages/tools/Disambig.vue'), meta: { title: 'Disambiguation fixer', kind: 'tool' } },
    { path: '/tool/batchedit', name: 'batchedit', component: lazy('./pages/tools/BatchEdit.vue'), meta: { title: 'Batch editor', kind: 'tool' } },
    { path: '/tool/wsindex', name: 'wsindex', component: lazy('./pages/tools/WsIndex.vue'), meta: { title: 'Wikisource Index wizard', kind: 'tool' } },
    { path: '/tool/filebatch', name: 'filebatch', redirect: (to) => ({ path: '/tool/media', query: { ...to.query, tab: 'admin', view: 'batch' } }) },
    { path: '/tool/sitelinks', name: 'sitelinks', component: lazy('./pages/tools/Sitelinks.vue'), meta: { title: 'Sitelink manager', kind: 'tool' } },
    { path: '/tool/wdmerge', name: 'wdmerge', component: lazy('./pages/tools/WdMerge.vue'), meta: { title: 'Wikidata Merge', kind: 'tool', chooser: false } },
    { path: '/tool/reffill', name: 'reffill', component: lazy('./pages/tools/RefFill.vue'), meta: { title: 'Reference filler', kind: 'tool' } },
    { path: '/tool/tagger', name: 'tagger', component: lazy('./pages/tools/Tagger.vue'), meta: { title: 'Maintenance tagging', kind: 'tool' } },
    { path: '/tool/labels', name: 'labels', component: lazy('./pages/tools/Labels.vue'), meta: { title: 'Labels in many languages', kind: 'tool', chooser: false } },
    { path: '/wiki/Special\\:SpecialPages', name: 'specialpages', component: SpecialPages, meta: { title: 'Special pages', kind: 'special' } },
    { path: '/wiki/Special\\:Preferences', name: 'preferences', component: Preferences, meta: { title: 'Preferences', kind: 'special' } },
    { path: '/wiki/Special\\:MyEdits', name: 'myedits', component: lazy('./pages/special/MyEdits.vue'), meta: { title: 'My edits', kind: 'special' } },
    { path: '/wiki/Special\\:Gadget', name: 'gadget', component: lazy('./pages/GadgetInstall.vue'), meta: { title: 'Install on a wiki', kind: 'special' } },
    { path: '/wiki/Help\\:Contents', name: 'help', component: HelpContents, meta: { title: 'Help:Contents', kind: 'help' } },
    { path: '/wiki/Help\\:API', name: 'helpapi', component: lazy('./pages/help/HelpApi.vue'), meta: { title: 'Help:API', kind: 'help' } },
    { path: '/:rest(.*)*', name: 'nosuchpage', component: NoSuchPage, meta: { title: 'No such special page', kind: 'special' } },
  ],
});

router.afterEach((to) => {
  const tool = toolByPath(to.path);
  if (tool) noteVisit(tool.id);
});
