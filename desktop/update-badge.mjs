// Display only versions that the canonical update runtime has admitted.
const strict=/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/
export function updateBadge(updates){
 if(!updates||!['ed25519','authenticode'].includes(updates.trustMode)||!['available','downloading','ready'].includes(updates.status)||
    typeof updates.version!=='string'||typeof updates.currentVersion!=='string'||!strict.test(updates.version)||!strict.test(updates.currentVersion))return null
 const a=updates.version.split('.').map(Number),b=updates.currentVersion.split('.').map(Number)
 const index=a.findIndex((n,i)=>n!==b[i])
 if(index===-1||a[index]<b[index])return null
 const version='v'+updates.version
 const progress=Number.isFinite(updates.progress)?Math.round(Math.max(0,Math.min(100,updates.progress))):null
 const label=updates.status==='ready'?'待安装':updates.status==='downloading'?(progress===null?'下载中':progress+'%'):version
 const description=updates.status==='ready'?'新版 '+version+' 已准备就绪':updates.status==='downloading'?'正在下载新版 '+version+(progress===null?'':' · '+progress+'%'):'发现新版 '+version
 return {status:updates.status,label,title:description+' · 查看版本与更新'}
}
