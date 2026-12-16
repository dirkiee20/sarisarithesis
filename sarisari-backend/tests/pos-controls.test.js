const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, unique, registerStore, adminToken, setPlan, login } = require('./helpers');
let server, api, owner, staff, manager, other;
const request = (token, method, path, body) => api(method, '/api'+path, { token, body });
async function invite(role) {
  const email = unique()+'@test.local';
  const r = await request(owner, 'POST', '/users/invite', {email, fullName:'Pat '+role,password:'secret123',role});
  assert.equal(r.status,201,JSON.stringify(r.data));
  const {data} = await login(api,email,'secret123');
  return { token:data.accessToken, id:data.user.id };
}
test.before(async () => {
  server=await startServer();
  api=client(server.base);
  const store=await registerStore(api,'PosControls');
  other=(await registerStore(api,'OtherStore')).token;
  await setPlan(api,await adminToken(api),store.tenantId,'pro');
  owner=(await login(api,store.email,store.password)).data.accessToken;
  staff=await invite('cashier');
  manager=await invite('manager');
});
test.after(async()=>{
  await server.stop();
  await require('../src/config/database').end();
});

test('product tax rules and sale settings sync, only owner edits them',async()=>{
  const body={name:'Cable',costPrice:50,sellingPrice:112,taxMode:'exempt',benefitEligible:true};
  const create=await request(owner,'POST','/live/products',body);
  assert.equal(create.status,201,JSON.stringify(create.data));
  const p=create.data.product;
  assert.equal(p.tax_mode,'exempt');
  assert.equal(p.benefit_eligible,true);
  const url='/live/products/'+p.id;
  assert.equal((await request(manager.token,'PUT',url,{taxMode:'zero'})).status,403);
  assert.equal((await request(owner,'PUT',url,{taxMode:'invalid'})).status,422);
  assert.equal((await request(owner,'PUT',url,{taxMode:'zero'})).data.product.tax_mode,'zero');
  const settings={discounts:[{type:'percent',value:10,enabled:true,name:'Sale'}],paper:58,autoPrint:true};
  assert.equal((await request(staff.token,'PUT','/users/pos-settings',settings)).status,403);
  assert.equal((await request(owner,'PUT','/users/pos-settings',settings)).status,200);
  const changes=(await request(staff.token,'GET','/live/changes')).data;
  assert.equal(changes.products.find(x=>x.id===p.id).tax_mode,'zero');
  assert.deepEqual(changes.pos.discounts,settings.discounts);
  assert.equal(changes.pos.paper,58);
  assert.equal((await request(owner,'PUT','/users/pos-settings',{...settings,paper:10})).status,422);
});
test('individual staff grants, revocation and tenant-scoped actor history',async()=>{
  const url='/users/'+staff.id+'/access';
  const access={products:true,stock:false,expenses:true,reports:true,discounts:true,checkout:false};
  for(const token of [staff.token,manager.token,other]){
    assert.ok([403,404].includes((await request(token,'PUT',url,{access})).status));
  }
  const change=await request(owner,'PUT',url,{access});
  assert.deepEqual(change.data.access,access);
  const push=item=>request(staff.token,'POST','/live/push',{items:[item]});
  const id=crypto.randomUUID();
  const item={kind:'product',id,name:'Test keyboard',sellingPrice:12,costPrice:10};
  item.barcode='2012345678903';
  assert.equal((await push(item)).data.results[0].ok,true);
  const duplicate=await push({...item,id:crypto.randomUUID(),name:'Mouse'});
  assert.equal(duplicate.data.results[0].ok,false);
  assert.equal((await request(staff.token,'GET','/live/products/'+id)).status,403);
  assert.equal((await push({id:crypto.randomUUID(),kind:'movement',productId:id,reason:'restock',delta:2})).data.results[0].ok,false);
  assert.equal((await request(staff.token,'POST','/live/shifts/start',{deviceId:crypto.randomUUID()})).status,403);
  assert.equal((await request(staff.token,'GET','/summaries/report')).status,200);
  assert.equal((await request(staff.token,'GET','/expenses')).status,200);
  assert.equal((await request(staff.token,'GET','/users/activity')).status,403);
  const log='/users/activity?userId='+staff.id;
  const events=(await request(owner,'GET',log)).data.activity;
  assert.ok(events.some(e=>e.actor_id===staff.id && e.detail===item.name && e.branch));
  assert.deepEqual((await request(other,'GET',log)).data.activity,[]);
  assert.equal((await request(owner,'PUT',url,{access:{},reset:true})).status,200);
  assert.equal((await push(item)).data.results[0].ok,false);
  assert.equal((await request(staff.token,'GET','/summaries/report')).status,403);
  await request(owner,'PUT','/users/'+manager.id+'/access',{access:{reports:false,products:false}});
  assert.equal((await request(manager.token,'GET','/analytics/overview')).status,403);
  assert.equal((await request(manager.token,'POST','/live/products',item)).status,403);
});
test('VAT excludes only non-taxable sales and retains gross receipts',async()=>{
  const {estimateTax}=require('../src/services/tax.service');
  const result=estimateTax({taxType:'vat',grossSales:192,vatExcluded:80,settings:{vatRate:12}});
  assert.equal(result.grossSales,192);
  assert.equal(result.taxableBase,100);
  assert.equal(result.estimatedTax,12);
});
