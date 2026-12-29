// Per interactive turn. Only small, allowlisted host facts may change the
// policy. File text, paths, command output and model prose never enter it.
export type WorkspaceProgress={
  document?:boolean,other?:boolean,blocked?:boolean,
  commands?:number,failed?:number,detached?:boolean
}
export function observeWorkspaceStep(state:WorkspaceProgress,name:string,fact:unknown){
  if(name==='run_terminal'){
    if(fact==='detached')state.detached=true
    else if(fact==='blocked')state.blocked=true
    else if((state.document||state.other)&&(fact==='commandOk'||fact==='commandFailed')){
      state.commands=(state.commands||0)+1
      if(fact==='commandFailed')state.failed=(state.failed||0)+1
    }
  }else if(['edit_file','apply_patch','write_file'].includes(name)){
    if(fact==='blocked')state.blocked=true
    if(fact!=='document'&&fact!=='other'&&fact!=='mixed')return
    if(fact!=='other')state.document=true
    if(fact!=='document')state.other=true
    state.commands=0
    state.failed=0
  }
}

export function workspacePolicy(state:WorkspaceProgress){
  if(state.detached)return 'A command was handed off. Report pending work and end this turn without polling, retrying or invoking further tools.'
  const hints=[]
  if(!state.document&&!state.other){
    hints.push('For existing files, locate the target and read only relevant lines. Prefer edit_file or grouped exact replacements via apply_patch. Use write_file for new files or explicitly requested whole-file rewrites. For local revisions keep surrounding prose, user edits, formatting, reference IDs and links unchanged.')
  }else{
    hints.push('The host verified written bytes. This alone proves neither test success nor content correctness.')
    if(state.document)hints.push('For document changes check the affected passage and adjoining headings, numbering, cross-references and citations against the original. Preserve unrelated text and manual edits. Use a narrow read or diff only when needed. Do not invent missing sources.')
    if(state.other)hints.push('For code, follow repository instructions and use the smallest relevant existing check after the last edit, when authorized and applicable. Use foreground execution when the result is needed. Avoid unrelated suites or installing dependencies.')
    if(state.commands)hints.push('Completed terminal commands since last edit: '+state.commands+'. Failed: '+(state.failed||0)+'. Check their purpose and output. Reuse applicable results, avoid duplicate runs, and never label an unrelated command as a passed test.')
    else hints.push('No completed terminal command since last edit. Do not claim a test run on this revision.')
    hints.push('Report changed paths and scope, actual checks and any unverified work concisely.')
  }
  if(state.blocked)hints.push('An operation was blocked or uncertain. Never replay it or bypass the decision. Report the limitation and continue only independent authorized work.')
  return hints.join(' ')
}
