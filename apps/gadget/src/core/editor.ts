import { SUMMARY_TAIL } from './names';
import type { EditorHandle } from './types';

export function veSource(): any {
  const ve = window.ve;
  const target = ve && ve.init && ve.init.target;
  const surface = target && target.active !== false && target.getSurface && target.getSurface();
  return surface && surface.getMode && surface.getMode() === 'source' && ve.dm && ve.dm.sourceConverter ? surface : null;
}

export function editorHandle(): EditorHandle | null {
  const surface = veSource();
  const ve = window.ve;
  if (surface) {
    return {
      kind: 've',
      get: () => ve.dm.sourceConverter.getSourceTextFromModel(surface.getModel().getDocument()),
      set: (t) => {
        const model = surface.getModel();
        model.getLinearFragment(model.getDocument().getDocumentRange()).insertContent(ve.dm.sourceConverter.getDataFromSourceText(t, false));
      },
      summary: () => {},
    };
  }
  const $box = $('#wpTextbox1');
  if (!$box.length) return null;
  return {
    kind: 'textarea',
    get: () => $box.textSelection('getContents'),
    set: (t) => { $box.textSelection('setContents', t); },
    summary: (s) => {
      const el = document.getElementById('wpSummary') as HTMLInputElement | null;
      if (!el) return;
      const SUFFIX = SUMMARY_TAIL;
      const section = (el.value.match(/^\/\*.*?\*\/\s*/) || [''])[0];
      const parts = el.value.slice(section.length).split(SUFFIX).join('').split(/;\s*/).map((x) => x.trim()).filter(Boolean);
      const add = s.split(SUFFIX).join('').trim();
      if (add && !parts.includes(add)) parts.push(add);
      el.value = section + parts.join('; ') + SUFFIX;
    },
  };
}
