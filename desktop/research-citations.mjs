// This plugin consumes only the current turn's validated registry. Markdown
// links (including references), raw HTML and code remain ordinary Markdown.
export function sourceCitations(sources){
  const ids=new Set(sources.map(source=>source.id))
  const skip=new Set(['a','pre','code','img'])
  function split(node){
    if(node.type==='text'){
      const text=node.value
      const nodes=[]
      let cursor=0
      for(const match of text.matchAll(/\[(S(?:1[0-2]|[1-9]))\]/g)){
        const id=match[1]
        if(!ids.has(id))continue
        if(cursor<match.index)nodes.push({type:'text',value:text.slice(cursor,match.index)})
        nodes.push({type:'element',tagName:'span',properties:{'data-source-citation':id},children:[{type:'text',value:match[0]}]})
        cursor=match.index+match[0].length
      }
      if(!nodes.length)return [node]
      if(cursor<text.length)nodes.push({type:'text',value:text.slice(cursor)})
      return nodes
    }
    if((node.type==='root'||node.type==='element'&&!skip.has(node.tagName))&&Array.isArray(node.children))node.children=node.children.flatMap(split)
    return [node]
  }
  return tree=>{if(ids.size)split(tree)}
}
