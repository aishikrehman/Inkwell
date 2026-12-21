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

const optional = import.meta.glob<{ default: RouteComponent }>(['./pages/KitCat.vue', './pages/AllTools.vue', './pages/special/MyEdits.vue', './pages/tools/*.vue', './pages/help/HelpApi.vue', './pages/GadgetInstall.vue']);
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
