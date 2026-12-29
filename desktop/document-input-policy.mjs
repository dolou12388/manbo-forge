import {turnInput} from './models/image-policy.mjs'
import {documentIdOk,validateDocumentTurn} from './document-vault.mjs'
export const DOCUMENT_ONLY_PROMPT='[仅文件，默认请求] 请根据本轮文件提取的内容，概括要点，并说明无法读取或截断的部分。'
export function attachmentTurn(kind,value,images,documents,capability){
  const obj=value&&typeof value==='object'&&!Array.isArray(value)?value:null
  const ids=obj&&Object.hasOwn(obj,'documentIds')?obj.documentIds:[]
  if(!Array.isArray(ids)||ids.length>20||ids.some(id=>!documentIdOk(id))||new Set(ids).size!==ids.length)throw Error('文件列表无效')
  if(documents.length!==ids.length||ids.some((id,i)=>id!==documents[i]?.id))throw Error('文件草稿已变化，请确认当前文件后再发送')
  validateDocumentTurn(documents,images)
  if(ids.length&&/^\/(github|search|bing|baidu|ddg)(?:\s|$)/i.test(String(obj?.text||'').trim()))throw Error('搜索命令不能发送文件，请移除附件或改为普通对话')
  let clean=value
  if(obj){
    const {documentIds,...rest}=obj
    clean=rest
    if(ids.length&&typeof clean.text==='string'&&!clean.text.trim())clean.text=DOCUMENT_ONLY_PROMPT
  }
  return {...turnInput(kind,clean,images,capability),documents:[...documents]}
}
// A user may prepare a new draft while the previous task runs. Restore the
// previous attachment set as a unit only into an empty attachment draft.
// Otherwise preserve the newer draft and leave prior refs in history for
// explicit reuse; independently restoring each kind could exceed 32 MiB.
export function recoverAttachmentDrafts(session,answer,imageRefs,documentRefs){
  const empty=!(session.imageDraft?.length||session.documentDraft?.length)
  if(imageRefs?.length&&!answer.imageDraftRecovered){if(empty)session.imageDraft=[...imageRefs];answer.imageDraftRecovered=true}
  if(documentRefs?.length&&!answer.documentDraftRecovered){if(empty)session.documentDraft=[...documentRefs];answer.documentDraftRecovered=true}
}
export const privateDocumentTasks=[
  '仅从本地代码了解用户文字需求涉及的项目结构，不读取、推断或转述附件内容。',
  '仅分析用户文字需求涉及的本地实现和验证建议，不读取、推断或转述附件内容。',
  '仅检查用户文字需求涉及的测试和兼容性，不读取、推断或转述附件内容。'
]
