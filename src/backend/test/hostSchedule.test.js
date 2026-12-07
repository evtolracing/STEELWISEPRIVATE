// B-019: the host calls the periodic work on a schedule. The schedule lives in vercel.json; it must point at the
// address the server answers, and it must be one every hosting plan accepts (a schedule tighter than once a day
// fails the deployment on the free plan). The "run is late" alarm must allow for the schedule that is shipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SCHEDULE_LATE_DEFAULT_MINUTES } from '../src/lib/opsChecks.js';

const root = new URL('../../../', import.meta.url);
const vercel = JSON.parse(fs.readFileSync(new URL('vercel.json', root), 'utf8'));
const app = fs.readFileSync(new URL('src/backend/src/app.js', root), 'utf8');

test('the host has one schedule, and it calls the periodic work', () => {
  assert.equal(vercel.crons?.length, 1);
  assert.equal(vercel.crons[0].path, '/api/internal/tasks/run');
  assert.ok(app.includes(`app.all('${vercel.crons[0].path}'`), 'the server has no route at the scheduled address');
  assert.match(app, /\['GET', 'POST'\]\.includes\(req\.method\) \? scheduledRun/, 'the host calls with GET');
});

test('the schedule runs once a day, which every plan allows', () => {
  const [minute, hour, dayOfMonth, month, dayOfWeek] = vercel.crons[0].schedule.split(/\s+/);
  assert.match(minute, /^\d{1,2}$/);
  assert.match(hour, /^\d{1,2}$/);
  assert.deepEqual([dayOfMonth, month, dayOfWeek], ['*', '*', '*']);
});

test('a daily run is not reported late between two runs', () => {
  assert.ok(SCHEDULE_LATE_DEFAULT_MINUTES > 24 * 60);
  assert.ok(SCHEDULE_LATE_DEFAULT_MINUTES <= 48 * 60);
});
