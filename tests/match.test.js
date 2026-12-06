'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateMatch, titleSimilarity, cleanCandidateTitle, parseIsoDuration, parseClockDuration, durationVerdict } = require('../lib/match');

const motd = { titles: ['Night of the Living Dead'], year: 1968, runtimeMin: 96 };

test('cleanCandidateTitle mengambil tahun dan membuang noise', () => {
  const r = cleanCandidateTitle('Night of the Living Dead (1968) - Full Movie [Restored 1080p]');
  assert.equal(r.year, 1968);
  assert.equal(r.text, 'Night of the Living Dead');
});

test('judul identik + tahun sama + durasi sesuai diterima', () => {
  const v = evaluateMatch(motd, { title: 'Night of the Living Dead (1968)', durationSec: 5760 });
  assert.equal(v.accepted, true);
  assert.ok(v.score >= 0.95);
});

test('remake dengan judul sama tetapi tahun beda ditolak', () => {
  const v = evaluateMatch(motd, { title: 'Night of the Living Dead (1990)', year: 1990, durationSec: 5400 });
  assert.equal(v.accepted, false);
  assert.match(v.reasons[0], /tahun berbeda/);
});

test('klip/trailer pendek ditolak untuk film', () => {
  const v = evaluateMatch(motd, { title: 'Night of the Living Dead (1968)', durationSec: 120 });
  assert.equal(v.accepted, false);
  assert.match(v.reasons[0], /durasi/);
});

test('tanpa tahun dan tanpa durasi: ditolak (terlalu berisiko)', () => {
  const v = evaluateMatch(motd, { title: 'Night of the Living Dead' });
  assert.equal(v.accepted, false);
});

test('tanpa tahun tetapi judul identik + durasi sesuai: diterima', () => {
  const v = evaluateMatch(motd, { title: 'Night of the Living Dead', durationSec: 5700 });
  assert.equal(v.accepted, true);
});

test('judul berbeda ditolak', () => {
  const v = evaluateMatch(motd, { title: 'Dawn of the Dead (1978)', year: 1978, durationSec: 7000 });
  assert.equal(v.accepted, false);
});

test('penanda sekuel mencegah kecocokan awalan', () => {
  const rocky = { titles: ['Rocky'], year: 1976, runtimeMin: 119 };
  assert.ok(titleSimilarity('Rocky', 'Rocky II') < 0.86);
  assert.equal(evaluateMatch(rocky, { title: 'Rocky II (1979)', durationSec: 7000 }).accepted, false);
});

test('judul asli (original_title) ikut dipakai', () => {
  const nos = { titles: ['Nosferatu', 'Nosferatu, eine Symphonie des Grauens'], year: 1922, runtimeMin: 94 };
  const v = evaluateMatch(nos, { title: 'Nosferatu, eine Symphonie des Grauens (1922)', durationSec: 5600 });
  assert.equal(v.accepted, true);
});

test('aksen dan tanda baca dinormalisasi', () => {
  assert.equal(titleSimilarity('Amélie', 'Amelie'), 1);
  assert.equal(titleSimilarity("Don't Look Up", 'Dont Look Up'), 1);
});

test('parser durasi', () => {
  assert.equal(parseIsoDuration('PT1H32M10S'), 5530);
  assert.equal(parseIsoDuration('PT15M'), 900);
  assert.equal(parseClockDuration('01:30:35'), 5435);
  assert.equal(parseClockDuration('5435.23'), 5435.23);
  assert.equal(durationVerdict(96, 5760), 'ok');
  assert.equal(durationVerdict(96, 300), 'short');
  assert.equal(durationVerdict(0, 300), 'unknown');
});
