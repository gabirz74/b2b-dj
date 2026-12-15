'use strict';

/* global overlay */
const $ = (id) => document.getElementById(id);
const fmt = (bpm) => (bpm ? bpm.toFixed(1) : '–');

overlay.onState((s) => {
  $('card').dataset.connected = String(Boolean(s.connected));
  $('meName').textContent = s.me.name;
  $('meBpm').textContent = fmt(s.me.bpm);
  $('meKey').textContent = s.me.key || '–';
  $('friendName').textContent = s.friend.name;
  $('friendBpm').textContent = fmt(s.friend.bpm);
  $('friendKey').textContent = s.friend.key || '–';

  if (s.me.bpm && s.friend.bpm) {
    const diff = s.friend.bpm - s.me.bpm;
    const pitch = s.pitch ?? 0;
    $('detail').textContent = `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} BPM · tu pitch ${pitch >= 0 ? '+' : ''}${pitch.toFixed(1)} %`;
  } else {
    $('detail').textContent = s.friendSync ? 'Tu amigo está sincronizando' : '';
  }
  $('relation').textContent = s.relation ? s.relation.text : '';
  $('relation').dataset.level = s.relation ? s.relation.level : 'none';

  $('sync').setAttribute('aria-pressed', String(Boolean(s.syncOn)));
  $('sync').textContent = s.syncOn ? `Sincronizando · ${s.delay ?? 0} ms` : 'Sincronizar mi sonido';
});

$('sync').addEventListener('click', () => overlay.action('sync'));
$('close').addEventListener('click', () => overlay.action('close'));
$('open').addEventListener('click', () => overlay.action('show-main'));
