// The printed tags carry the job's facility right below the job number (owner, 2026-12-05: "it needs to be on the shop
// floor job cards and any other cards tags etc"). The browser half is qa/sim/ui-job-facility.cjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTagHTML } from '../src/services/tagRenderer.js';

const base = { jobNumber: 'JOB-77', customerName: 'Acme', priority: 3 };
const after = (html, a) => html.slice(html.indexOf(a) + a.length);

for (const type of ['DTL_TAG', 'BUNDLE_TAG', 'SHIPPING_LABEL']) {
  test(`${type}: the facility is printed right below the job number`, () => {
    const html = renderTagHTML(type, { ...base, facilityName: 'Fort Wayne Plant', branchName: 'Fort Wayne Plant', shipFromName: 'Fort Wayne Plant' });
    const head = html.slice(html.indexOf('class="job-head"'));
    assert.match(head, /JOB-77[\s\S]*?<\/(div|span)><div class="job-facility" data-facility>Fort Wayne Plant<\/div>/);
  });
  test(`${type}: a tag queued before the facility was sent prints its branch; none on file says so`, () => {
    assert.match(after(renderTagHTML(type, { ...base, branchName: 'Old Branch' }), 'class="job-head"'), /data-facility>Old Branch</);
    assert.match(after(renderTagHTML(type, base), 'class="job-head"'), /data-facility>Facility not on file</);
  });
  test(`${type}: the facility is printed as text, not markup`, () => {
    assert.match(renderTagHTML(type, { ...base, facilityName: '<b>X</b>' }), /data-facility>&lt;b&gt;X&lt;\/b&gt;</);
  });
}
