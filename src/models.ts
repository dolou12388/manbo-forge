import { models, fail } from "./manbo"
models().then(ids => console.log(ids.join("\n"))).catch(fail)
