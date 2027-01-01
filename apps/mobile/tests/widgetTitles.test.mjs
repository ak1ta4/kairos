import { test } from 'node:test';
import assert from 'node:assert/strict';
import { widgetTitles, widgetRows } from '../src/lib/widgetTitles.ts';

const row = (id, due_at = null, extra = {}) => ({
  id, due_at, text: String(id), done: false, show_in_feed: true,
  created_at: '2027-01-0' + id, ...extra,
});

test('prioriza por vencimiento incluso fuera de los cuatro primeros', () => {
  const rows = [row(1), row(2), row(3), row(4), row(5, '2027-02-02'), row(6, '2027-01-02')];
  assert.deepEqual(widgetTitles(rows), ['6', '5']);
  assert.equal(rows[0].id, 1);
});
test('desempata por creación y rellena sin fecha por recencia', () => {
  assert.deepEqual(widgetTitles([row(1), row(3), row(2)]), ['3', '2']);
  assert.deepEqual(widgetTitles([row(1, '2027-01-01'), row(2, '2027-01-01'), row(3)]), ['2', '1']);
});
test('omite ocultos, hechos, detalles y blancos', () => {
  assert.deepEqual(widgetTitles([row(1, null, { done: true }), row(2, null, { show_in_feed: false }),
    row(3, null, { text: 'Título\nDetalle' }), row(4, null, { text: ' ' })]), ['Título']);
  assert.deepEqual(widgetTitles([]), []);
});

test('mantiene fecha, identidad y revisión con títulos iguales y reserva dos suplentes', () => {
  const rows = widgetRows([row(1), row(2), row(3), row(4, '2027-01-03', {text: 'Igual'}),
    row(5, '2027-01-02', {text: 'Igual', updated_at: 'rev2'}), row(6, null, {show_in_feed: false})]);
  assert.deepEqual(rows.map(r => r.id), [5, 4, 3, 2]);
  assert.deepEqual(rows[0], {id: 5, title: 'Igual', due_at: '2027-01-02', revision: 'rev2'});
  assert.equal(rows[2].due_at, null);
});
