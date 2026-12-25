import {test,expect} from 'bun:test'
import {ScheduleClock,scheduledToolAllowed,scheduleNoticeText,scheduleScopeValid} from './schedule-runtime.mjs'
test('scheduler clock detects long stalls, jumps in either direction and monotonic reset',()=>{
  const c=new ScheduleClock()
  expect(c.observe(100000,1000)).toBeNull()
  expect(c.observe(102000,3000)).toBeNull()
  expect(c.observe(200000,5000)).toBe('clock-gap')
  expect(c.observe(198000,7000)).toBe('clock-gap')
  expect(c.observe(200000,9000)).toBeNull()
  expect(c.observe(263000,72000)).toBe('missed')
  expect(c.observe(265000,2)).toBe('clock-gap')
  expect(c.observe(NaN,100)).toBe('clock-gap')
  expect(c.observe(400000,4,true)).toBe('missed')
})
test('scheduled surface has no extra interaction, skills or submodel tools',()=>{
  for(const name of ['browser_open','computer_observe','delegate_tasks','call_mcp_tool','list_mcp_tools','load_skill','list_skills','read_skill_resource','unknown'])expect(scheduledToolAllowed(name,true)).toBe(false)
  for(const name of ['run_terminal','write_file','read_file','git_diff','project_instructions']){expect(scheduledToolAllowed(name,true)).toBe(true);expect(scheduledToolAllowed(name,false)).toBe(false)}
  expect(scheduledToolAllowed('web_search',false)).toBe(true)
  expect(scheduledToolAllowed('github_lookup',false)).toBe(true)
})
test('generic notification allowlist and rootless session validation',()=>{
  for(const name of ['approval','succeeded','failed','interrupted','stopped','paused'])expect(scheduleNoticeText(name)).toEqual({title:'Manbo Forge',body:expect.any(String)})
  expect(scheduleNoticeText('secret file prompt')).toBeNull()
  const s={id:'s',root:'',projectId:null,model:'m'},db={key:'x',models:['m'],sessions:[s]}
  expect(scheduleScopeValid(db,s,'D:\\protected')).toBe(true)
  expect(scheduleScopeValid(db,{...s},'D:\\protected')).toBe(false)
  s.recovery=['unknown'];expect(scheduleScopeValid(db,s,'D:\\protected')).toBe(false)
  s.recovery=[];s.projectId='p';expect(scheduleScopeValid(db,s,'D:\\protected')).toBe(false)
})
