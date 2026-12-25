export const engines=Object.freeze({
  bing:{label:'必应',base:'https://cn.bing.com/search?q='},
  baidu:{label:'百度',base:'https://www.baidu.com/s?wd='},
  ddg:{label:'DuckDuckGo',base:'https://html.duckduckgo.com/html/?q='}
})
export function engineId(id){
  if(id===undefined)return 'bing'
  if(typeof id!=='string'||!Object.hasOwn(engines,id))throw Error('未知搜索引擎')
  return id
}
