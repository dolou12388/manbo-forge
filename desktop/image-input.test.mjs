import {describe,test,expect} from 'bun:test'
import {transferFiles,planImport,reordered,imageSendIssue,MAX_IMAGE_COUNT,RAW_IMAGE_BYTES} from './image-input.mjs'
const file=(type='image/png',size=100,name='local.png')=>({type,size,name})
describe('image composition (renderer decisions, main validation is separate)',()=>{
  test('clipboard chooses a single representation and never reads HTML or URLs',()=>{
    const f=file(),g=file('image/jpeg');const no=()=>{throw Error('Should not read clipboard')}
    expect(transferFiles({files:[f,g],items:[{kind:'file',getAsFile:no}],getData:no})).toEqual([f,g])
    expect(transferFiles({files:[],items:[{kind:'string',getAsFile:no},{kind:'file',getAsFile:()=>f},{kind:'file',getAsFile:()=>null}]})).toEqual([f])
    expect(transferFiles({files:[],items:[],getData:no})).toEqual([])
  })
  test('selection order and multiple distinct images with same name are retained',()=>{
    const a=file(),b=file(),c=file('',1,'x.WEBP')
    expect(planImport([b,a,c]).map(x=>x.file)).toEqual([b,a,c])
    expect(planImport([c])[0].mime).toBe('image/webp')
    expect(reordered(['a','b','c'],1,0)).toEqual(['b','a','c'])
    const old=['a','b'];expect(reordered(old,0,-1)).toBe(old);expect(reordered(old,0,2)).toBe(old);expect(old).toEqual(['a','b'])
  })
  test('count and byte limits are checked before any read and no remote file is constructed',()=>{
    expect(()=>planImport([file()],MAX_IMAGE_COUNT)).toThrow(/8/)
    for(const bad of [file('image/svg+xml'),file('text/html'),file('image/gif'),file('',1,'photo'),file('image/png',0),file('image/png',RAW_IMAGE_BYTES+1)])expect(()=>planImport([bad])).toThrow()
    expect(()=>planImport([file('image/png',RAW_IMAGE_BYTES),file('image/png',RAW_IMAGE_BYTES)])).toThrow(/32/)
    expect(planImport([file('image/png',RAW_IMAGE_BYTES)])).toHaveLength(1)
  })
  test('search and blocked visual capabilities never implicitly downgrade to text',()=>{
    const ok={count:1,capability:'supported',command:null,working:false,failed:false}
    expect(imageSendIssue(ok)).toBe('')
    for(const cmd of ['/github','/search','/bing','/ddg'])expect(imageSendIssue({...ok,command:[cmd]})).toMatch(/搜索引擎/)
    for(const capability of ['unknown',undefined])expect(imageSendIssue({...ok,capability})).toBe('')
    expect(imageSendIssue({...ok,capability:'unsupported'})).not.toBe('')
    expect(imageSendIssue({...ok,count:0,capability:'unknown'})).toBe('')
    expect(imageSendIssue({...ok,count:0,working:true})).not.toBe('')
    expect(imageSendIssue({...ok,count:0,failed:true})).not.toBe('')
  })
})
