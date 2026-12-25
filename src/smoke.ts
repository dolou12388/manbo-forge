import { OpenCode } from "@opencode/sdk"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { base, key, models, fail, manboChat } from "./manbo"

async function smoke() {
  const id = process.env.MANBO_MODEL || "deepseek-v4-flash"
  if (!(await models()).includes(id)) throw new Error("当前令牌不可用模型 " + id)
  const chat = manboChat(key(), id)
  const directory = await mkdtemp(join(tmpdir(), "manbo-p0-"))
  const nonce = crypto.randomUUID()
  const file = join(directory, "result.txt")
  await writeFile(join(directory, "input.txt"), nonce)
  console.log(id, directory)
  const calls: string[] = []
  const config = {
    model: "manbo/" + id,
    agents: {build: {steps: 5}},
    providers: {manbo: {
      name: "ManboAPI", package: "@ai-sdk/openai-compatible",
      settings: {baseURL: base, apiKey: "runtime-only"},
      models: {[id]: {name:id, limit:{context:64000,output:2048}, capabilities:{tools:true}}}
    }}
  }
  await using host = await OpenCode.create({
    config: {project:false, claude:false, directory, content: JSON.stringify(config)},
    models: {fetch:false},
    fetch: chat.fetch,
    plugins: [{id:"manbo-p0", async setup(ctx) {
      await ctx.tool.transform(editor => {
        for (const tool of editor.list()) editor.remove(tool.id)
        editor.add({
          name:"read_input", description:"Read input.txt", input:{type:"object",properties:{}},
          async execute() {
            console.log("read_input")
            calls.push("read")
            return {content:await readFile(join(directory,"input.txt"),"utf8")}
          }
        })
        editor.add({
          name:"save_result", description:"Save the exact input to result.txt",
          input:{type:"object",properties:{value:{type:"string"}},required:["value"]},
          async execute(input) {
            const {value} = input as {value:string}
            if (value !== nonce || !calls.includes("read")) throw new Error("输入不匹配")
            await writeFile(file,value,{flag:"wx"})
            console.log("save_result")
            calls.push("save")
            return {content:"Saved"}
          }
        })
      })
    }}]
  })
  const session = await host.sessions.create({location:{directory},title:"Manbo P0",model:{providerID:"manbo",id}})
  const sessionID = session.id
  await host.sessions.prompt({sessionID,text:"Call read_input first. Then call save_result with value equal to the exact string returned by read_input. After saving reply only DONE."})
  await host.sessions.wait({sessionID},{signal:AbortSignal.timeout(90000)})
  const {data} = await host.message.list({sessionID,order:"desc"})
  const idle = data.find(m => m.type === "idle")
  const last = data.find(m => m.type === "assistant")
  if (idle?.outcome !== "succeeded" || last?.finish !== "stop")
    throw new Error("会话异常 " + (idle?.error?.type ?? last?.error?.type ?? last?.finish ?? "unknown"))
  const reply = last.content.filter(c => c.type === "text").map(c => c.text).join("").trim()
  if (!chat.streams || !calls.includes("save") || (await readFile(file,"utf8")) !== nonce)
    throw new Error("流式响应或工具验证失败")
  if (!/\bDONE\b/i.test(reply)) throw new Error("未收到模型完成确认")
  console.log("PASS · SSE 流式响应、工具读写、文件校验和 DONE 确认均通过")
}
smoke().catch(fail)
