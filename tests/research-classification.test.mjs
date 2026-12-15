import {test} from 'node:test';import assert from 'node:assert/strict';import {parseClassification} from '../lib/research-classification.mjs';
const valid={account:'act_123',project:'demo-project',industry:'education',market:'UA,PL',from:'2026-09-01',to:'2026-12-01',evidence:'approved internal record',confirmed:'yes'};
test('accepts explicit verified interval',()=>assert.equal(parseClassification(new URLSearchParams(valid)).project,'demo-project'));
test('rejects unconfirmed or malformed classifications',()=>{for(const change of [{confirmed:''},{from:'2026-02-30'},{to:'2026-08-01'},{market:'UA,UA'},{industry:'guessed'},{account:'invalid'},{project:'<script>'},{evidence:''}])assert.equal(parseClassification(new URLSearchParams({...valid,...change})),null)});
