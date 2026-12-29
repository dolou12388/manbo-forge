import {MODEL_REQUEST_TIMEOUT_MS} from './model-request.mjs'
export const base = "https://api.manbo.cloud/v1"
export function key() {
  const value = process.env.MANBO_API_KEY?.trim()
  if (!value) throw new Error("请设置 MANBO_API_KEY")
  return value
}
export type Transport = (request: Request) => Promise<Response>
export async function models(send: Transport = request => fetch(request)) {
  const r = await send(new Request(base + "/models", {
    headers: { Authorization: "Bearer " + key() }, redirect: "error", signal: AbortSignal.timeout(15000)
  }))
  if (!r.ok) throw new Error("Manbo 模型列表 HTTP " + r.status)
  const { data } = await r.json() as {data: {id:string}[]}
  return data.map(m => m.id).filter(id => /^[a-zA-Z0-9_.:/-]+$/.test(id))
}

// Only attach the real credential at the HTTP boundary. The SDK sees a placeholder.
export function manboChat(secret: string, model: string, send: Transport = request => fetch(request), limit = 5, transportOwnsDeadline = false) {
  let count = 0
  let streams = 0
  return {
    get streams() { return streams },
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const req = new Request(input, init)
      if (req.url !== base + "/chat/completions" || req.method !== "POST")
        throw new Error("非 Manbo 对话请求已阻止")
      const body = await req.clone().json() as {model:string, stream?:boolean}
      if (body.model !== model || ++count > limit) throw new Error("模型或请求次数超出限制")
      req.headers.set("authorization", "Bearer " + secret)
      const res = await send(new Request(req, {
        redirect:"error", signal:transportOwnsDeadline?req.signal:AbortSignal.any([req.signal,AbortSignal.timeout(MODEL_REQUEST_TIMEOUT_MS)])
      }))
      const sse = body.stream && res.ok && res.headers.get("content-type")?.includes("text/event-stream")
      if (sse) streams++
      if (!process.env.MANBO_DESKTOP) console.log("chat", count, res.status, sse ? "SSE" : "")
      return res
    }
  }
}
export function fail(error: unknown) {
  const msg = error instanceof Error ? error.message : "SDK 调用失败"
  console.error(msg.replaceAll(process.env.MANBO_API_KEY?.trim() || "___", "[redacted]").slice(0,500))
  process.exitCode = 1
}
