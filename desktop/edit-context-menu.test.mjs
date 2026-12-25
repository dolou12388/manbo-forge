import {test,expect} from 'bun:test'
import {EventEmitter} from 'node:events'
import {textEditMenuTemplate,registerTextEditContextMenu} from './edit-context-menu.mjs'
const flags={canUndo:true,canRedo:false,canCut:true,canCopy:true,canPaste:false,canSelectAll:true}
const labels=['撤销','重做','剪切','复制','粘贴','全选']
function fixture(){
 const calls=[]
 const c=Object.assign(new EventEmitter(),{mainFrame:{processId:1,routingId:2},isDestroyed:()=>false})
 for(const method of ['undo','redo','cut','copy','paste','selectAll'])c[method]=()=>calls.push(method)
 const w={webContents:c,isDestroyed:()=>false}
 return {c,w,calls}
}
test('renderer flags drive native labels and enabled states; explicit host calls only',()=>{
 const {c,calls}=fixture()
 const items=textEditMenuTemplate({isEditable:true,formControlType:'text-area',editFlags:flags},c).filter(x=>x.type!=='separator')
 expect(items.map(x=>x.label)).toEqual(labels)
 expect(items.map(x=>x.enabled)).toEqual([true,false,true,true,false,true])
 expect(items.every(x=>x.registerAccelerator===false)).toBeTrue()
 items.forEach(x=>x.click())
 expect(calls).toEqual(['undo','cut','copy','selectAll'])
})
test('sensitive/password field blocks cut/copy; noneditable and unsupported controls absent',()=>{
 const {c,calls}=fixture(),p={isEditable:true,formControlType:'input-password',editFlags:{...flags,canPaste:true}}
 const items=textEditMenuTemplate(p,c).filter(x=>x.type!=='separator')
 expect(items.find(x=>x.id==='copy').enabled).toBeFalse()
 expect(items.find(x=>x.id==='cut').enabled).toBeFalse()
 expect(items.find(x=>x.id==='paste').enabled).toBeTrue()
 items.forEach(x=>x.click());expect(calls).toEqual(['undo','paste','selectAll'])
 expect(textEditMenuTemplate({...p,isEditable:false},c)).toEqual([])
 expect(textEditMenuTemplate({...p,formControlType:'input-file'},c)).toEqual([])
})
test('only registered top-level app editable frame may open popup; stale frame actions ignored',()=>{
 const {c,w,calls}=fixture(),menus=[]
 const Menu={buildFromTemplate:t=>({popup:opts=>menus.push({t,opts})})}
 const dispose=registerTextEditContextMenu(w,Menu)
 const ev={preventDefault:()=>{}},params={isEditable:true,formControlType:'text-area',frame:c.mainFrame,editFlags:flags,x:12,y:15}
 c.emit('context-menu',ev,{...params,frame:{processId:2,routingId:3}});expect(menus.length).toBe(0)
 c.emit('context-menu',ev,{...params,isEditable:false});expect(menus.length).toBe(0)
 c.emit('context-menu',ev,params);expect(menus.length).toBe(1);expect(menus[0].opts).toEqual({window:w,x:12,y:15})
 const action=menus[0].t.find(x=>x.id==='undo');action.click();expect(calls).toEqual(['undo'])
 c.mainFrame={processId:1,routingId:3};action.click();expect(calls).toEqual(['undo'])
 dispose();expect(c.listenerCount('context-menu')).toBe(0)
})
