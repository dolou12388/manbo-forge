import {test,expect} from 'bun:test'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {AnswerMarkdown} from './answer-markdown.jsx'
import {DeliveryContext} from './delivery-ui.jsx'

const row={name:'报告 (1).md',path:'D:\\中文 文件\\报告 (1).md',id:'fixture',canOpen:true}
const render=(href,items=[row])=>renderToStaticMarkup(
  <DeliveryContext.Provider value={{items,controls:()=>({})}}>
    <AnswerMarkdown text={'[查看](<'+href+'>)'} sources={[]} onBrowserLink={()=>{}} browserLinkAllowed/>
  </DeliveryContext.Provider>)
test('Markdown accepts only unambiguous full Windows paths of this answer',()=>{
  for(const url of [row.path,'D:/中文 文件/报告 (1).md','file:///D:/中文%20文件/报告%20(1).md','/D:/中文 文件/报告 (1).md']){
    expect(render(url)).toContain('message-delivery-link')
    expect(render(url)).toContain(row.name)
  }
  for(const url of ['报告 (1).md','sandbox:/D:/中文 文件/报告 (1).md','file://other/D:/中文 文件/报告 (1).md','D:/中文 文件/../报告 (1).md',row.path+'#1','javascript:alert(1)','D:/bad%zz']){
    expect(render(url)).toContain('message-link-unverified')
  }
  expect(render(row.path,[])).toContain('message-link-unverified')
  expect(render(row.path,[row,{...row,id:'other'}])).toContain('message-link-unverified')
  expect(render('https://example.org/doc')).toContain('message-browser-link')
})
