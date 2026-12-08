'use strict';

const el = (id) => document.getElementById(id);
const reader = el('reader');
const unlockView = el('unlock-view');
const form = el('unlock-form');
const input = el('password');
const unlockButton = el('unlock-button');
const status = el('unlock-status');
const view = el('view');
const search = el('search-input');
const results = el('search-results');
const encoder = new TextEncoder();
let content = null;
let key = null;
let entries = [];
let generation = 0;
let observer = null;
const objectUrls = new Set();

function showStatus(message) {
  status.textContent = message;
  status.hidden = !message;
}

async function getBytes(name) {
  const response = await fetch(name, {credentials:'omit'});
  if (!response.ok) throw new Error('文件暂时无法读取。');
  return new Uint8Array(await response.arrayBuffer());
}

async function derive(password, salt) {
  const seed = await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},
    seed,{name:'AES-GCM',length:256},false,['decrypt']);
}

function decrypt(name,data,activeKey) {
  return crypto.subtle.decrypt({name:'AES-GCM',iv:data.subarray(0,12),additionalData:encoder.encode(name)},
    activeKey,data.subarray(12));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (unlockButton.disabled) return;
  unlockButton.disabled = true;
  showStatus('正在解锁…');
  const password = input.value;
  input.value = '';
  try {
    const file = await getBytes('library.bin');
    const trialKey = await derive(password,file.subarray(0,16));
    const plaintext = await decrypt('library.bin',file.subarray(16),trialKey);
    content = JSON.parse(new TextDecoder().decode(plaintext));
    key = trialKey;
    entries = content.entries.map(note => ({...note,
      titleKey:note.title.toLowerCase(),bodyKey:note.body.toLowerCase()}));
    unlockView.hidden = true;
    reader.hidden = false;
    showStatus('');
    renderView();
  } catch (error) {
    showStatus(error.name === 'OperationError'
      ? '密码不正确，请重试。'
      : '资料暂时无法打开，请刷新后重试。');
    input.focus();
  } finally {
    unlockButton.disabled = false;
  }
});

function clearView() {
  observer?.disconnect();
  generation++;
  for (const url of objectUrls) URL.revokeObjectURL(url);
  objectUrls.clear();
}
function resetSearch() {
  search.value = '';
  results.replaceChildren();
  results.hidden = true;
}
el('lock-button').addEventListener('click', () => {
  clearView();
  content = key = null;
  entries = [];
  view.replaceChildren();
  resetSearch();
  reader.hidden = true;
  unlockView.hidden = false;
  document.title = '内科学';
  input.focus();
});

async function loadImage(image, epoch, activeKey) {
  const name = image.dataset.file;
  try {
    const cipher = await getBytes(name);
    const data = await decrypt(name,cipher,activeKey);
    if (epoch !== generation) return;
    const url = URL.createObjectURL(new Blob([data],{type:'image/png'}));
    objectUrls.add(url);
    image.src = url;
    const link = image.closest('a[data-file]');
    if (link) {
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      delete link.dataset.file;
    }
  } catch {
    if (epoch === generation) image.alt = '插图暂时无法加载';
  }
}

function renderView() {
  if (!content) return;
  clearView();
  resetSearch();
  const route = /^#note\/([a-f0-9]{12})(?:\/(.+))?$/.exec(location.hash);
  const id = route?.[1] ?? 'home';
  view.innerHTML = content.views[id] ?? content.views.home;
  const note = entries.find(entry => entry.path === '#note/' + id);
  document.title = note ? note.title + ' · 内科学' : '内科学';
  window.scrollTo({top:0});
  if (route?.[2]) scrollToAnchor(route[2]);

  const epoch = generation;
  const activeKey = key;
  observer = new IntersectionObserver(visible => {
    for (const item of visible) {
      if (item.isIntersecting) {
        observer.unobserve(item.target);
        void loadImage(item.target,epoch,activeKey);
      }
    }
  },{rootMargin:'400px'});
  for (const image of view.querySelectorAll('img[data-file]')) observer.observe(image);
}

function scrollToAnchor(encoded) {
  try {
    document.getElementById(decodeURIComponent(encoded))?.scrollIntoView();
  } catch {
    // Leave the current scroll position when the fragment is malformed.
  }
}
reader.addEventListener('click', event => {
  const target = event.target.closest('a[href]');
  const link = target?.getAttribute('href');
  if (link?.startsWith('#') && link !== '#home' && !link.startsWith('#note/')) {
    event.preventDefault();
    scrollToAnchor(link.slice(1));
  }
});
window.addEventListener('hashchange',renderView);

function updateSearch() {
  const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  results.replaceChildren();
  results.hidden = terms.length === 0;
  if (!terms.length) return;
  const matches = entries
    .filter(note => terms.every(term => note.titleKey.includes(term) || note.bodyKey.includes(term) || note.group.includes(term)))
    .sort((a,b) => terms.filter(term => b.titleKey.includes(term)).length - terms.filter(term => a.titleKey.includes(term)).length)
    .slice(0,12);
  if (!matches.length) {
    const message = document.createElement('p');
    message.setAttribute('role','status');
    message.textContent = '没有找到相关笔记';
    results.append(message);
    return;
  }
  for (const note of matches) {
    const link = document.createElement('a');
    link.href = note.path;
    link.textContent = note.title;
    const group = document.createElement('small');
    group.textContent = note.group;
    link.append(group);
    results.append(link);
  }
}
search.addEventListener('input',updateSearch);
search.addEventListener('focus',updateSearch);
search.addEventListener('keydown', event => {
  const first = results.querySelector('a');
  if (!first || results.hidden) return;
  if (event.key === 'Enter') first.click();
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    first.focus();
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || results.hidden) return;
  if (results.contains(document.activeElement)) search.focus();
  results.hidden = true;
});
document.addEventListener('focusin', event => {
  if (!event.target.closest('.search')) results.hidden = true;
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.search')) results.hidden = true;
});

if (crypto.subtle) {
  unlockButton.disabled = false;
} else {
  showStatus('请通过 HTTPS 打开网站。');
}
