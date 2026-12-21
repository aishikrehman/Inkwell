<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { parse } from 'yaml';
import raw from '../../../../../docs/openapi.yaml?raw';
import { t } from '@/lib/i18n';
import './helpapi.css';

type Obj = Record<string, any>;
interface Param { name: string; in: string; required: boolean; type: string; description: string; example?: unknown }
interface Op {
  id: string;
  method: string;
  path: string;
  tag: string;
  summary: string;
  description: string;
  limit?: number;
  params: Param[];
  body: Param[];
  examples: { name: string; value: unknown }[];
  response?: unknown;
}

const spec = parse(raw) as Obj;
const origin = typeof location !== 'undefined' ? location.origin : spec.servers?.[0]?.url || '';
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function deref(v: any): any {
  if (!v || typeof v !== 'object' || typeof v.$ref !== 'string') return v;
  return deref(v.$ref.replace(/^#\//, '').split('/').reduce((o: any, k: string) => o?.[k], spec));
}

function typeOf(s: any): string {
  s = deref(s) || {};
  if (s.enum) return s.enum.map((x: unknown) => JSON.stringify(x)).join(' | ');
  const ty = Array.isArray(s.type) ? s.type.join(' | ') : s.type || (s.properties ? 'object' : 'any');
  if (ty === 'array') return `${typeOf(s.items)}[]`;
  return ty;
}

function exampleOf(content: Obj | undefined): { name: string; value: unknown }[] {
  const c = content?.['application/json'];
  if (!c) return [];
  if (c.examples) return Object.entries(c.examples as Obj).map(([k, v]) => ({ name: deref(v).summary || k, value: deref(v).value }));
  return c.example !== undefined ? [{ name: '', value: c.example }] : [];
}

const ops: Op[] = Object.entries((spec.paths || {}) as Obj).flatMap(([p, item]: [string, Obj]) =>
  METHODS.filter((m) => item[m]).map((m) => {
    const o = item[m] as Obj;
    const params = [...(item.parameters || []), ...(o.parameters || [])].map(deref).map((x: Obj) => ({
      name: x.name, in: x.in, required: !!x.required, type: typeOf(x.schema), description: x.description || '', example: x.example ?? x.schema?.example ?? x.schema?.enum?.[0],
    }));
    const schema = deref(o.requestBody?.content?.['application/json']?.schema) || {};
    const req = new Set<string>(schema.required || []);
    const body = Object.entries((schema.properties || {}) as Obj).map(([name, s]) => ({ name, in: 'body', required: req.has(name), type: typeOf(s), description: deref(s)?.description || '' }));
    const ok = deref(o.responses?.['200']);
    return {
      id: o.operationId || `${m}-${p}`, method: m.toUpperCase(), path: p, tag: o.tags?.[0] || '', summary: o.summary || '', description: o.description || '',
      limit: o['x-rate-limit'], params, body, examples: exampleOf(o.requestBody?.content), response: exampleOf(ok?.content)[0]?.value,
    };
  }),
);

const tags = computed(() => ((spec.tags || []) as Obj[]).map((x) => ({ name: x.name as string, description: x.description as string, ops: ops.filter((o) => o.tag === x.name) })).filter((g) => g.ops.length));
const pick = reactive<Record<string, number>>({});
const copied = ref('');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\\\|/g, '|');

function md(text: string): string {
  return text.trim().split(/\n\s*\n/).map((block) => {
    const lines = block.split('\n').map((l) => l.trim());
    if (lines.every((l) => l.startsWith('|'))) {
      const cells = (l: string) => l.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => inline(c.trim()));
      const [head, , ...rows] = lines;
      return `<div class="table-responsive"><table class="table table-sm wi-api-table"><thead><tr>${cells(head).map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    return `<p>${inline(lines.join(' '))}</p>`;
  }).join('');
}

const json = (v: unknown) => JSON.stringify(v, null, 2);
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function urlOf(op: Op): string {
  let p = op.path;
  for (const x of op.params.filter((y) => y.in === 'path')) p = p.replace(`{${x.name}}`, encodeURIComponent(String(x.example ?? x.name)));
  const q = new URLSearchParams(op.params.filter((x) => x.in === 'query' && x.example !== undefined).map((x) => [x.name, String(x.example)])).toString();
  return `${origin}${p}${q ? `?${q}` : ''}`;
}

function curl(op: Op): string {
  const ex = op.examples[pick[op.id] || 0];
  if (op.method === 'GET' || !ex) return `curl ${quote(urlOf(op))}`;
  return `curl -X ${op.method} ${quote(urlOf(op))} \\\n  -H 'Content-Type: application/json' \\\n  -d ${quote(JSON.stringify(ex.value))}`;
}

async function copy(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = key;
    setTimeout(() => { if (copied.value === key) copied.value = ''; }, 1500);
  } catch {}
}
</script>

<template>
  <div class="wi-api">
    <div class="card mb-3">
      <div class="card-body">
        <h2 class="h3 mb-1">{{ spec.info?.title }} <span class="badge bg-secondary-lt ms-1">v{{ spec.info?.version }}</span></h2>
        <p class="text-secondary mb-3">{{ spec.info?.summary }}</p>
        <div class="wi-api-md" v-html="md(spec.info?.description || '')"></div>
        <div class="d-flex flex-wrap gap-2 mt-2">
          <a class="btn btn-sm" href="/api/v1/openapi.yaml" download="openapi.yaml"><i class="ti ti-download me-1"></i>{{ t('Download the OpenAPI document') }}</a>
          <button type="button" class="btn btn-sm" @click="copy('base', origin)"><i :class="`ti ti-${copied === 'base' ? 'check' : 'copy'} me-1`"></i>{{ origin }}</button>
        </div>
      </div>
    </div>

    <nav class="card mb-3 wi-api-toc" :aria-label="t('Endpoints')">
      <div class="card-body">
        <h2 class="h4 mb-2">{{ t('Endpoints') }}</h2>
        <ul class="list-unstyled m-0">
          <li v-for="o in ops" :key="o.id"><a :href="`#${o.id}`"><span :class="`wi-api-m is-${o.method.toLowerCase()}`">{{ o.method }}</span><code>{{ o.path }}</code><span class="text-secondary">{{ o.summary }}</span></a></li>
        </ul>
      </div>
    </nav>

    <section v-for="g in tags" :key="g.name" class="mb-4">
      <h2 class="h3 mb-1">{{ g.name }}</h2>
      <p class="text-secondary">{{ g.description }}</p>
      <article v-for="o in g.ops" :id="o.id" :key="o.id" class="card mb-3 wi-api-op">
        <div class="card-header">
          <span :class="`wi-api-m is-${o.method.toLowerCase()}`">{{ o.method }}</span>
          <code class="wi-api-path">{{ o.path }}</code>
          <span class="wi-api-sum">{{ o.summary }}</span>
          <span v-if="o.limit" class="badge bg-secondary-lt ms-auto">{{ t('{n} requests a minute', { n: o.limit }) }}</span>
        </div>
        <div class="card-body">
          <div v-if="o.description" class="wi-api-md" v-html="md(o.description)"></div>

          <template v-if="o.params.length || o.body.length">
            <h3 class="h5 mt-3">{{ t('Parameters') }}</h3>
            <div class="table-responsive">
              <table class="table table-sm wi-api-table">
                <thead><tr><th>{{ t('Name') }}</th><th>{{ t('Where') }}</th><th>{{ t('Type') }}</th><th>{{ t('Description') }}</th></tr></thead>
                <tbody>
                  <tr v-for="x in [...o.params, ...o.body]" :key="x.in + x.name">
                    <td><code>{{ x.name }}</code><span v-if="x.required" class="wi-api-req" :title="t('Required')">*</span></td>
                    <td>{{ x.in }}</td>
                    <td><code class="wi-api-type">{{ x.type }}</code></td>
                    <td>{{ x.description }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>

          <div class="row g-3 mt-1">
            <div class="col-lg-6">
              <div class="wi-api-code-h">
                <h3 class="h5 m-0">{{ t('Example request') }}</h3>
                <div v-if="o.examples.length > 1" class="btn-group btn-group-sm ms-2" role="group">
                  <button v-for="(ex, n) in o.examples" :key="n" type="button" :class="['btn', (pick[o.id] || 0) === n ? 'btn-primary' : '']" :aria-pressed="(pick[o.id] || 0) === n" @click="pick[o.id] = n">{{ ex.name }}</button>
                </div>
                <button type="button" class="btn btn-sm ms-auto" @click="copy(`${o.id}:req`, curl(o))"><i :class="`ti ti-${copied === `${o.id}:req` ? 'check' : 'copy'} me-1`"></i>{{ copied === `${o.id}:req` ? t('Copied') : t('Copy') }}</button>
              </div>
              <pre class="wi-api-pre"><code>{{ curl(o) }}</code></pre>
            </div>
            <div v-if="o.response !== undefined" class="col-lg-6">
              <div class="wi-api-code-h">
                <h3 class="h5 m-0">{{ t('Example response') }}</h3>
                <button type="button" class="btn btn-sm ms-auto" @click="copy(`${o.id}:res`, json(o.response))"><i :class="`ti ti-${copied === `${o.id}:res` ? 'check' : 'copy'} me-1`"></i>{{ copied === `${o.id}:res` ? t('Copied') : t('Copy') }}</button>
              </div>
              <pre class="wi-api-pre"><code>{{ json(o.response) }}</code></pre>
            </div>
          </div>
        </div>
      </article>
    </section>
  </div>
</template>
