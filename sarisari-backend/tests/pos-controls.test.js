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
  assert.match(p.barcode,/^2[0-9]{12}$/);
  assert.equal([...p.barcode].reduce((s,d,i)=>s+Number(d)*(i%2?3:1),0)%10,0);
  assert.equal((await request(owner,'POST','/live/products',{...body,name:'Other',barcode:p.barcode})).status,409);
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
  const pair={type:'bogo',name:'Pair',value:1,barcode:p.barcode,enabled:true};
  const half={type:'percent',name:'Half',value:50,barcode:p.barcode,enabled:true};
  const update=rule=>request(owner,'PUT','/users/pos-settings',{...settings,discounts:rule});
  assert.equal((await update([pair,half])).status,200);
  assert.deepEqual((await request(staff.token,'GET','/live/changes')).data.pos.discounts,[]);
  assert.deepEqual((await request(staff.token,'GET','/live/changes?pricingVersion=2')).data.pos.discounts,[pair,half]);
  for(const type of ['pwd','senior']){
    assert.equal((await update([{name:type,type,value:50,enabled:true}])).status,422);
    assert.equal((await update([{name:type,type,value:20,enabled:true}])).status,200);
  }
  assert.equal((await request(owner,'PUT','/users/pos-settings',{...settings,paper:10})).status,422);
});
test('cashiers cannot be granted maintenance or management and managers retain reporting',async()=>{
  const url='/users/'+staff.id+'/access';
  for (const key of ['products','stock','reports','expenses']) {
    assert.equal((await request(owner,'PUT',url,{access:{[key]:true}})).status,422);
  }
  const item={kind:'product',id:crypto.randomUUID(),name:'Keyboard',sellingPrice:50,costPrice:10};
  assert.equal((await request(staff.token,'POST','/live/push',{items:[item]})).data.results[0].ok,false);
  assert.equal((await request(staff.token,'GET','/summaries/report')).status,403);
  assert.equal((await request(staff.token,'GET','/expenses')).status,403);
  assert.equal((await request(staff.token,'GET','/users/activity')).status,403);
  assert.equal((await request(owner,'PUT','/users/'+manager.id+'/access',{access:{reports:false}})).status,422);
  assert.equal((await request(manager.token,'GET','/summaries/report')).status,200);
  assert.equal((await request(manager.token,'POST','/users/invite',{role:'manager',fullName:'Test',email:unique()+'@test.local',password:'secret123'})).status,403);
});
test('VAT excludes only non-taxable sales and retains gross receipts',async()=>{
  const {estimateTax}=require('../src/services/tax.service');
  const result=estimateTax({taxType:'vat',grossSales:192,vatExcluded:80,settings:{vatRate:12}});
  assert.equal(result.grossSales,192);
  assert.equal(result.taxableBase,100);
  assert.equal(result.estimatedTax,12);
});

test('inventory staff starts without checkout and can only finish assigned tasks',async()=>{
  const email = unique()+'@test.local';
  const invited=await request(manager.token,'POST','/users/invite',{email,fullName:'Alex Stock',role:'inventory',position:'Stock clerk',password:'secret123'});
  assert.equal(invited.status,201);
  const userId=invited.data.user.id;
  const token=(await login(api,email,'secret123')).data.accessToken;
  assert.equal((await request(token,'GET','/auth/me')).data.user.feature_access.checkout,false);
  const body={userId,title:'Count USB cables'};
  for(const t of [token,staff.token,other]){
    assert.ok([403,404].includes((await request(t,'POST','/users/tasks',body)).status));
  }
  const created=await request(manager.token,'POST','/users/tasks',body);
  assert.equal(created.status,201);
  const url='/users/tasks/'+created.data.task.id;
  const list='/users/tasks?userId='+userId;
  assert.deepEqual((await request(staff.token,'GET',list)).data.tasks,[]);
  assert.equal((await request(token,'GET','/users/tasks')).data.position,'Stock clerk');
  for(const t of [other,staff.token]){
    assert.equal((await request(t,'PUT',url,{status:'done'})).status,404);
  }
  assert.equal((await request(token,'PUT',url,{status:'cancelled'})).status,403);
  assert.equal((await request(token,'PUT',url,{status:'done'})).status,200);
  assert.equal((await request(owner,'GET',list)).data.tasks[0].status,'done');
  assert.equal((await request(owner,'PUT',url,{status:'open'})).status,200);
  assert.equal((await request(owner,'PUT',url,{status:'cancelled'})).status,200);
  assert.equal((await request(token,'PUT',url,{status:'done'})).status,404);
  assert.ok((await request(owner,'GET','/users/activity?userId='+userId)).data.activity.some(e=>e.action==='Completed task'));
  const path='/users/'+userId+'/access';
  assert.equal((await request(owner,'PUT',path,{access:{checkout:true}})).status,422);
  assert.equal((await request(token,'POST','/live/shifts/start',{})).status,403);
  const push=item=>request(token,'POST','/live/push',{items:[item]});
  const item={kind:'product',id:crypto.randomUUID(),name:'Keyboard',barcode:'2012345678903',sellingPrice:50,costPrice:10};
  assert.equal((await push(item)).data.results[0].ok,true);
  assert.equal((await push({...item,id:crypto.randomUUID(),name:'Mouse'})).data.results[0].ok,false);
  const move={kind:'movement',productId:item.id,delta:3,reason:'restock',id:crypto.randomUUID()};
  assert.equal((await push(move)).data.results[0].ok,true);
  assert.equal((await push({...move,id:crypto.randomUUID(),reason:'sale',delta:-1})).data.results[0].ok,false);
  assert.equal((await request(manager.token,'PUT',path,{access:{products:false}})).status,200);
  assert.equal((await request(token,'POST','/live/classify',{name:'A',categories:['Others']})).status,403);
  assert.equal((await request(owner,'POST','/live/classify',{})).status,422);
  const input={ name:'Coke', categories:['Drinks','Others'], costPrice:25 };
  assert.equal((await request(owner,'POST','/live/classify',input)).data.category,'Drinks');
  assert.equal(classification.path,'/v1/chat/completions');
  assert.deepEqual(JSON.parse(classification.body.messages[1].content),{name:'Coke'});
  const accessUrl='/users/'+userId+'/access';
  await request(owner,'PUT',accessUrl,{access:{products:true}});
  assert.equal((await request(token,'POST','/live/classify',input)).data.category,'Drinks');
  const reset=await request(owner,'PUT',accessUrl,{access:{},reset:true});
  assert.equal(reset.data.access.checkout,false);
  assert.equal(reset.data.access.products,true);
});

test('managers cannot assign work across branches or create managers',async()=>{
  const result=await request(owner,'POST','/branches',{name:'Remote'});
  assert.equal(result.status,201);
  const branchId=result.data.branch.id;
  const person={fullName:'Remote Clerk',email:unique()+'@test.local',password:'secret123',role:'inventory',branchId};
  assert.equal((await request(manager.token,'POST','/users/invite',person)).status,403);
  assert.equal((await request(manager.token,'POST','/users/invite',{...person,role:'manager',branchId:null})).status,403);
  const created=await request(owner,'POST','/users/invite',person);
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.user.id;
  assert.equal((await request(manager.token,'POST','/users/tasks',{userId:id,title:'Count stock'})).status,404);
  assert.equal((await request(manager.token,'PUT','/users/'+id+'/access',{access:{stock:false}})).status,403);
  assert.equal((await request(owner,'PUT','/users/'+id,{role:'cashier'})).status,200);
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
