'use strict';

const get = id => document.getElementById(id);
const closed = new Set(['Accepted', 'Rejected', 'No reply', 'Withdrawn']);
const dhaka = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short'});
const dateOnly = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', dateStyle: 'medium'});
const dhakaDay = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Dhaka'});
const emptyLabels = {applications: 'No applications yet.', pending: 'No application forms are pending.', followups: 'No follow-ups scheduled.'};
let accessKey;
let snapshot;
let view = 'applications';
let request = 0;

async function linkWorkspace() {
  try {
    const response = await fetch('./workspace.json', {cache: 'no-store', credentials: 'omit'});
    if (!response.ok) return;
    const {url} = await response.json();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url || '')) return;
    get('live-link').href = url;
    get('live-workspace').hidden = false;
  } catch { /* The saved snapshot is still available. */ }
}

function status(message, error = false) {
  get('status').textContent = message;
  get('status').classList.toggle('error', error);
  get('status').hidden = message === '';
}

async function importKey(input) {
  const text = input.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) throw new Error('Enter the 43-character access key from Job Pilot.');
  const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='), char => char.charCodeAt(0));
  try {
    return await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
  } finally {
    bytes.fill(0);
  }
}

async function loadSnapshot(key) {
  const response = await fetch(`./snapshot.enc?t=${Date.now()}`, {cache: 'no-store', credentials: 'omit'});
  if (!response.ok) throw new Error('The snapshot is unavailable. Try again after it has been published from your PC.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const header = bytes.subarray(0, 4);
  if (bytes.length <= 32 || bytes.length > 4 * 1024 * 1024 || new TextDecoder().decode(header) !== 'JPM1') {
    throw new Error('The published snapshot has an unsupported format.');
  }
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes.subarray(4, 16), additionalData: header}, key, bytes.subarray(16));
  } catch {
    throw new Error('This access key could not unlock the snapshot.');
  }
  const data = JSON.parse(new TextDecoder().decode(plaintext));
  if (!Array.isArray(data.applications) || !Array.isArray(data.pending_forms) || !Number.isFinite(Date.parse(data.exported_at))) {
    throw new Error('The snapshot data is incomplete.');
  }
  return data;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function recordURL(raw) {
  try {
    const url = new URL(raw);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.hostname && !url.username && !url.password) {
      return url.href;
    }
  } catch { /* A record can have no link. */ }
  return '';
}

function dateText(day) {
  if (!day || !/^\d{4}-\d\d-\d\d$/.test(day)) return '';
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) ? dateOnly.format(date) : '';
}

function card(record, today) {
  const isForm = view === 'pending';
  const node = element('li', '', 'card');
  node.append(element('h3', record.role), element('p', record.company));
  const track = `Track ${record.track}`;
  const detail = isForm ? [track, record.location, `Score ${record.score}`] : [track, record.status];
  node.append(element('p', detail.filter(Boolean).join(' · '), 'muted'));
  if (isForm && dateText(record.deadline)) {
    node.append(element('p', `Apply by ${dateText(record.deadline)}`));
  }
  if (!isForm && dateText(record.applied_at)) {
    node.append(element('p', `Sent or submitted ${dateText(record.applied_at)}`, 'muted'));
  }
  if (!isForm && !closed.has(record.status) && dateText(record.next_action_date)) {
    const action = record.next_action || 'Follow up';
    node.append(element('p', `${action} · ${dateText(record.next_action_date)}`, record.next_action_date <= today ? 'due' : ''));
  }
  const url = recordURL(record.url);
  if (url) {
    const link = element('a', isForm ? 'Open application form' : 'Open listing');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    node.append(link);
  }
  return node;
}

function render() {
  const today = dhakaDay.format(new Date());
  const followups = snapshot.applications.filter(a => a.next_action_date && !closed.has(a.status));
  followups.sort((a, b) => a.next_action_date.localeCompare(b.next_action_date));
  const views = {applications: snapshot.applications, pending: snapshot.pending_forms, followups};
  get('application-count').textContent = snapshot.applications.length;
  get('pending-count').textContent = snapshot.pending_forms.length;
  get('due-count').textContent = `${followups.filter(a => a.next_action_date <= today).length} due`;
  get('updated').textContent = `Snapshot from ${dhaka.format(new Date(snapshot.exported_at))} Dhaka`;
  const query = get('search').value.trim().toLocaleLowerCase();
  const rows = views[view].filter(r => `${r.company} ${r.role}`.toLocaleLowerCase().includes(query));
  get('records').replaceChildren(...rows.map(record => card(record, today)));
  get('empty').textContent = query ? 'No records match your search.' : emptyLabels[view];
  get('empty').hidden = rows.length !== 0;
}

async function refresh(key) {
  const active = ++request;
  get('refresh').disabled = true;
  status('Loading encrypted snapshot…');
  try {
    const data = await loadSnapshot(key);
    if (active !== request) return;
    snapshot = data;
    accessKey = key;
    const wasLocked = !get('locked').hidden;
    get('locked').hidden = true;
    get('key').value = '';
    get('controls').hidden = false;
    get('dashboard').hidden = false;
    render();
    if (wasLocked) get('views').querySelector('[aria-pressed="true"]').focus();
    status('');
  } catch (error) {
    if (active === request) status(error.message || 'Could not load the snapshot.', true);
  } finally {
    if (active === request) get('refresh').disabled = false;
  }
}

function lock() {
  ++request;
  accessKey = undefined;
  snapshot = undefined;
  get('controls').hidden = true;
  get('dashboard').hidden = true;
  get('records').replaceChildren();
  for (const id of ['updated', 'application-count', 'pending-count', 'due-count', 'empty']) get(id).textContent = '';
  get('search').value = '';
  get('key').value = '';
  get('locked').hidden = false;
  status('');
  get('key').focus();
}

get('unlock').addEventListener('submit', async event => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector('button');
  submit.disabled = true;
  try {
    if (!crypto.subtle) throw new Error('Open this dashboard over HTTPS to unlock it.');
    const key = await importKey(get('key').value);
    await refresh(key);
  } catch (error) {
    status(error.message, true);
  } finally {
    submit.disabled = false;
  }
});
get('refresh').addEventListener('click', () => refresh(accessKey));
get('lock').addEventListener('click', lock);
get('search').addEventListener('input', render);
get('views').addEventListener('click', event => {
  const button = event.target.closest('button[data-view]');
  if (!button || !snapshot) return;
  view = button.dataset.view;
  for (const tab of get('views').querySelectorAll('button')) tab.setAttribute('aria-pressed', String(tab === button));
  render();
});
linkWorkspace();
