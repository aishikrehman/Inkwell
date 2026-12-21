import { readOrEmpty, register } from '../tk';
import type { Ctx, Source } from '../core/types';

function open(ctx: Ctx): void {
  const { ui, lib, msg, page, store } = ctx;
  const dlg = ctx.dialog();
  const engine = ui.select([{ value: 'tesseract', label: 'Tesseract' }, { value: 'google', label: 'Google' }], store.get('engine', 'tesseract'));
  const langs = ui.input(store.get('langs', page.contentLang), page.contentLang);
  const setup = () => {
    dlg.show(ui.field(msg('ocr-engine'), engine), ui.field(msg('ocr-langs'), langs), ui.note(msg('ocr-privacy'), 'notice'));
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('ocr-go'), go, 'primary'));
  };
  const go = async () => {
    store.set('engine', engine.value);
    store.set('langs', langs.value);
    dlg.busy(msg('ocr-working'));
    try {
      const site = await ctx.site();
      const img = await lib.pageImage(site, page.title);
      if (!img.url) throw new Error(msg('ocr-noimage'));
      const text = (await lib.runOcr(img.url, engine.value as 'tesseract' | 'google', langs.value.split(/[\s,]+/).filter(Boolean))).trim();
      const summary = lib.toolSummary(site.lang, { ocr: true });
      if (ctx.editor) {
        const src: Source = { title: page.title, text: ctx.editor.get(), revid: null, timestamp: null, fromEditor: true };
        ctx.review(dlg, src, { text, summary }, { back: setup });
        return;
      }
      const src = await readOrEmpty(ctx, page.title);
      const parts = lib.parsePageText(src.text);
      const notes = parts.level !== null && parts.level >= 3 ? [msg('ocr-proofread')] : [];
      const out = lib.buildPageText({ level: parts.level ?? 1, user: parts.user || page.user || '', header: parts.header, body: `${text}\n`, footer: parts.footer });
      ctx.review(dlg, src, { text: out, summary, notes }, { back: setup });
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };
  setup();
}

register('wsocr', { run: open, editor: open });
