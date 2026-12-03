import {mountEditor} from './editor.js';
import {mountPoll} from './poll.js';

const root = document.querySelector('#app');
const guide = document.querySelector('#guide');
document.querySelector('#help').onclick = () => guide.showModal();
guide.querySelectorAll('.dismiss').forEach(button => button.onclick = () => guide.close());
guide.onclick = event => {if(event.target === guide) guide.close()};

function showEditor(poll, passcode) {
  root._overlapPollDispose?.();
  window.scrollTo(0,0);
  document.title = (poll ? 'Edit event' : 'Create an event') + ' · Overlap';
  mountEditor(root, {poll, passcode, onSaved(result) {
    const secret = result.passcode || passcode;
    try {localStorage.setItem('overlap:organizer:' + result.poll.id, secret)} catch {}
    const route = '/' + result.poll.code.toLowerCase();
    history.replaceState({}, '', route);
    window.scrollTo(0,0);
    showPoll(result.poll.code, {created: !poll, passcode: secret});
  }});
}
function showPoll(code, options = {}) {
  document.title = 'Event ' + code.toUpperCase() + ' · Overlap';
  mountPoll(root, code, {...options, onEdit: showEditor});
}
const route = location.pathname.replace(/^\/|\/$/g,'');
if (route === 'create') showEditor();
else if (/^[a-z]{4}$/i.test(route)) showPoll(route);
else if (route) root.innerHTML = '<h1>Page unavailable</h1><a href="/">Back to Overlap</a>';
else {
  document.querySelector('#join').onsubmit = event => {
    event.preventDefault();
    location.assign('/' + document.querySelector('#joinCode').value.toLowerCase());
  };
}
