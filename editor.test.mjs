import test from 'node:test';
import assert from 'node:assert/strict';
import {groupDates, instant} from './editor.js';

test('editing preserves whole-day and timed choices on the same date', () => {
  const date = '2027-03-15';
  assert.deepEqual(groupDates([{date,time:''},{date,time:'10:00'},{date,time:'11:00'}]),
    [{date,times:[]},{date,times:['10:00','11:00']}]);
});
test('deadline preview resolves the earlier repeated hour and rejects a skipped hour', () => {
  assert.equal(new Date(instant('2027-10-31T02:30','Europe/Berlin')).toISOString(),'2027-10-31T00:30:00.000Z');
  assert.ok(Number.isNaN(instant('2027-03-28T02:30','Europe/Berlin')));
});
