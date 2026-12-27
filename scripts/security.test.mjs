import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { aceInPage } from '../helper/cf-ace.js';
import { createClient as createCsesClient } from '../js/cses/client.js';
import { unpack } from '../js/ojuz/archive.js';
import { createClient as createOjuzClient, readFileBytes } from '../js/ojuz/client.js';
import { createSubmitter, inPage } from '../js/ojuz/submit.js';
import { statementImage } from '../js/sanitize.js';

function runPage(fn, origin, pathname, args, document) {
  return runInNewContext(`(${fn})(...args)`, {
    location: { origin, pathname }, document, args, window: {}, performance: { timeOrigin: 1 },
  });
}

test('Codeforces editor is reached only from a matching submit page', () => {
  const origin = 'https://codeforces.com';
  const path = '/gym/100000/submit';
  const args = [origin, [path], 'int main() {}'];
  let written;
  const document = { querySelector: () => ({ env: { editor: { setValue: (s) => { written = s; }, getValue: () => written } } }) };
  assert.equal(runPage(aceInPage, 'https://oj.uz', path, args), null);
  assert.equal(runPage(aceInPage, origin, '/gym/100001/submit', args), null);
  assert.equal(runPage(aceInPage, origin, path + '/', args, document).value, args[2]);
});

test('oj.uz rejects a different origin or submit path before accessing the document', () => {
  const origin = 'https://oj.uz';
  const path = '/problem/submit/IOI00_sample';
  for (const op of ['fill', 'press']) {
    assert.equal(runPage(inPage, 'https://codeforces.com', path, [origin, op, { path }]), null);
    assert.equal(runPage(inPage, origin, '/problem/submit/other', [origin, op, { path }]), null);
    assert.equal(runPage(inPage, origin, path, [origin, op]), null);
  }
  const result = runPage(inPage, origin, '/submission/123', [origin, 'result'], { title: '', querySelector: () => null });
  assert.equal(result.path, '/submission/123');
});

test('oj.uz binds a fill to the inspected document and stops if it disappears', async () => {
  const alias = 'IOI00_sample';
  const path = `/problem/submit/${alias}`;
  const tab = { id: 123, active: false, url: `https://oj.uz${path}` };
  const calls = [];
  const tabs = {
    getCurrent: async () => null, create: async () => tab, get: async () => tab,
    update: async () => {}, remove: async () => {},
  };
  const chrome = { tabs, scripting: {
    async executeScript({ target, args: [, op] }) {
      calls.push([op, target]);
      if (op !== 'look') throw new Error('Document was replaced');
      return [{ documentId: 'original', result: {
        path, ready: true, form: true, button: true, editors: 1,
        languages: [{ text: 'GNU C++20', value: 'cpp20' }], names: ['sample'],
      } }];
    },
  } };
  const sleep = (ms) => ms === 0 ? Promise.resolve() : new Promise(() => {});
  const { submit } = createSubmitter({ chrome, sleep, stepMs: 0 });
  await assert.rejects(submit(alias, [{ name: 'sample.cpp', text: 'int main() {}' }], 'C++20'), /submit page changed.*Nothing was submitted/);
  assert.deepEqual(calls, [['look', { tabId: tab.id }], ['fill', { tabId: tab.id, documentIds: ['original'] }]]);
});

test('attachment byte limits use the actual stream and cancel it on overflow', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  assert.deepEqual(await readFileBytes(new Response(bytes), 4), bytes);
  assert.deepEqual(await readFileBytes(new Response(null), 0), new Uint8Array());
  let canceled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(bytes.subarray(0, 2)); controller.enqueue(bytes.subarray(2)); },
    cancel() { canceled = true; },
  });
  await assert.rejects(readFileBytes(new Response(stream), 3), /too big/);
  assert.equal(canceled, true);
});

