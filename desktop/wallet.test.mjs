import {expect,test} from 'bun:test'
import {walletSummary,transact,shopTarget} from './wallet.mjs'

const key='offline-only',user_id=12,owner='user-12',input='b'.repeat(32)
const make=()=>({db:{account:{id:user_id,user:'test'},profile:owner,key},valid:()=>true,confirm:async()=>true,save:async()=>true,bill:{wallet:{enabled:true,allowed:true},usage:{currency:{unit:500000,symbol:'¥',multiplier:1}}}})
const wallet={user_id,enable_redemption:true,allow_redeem:true,quota:500000,topup_link:'https://store.localhost/blocked'}
test('wallet projects only approved fields, consumption stays separate, old gateway degrades',async()=>{
  const {bill}=make()
  const row={created_at:1700000000,quota:1500000,source:'first_login',private:'not displayed'}
  const data=await walletSummary(key,user_id,bill,async url=>Response.json(url.endsWith('wallet')?{...wallet,recent:[row]}:{totals:{first_login:1500000},total:1500000,recent:[row],days:7,progress:3,today:true,next_quota:500000}))
  expect(data.gifts[0].label).toBe('首次登录')
  expect(data.receipts[0].label).toBe('兑换码')
  expect(data.bySource).toEqual([{source:'first_login',label:'首次登录',price:'¥3.00'}])
  expect(data.total).toBe('¥3.00')
  expect(bill.balance).toBe('¥1.00')
  expect(JSON.stringify(data)).not.toContain('not displayed')
  expect(JSON.stringify(data)).not.toContain('https://')
  expect(await walletSummary(key,user_id,bill,async()=>new Response('',{status:404}))).toEqual({})
  await expect(walletSummary(key,11,bill,async()=>Response.json(wallet))).rejects.toThrow()
})
test('ambiguous request stores only UUID, reopen queries receipt and never resubmits',async()=>{
  const ctx=make()
  let ref,posted=0,durable
  ctx.save=async flush=>{durable=flush;return true}
  ctx.send=async(url,opt)=>{
    const body=JSON.parse(opt.body)
    expect(opt.redirect).toBe('error')
    expect(body.user_id).toBe(user_id)
    if(url.endsWith('/redeem')){
      expect(durable).toBe(true)
      ref=body.request_id;posted++
      expect(ctx.db.walletRequests[owner]).toBe(ref)
      throw Error('offline')
    }
    expect(url.endsWith('/receipt')).toBe(true)
    expect(body).toEqual({user_id,request_id:ref})
    return Response.json({...body,state:'credited',quota:1000000,created_at:1700000000})
  }
  expect((await transact(ctx,'redeem',input)).state).toBe('unknown')
  expect(JSON.stringify(ctx.db)).not.toContain(input)
  await expect(transact(ctx,'redeem',input)).rejects.toThrow()
  const reopened={...ctx,db:structuredClone(ctx.db)}
  expect((await transact(reopened,'receipt')).text).toBe('已到账 ¥2.00')
  expect(reopened.db.walletRequests[owner]).toBeNull()
  expect(posted).toBe(1)
})
test('no submission on cancellation, local failure, invalid context or missing consent',async()=>{
  let posts=0
  const ctx={...make(),send:async()=>{posts++;throw Error()}}
  await transact({...ctx,confirm:async()=>false},'redeem',input)
  await expect(transact({...ctx,valid:()=>false},'redeem',input)).rejects.toThrow()
  await expect(transact({...ctx,save:async()=>false},'redeem',input)).rejects.toThrow()
  ctx.bill.wallet.allowed=false
  await expect(transact(ctx,'redeem',input)).rejects.toThrow()
  expect(posts).toBe(0)
})
test('two overlapping human confirmations still create at most one redemption',async()=>{
  const ctx=make(),resolvers=[]
  let posts=0
  ctx.confirm=()=>new Promise(resolve=>resolvers.push(resolve))
  ctx.send=async()=>{posts++;throw Error('lost response')}
  const first=transact(ctx,'redeem',input),second=transact(ctx,'redeem',input)
  resolvers.forEach(resolve=>resolve(true))
  const outcome=await Promise.allSettled([first,second])
  expect(posts).toBe(1)
  expect(outcome.filter(x=>x.status==='rejected')).toHaveLength(1)
  expect(ctx.db.walletRequests[owner]).toMatch(/^[0-9a-f-]{36}$/)
})
test('opaque HTTP errors retain the original receipt; a recognized pre-write denial can clear it',async()=>{
  const ctx=make()
  ctx.send=async()=>new Response('edge unavailable',{status:403})
  expect((await transact(ctx,'redeem',input)).state).toBe('unknown')
  expect(ctx.db.walletRequests[owner]).toMatch(/^[a-f0-9-]{36}$/)
  const denied=make()
  denied.send=async()=>Response.json({error:'consent_required'},{status:403})
  expect((await transact(denied,'redeem',input)).state).toBe('denied')
  expect(denied.db.walletRequests[owner]).toBeNull()
})
test('shop re-fetches current public HTTPS URL, rejects mixed DNS and credential URLs',async()=>{
  let target='https://shop.example.org/buy',calls=0
  const send=async()=>{calls++;return Response.json({...wallet,topup_link:target})}
  const resolve=async()=>[{address:'8.8.8.8'}]
  expect(await shopTarget(key,user_id,send,resolve)).toBe(target)
  target='https://shop.example.org/new'
  expect(await shopTarget(key,user_id,send,resolve)).toBe(target)
  expect(calls).toBe(2)
  await expect(shopTarget(key,user_id,send,async()=>[...await resolve(),{address:'::1'}])).rejects.toThrow()
  for(const url of ['file:///d:/x','javascript:a','https://a:b@example.org','http://example.org','https://localhost','']){
    target=url
    await expect(shopTarget(key,user_id,send,resolve)).rejects.toThrow()
  }
})
