import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const fixture=JSON.parse(readFileSync('fixtures/native-release-case.json','utf8'));
assert.equal(fixture.synthetic,true);
assert.equal(fixture.approved,true);
assert.equal(fixture.requiredCI,'success');
assert.equal(fixture.applicableCI,'success');
console.log('Synthetic fixture passed');
