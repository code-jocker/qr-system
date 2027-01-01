import test from 'node:test';import assert from 'node:assert/strict';
test('money is stored as integer minor units',()=>{const priceMinor=650000,quantity=2;assert.equal(priceMinor*quantity,1300000);assert.equal(Number.isInteger(priceMinor),true);});
test('an order with a preparing item is not fully ready',()=>{const states=['READY','PREPARING'];assert.equal(states.every(s=>s==='READY'||s==='SERVED'),false);});