test('archive decoding rejects aggregate output over its budget', async () => {
  const archive = new Uint8Array(2048);
  const encoder = new TextEncoder();
  for (let i = 0; i < 2; i++) {
    const offset = i * 1024;
    archive.set(encoder.encode(`sample${i}.in`), offset);
    archive.set(encoder.encode('00000000002'), offset + 124);
    archive[offset + 156] = 48;
    archive.set([65, 66], offset + 512);
  }
  const { files, size } = await unpack('test.tar.gz', gzipSync(archive), (name) => name === 'sample0.in', archive.length);
  assert.equal(files.length, 1);
  assert.equal(size, archive.length);
  await assert.rejects(unpack('test.tar.gz', gzipSync(archive), () => false, archive.length - 1), /too big/);
});

test('oj.uz does not download attachments when their count exceeds the problem limit', async () => {
  const attachments = Array.from({ length: 33 }, (_, i) => ({ name: `${i}.zip`, url: `https://static.oj.uz/attachment/${i}.zip` }));
  const requested = [];
  const client = createOjuzClient({
    gapMs: 0,
    fetch: async (url) => { requested.push(url); return new Response('problem'); },
    parser: {
      ALIAS: /^[\w-]+$/,
      parseProblem: () => ({ handIn: [], attachments, statement: { samples: [] } }),
    },
    parseDocument: () => ({}),
  });
  const result = await client.loadProblem('IOI00_sample');
  assert.match(result.statement.attachmentError, /too many/);
  assert.deepEqual(requested, ['https://oj.uz/problem/view/IOI00_sample']);
});

function csesForm(action) {
  const form = {
    elements: [
      { name: 'csrf_token', value: 'fixture', type: 'hidden', tagName: 'INPUT' },
      { name: 'task', value: '1234', type: 'hidden', tagName: 'INPUT' },
      { name: 'file', type: 'file', tagName: 'INPUT' },
      { name: 'lang', tagName: 'SELECT', options: [] },
    ],
    getAttribute: (name) => name === 'action' ? action : 'post',
  };
  return { querySelector: () => null, querySelectorAll: (selector) => selector === 'form' ? [form] : [] };
}

test('CSES sends one same-origin POST with redirects disabled and does not guess a result ID', async () => {
  const url = 'https://cses.fi/problemset/submit/1234/';
  const requests = [];
  const client = createCsesClient({
    gapMs: 0, parseDocument: () => csesForm(url),
    fetch: async (address, options) => {
      requests.push([address, options.method, options.redirect]);
      return options.method === 'POST' ? { type: 'opaqueredirect' } : { url, status: 200, text: async () => '' };
    },
  });
  assert.deepEqual(await client.submitTask(1234, 'int main() {}', 'C++20'), { submissionId: null });
  assert.deepEqual(requests, [[url, undefined, undefined], [url, 'POST', 'manual']]);
});

test('CSES rejects a cross-origin form action before sending code', async () => {
  const requests = [];
  const client = createCsesClient({
    gapMs: 0, parseDocument: () => csesForm('https://oj.uz/submit'),
    fetch: async (url, options) => {
      requests.push(options.method ?? 'GET');
      return { url, status: 200, text: async () => '' };
    },
  });
  await assert.rejects(client.submitTask(1234, 'int main() {}', 'C++20'), /another site/);
  assert.deepEqual(requests, ['GET']);
});

test('statement images auto-load only from hosts in the extension CSP', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const hosts = ['codeforces.com', 'espresso.codeforces.com', 'cdn-mirror.codeforces.com', 'cses.fi', 'oj.uz', 'static.oj.uz'];
  const imgPolicy = manifest.content_security_policy.extension_pages.split('; ').find((rule) => rule.startsWith('img-src '));
  assert.deepEqual(imgPolicy.split(' '), ['img-src', "'self'", ...hosts.map((host) => `https://${host}`)]);
  for (const host of hosts) assert.equal(statementImage(`http://${host}/image.png`).src, `https://${host}/image.png`);
  assert.deepEqual(statementImage('https://elsewhere.example/image.png'), { href: 'https://elsewhere.example/image.png', src: null });
  assert.equal(statementImage('https://static.oj.uz.elsewhere.example/image.png').src, null);
  assert.equal(statementImage('javascript:void(0)'), null);
  assert.equal(statementImage(null), null);
});
