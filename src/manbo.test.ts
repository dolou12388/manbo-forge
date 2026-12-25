import { afterEach, expect, test } from "bun:test"
import { base, key, manboChat, models } from "./manbo"

const original = process.env.MANBO_API_KEY
afterEach(() => {
  if (original === undefined) delete process.env.MANBO_API_KEY
  else process.env.MANBO_API_KEY = original
})

test("missing credentials fail before networking", () => {
  process.env.MANBO_API_KEY = " "
  expect(key).toThrow("MANBO_API_KEY")
})

test("model discovery sends Bearer and rejects redirects", async () => {
  process.env.MANBO_API_KEY = "test-only"
  const ids = await models(async req => {
    expect(req.url).toBe(base + "/models")
    expect(req.headers.get("authorization")).toBe("Bearer test-only")
    expect(req.redirect).toBe("error")
    return Response.json({data:[{id:"deepseek-v4-flash"}]})
  })
  expect(ids).toEqual(["deepseek-v4-flash"])
})

test("authentication failure never prints the response body", async () => {
  process.env.MANBO_API_KEY = "test-only"
  await expect(models(async () => new Response("private",{status:401}))).rejects.toThrow(/^Manbo 模型列表 HTTP 401$/)
})

const url = base + "/chat/completions"
const init = {method:"POST",body:JSON.stringify({model:"demo",stream:true})}
test("block other endpoints and models before sending", async () => {
  let sent = false
  const chat = manboChat("test-only","demo",async () => { sent = true; return new Response() })
  await expect(chat.fetch("https://example.org",init)).rejects.toThrow("阻止")
  await expect(chat.fetch(url,{...init,body:'{"model":"other"}'})).rejects.toThrow("限制")
  expect(sent).toBe(false)
})

test("stream detection, authorization replacement and request cap", async () => {
  const chat = manboChat("test-only","demo",async req => {
    expect(req.headers.get("authorization")).toBe("Bearer test-only")
    expect(req.redirect).toBe("error")
    return new Response("data: [DONE]\n\n",{headers:{"content-type":"text/event-stream"}})
  })
  for (let i=0;i<5;i++) await chat.fetch(url,{...init,headers:{authorization:"Bearer placeholder"}})
  await expect(chat.fetch(url,init)).rejects.toThrow("限制")
  expect(chat.streams).toBe(5)
})
