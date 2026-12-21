import { register } from '../tk';

register('wikiedit', {
  where: ['any'],
  run(ctx) {
    window.open(ctx.siteUrl('/tool/wikiedit', { wiki: ctx.page.db, title: ctx.page.title }), '_blank', 'noopener');
  },
});
