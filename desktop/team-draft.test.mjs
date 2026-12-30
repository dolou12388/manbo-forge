import {test,expect} from 'bun:test'
import {selectTeamMode,teamMode,teamConfigured,confirmTeamConfiguration,teamIssue} from './team-draft.mjs'
const fresh=()=>({auto:false,enabled:false,route:'',model:'',limit:3,peerCollaboration:false,tasks:[{task:'review'},{task:'check'}]})
test('auto mode uses eligible members, not inactive or unavailable roster entries',()=>{
  const state={models:['m'],agentProfiles:[{model:'m',enabled:false},{model:'missing',enabled:true}]}
  expect(selectTeamMode(fresh(),'auto',state).route).toBe('model')
  state.agentProfiles.push({model:'m',enabled:true})
  expect(selectTeamMode(fresh(),'auto',state).route).toBe('roster')
  expect(selectTeamMode({...fresh(),route:'model'},'auto',state).route).toBe('model')
  expect(selectTeamMode({...fresh(),route:'roster'},'auto',{models:['m'],agentProfiles:[]}).route).toBe('roster')
})
test('modes are mutually exclusive; preserve explicit settings and never re-enable peer billing on a mode change',()=>{
  const state={models:['m'],agentProfiles:[]}
  const auto={...selectTeamMode(fresh(),'auto',state),route:'roster',peerCollaboration:true,model:'m',limit:2}
  expect(selectTeamMode(auto,'auto',state)).toBe(auto)
  const manual=selectTeamMode(auto,'manual',state)
  expect(teamMode(manual)).toBe('manual');expect(manual.auto).toBe(false);expect(manual.peerCollaboration).toBe(false)
  expect(manual.tasks).toBe(auto.tasks);expect(manual.route).toBe('roster');expect(manual.limit).toBe(2)
  const off=selectTeamMode(manual,'off',state)
  expect(teamMode(off)).toBe('off');expect(off.tasks).toBe(auto.tasks)
  expect(selectTeamMode(off,'auto',state)).toMatchObject({route:'roster',peerCollaboration:false,model:'m',limit:2})
  expect(selectTeamMode(off,'manual',{models:[]})).toBe(off)
  expect(selectTeamMode(off,'unexpected',state)).toBe(off)
})
test('placeholder text and fallback primary model are not configured, eligible saved roster is',()=>{
  const state={models:['m'],agentProfiles:[]}
  const auto=selectTeamMode(fresh(),'auto',state),manual=selectTeamMode(fresh(),'manual',state)
  expect(teamConfigured(auto,state)).toBe(false);expect(teamConfigured(manual,state)).toBe(false)
  expect(teamIssue(auto,state)).toBe('请完成子代理配置。')
  const confirmed=confirmTeamConfiguration(auto,state)
  expect(teamConfigured(confirmed,state)).toBe(true)
  expect(teamConfigured(selectTeamMode(selectTeamMode(confirmed,'off',state),'auto',state),state)).toBe(true)
  expect(teamConfigured(selectTeamMode(confirmed,'manual',state),state)).toBe(false)
  expect(teamConfigured({...confirmed,model:'unavailable'},state)).toBe(false)
  const invalid={...manual,tasks:[{task:''},{task:'ok'}]}
  expect(confirmTeamConfiguration(invalid,state)).toBe(invalid);expect(teamIssue(invalid,state)).toMatch(/分工/)
  const rosterState={models:['m'],agentProfiles:[{id:'member',enabled:true,model:'m'}]}
  expect(teamConfigured(selectTeamMode(fresh(),'auto',rosterState),rosterState)).toBe(true)
  expect(teamConfigured(selectTeamMode(fresh(),'manual',rosterState),rosterState)).toBe(false)
})
