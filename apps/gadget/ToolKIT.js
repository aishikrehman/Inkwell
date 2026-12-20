/*
 * Wikimedia ToolKIT gadget: Link Fixer, kitCat quick categories and Importer on any Wikimedia wiki.
 * Licence: MIT
 */
(function () {
	'use strict';

	if (window.ToolKITLoaded) return;
	window.ToolKITLoaded = true;

	var cfg = Object.assign({ api: 'https://toolkit.toolforge.org' }, window.ToolKITConfig || {});
	var BASE = String(cfg.api).replace(/\/+$/, '');

	var MESSAGES = {
		en: {
			'toolkit-name': 'Wikimedia ToolKIT',
			'toolkit-portlet-fix': 'ToolKIT: Fix links',
			'toolkit-portlet-cats': 'ToolKIT: Categories',
			'toolkit-portlet-import': 'ToolKIT: Import here',
			'toolkit-portlet-site': 'Wikimedia ToolKIT',
			'toolkit-portlet-fix-tip': 'Replace links, categories and templates with local pages found through Wikidata',
			'toolkit-portlet-cats-tip': 'Add, remove or rename categories of this page',
			'toolkit-portlet-import-tip': 'Copy this page from another wiki',
			'toolkit-portlet-site-tip': 'Open the full ToolKIT site',
			'toolkit-fix-title': 'Fix links',
			'toolkit-source': 'Source wiki',
			'toolkit-source-help': 'Database name of the wiki the links come from, for example the wiki this page was translated from.',
			'toolkit-source-placeholder': 'Search wikis…',
			'toolkit-from-langlinks': 'From this page\'s language links:',
			'toolkit-options': 'What to fix',
			'toolkit-opt-links': 'Links',
			'toolkit-opt-cats': 'Categories',
			'toolkit-opt-templates': 'Templates',
			'toolkit-opt-redirects': 'Also replace redirects',
			'toolkit-opt-rename': 'Rename every template that has a local page',
			'toolkit-wrappers': 'Extra red-link templates',
			'toolkit-wrappers-help': 'One template name per line. Kept for this wiki in your browser.',
			'toolkit-analyze': 'Find changes',
			'toolkit-analyzing': 'Looking for local pages…',
			'toolkit-changes': '$1 changes',
			'toolkit-nochanges': 'Nothing to fix on this page.',
			'toolkit-kind-link': 'Link',
			'toolkit-kind-category': 'Category',
			'toolkit-kind-template': 'Template',
			'toolkit-kind-wrapper': 'Red-link template',
			'toolkit-via-redirect': 'redirect',
			'toolkit-all': 'All',
			'toolkit-none': 'None',
			'toolkit-diff': 'Show changes',
			'toolkit-hide-diff': 'Hide changes',
			'toolkit-summary': 'Edit summary',
			'toolkit-save': 'Save',
			'toolkit-apply': 'Apply to edit box',
			'toolkit-cancel': 'Cancel',
			'toolkit-close': 'Close',
			'toolkit-back': 'Back',
			'toolkit-saving': 'Saving…',
			'toolkit-saved': 'Saved.',
			'toolkit-nochange-saved': 'The page was already up to date.',
			'toolkit-applied': 'The edit box was updated with $1 changes. Review and save the page.',
			'toolkit-missing': 'Missing here ($1)',
			'toolkit-missing-help': 'These pages exist on the source wiki but not here.',
			'toolkit-create': 'import',
			'toolkit-error': 'Error: $1',
			'toolkit-not-wikitext': 'This page is not wikitext.',
			'toolkit-no-editor': 'The editor could not be read.',
			'toolkit-edit-button': 'Fix links',
			'toolkit-cats-edit': 'edit',
			'toolkit-cats-title': 'Categories',
			'toolkit-cats-add': 'Add a category',
			'toolkit-cats-rename': 'Rename',
			'toolkit-cats-remove': 'Remove',
			'toolkit-cats-undo': 'Undo',
			'toolkit-cats-template': 'Added by a template; edit the template to change it.',
			'toolkit-cats-new': 'new',
			'toolkit-cats-missing': 'Category page does not exist',
			'toolkit-cats-pending': '$1 pending changes',
			'toolkit-cats-none': 'No categories.',
			'toolkit-import-title': 'Import this page',
			'toolkit-import-search': 'Wikidata items matching this title',
			'toolkit-import-searching': 'Searching Wikidata…',
			'toolkit-import-noitems': 'No Wikidata item with a page on the source wiki was found for this title.',
			'toolkit-import-manual': 'Source page title',
			'toolkit-import-manual-help': 'Title of the page on the source wiki.',
			'toolkit-import-engine': 'Translate templates',
			'toolkit-engine-none': 'No translation',
			'toolkit-engine-mint': 'MinT',
			'toolkit-engine-google': 'Google',
			'toolkit-import-prepare': 'Prepare import',
			'toolkit-import-preparing': 'Copying and fixing links…',
			'toolkit-import-exists': 'This item already has a page here: $1',
			'toolkit-import-linked': 'already linked here',
			'toolkit-import-filled': 'Imported text from $1 was put in the edit box. Review it and save.',
			'toolkit-sitelink-ask': 'Link this page to Wikidata item $1?',
			'toolkit-sitelink-yes': 'Link to Wikidata',
			'toolkit-sitelink-no': 'Not now',
			'toolkit-sitelink-done': 'Linked to Wikidata item $1.',
			'toolkit-fill-source': 'Choose a source wiki.'
		},
		bn: {
			'toolkit-name': 'উইকিমিডিয়া টুলকিট',
			'toolkit-portlet-fix': 'টুলকিট: সংযোগ ঠিক করুন',
			'toolkit-portlet-cats': 'টুলকিট: বিষয়শ্রেণী',
			'toolkit-portlet-import': 'টুলকিট: এখানে আমদানি',
			'toolkit-portlet-site': 'উইকিমিডিয়া টুলকিট',
			'toolkit-portlet-fix-tip': 'উইকিউপাত্তের মাধ্যমে পাওয়া স্থানীয় পাতা দিয়ে সংযোগ, বিষয়শ্রেণী ও টেমপ্লেট প্রতিস্থাপন',
			'toolkit-portlet-cats-tip': 'এই পাতার বিষয়শ্রেণী যোগ, অপসারণ বা নামান্তর',
			'toolkit-portlet-import-tip': 'অন্য উইকি থেকে এই পাতা অনুলিপি করুন',
			'toolkit-portlet-site-tip': 'পূর্ণ টুলকিট সাইট খুলুন',
			'toolkit-fix-title': 'সংযোগ ঠিক করুন',
			'toolkit-source': 'উৎস উইকি',
			'toolkit-source-help': 'যে উইকি থেকে সংযোগগুলো এসেছে তার ডেটাবেস নাম, যেমন যে উইকি থেকে পাতাটি অনূদিত।',
			'toolkit-source-placeholder': 'উইকি খুঁজুন…',
			'toolkit-from-langlinks': 'এই পাতার আন্তঃভাষা সংযোগ থেকে:',
			'toolkit-options': 'যা ঠিক করা হবে',
			'toolkit-opt-links': 'সংযোগ',
			'toolkit-opt-cats': 'বিষয়শ্রেণী',
			'toolkit-opt-templates': 'টেমপ্লেট',
			'toolkit-opt-redirects': 'পুনর্নির্দেশও প্রতিস্থাপন',
			'toolkit-opt-rename': 'স্থানীয় পাতা থাকা সব টেমপ্লেটের নাম বদলান',
			'toolkit-wrappers': 'অতিরিক্ত লাল সংযোগ টেমপ্লেট',
			'toolkit-wrappers-help': 'প্রতি লাইনে একটি টেমপ্লেটের নাম। এই উইকির জন্য আপনার ব্রাউজারে রাখা হয়।',
			'toolkit-analyze': 'পরিবর্তন খুঁজুন',
			'toolkit-analyzing': 'স্থানীয় পাতা খোঁজা হচ্ছে…',
			'toolkit-changes': '$1টি পরিবর্তন',
			'toolkit-nochanges': 'এই পাতায় ঠিক করার কিছু নেই।',
			'toolkit-kind-link': 'সংযোগ',
			'toolkit-kind-category': 'বিষয়শ্রেণী',
			'toolkit-kind-template': 'টেমপ্লেট',
			'toolkit-kind-wrapper': 'লাল সংযোগ টেমপ্লেট',
			'toolkit-via-redirect': 'পুনর্নির্দেশ',
			'toolkit-all': 'সব',
			'toolkit-none': 'কোনোটি না',
			'toolkit-diff': 'পরিবর্তন দেখান',
			'toolkit-hide-diff': 'পরিবর্তন লুকান',
			'toolkit-summary': 'সম্পাদনা সারাংশ',
			'toolkit-save': 'প্রকাশ করুন',
			'toolkit-apply': 'সম্পাদনা বাক্সে বসান',
			'toolkit-cancel': 'বাতিল',
			'toolkit-close': 'বন্ধ',
			'toolkit-back': 'পেছনে',
			'toolkit-saving': 'প্রকাশ করা হচ্ছে…',
			'toolkit-saved': 'প্রকাশিত হয়েছে।',
			'toolkit-nochange-saved': 'পাতাটি আগে থেকেই হালনাগাদ ছিল।',
			'toolkit-applied': 'সম্পাদনা বাক্সে $1টি পরিবর্তন বসানো হয়েছে। দেখে নিয়ে পাতাটি প্রকাশ করুন।',
			'toolkit-missing': 'এখানে নেই ($1)',
			'toolkit-missing-help': 'এই পাতাগুলো উৎস উইকিতে আছে কিন্তু এখানে নেই।',
			'toolkit-create': 'আমদানি',
			'toolkit-error': 'ত্রুটি: $1',
			'toolkit-not-wikitext': 'এই পাতাটি উইকিপাঠ্য নয়।',
			'toolkit-no-editor': 'সম্পাদক পড়া যায়নি।',
			'toolkit-edit-button': 'সংযোগ ঠিক করুন',
			'toolkit-cats-edit': 'সম্পাদনা',
			'toolkit-cats-title': 'বিষয়শ্রেণী',
			'toolkit-cats-add': 'বিষয়শ্রেণী যোগ করুন',
			'toolkit-cats-rename': 'নামান্তর',
			'toolkit-cats-remove': 'অপসারণ',
			'toolkit-cats-undo': 'পূর্বাবস্থা',
			'toolkit-cats-template': 'টেমপ্লেট থেকে যুক্ত; বদলাতে টেমপ্লেটটি সম্পাদনা করুন।',
			'toolkit-cats-new': 'নতুন',
			'toolkit-cats-missing': 'বিষয়শ্রেণী পাতাটি নেই',
			'toolkit-cats-pending': '$1টি পরিবর্তন বাকি',
			'toolkit-cats-none': 'কোনো বিষয়শ্রেণী নেই।',
			'toolkit-import-title': 'এই পাতা আমদানি করুন',
			'toolkit-import-search': 'এই শিরোনামের সাথে মেলে এমন উইকিউপাত্ত আইটেম',
			'toolkit-import-searching': 'উইকিউপাত্তে খোঁজা হচ্ছে…',
			'toolkit-import-noitems': 'এই শিরোনামের জন্য উৎস উইকিতে পাতাসহ কোনো উইকিউপাত্ত আইটেম পাওয়া যায়নি।',
			'toolkit-import-manual': 'উৎস পাতার শিরোনাম',
			'toolkit-import-manual-help': 'উৎস উইকিতে পাতাটির শিরোনাম।',
			'toolkit-import-engine': 'টেমপ্লেট অনুবাদ',
			'toolkit-engine-none': 'অনুবাদ নয়',
			'toolkit-engine-mint': 'MinT',
			'toolkit-engine-google': 'গুগল',
			'toolkit-import-prepare': 'আমদানি প্রস্তুত করুন',
			'toolkit-import-preparing': 'অনুলিপি ও সংযোগ ঠিক করা হচ্ছে…',
			'toolkit-import-exists': 'এই আইটেমের এখানে ইতিমধ্যে পাতা আছে: $1',
			'toolkit-import-linked': 'এখানে ইতিমধ্যে সংযুক্ত',
			'toolkit-import-filled': '$1 থেকে আমদানি করা লেখা সম্পাদনা বাক্সে বসানো হয়েছে। দেখে নিয়ে প্রকাশ করুন।',
			'toolkit-sitelink-ask': 'এই পাতাটি উইকিউপাত্ত আইটেম $1-এর সাথে সংযুক্ত করবেন?',
			'toolkit-sitelink-yes': 'উইকিউপাত্তে সংযুক্ত করুন',
			'toolkit-sitelink-no': 'এখন নয়',
			'toolkit-sitelink-done': 'উইকিউপাত্ত আইটেম $1-এর সাথে সংযুক্ত হয়েছে।',
			'toolkit-fill-source': 'একটি উৎস উইকি বেছে নিন।'
		}
	};

	var SUMMARIES = {
		en: {
			fix: 'Fixed {n} links, categories and templates to local pages (Wikimedia ToolKIT)',
			import: 'Imported from {source} (Wikimedia ToolKIT)',
			catedit: 'Changed categories: {changes} (kitCat)'
		},
		bn: {
			fix: '{n}টি সংযোগ, বিষয়শ্রেণী ও টেমপ্লেট স্থানীয় পাতায় ঠিক করা হয়েছে (Wikimedia ToolKIT)',
			import: '{source} থেকে আমদানি (Wikimedia ToolKIT)',
			catedit: 'বিষয়শ্রেণী পরিবর্তন: {changes} (kitCat)'
		}
	};

	function summary(kind, values) {
		var set = SUMMARIES[mw.config.get('wgContentLanguage')] || SUMMARIES.en;
		return set[kind].replace(/\{(\w+)\}/g, function (m, k) {
			return Object.prototype.hasOwnProperty.call(values, k) ? String(values[k]) : m;
		});
	}

	function setMessages() {
		var lang = mw.config.get('wgUserLanguage');
		var base = (lang || '').split('-')[0];
		mw.messages.set(MESSAGES.en);
		if (MESSAGES[lang]) mw.messages.set(MESSAGES[lang]);
		else if (MESSAGES[base]) mw.messages.set(MESSAGES[base]);
	}

	function msg(key) {
		return mw.msg.apply(mw, ['toolkit-' + key].concat([].slice.call(arguments, 1)));
	}

	var DB = mw.config.get('wgDBname');
	var NS_CAT = 14;
	var api;
	var Vue;
	var codex;

	var store = {
		get: function (k, d) {
			var v = mw.storage.get('toolkit-' + k);
			return v === null || v === false || v === undefined ? d : v;
		},
		set: function (k, v) { mw.storage.set('toolkit-' + k, v); },
		json: function (k, d) {
			try { var v = this.get(k, null); return v ? JSON.parse(v) : d; } catch (e) { return d; }
		},
		setJson: function (k, v) { this.set(k, JSON.stringify(v)); }
	};

	var session = {
		get: function (k) {
			try { var v = mw.storage.session.get('toolkit-' + k); return v ? JSON.parse(v) : null; } catch (e) { return null; }
		},
		set: function (k, v) { mw.storage.session.set('toolkit-' + k, JSON.stringify(v)); },
		remove: function (k) { mw.storage.session.remove('toolkit-' + k); }
	};

	function call(method, path, data) {
		var init = { method: method, headers: { Accept: 'application/json' } };
		if (data !== undefined) {
			init.headers['Content-Type'] = 'application/json';
			init.body = JSON.stringify(data);
		}
		return fetch(BASE + path, init).then(function (r) {
			return r.json().catch(function () { return {}; }).then(function (j) {
				if (!r.ok) throw new Error(j.error || r.status + ' ' + r.statusText);
				return j;
			});
		});
	}

	function errorText(e) {
		return e && e.message ? e.message : String(e);
	}

	function wrap(jq) {
		return new Promise(function (resolve, reject) {
			jq.then(resolve, function (code, data) {
				var info = data && data.error && data.error.info;
				if (!info && data && data.errors && data.errors[0]) info = data.errors[0].text || data.errors[0].html;
				if (!info && data && data.exception) info = data.exception;
				reject(new Error(info || code || 'error'));
			});
		});
	}

	var wikiList = null;
	function loadWikis() {
		if (wikiList) return wikiList;
		var cached = session.get('wikis');
		wikiList = cached ? Promise.resolve(cached) : call('GET', '/api/v1/wikis').then(function (r) {
			session.set('wikis', r.wikis);
			return r.wikis;
		});
		wikiList.catch(function () { wikiList = null; });
		return wikiList;
	}

	function hostOf(url) {
		try { return new URL(url, location.href).host; } catch (e) { return ''; }
	}

	function langlinkWikis() {
		return Promise.all([
			loadWikis(),
			wrap(api.get({ action: 'query', prop: 'langlinks', titles: mw.config.get('wgPageName'), lllimit: 'max', llprop: 'url', formatversion: 2 }))
		]).then(function (r) {
			var byHost = {};
			r[0].forEach(function (w) { byHost[hostOf(w.url)] = w; });
			var page = r[1].query && r[1].query.pages && r[1].query.pages[0];
			return ((page && page.langlinks) || []).map(function (l) { return byHost[hostOf(l.url)]; }).filter(Boolean);
		}).catch(function () { return []; });
	}

	function readCurrent(title) {
		return wrap(api.get({
			action: 'query', prop: 'revisions', titles: title, rvprop: ['content', 'ids', 'timestamp'],
			rvslots: 'main', curtimestamp: true, formatversion: 2
		})).then(function (d) {
			var page = d.query.pages[0];
			if (page.missing || !page.revisions) throw new Error(page.title + ' missing');
			var rev = page.revisions[0];
			return { title: page.title, revid: rev.revid, timestamp: rev.timestamp, start: d.curtimestamp, text: rev.slots.main.content, model: rev.slots.main.contentmodel };
		});
	}

	function diffHtml(fromText, toText, fromRev) {
		var p = {
			action: 'compare', prop: 'diff', toslots: 'main', 'totext-main': toText, 'tocontentmodel-main': 'wikitext',
			difftype: 'table', formatversion: 2
		};
		if (fromRev) p.fromrev = fromRev;
		else Object.assign(p, { fromslots: 'main', 'fromtext-main': fromText, 'fromcontentmodel-main': 'wikitext' });
		return wrap(api.post(p)).then(function (d) {
			return '<table class="diff diff-type-table"><colgroup><col class="diff-marker"><col class="diff-content"><col class="diff-marker"><col class="diff-content"></colgroup><tbody>' + (d.compare.body || '') + '</tbody></table>';
		});
	}

	function veSource() {
		var ve = window.ve;
		var target = ve && ve.init && ve.init.target;
		var surface = target && target.active !== false && target.getSurface && target.getSurface();
		return surface && surface.getMode && surface.getMode() === 'source' && ve.dm && ve.dm.sourceConverter ? surface : null;
	}

	function editor() {
		var $box = $('#wpTextbox1');
		var surface = veSource();
		var ve = window.ve;
		if (surface) {
			return {
				get: function () { return ve.dm.sourceConverter.getSourceTextFromModel(surface.getModel().getDocument()); },
				set: function (t) {
					var model = surface.getModel();
					model.getLinearFragment(model.getDocument().getDocumentRange()).insertContent(ve.dm.sourceConverter.getDataFromSourceText(t, false));
				}
			};
		}
		if ($box.length) {
			return {
				get: function () { return $box.textSelection('getContents'); },
				set: function (t) { $box.textSelection('setContents', t); }
			};
		}
		return null;
	}

	var SourcePicker = {
		components: { CdxField: null, CdxLookup: null },
		props: { modelValue: { type: String, default: '' } },
		emits: ['update:modelValue'],
		data: function () {
			return { input: this.modelValue, items: [], all: [], suggestions: [] };
		},
		computed: {
			selected: {
				get: function () { return this.modelValue || null; },
				set: function (v) { this.$emit('update:modelValue', v || ''); }
			}
		},
		watch: {
			input: function (v) { this.filter(v); },
			modelValue: function (v) { if (v && v !== this.input) this.input = v; }
		},
		mounted: function () {
			var vm = this;
			loadWikis().then(function (w) { vm.all = w; vm.filter(vm.input); }).catch(function () { return null; });
			langlinkWikis().then(function (w) { vm.suggestions = w.slice(0, 12); });
		},
		methods: {
			filter: function (v) {
				var q = String(v || '').toLowerCase().trim();
				if (!q) { this.items = []; return; }
				var exact = [];
				var rest = [];
				this.all.forEach(function (w) {
					if (w.dbname === DB) return;
					var hay = (w.dbname + ' ' + w.lang + ' ' + w.name + ' ' + w.url).toLowerCase();
					if (w.dbname.indexOf(q) === 0 || w.lang === q) exact.push(w);
					else if (hay.indexOf(q) !== -1) rest.push(w);
				});
				this.items = exact.concat(rest).slice(0, 20).map(function (w) {
					return { value: w.dbname, label: w.dbname, description: w.name + ' · ' + hostOf(w.url) };
				});
			},
			onInput: function (v) { if (typeof v === 'string') this.input = v; },
			pick: function (w) { this.input = w.dbname; this.selected = w.dbname; },
			commit: function () {
				var q = String(this.input || '').trim();
				if (q && q !== this.modelValue && this.all.some(function (w) { return w.dbname === q; })) this.selected = q;
			}
		},
		template: '<cdx-field>' +
			'<template #label>{{ $msg("source") }}</template>' +
			'<template #help-text>{{ $msg("source-help") }}</template>' +
			'<cdx-lookup v-model:selected="selected" v-model:input-value="input" :menu-items="items" :placeholder="$msg(\'source-placeholder\')" @input="onInput" @blur="commit"></cdx-lookup>' +
			'<div v-if="suggestions.length" class="toolkit-chips"><span class="toolkit-muted">{{ $msg("from-langlinks") }}</span>' +
			'<button v-for="w in suggestions" :key="w.dbname" type="button" class="toolkit-chip" :class="{ \'toolkit-chip--on\': w.dbname === modelValue }" @click="pick(w)">{{ w.dbname }}</button></div>' +
			'</cdx-field>'
	};

	function withCodex(component) {
		var names = Object.keys(component.components || {});
		var out = {};
		names.forEach(function (n) { if (codex[n]) out[n] = codex[n]; });
		return Object.assign({}, component, { components: out });
	}

	var FixDialog = {
		props: { inEditor: Boolean, onDone: Function },
		components: {
			CdxDialog: null, CdxButton: null, CdxCheckbox: null, CdxField: null, CdxTextArea: null, CdxTextInput: null,
			CdxMessage: null, CdxProgressBar: null
		},
		data: function () {
			var o = store.json('options', {});
			return {
				open: true,
				step: 'setup',
				source: store.get('source', ''),
				opt: {
					links: o.links !== false, cats: o.cats !== false, templates: o.templates !== false,
					redirects: o.redirects !== false, rename: o.rename === true
				},
				wrappers: store.get('wrappers-' + DB, ''),
				page: null,
				base: '',
				text: '',
				changes: [],
				missing: [],
				picked: [],
				diff: '',
				showDiff: false,
				summaryText: '',
				busy: false,
				error: '',
				done: ''
			};
		},
		computed: {
			title: function () { return msg('fix-title'); },
			primary: function () {
				if (this.step === 'setup') return { label: msg('analyze'), actionType: 'progressive', disabled: this.busy || !this.source };
				if (this.step === 'review' && this.changes.length) return { label: this.inEditor ? msg('apply') : msg('save'), actionType: 'progressive', disabled: this.busy || !this.picked.length };
				return undefined;
			},
			secondary: function () {
				if (this.step === 'review') return { label: msg('back'), disabled: this.busy };
				return { label: this.step === 'done' ? msg('close') : msg('cancel') };
			},
			skip: function () {
				var picked = this.picked;
				return this.changes.filter(function (c, i) { return picked.indexOf(i) === -1; }).map(function (c) { return { kind: c.kind, from: c.from }; });
			}
		},
		watch: {
			open: function (v) { if (!v) this.onDone(); },
			picked: function () { this.diff = ''; this.showDiff = false; this.summaryText = summary('fix', { n: this.picked.length }); }
		},
		methods: {
			label: function (k) { return msg('kind-' + k); },
			options: function () {
				var o = this.opt;
				return {
					links: o.links, linksViaRedirect: o.links && o.redirects,
					cats: o.cats, catsViaRedirect: o.cats && o.redirects,
					templates: o.templates, templatesViaRedirect: o.templates && o.redirects,
					renameAllTemplates: o.templates && o.rename
				};
			},
			extra: function () {
				return this.wrappers.split(/\n|,/).map(function (s) { return s.replace(/_/g, ' ').trim(); }).filter(Boolean).slice(0, 50);
			},
			request: function (skip) {
				return call('POST', '/api/v1/analyze', {
					wiki: DB, source: this.source, text: this.base, options: this.options(), extraWrappers: this.extra(), skip: skip || []
				});
			},
			analyze: function () {
				var vm = this;
				store.set('source', this.source);
				store.setJson('options', this.opt);
				store.set('wrappers-' + DB, this.wrappers);
				vm.busy = true;
				vm.error = '';
				var load;
				if (this.inEditor) {
					var ed = editor();
					load = ed ? Promise.resolve({ title: mw.config.get('wgPageName'), text: ed.get() }) : Promise.reject(new Error(msg('no-editor')));
				} else {
					load = readCurrent(mw.config.get('wgPageName'));
				}
				load.then(function (page) {
					if (page.model && page.model !== 'wikitext') throw new Error(msg('not-wikitext'));
					vm.page = page;
					vm.base = page.text;
					return vm.request();
				}).then(function (r) {
					vm.text = r.text;
					vm.changes = r.changes;
					vm.missing = r.missing;
					vm.picked = r.changes.map(function (c, i) { return i; });
					vm.summaryText = summary('fix', { n: r.changes.length });
					vm.step = 'review';
				}).catch(function (e) {
					vm.error = errorText(e);
				}).then(function () { vm.busy = false; });
			},
			finalText: function () {
				if (!this.skip.length) return Promise.resolve(this.text);
				return this.request(this.skip).then(function (r) { return r.text; });
			},
			toggleDiff: function () {
				var vm = this;
				if (vm.showDiff) { vm.showDiff = false; return; }
				vm.busy = true;
				vm.error = '';
				vm.finalText().then(function (t) {
					return diffHtml(vm.base, t, vm.inEditor ? null : vm.page.revid);
				}).then(function (html) {
					vm.diff = html;
					vm.showDiff = true;
				}).catch(function (e) { vm.error = errorText(e); }).then(function () { vm.busy = false; });
			},
			all: function (on) { this.picked = on ? this.changes.map(function (c, i) { return i; }) : []; },
			onPrimary: function () {
				if (this.step === 'setup') return this.analyze();
				return this.inEditor ? this.apply() : this.save();
			},
			onSecondary: function () {
				if (this.step === 'review') { this.step = 'setup'; return; }
				this.open = false;
			},
			apply: function () {
				var vm = this;
				vm.busy = true;
				vm.finalText().then(function (t) {
					var ed = editor();
					if (!ed) throw new Error(msg('no-editor'));
					ed.set(t);
					var $sum = $('#wpSummary');
					if ($sum.length && !$sum.val()) $sum.val(vm.summaryText);
					vm.done = msg('applied', vm.picked.length);
					vm.step = 'done';
				}).catch(function (e) { vm.error = errorText(e); }).then(function () { vm.busy = false; });
			},
			save: function () {
				var vm = this;
				vm.busy = true;
				vm.error = '';
				vm.finalText().then(function (t) {
					return wrap(api.postWithEditToken({
						action: 'edit', title: vm.page.title, text: t, summary: vm.summaryText, baserevid: vm.page.revid,
						basetimestamp: vm.page.timestamp, starttimestamp: vm.page.start, nocreate: true, minor: true, formatversion: 2
					}));
				}).then(function (d) {
					vm.done = d.edit && d.edit.nochange ? msg('nochange-saved') : msg('saved');
					vm.step = 'done';
					if (d.edit && !d.edit.nochange) setTimeout(function () { location.href = mw.util.getUrl(vm.page.title); }, 900);
				}).catch(function (e) { vm.error = errorText(e); }).then(function () { vm.busy = false; });
			},
			importUrl: function (m) {
				return mw.util.getUrl(m.suggested || m.title, { action: 'edit', toolkitsource: this.source, toolkittitle: m.resolved || m.title });
			}
		},
		template: '<cdx-dialog v-model:open="open" :title="title" class="toolkit-dialog" :use-close-button="true" :primary-action="primary" :default-action="secondary" @primary="onPrimary" @default="onSecondary">' +
			'<cdx-message v-if="error" type="error" class="toolkit-gap">{{ error }}</cdx-message>' +
			'<template v-if="step === \'setup\'">' +
			'<source-picker v-model="source"></source-picker>' +
			'<cdx-field :is-fieldset="true"><template #label>{{ $msg("options") }}</template>' +
			'<cdx-checkbox v-model="opt.links" :inline="true">{{ $msg("opt-links") }}</cdx-checkbox>' +
			'<cdx-checkbox v-model="opt.cats" :inline="true">{{ $msg("opt-cats") }}</cdx-checkbox>' +
			'<cdx-checkbox v-model="opt.templates" :inline="true">{{ $msg("opt-templates") }}</cdx-checkbox>' +
			'<cdx-checkbox v-model="opt.redirects">{{ $msg("opt-redirects") }}</cdx-checkbox>' +
			'<cdx-checkbox v-model="opt.rename" :disabled="!opt.templates">{{ $msg("opt-rename") }}</cdx-checkbox>' +
			'</cdx-field>' +
			'<cdx-field><template #label>{{ $msg("wrappers") }}</template><template #help-text>{{ $msg("wrappers-help") }}</template>' +
			'<cdx-text-area v-model="wrappers" rows="2"></cdx-text-area></cdx-field>' +
			'<cdx-progress-bar v-if="busy" :inline="true" :aria-label="$msg(\'analyzing\')"></cdx-progress-bar>' +
			'</template>' +
			'<template v-else-if="step === \'review\'">' +
			'<p v-if="!changes.length" class="toolkit-muted">{{ $msg("nochanges") }}</p>' +
			'<template v-else>' +
			'<div class="toolkit-row"><strong>{{ $msg("changes", picked.length + " / " + changes.length) }}</strong>' +
			'<span class="toolkit-spacer"></span>' +
			'<cdx-button weight="quiet" size="small" @click="all(true)">{{ $msg("all") }}</cdx-button>' +
			'<cdx-button weight="quiet" size="small" @click="all(false)">{{ $msg("none") }}</cdx-button></div>' +
			'<ul class="toolkit-changes">' +
			'<li v-for="(c, i) in changes" :key="i"><cdx-checkbox v-model="picked" :input-value="i">' +
			'<span class="toolkit-kind" :class="\'toolkit-kind--\' + c.kind">{{ label(c.kind) }}</span> ' +
			'<span class="toolkit-from">{{ c.from }}</span> → <span class="toolkit-to">{{ c.to }}</span>' +
			'<span v-if="c.viaRedirect" class="toolkit-muted"> ({{ $msg("via-redirect") }})</span>' +
			'</cdx-checkbox></li></ul>' +
			'<div class="toolkit-row"><cdx-button :disabled="busy || !picked.length" @click="toggleDiff">{{ showDiff ? $msg("hide-diff") : $msg("diff") }}</cdx-button></div>' +
			'<div v-if="showDiff" class="toolkit-diff" v-html="diff"></div>' +
			'<cdx-field v-if="!inEditor"><template #label>{{ $msg("summary") }}</template><cdx-text-input v-model="summaryText"></cdx-text-input></cdx-field>' +
			'</template>' +
			'<details v-if="missing.length" class="toolkit-missing"><summary>{{ $msg("missing", missing.length) }}</summary>' +
			'<p class="toolkit-muted">{{ $msg("missing-help") }}</p><ul>' +
			'<li v-for="m in missing" :key="m.title"><bdi>{{ m.title }}</bdi> <a v-if="m.qid" :href="\'https://www.wikidata.org/wiki/\' + m.qid" target="_blank">{{ m.qid }}</a> · <a :href="importUrl(m)">{{ $msg("create") }}</a></li>' +
			'</ul></details>' +
			'<cdx-progress-bar v-if="busy" :inline="true" :aria-label="$msg(\'saving\')"></cdx-progress-bar>' +
			'</template>' +
			'<cdx-message v-else type="success">{{ done }}</cdx-message>' +
			'</cdx-dialog>'
	};

	function catAliases() {
		var ids = mw.config.get('wgNamespaceIds');
		return Object.keys(ids).filter(function (k) { return ids[k] === NS_CAT; });
	}

	function catRegex() {
		var names = catAliases().map(function (a) {
			return mw.util.escapeRegExp(a).replace(/[_ ]/g, '[_ ]');
		});
		return new RegExp('\\[\\[\\s*:?\\s*(?:' + names.join('|') + ')\\s*:\\s*([^\\[\\]|]+?)\\s*(\\|[^\\[\\]]*)?\\]\\]', 'gi');
	}

	function catKey(name) {
		var t = mw.Title.makeTitle(NS_CAT, String(name).trim());
		return t ? t.getMainText() : String(name).replace(/_/g, ' ').trim();
	}

	function catsInText(text) {
		var re = catRegex();
		var out = [];
		var m;
		while ((m = re.exec(text))) out.push({ name: catKey(m[1]), sort: m[2] || '' });
		return out;
	}

	function catLink(name) {
		return '[[' + mw.config.get('wgFormattedNamespaces')[NS_CAT] + ':' + name + ']]';
	}

	function applyCats(text, ops) {
		var re = catRegex();
		var removed = {};
		var renamed = {};
		ops.forEach(function (o) {
			if (o.op === 'remove') removed[o.name] = true;
			if (o.op === 'rename') renamed[o.name] = o.to;
		});
		var out = text.replace(new RegExp('(\\n?)[ \\t]*' + re.source + '[ \\t]*(?=\\n|$)|' + re.source, 'gi'), function (all, nl, n1, s1, n2, s2) {
			var name = catKey(n1 || n2);
			var sort = (n1 ? s1 : s2) || '';
			if (removed[name]) return '';
			if (renamed[name]) {
				var link = '[[' + mw.config.get('wgFormattedNamespaces')[NS_CAT] + ':' + renamed[name] + sort + ']]';
				return n1 ? nl + link : link;
			}
			return all;
		});
		var adds = ops.filter(function (o) { return o.op === 'add'; }).map(function (o) { return catLink(o.name); });
		if (adds.length) {
			var last = -1;
			var m;
			var r2 = catRegex();
			while ((m = r2.exec(out))) last = m.index + m[0].length;
			if (last >= 0) out = out.slice(0, last) + '\n' + adds.join('\n') + out.slice(last);
			else out = out.replace(/\s*$/, '') + '\n\n' + adds.join('\n') + '\n';
		}
		return out;
	}

	function suggestCats(prefix) {
		var q = String(prefix || '').trim();
		if (!q) return Promise.resolve([]);
		return wrap(api.get({ action: 'query', list: 'allpages', apnamespace: NS_CAT, apprefix: catKey(q), aplimit: 12, formatversion: 2 })).then(function (d) {
			return d.query.allpages.map(function (p) {
				var name = mw.Title.newFromText(p.title).getMainText();
				return { value: name, label: name };
			});
		});
	}

	var CatLookup = {
		components: { CdxLookup: null, CdxButton: null },
		props: { initial: { type: String, default: '' } },
		emits: ['pick', 'cancel'],
		data: function () { return { input: this.initial, selected: null, items: [], seq: 0 }; },
		watch: {
			input: function (v) {
				var vm = this;
				var n = ++vm.seq;
				suggestCats(v).then(function (items) { if (n === vm.seq) vm.items = items; }).catch(function () { vm.items = []; });
			},
			selected: function (v) { if (v) this.$emit('pick', v); }
		},
		mounted: function () {
			var el = this.$el.querySelector('input');
			if (el) el.focus();
		},
		methods: {
			onInput: function (v) { if (typeof v === 'string') this.input = v; },
			ok: function () { var v = String(this.input || '').trim(); if (v) this.$emit('pick', v); }
		},
		template: '<span class="toolkit-catlookup" @keydown.esc="$emit(\'cancel\')">' +
			'<cdx-lookup v-model:selected="selected" v-model:input-value="input" :menu-items="items" :placeholder="$msg(\'cats-add\')" @input="onInput" @keydown.enter.prevent="ok"></cdx-lookup>' +
			'<cdx-button weight="primary" action="progressive" size="small" :disabled="!input" @click="ok">✓</cdx-button>' +
			'<cdx-button weight="quiet" size="small" @click="$emit(\'cancel\')">✕</cdx-button></span>'
	};

	var CatEditor = {
		props: { onDone: Function },
		components: { CdxButton: null, CdxTextInput: null, CdxMessage: null },
		data: function () {
			return { cats: [], ops: [], adding: false, renaming: null, page: null, summaryText: '', busy: false, error: '', done: '', missing: {} };
		},
		computed: {
			rows: function () {
				var ops = this.ops;
				var rows = this.cats.map(function (c) {
					var op = ops.filter(function (o) { return o.name === c.name && o.op !== 'add'; })[0];
					return { name: c.name, local: c.local, op: op ? op.op : '', to: op && op.to };
				});
				ops.forEach(function (o) { if (o.op === 'add') rows.push({ name: o.name, local: true, op: 'add' }); });
				return rows;
			},
			changeText: function () {
				return this.ops.map(function (o) {
					if (o.op === 'add') return '+' + catLink(o.name);
					if (o.op === 'remove') return '−' + catLink(o.name);
					return catLink(o.name) + '→' + catLink(o.to);
				}).join(', ');
			}
		},
		watch: { changeText: function (v) { this.summaryText = summary('catedit', { changes: v }); } },
		mounted: function () { this.load(); },
		methods: {
			load: function () {
				var vm = this;
				vm.busy = true;
				readCurrent(mw.config.get('wgPageName')).then(function (page) {
					vm.page = page;
					var local = {};
					catsInText(page.text).forEach(function (c) { local[c.name] = true; });
					var shown = (mw.config.get('wgCategories') || []).map(catKey);
					Object.keys(local).forEach(function (n) { if (shown.indexOf(n) === -1) shown.push(n); });
					vm.cats = shown.map(function (n) { return { name: n, local: !!local[n] }; });
					vm.checkMissing(shown);
				}).catch(function (e) { vm.error = errorText(e); }).then(function () { vm.busy = false; });
			},
			checkMissing: function (names) {
				var vm = this;
				if (!names.length) return;
				wrap(api.get({ action: 'query', titles: names.slice(0, 50).map(function (n) { return catLink(n).slice(2, -2); }), formatversion: 2 })).then(function (d) {
					var miss = {};
					(d.query.pages || []).forEach(function (p) { if (p.missing) miss[mw.Title.newFromText(p.title).getMainText()] = true; });
					vm.missing = Object.assign({}, vm.missing, miss);
				}).catch(function () { return null; });
			},
			url: function (name) { return mw.util.getUrl(catLink(name).slice(2, -2)); },
			has: function (name) { return this.rows.some(function (r) { return r.name === name && r.op !== 'remove'; }); },
			add: function (name) {
				var n = catKey(name);
				this.adding = false;
				var removedOp = this.ops.filter(function (o) { return o.name === n && o.op === 'remove'; })[0];
				if (removedOp) { this.ops.splice(this.ops.indexOf(removedOp), 1); return; }
				if (this.has(n)) return;
				this.ops.push({ op: 'add', name: n });
				this.checkMissing([n]);
			},
			remove: function (row) {
				if (row.op === 'add') { this.undo(row); return; }
				this.undo(row);
				this.ops.push({ op: 'remove', name: row.name });
			},
			rename: function (row, to) {
				var n = catKey(to);
				this.renaming = null;
				if (n === row.name) return;
				if (row.op === 'add') { this.undo(row); this.add(n); return; }
				this.undo(row);
				this.ops.push({ op: 'rename', name: row.name, to: n });
				this.checkMissing([n]);
			},
			undo: function (row) {
				this.ops = this.ops.filter(function (o) { return o.name !== row.name; });
			},
			cancel: function () {
				this.onDone();
			},
			save: function () {
				var vm = this;
				vm.busy = true;
				vm.error = '';
				readCurrent(mw.config.get('wgPageName')).then(function (page) {
					var text = applyCats(page.text, vm.ops);
					return wrap(api.postWithEditToken({
						action: 'edit', title: page.title, text: text, summary: vm.summaryText, baserevid: page.revid,
						basetimestamp: page.timestamp, starttimestamp: page.start, nocreate: true, minor: true, formatversion: 2
					}));
				}).then(function () {
					vm.done = msg('saved');
					location.reload();
				}).catch(function (e) { vm.error = errorText(e); vm.busy = false; });
			}
		},
		template: '<div class="toolkit-cats">' +
			'<cdx-message v-if="error" type="error" class="toolkit-gap">{{ error }}</cdx-message>' +
			'<div class="toolkit-cats-list"><strong class="toolkit-cats-label">{{ $msg("cats-title") }}:</strong>' +
			'<span v-if="!rows.length && !adding" class="toolkit-muted">{{ $msg("cats-none") }}</span>' +
			'<span v-for="r in rows" :key="r.name" class="toolkit-cat" :class="\'toolkit-cat--\' + (r.op || \'same\')">' +
			'<cat-lookup v-if="renaming === r.name" :initial="r.to || r.name" @pick="rename(r, $event)" @cancel="renaming = null"></cat-lookup>' +
			'<template v-else>' +
			'<a :href="url(r.op === \'rename\' ? r.to : r.name)" :class="{ new: missing[r.op === \'rename\' ? r.to : r.name] }" :title="missing[r.name] ? $msg(\'cats-missing\') : \'\'">' +
			'<template v-if="r.op === \'rename\'"><s>{{ r.name }}</s> → {{ r.to }}</template><template v-else>{{ r.name }}</template></a>' +
			'<sup v-if="r.op === \'add\'" class="toolkit-muted"> {{ $msg("cats-new") }}</sup>' +
			'<span v-if="!r.local" class="toolkit-muted toolkit-lock" :title="$msg(\'cats-template\')">🔒</span>' +
			'<template v-else-if="r.op === \'remove\' || r.op === \'rename\'"><button type="button" class="toolkit-mini" :title="$msg(\'cats-undo\')" @click="undo(r)">↺</button></template>' +
			'<template v-else><button type="button" class="toolkit-mini" :title="$msg(\'cats-rename\')" @click="renaming = r.name">±</button>' +
			'<button type="button" class="toolkit-mini" :title="$msg(\'cats-remove\')" @click="remove(r)">−</button></template>' +
			'</template></span>' +
			'<cat-lookup v-if="adding" @pick="add" @cancel="adding = false"></cat-lookup>' +
			'<button v-else type="button" class="toolkit-mini toolkit-mini--add" :title="$msg(\'cats-add\')" @click="adding = true">+</button>' +
			'</div>' +
			'<div class="toolkit-row toolkit-cats-actions">' +
			'<cdx-text-input v-if="ops.length" v-model="summaryText" class="toolkit-grow" :aria-label="$msg(\'summary\')"></cdx-text-input>' +
			'<span v-else class="toolkit-spacer"></span>' +
			'<cdx-button @click="cancel" :disabled="busy">{{ $msg("cancel") }}</cdx-button>' +
			'<cdx-button weight="primary" action="progressive" :disabled="busy || !ops.length" @click="save">{{ $msg("save") }}<template v-if="ops.length"> ({{ ops.length }})</template></cdx-button>' +
			'</div></div>'
	};

	function openCats() {
		var $catlinks = $('#catlinks');
		if (!$catlinks.length) {
			$catlinks = $('<div>').attr('id', 'catlinks').addClass('catlinks').appendTo($('#bodyContent, #mw-content-text').first().parent());
		}
		if ($catlinks.find('.toolkit-cats-host').length) return;
		$catlinks.removeClass('catlinks-allhidden').show();
		var $native = $catlinks.children().not('.toolkit-cats-host');
		$native.hide();
		var host = $('<div>').addClass('toolkit-cats-host').prependTo($catlinks)[0];
		var app = Vue.createMwApp(withCodex(CatEditor), {
			onDone: function () {
				app.unmount();
				$(host).remove();
				$native.show();
			}
		});
		registerChildren(app);
		app.mount(host);
		$catlinks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
	}

	function addCatsLink() {
		var $label = $('#mw-normal-catlinks > a').first();
		if (!$label.length || $('.toolkit-cats-open').length) return;
		$('<span>').addClass('toolkit-cats-open').append(' (', $('<a>').attr({ href: '#', role: 'button' }).text(msg('cats-edit')).on('click', function (e) {
			e.preventDefault();
			openCats();
		}), ')').insertAfter($label);
	}

	function wikidata() {
		return new mw.ForeignApi('https://www.wikidata.org/w/api.php');
	}

	var ImportDialog = {
		props: { inEditor: Boolean, onDone: Function, presetSource: String, presetTitle: String },
		components: {
			CdxDialog: null, CdxButton: null, CdxField: null, CdxTextInput: null, CdxMessage: null, CdxProgressBar: null,
			CdxRadio: null, CdxSelect: null
		},
		data: function () {
			return {
				open: true,
				source: this.presetSource || store.get('source', ''),
				candidates: [],
				searching: false,
				choice: this.presetTitle ? '__manual' : '',
				manual: this.presetTitle || '',
				engine: store.get('engine', 'none'),
				busy: false,
				error: '',
				exists: ''
			};
		},
		computed: {
			title: function () { return msg('import-title'); },
			sourceTitle: function () {
				if (this.choice === '__manual') return this.manual.trim();
				var c = this.candidates.filter(function (x) { return x.qid === this.choice; }, this)[0];
				return c ? c.sourceTitle : '';
			},
			primary: function () {
				return { label: msg('import-prepare'), actionType: 'progressive', disabled: this.busy || !this.source || !this.sourceTitle };
			},
			engines: function () {
				return ['none', 'mint', 'google'].map(function (e) { return { value: e, label: msg('engine-' + e) }; });
			},
			isTemplate: function () { return mw.config.get('wgNamespaceNumber') === 10; }
		},
		watch: {
			open: function (v) { if (!v) this.onDone(); },
			source: function () { this.search(); }
		},
		mounted: function () { if (this.source) this.search(); },
		methods: {
			search: function () {
				var vm = this;
				var src = vm.source;
				if (!src) return;
				vm.searching = true;
				vm.candidates = [];
				var wd = wikidata();
				var name = mw.config.get('wgTitle');
				wrap(wd.get({ action: 'wbsearchentities', search: name, language: mw.config.get('wgContentLanguage'), uselang: mw.config.get('wgUserLanguage'), type: 'item', limit: 7, formatversion: 2 }))
					.then(function (d) {
						var ids = (d.search || []).map(function (s) { return s.id; });
						if (!ids.length) return [];
						return wrap(wd.get({ action: 'wbgetentities', ids: ids, props: ['sitelinks', 'labels', 'descriptions'], sitefilter: [src, DB], languages: [mw.config.get('wgUserLanguage'), mw.config.get('wgContentLanguage')], languagefallback: 1, formatversion: 2 }))
							.then(function (e) {
								return ids.map(function (id) {
									var ent = e.entities[id] || {};
									var links = ent.sitelinks || {};
									if (!links[src]) return null;
									var pick = function (o) { var k = Object.keys(o || {})[0]; return k ? o[k].value : ''; };
									return { qid: id, sourceTitle: links[src].title, local: links[DB] ? links[DB].title : '', label: pick(ent.labels), description: pick(ent.descriptions) };
								}).filter(Boolean);
							});
					})
					.then(function (list) {
						if (src !== vm.source) return;
						vm.candidates = list;
						if (vm.choice !== '__manual') vm.choice = (list.filter(function (c) { return !c.local; })[0] || {}).qid || (vm.manual ? '__manual' : '');
					})
					.catch(function () { vm.candidates = []; })
					.then(function () { vm.searching = false; });
			},
			prepare: function () {
				var vm = this;
				store.set('source', vm.source);
				store.set('engine', vm.engine);
				vm.busy = true;
				vm.error = '';
				vm.exists = '';
				call('POST', '/api/v1/import/prepare', { source: vm.source, wiki: DB, title: vm.sourceTitle, engine: vm.isTemplate ? vm.engine : 'none', translateTitle: false })
					.then(function (draft) {
						var here = mw.config.get('wgPageName').replace(/_/g, ' ');
						if (draft.existing && draft.existing !== here) {
							vm.exists = draft.existing;
							vm.busy = false;
							return;
						}
						var handoff = {
							title: here,
							text: draft.text,
							summary: summary('import', { source: draft.summary }),
							qid: draft.qid,
							from: draft.summary,
							at: Date.now()
						};
						session.set('import', handoff);
						if (vm.inEditor) {
							fillEditor();
							vm.open = false;
						} else {
							location.href = mw.util.getUrl(here, { action: 'edit', toolkitimport: 1 });
						}
					})
					.catch(function (e) { vm.error = errorText(e); vm.busy = false; });
			},
			existsUrl: function () { return mw.util.getUrl(this.exists); }
		},
		template: '<cdx-dialog v-model:open="open" :title="title" class="toolkit-dialog" :use-close-button="true" :primary-action="primary" :default-action="{ label: $msg(\'cancel\') }" @primary="prepare" @default="open = false">' +
			'<cdx-message v-if="error" type="error" class="toolkit-gap">{{ error }}</cdx-message>' +
			'<cdx-message v-if="exists" type="warning" class="toolkit-gap">{{ $msg("import-exists", "") }}<a :href="existsUrl()">{{ exists }}</a></cdx-message>' +
			'<source-picker v-model="source"></source-picker>' +
			'<cdx-field :is-fieldset="true" v-if="source"><template #label>{{ $msg("import-search") }}</template>' +
			'<cdx-progress-bar v-if="searching" :inline="true" :aria-label="$msg(\'import-searching\')"></cdx-progress-bar>' +
			'<p v-else-if="!candidates.length" class="toolkit-muted">{{ $msg("import-noitems") }}</p>' +
			'<cdx-radio v-for="c in candidates" :key="c.qid" v-model="choice" :input-value="c.qid" name="toolkit-candidate" :disabled="!!c.local">' +
			'<bdi>{{ c.sourceTitle }}</bdi> <span class="toolkit-muted">· {{ c.qid }}<template v-if="c.label"> · {{ c.label }}</template><template v-if="c.description"> — {{ c.description }}</template><template v-if="c.local"> · {{ $msg("import-linked") }}: {{ c.local }}</template></span>' +
			'</cdx-radio>' +
			'<cdx-radio v-model="choice" input-value="__manual" name="toolkit-candidate">{{ $msg("import-manual") }}</cdx-radio>' +
			'<cdx-text-input v-if="choice === \'__manual\'" v-model="manual" :placeholder="$msg(\'import-manual-help\')" class="toolkit-indent"></cdx-text-input>' +
			'</cdx-field>' +
			'<cdx-field v-if="isTemplate"><template #label>{{ $msg("import-engine") }}</template><cdx-select v-model:selected="engine" :menu-items="engines"></cdx-select></cdx-field>' +
			'<cdx-progress-bar v-if="busy" :inline="true" :aria-label="$msg(\'import-preparing\')"></cdx-progress-bar>' +
			'</cdx-dialog>'
	};

	function fillEditor() {
		var h = session.get('import');
		if (!h || Date.now() - h.at > 3600 * 1000) return false;
		if (h.title !== mw.config.get('wgPageName').replace(/_/g, ' ')) return false;
		var ed = editor();
		if (!ed) return false;
		ed.set(h.text);
		var $sum = $('#wpSummary');
		if ($sum.length) $sum.val(h.summary);
		session.remove('import');
		if (h.qid) session.set('sitelink', { title: h.title, qid: h.qid, at: Date.now() });
		mw.notify(msg('import-filled', h.from), { type: 'success' });
		return true;
	}

	function offerSitelink() {
		var s = session.get('sitelink');
		if (!s) return;
		if (Date.now() - s.at > 2 * 3600 * 1000) { session.remove('sitelink'); return; }
		if (mw.config.get('wgArticleId') === 0 || s.title !== mw.config.get('wgPageName').replace(/_/g, ' ')) return;
		var SitelinkDialog = {
			props: { onDone: Function },
			components: { CdxDialog: null, CdxMessage: null },
			data: function () { return { open: true, busy: false, error: '', qid: s.qid }; },
			watch: { open: function (v) { if (!v) this.onDone(); } },
			methods: {
				yes: function () {
					var vm = this;
					vm.busy = true;
					vm.error = '';
					wrap(wikidata().postWithToken('csrf', { action: 'wbsetsitelink', id: s.qid, linksite: DB, linktitle: s.title, formatversion: 2 }))
						.then(function () {
							session.remove('sitelink');
							mw.notify(msg('sitelink-done', s.qid), { type: 'success' });
							vm.open = false;
						})
						.catch(function (e) { vm.error = errorText(e); vm.busy = false; });
				},
				no: function () { session.remove('sitelink'); this.open = false; }
			},
			template: '<cdx-dialog v-model:open="open" :title="$msg(\'name\')" :use-close-button="true" :primary-action="{ label: $msg(\'sitelink-yes\'), actionType: \'progressive\', disabled: busy }" :default-action="{ label: $msg(\'sitelink-no\') }" @primary="yes" @default="no">' +
				'<cdx-message v-if="error" type="error" class="toolkit-gap">{{ error }}</cdx-message>' +
				'<p>{{ $msg("sitelink-ask", qid) }}</p></cdx-dialog>'
		};
		open(SitelinkDialog, {});
	}

	function registerChildren(app) {
		app.config.globalProperties.$msg = msg;
		app.component('SourcePicker', withCodex(SourcePicker));
		app.component('CatLookup', withCodex(CatLookup));
	}

	function open(component, props) {
		var el = document.createElement('div');
		el.className = 'toolkit-root';
		document.body.appendChild(el);
		var app = Vue.createMwApp(withCodex(component), Object.assign({}, props, {
			onDone: function () {
				setTimeout(function () {
					app.unmount();
					el.remove();
				}, 300);
			}
		}));
		registerChildren(app);
		app.mount(el);
		return app;
	}

	function addPortlets(ctx) {
		var add = function (id, text, tip, handler, href) {
			var li = mw.util.addPortletLink('p-tb', href || '#', text, id, tip);
			if (li && handler) {
				$(li).find('a').on('click', function (e) {
					e.preventDefault();
					handler();
				});
			}
			return li;
		};
		if (ctx.wikitext && (ctx.edit || ctx.view && ctx.exists)) {
			add('t-toolkit-fix', msg('portlet-fix'), msg('portlet-fix-tip'), function () { open(FixDialog, { inEditor: ctx.edit || !!veSource() }); });
		}
		if (ctx.wikitext && ctx.view && ctx.exists) {
			add('t-toolkit-cats', msg('portlet-cats'), msg('portlet-cats-tip'), openCats);
		}
		if (!ctx.exists && (ctx.view || ctx.edit) && mw.config.get('wgNamespaceNumber') >= 0) {
			add('t-toolkit-import', msg('portlet-import'), msg('portlet-import-tip'), function () { open(ImportDialog, { inEditor: ctx.edit }); });
		}
		add('t-toolkit-site', msg('portlet-site'), msg('portlet-site-tip'), null, BASE + '/');
	}

	function addEditButton() {
		var handler = function () { open(FixDialog, { inEditor: true }); };
		var added = false;
		mw.hook('wikiEditor.toolbarReady').add(function ($textarea) {
			if (added) return;
			added = true;
			$textarea.wikiEditor('addToToolbar', {
				section: 'main',
				groups: {
					toolkit: {
						tools: {
							toolkitfix: {
								label: msg('edit-button'),
								type: 'button',
								oouiIcon: 'link',
								action: { type: 'callback', execute: handler }
							}
						}
					}
				}
			});
		});
		setTimeout(function () {
			if (added || !$('#wpTextbox1').length || $('.toolkit-editbutton').length) return;
			added = true;
			$('<button>').attr('type', 'button').addClass('cdx-button toolkit-editbutton').text(msg('edit-button')).on('click', handler).insertBefore('#wpTextbox1');
		}, 1500);
	}

	function start() {
		setMessages();
		api = new mw.Api();
		var action = mw.config.get('wgAction');
		var ctx = {
			view: action === 'view' && mw.config.get('wgIsArticle') !== false,
			edit: action === 'edit' || action === 'submit',
			exists: mw.config.get('wgArticleId') > 0,
			wikitext: mw.config.get('wgPageContentModel') === 'wikitext'
		};
		if (mw.config.get('wgNamespaceNumber') < 0) ctx.view = ctx.edit = false;
		addPortlets(ctx);
		if (ctx.wikitext && ctx.view && ctx.exists) {
			addCatsLink();
			offerSitelink();
		}
		if (ctx.edit && ctx.wikitext) {
			addEditButton();
			var q = new URLSearchParams(location.search);
			if (q.get('toolkitimport')) {
				mw.hook('wikipage.editform').add(function () { setTimeout(fillEditor, 300); });
			}
			if (q.get('toolkitsource') && q.get('toolkittitle') && !ctx.exists) {
				open(ImportDialog, { inEditor: true, presetSource: q.get('toolkitsource'), presetTitle: q.get('toolkittitle') });
			}
		}
	}

	if (!mw.loader.getState('ext.gadget.ToolKIT') && cfg.css !== false) mw.loader.load(BASE + '/gadget/ToolKIT.css', 'text/css');

	mw.loader.using(['mediawiki.api', 'mediawiki.ForeignApi', 'mediawiki.util', 'mediawiki.Title', 'mediawiki.storage', 'mediawiki.diff.styles', 'jquery.textSelection', 'vue', '@wikimedia/codex']).then(function (req) {
		Vue = req('vue');
		codex = req('@wikimedia/codex');
		$(start);
	});

}());
