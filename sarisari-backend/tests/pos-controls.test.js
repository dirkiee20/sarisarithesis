const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, unique, registerStore, adminToken, setPlan, login } = require('./helpers');
let server, api, owner, staff, manager, other, mock, classification;
const request = (token, method, path, body) => api(method, '/api'+path, { token, body });
async function invite(role) {
  const email = unique()+'@test.local';
  const r = await request(owner, 'POST', '/users/invite', {email, fullName:'Pat '+role,password:'secret123',role});
  assert.equal(r.status,201,JSON.stringify(r.data));
  const {data} = await login(api,email,'secret123');
  return { token:data.accessToken, id:data.user.id };
}
test.before(async () => {
  mock = require('node:http').createServer(async (req,res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    classification = {path:req.url, body:JSON.parse(data)};
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({category:'Drinks'})}}]}));
  });
  await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));
  server=await startServer({OPENAI_API_KEY:'mock',OPENAI_BASE_URL:'http://127.0.0.1:'+mock.address().port+'/v1'});
  api=client(server.base);
  const store=await registerStore(api,'PosControls');
  other=(await registerStore(api,'OtherStore')).token;
  await setPlan(api,await adminToken(api),store.tenantId,'pro');
  owner=(await login(api,store.email,store.password)).data.accessToken;
  staff=await invite('cashier');
  manager=await invite('manager');
});
test.after(async()=>{
  mock.close();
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

test('custom staff starts without checkout and can only finish assigned tasks',async()=>{
  const email = unique()+'@test.local';
  const invited=await request(owner,'POST','/users/invite',{email,fullName:'Alex Stock',role:'cashier',position:'Stock clerk',password:'secret123'});
  assert.equal(invited.status,201);
  const userId=invited.data.user.id;
  const token=(await login(api,email,'secret123')).data.accessToken;
  assert.equal((await request(token,'GET','/auth/me')).data.user.feature_access.checkout,false);
  const body={userId,title:'Count USB cables'};
  for(const t of [token,manager.token,staff.token,other]){
    assert.ok([403,404].includes((await request(t,'POST','/users/tasks',body)).status));
  }
  const created=await request(owner,'POST','/users/tasks',body);
  assert.equal(created.status,201);
  const url='/users/tasks/'+created.data.task.id;
  const list='/users/tasks?userId='+userId;
  assert.deepEqual((await request(staff.token,'GET',list)).data.tasks,[]);
  assert.equal((await request(token,'GET','/users/tasks')).data.position,'Stock clerk');
  for(const t of [other,staff.token,manager.token]){
    assert.equal((await request(t,'PUT',url,{status:'done'})).status,404);
  }
  assert.equal((await request(token,'PUT',url,{status:'cancelled'})).status,403);
  assert.equal((await request(token,'PUT',url,{status:'done'})).status,200);
  assert.equal((await request(owner,'GET',list)).data.tasks[0].status,'done');
  assert.equal((await request(owner,'PUT',url,{status:'open'})).status,200);
  assert.equal((await request(owner,'PUT',url,{status:'cancelled'})).status,200);
  assert.equal((await request(token,'PUT',url,{status:'done'})).status,404);
  assert.ok((await request(owner,'GET','/users/activity?userId='+userId)).data.activity.some(e=>e.action==='Completed task'));
  assert.equal((await request(token,'POST','/live/classify',{name:'A',categories:['Others']})).status,403);
  assert.equal((await request(owner,'POST','/live/classify',{})).status,422);
  const input={ name:'Coke', categories:['Drinks','Others'], costPrice:25 };
  assert.equal((await request(owner,'POST','/live/classify',input)).data.category,'Drinks');
  assert.equal(classification.path,'/v1/chat/completions');
  assert.deepEqual(JSON.parse(classification.body.messages[1].content),{name:'Coke'});
  const accessUrl='/users/'+userId+'/access';
  await request(owner,'PUT',accessUrl,{access:{products:true,checkout:true}});
  assert.equal((await request(token,'POST','/live/classify',input)).data.category,'Drinks');
  const reset=await request(owner,'PUT',accessUrl,{access:{},reset:true});
  assert.equal(reset.data.access.checkout,false);
  assert.equal(reset.data.access.products,false);
});

test('OpenAI category is restricted to supplied labels',async t=>{
  const { classifyProduct }=require('../src/services/product-category');
  const key=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY='test';
  t.after(()=>{if(key===undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY=key;});
  const input={name:'Sardines',categories:['Canned Goods','Others']};
  const mock=category=>async (url,options)=>{
    assert.deepEqual(JSON.parse(options.body).response_format.json_schema.schema.properties.category.enum,input.categories);
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({category})}}]})};
  };
  assert.equal(await classifyProduct(input,mock('Canned Goods')),'Canned Goods');
  await assert.rejects(classifyProduct(input,mock('Injected')), {statusCode:503});
});
