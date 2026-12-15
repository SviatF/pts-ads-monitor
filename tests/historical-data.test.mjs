import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aggregateDays,cohortHash,datesBetween,closedMonths,accountKey} from '../lib/historical-data.mjs';
test('full past days, provisional current day, no double counting',()=>{
 const input=[{until:'2026-12-03',localDate:'2026-12-03',days:[{date:'2026-12-01',spend:1.25,leads:2},{date:'2026-12-03',spend:2,leads:1}]},{until:'2026-12-02',localDate:'2026-12-02',days:[{date:'2026-12-01',spend:3.75,leads:4}]}];
 const result=aggregateDays('2026-12-01','2026-12-03',input);
 assert.deepEqual(result,[{date:'2026-12-01',leads:6,observed:2,closed:2,spendMicros:5000000},{date:'2026-12-02',leads:0,observed:2,closed:1,spendMicros:0},{date:'2026-12-03',leads:1,observed:1,closed:0,spendMicros:2000000}]);
 assert.deepEqual(aggregateDays('2026-12-01','2026-12-03',input),result);
});
test('cohort hash is order independent and changes on membership or metadata changes',async()=>{
 const a={id:'act_1',currency:'USD',timezone_name:'UTC'},b={id:'act_2',currency:'EUR',timezone_name:'Europe/Kyiv'};
 assert.equal(await cohortHash([a,b]),await cohortHash([b,a]));
 assert.notEqual(await cohortHash([a,b]),await cohortHash([a]));
 assert.notEqual(await cohortHash([a,b]),await cohortHash([a,{...b,currency:'USD'}]));
});
test('bounded month and duplicate days',()=>{assert.equal(datesBetween('2026-12-01','2026-12-31').length,31);assert.throws(()=>datesBetween('2026-12-01','2027-01-03'));assert.throws(()=>aggregateDays('2026-12-01','2026-12-01',[{until:'2026-12-01',localDate:'2026-12-01',days:[{date:'2026-12-01',spend:0,leads:0},{date:'2026-12-01',spend:0,leads:0}]}]));});

test('closed month intervals include correct leap day and year rollover',()=>{
 assert.deepEqual(closedMonths('2028-03-15',1),[{period:'2028-02',since:'2028-02-01',until:'2028-02-29'}]);
 assert.equal(closedMonths('2027-01-01')[0].period,'2026-12');
});
test('past month last day complete when actually closed',()=>{
 const r=aggregateDays('2026-11-30','2026-11-30',[{localDate:'2026-12-15',until:'2026-11-30',days:[]}],'2026-12-15');
 assert.equal(r[0].closed,1);
});
test('private account keys deterministic and distinct',async()=>{
 assert.equal(await accountKey('act_123'),await accountKey('act_123'));assert.notEqual(await accountKey('act_123'),await accountKey('act_124'));await assert.rejects(()=>accountKey('bad'));
});
