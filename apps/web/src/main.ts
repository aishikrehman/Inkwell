import { createApp } from 'vue';
import './styles/google-sans.css';
import './styles/zury-base.css';
import './styles/zury.css';
import './styles/app.css';
import './styles.css';
import App from './App.vue';
import { router } from './router';
import { t } from './lib/i18n';

const CDX: Record<string, string> = {
  'cdx-message-dismiss-button-label': 'Close',
  'cdx-label-optional-flag': '(optional)',
  'cdx-dialog-close-button-label': 'Close',
  'cdx-popover-close-button-label': 'Close',
};

createApp(App)
  .use(router)
  .provide('CdxI18nFunction', (key: string) => (CDX[key] ? t(CDX[key]) : null))
  .mount('#app');

void import('../vendor/zury-base.js');
