// Tight exception for the user's own public website. This is not an
// authorization exception for the API gateway, login, account or console.
// Keep full-URL, per-guest and HTTP-method checks above the TLS proxy.
const hosts=new Set(['manbo.cloud','www.manbo.cloud'])
const publicData=new Set(['/api/status','/api/home_page_content','/api/setup','/api/notice'])
const resourceTypes=new Set(['script','stylesheet','image','font','media','other'])
export const manboHomeNotice='曼波公开首页只读：可查看首页内容和公开展示信息；账户、登录、令牌、控制台、其他 API、提交及跨域访问均不可用。'
export const manboBlockedNotice='为保护曼波账户和模型凭证，内置浏览器仅允许 https://manbo.cloud/（或 HTTPS www 首页）的公开只读主页；登录、控制台、API 与其他路径不可访问。'
export function manboFamily(host){const h=String(host||'').toLowerCase().replace(/\.$/,'');return h==='manbo.cloud'||h.endsWith('.manbo.cloud')}
export function ownHomepageHost(input){
 let u;try{u=new URL(input)}catch{return ''}
 return hosts.has(u.hostname)&&u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash?u.hostname:''
}
export function isManboRequest(input){try{return manboFamily(new URL(input).hostname)}catch{return false}}
export function homeRequestAllowed(host,details){
 let u;try{u=new URL(details?.url)}catch{return false}
 if(!hosts.has(host)||u.hostname!==host||u.protocol!=='https:'||u.port||u.username||u.password||u.hash||!['GET','HEAD'].includes(details.method))return false
 if(u.search&&!(u.pathname==='/api/setup'&&/^\?t=\d{13}$/.test(u.search)&&Math.abs(Date.now()-Number(u.search.slice(3)))<=300000))return false
 if(details.resourceType==='mainFrame')return u.pathname==='/'
 if(publicData.has(u.pathname))return ['xhr','fetch'].includes(details.resourceType)
 if(!resourceTypes.has(details.resourceType))return false
 // The site's public, versioned frontend bundle; not arbitrary files/routes.
 if(u.pathname==='/favicon.ico')return details.resourceType==='image'||details.resourceType==='other'
 return /^\/static\/(?:js\/(?:async\/)?[a-z0-9][a-z0-9._-]{0,160}\.js|css\/(?:async\/)?[a-z0-9][a-z0-9._-]{0,160}\.css|(?:media|font)\/[a-z0-9][a-z0-9._-]{0,160}\.(?:png|jpg|jpeg|webp|gif|ico|svg|woff2?|ttf|otf))$/i.test(u.pathname)
}
// Send only ordinary transport/browser headers, never site credentials,
// arbitrary X-* data, referer, auth or cookies. Proxy credentials are handled
// locally by the proxy itself and stripped before any upstream HTTP request.
export function anonymousHomeHeaders(headers){
 const result={}
 for(const [name,value] of Object.entries(headers||{})){
  const key=name.toLowerCase()
  if(['accept','accept-language','accept-encoding','user-agent','host','connection','proxy-connection','proxy-authorization','cache-control','pragma','priority','sec-gpc','dnt'].includes(key)||key.startsWith('sec-fetch-')||key.startsWith('sec-ch-ua'))result[name]=value
 }
 return result
}
export function anonymousHomeResponseHeaders(headers){
 const result={}
 for(const [name,value] of Object.entries(headers||{})){
  if(!['set-cookie','set-cookie2','www-authenticate'].includes(name.toLowerCase()))result[name]=value
 }
 const key=Object.keys(result).find(k=>k.toLowerCase()==='content-security-policy')||'Content-Security-Policy'
 result[key]=[...(Array.isArray(result[key])?result[key]:result[key]?[String(result[key])]:[]),"connect-src 'self'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'; worker-src 'none'"]
 return result
}
