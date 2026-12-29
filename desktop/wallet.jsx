import React,{useEffect,useRef,useState} from 'react'
import {ArrowUpRight,Check,Copy,Gift,LogOut,RefreshCw,X} from 'lucide-react'
import {UsageHeatmap} from './usage-heatmap.jsx'

const date=ms=>Number.isFinite(ms)&&ms>0?new Date(ms).toLocaleString('zh-CN',{hour12:false}):'—'

function Rewards({data}){
  const s=data.streak
  if(!s&&!data.total)return null
  return <div className="wallet-rewards">
    <div className="wallet-row"><Gift/><strong>账户奖励</strong>{data.total&&<span>累计赠送 {data.total}</span>}</div>
    {!!data.bySource?.length&&<dl className="wallet-gift-totals">{data.bySource.map(({source,label,price})=><div key={source}><dt>{label}</dt><dd>{price}</dd></div>)}</dl>}
    {s&&<><div className="wallet-row"><span>连续使用 {s.progress} / {s.days} 天</span><span>达标奖励 {s.next}</span></div>
      <progress aria-label="连续使用进度" value={s.progress} max={s.days}/>
      <small>{s.today?'今天已达标':'今天尚未达标'} · 按北京时间结算</small></>}
  </div>
}

function ReceiptReference({id}){
  const input=useRef(null),[copied,mark]=useState(false)
  async function copy(){
    try{await navigator.clipboard.writeText(id);mark(true)}
    catch{const field=input.current;field?.focus();field?.select()}
  }
  return <details className="wallet-receipt-ref"><summary>人工核对</summary>
    <small>仍未查到结果？请将请求编号交给管理员，不要发送兑换码。</small>
    <div className="wallet-row"><input ref={input} aria-label="原兑换请求编号" value={id} readOnly/>
      <button aria-label={copied?'请求编号已复制':'复制请求编号'} title={copied?'已复制':'复制请求编号'} onClick={copy}>{copied?<Check/>:<Copy/>}</button></div>
  </details>
}

function Ledger({bill,account}){
  const [tab,select]=useState('usage')
  const options=[['usage',account?'账户近期消费':'此密钥近期消费']]
  if(bill.wallet?.gifts?.length)options.push(['gifts','赠送'])
  if(bill.wallet?.enabled||bill.wallet?.receipts?.length)options.push(['receipts','兑换'])
  const category=options.some(([k])=>k===tab)?tab:'usage'
  const usage=category==='usage'
  const rows=usage?bill.items:bill.wallet[category]||[]
  return <><div className="wallet-tabs">{options.map(([id,label])=><button key={id} aria-pressed={id===category} onClick={()=>select(id)}>{label}</button>)}</div>
    <div className="ledger">{!rows.length?<small>{usage?'暂无消费记录':'暂无入账记录'}</small>:
    <table><thead><tr><th>时间</th><th>{usage?'模型':'来源'}</th>{usage&&<th>输入 / 输出 Token</th>}<th>{usage?'消费':'入账'}</th></tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i}><td>{date(row.time)}</td><td>{usage?row.model:row.label}</td>{usage&&<td>{row.input??'—'} / {row.output??'—'}</td>}<td>{usage?'':'+'}{row.price}</td></tr>)}</tbody></table>}</div></>
}

export function Wallet({state,run,close}){
  const [pending,wait]=useState(false),[failed,fail]=useState(false),[code,edit]=useState('')
  const {account,bill,rendererScope:scope}=state
  const w=bill?.wallet
  const ready=/^[a-f0-9]{32}$/i.test(code.trim())
  const wrongScope=!!bill?.usage&&bill.usage.scope!==(account?'account':'key')
  async function act(type){
    if(pending)return
    wait(true)
    const input=type==='redeem'?code.trim():undefined
    if(input)edit('')
    try{
      const ok=await run(type,type==='billing'?undefined:{scope,code:input})
      if(type==='billing')fail(!ok)
    }finally{wait(false)}
  }
  useEffect(()=>{act('billing')},[])
  return <div className="shade"><article className="wallet" aria-label="使用情况和计费">
    <h2>{account||'API Key'}<button title="刷新账单" disabled={pending} onClick={()=>act('billing')}><RefreshCw className={pending?'spin':''}/></button>
      <button title="关闭" onClick={close}><X/></button></h2>
    {failed||wrongScope?<><p className="error">{wrongScope?'账单与当前登录方式不一致，请刷新。':'账单暂不可用，请刷新重试。'}</p><UsageHeatmap account={account} unavailable/></>:!bill?<UsageHeatmap account={account} loading/>:<>
      <section><div>{account?'账户余额':'密钥剩余额度'}<b>{bill.balance}</b></div><div>{account?'账户累计用量':'密钥累计用量'}<b>{bill.used}</b></div></section>
      {!account&&<small>登录 ManboAPI 账号后可查看奖励和兑换额度。</small>}
      {account&&w&&<>
        {w.enabled===undefined&&<small>当前无法获取兑换服务，可稍后刷新。</small>}
        {(w.enabled||bill.checking)&&<div className="wallet-topup">
          {bill.checking?<div className="wallet-row"><span>上次兑换结果待确认</span><button disabled={pending||!w.allowed} onClick={()=>act('receipt')}>核对结果</button></div>:
          w.allowed?<form onSubmit={e=>{e.preventDefault();if(ready)act('redeem')}}>
            <input aria-label="兑换码" autoComplete="off" spellCheck={false} type="password" placeholder="粘贴兑换码" value={code} onChange={e=>edit(e.target.value)} disabled={pending}/>
            <button type="submit" className="primary" disabled={pending||!ready}>兑换额度</button>
          </form>:null}
          {bill.checking&&bill.pendingReceipt&&<ReceiptReference key={bill.pendingReceipt} id={bill.pendingReceipt}/>}
          {!bill.checking&&w.allowed&&code&&!ready&&<small>请输入完整的 32 位兑换码</small>}
          {w.allowed===false&&<small>请退出并重新登录，在授权页勾选允许此设备兑换额度。</small>}
          {w.shop&&<button className="wallet-shop" disabled={pending} onClick={()=>act('shop')}>兑换码商城<ArrowUpRight/></button>}
        </div>}
        {bill.result&&<div role="status" className={'wallet-result '+bill.result.state}>{bill.result.text} {bill.result.time&&date(bill.result.time)}</div>}
        <Rewards data={w}/>
      </>}
      <UsageHeatmap bill={bill} account={account}/>
      <Ledger bill={bill} account={account}/>
    </>}
    {state.legacyAvailable&&<button type="button" onClick={()=>run('importLegacy')}>导入旧版 API Key 会话</button>}
    <footer><small>{account?'授权自动刷新 · 退出将撤销此设备授权':'API Key 仅显示密钥用量'}</small>
    <button disabled={pending} onClick={()=>run('logout')}><LogOut/>{account?'退出登录':'退出并切换登录方式'}</button></footer>
  </article></div>
}
