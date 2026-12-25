// Verified, local installation of the pinned Windows x64 Electron runtime.
// Requires a frozen Bun install first. No mirror overrides, trust changes,
// external signing credentials or app execution.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {execFileSync} from 'node:child_process'

const version = '45.8.2'
const filename = `electron-v${version}-win32-x64.zip`
// Electron npm package checksums.json, also published in release SHASUMS256.txt.
const expected = '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3'
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 required')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = path.join(root, 'node_modules', 'electron')
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'))
if (readJson(path.join(pkg, 'package.json')).version !== version) throw Error('Unexpected Electron npm package version')
if (readJson(path.join(pkg, 'checksums.json'))[filename] !== expected) throw Error('Electron package checksum does not match the pinned version')

const sha256 = async file => {
  const hash = createHash('sha256')
  for await (const data of fs.createReadStream(file)) hash.update(data)
  return hash.digest('hex')
}
const checkArchive = async file => {
  if (await sha256(file) !== expected) throw Error('Electron archive SHA-256 mismatch. Do not extract or execute it.')
  return file
}
// All downloaded bytes stay in an ignored directory within this checkout.
const cache = path.resolve(root, 'artifacts', 'toolchain-cache')
await fsp.mkdir(cache, {recursive: true})
let archive = process.env.MANBO_ELECTRON_ARCHIVE
if (archive) {
  // An explicit offline archive is accepted only with exactly the same digest.
  archive = await checkArchive(path.resolve(archive))
} else {
  archive = path.join(cache, filename)
  if (!fs.existsSync(archive)) {
    const temp = await fsp.mkdtemp(path.join(cache, 'download-'))
    const file = path.join(temp, filename)
    const url = `https://github.com/electron/electron/releases/download/v${version}/${filename}`
    const response = await fetch(url, {redirect: 'follow', signal: AbortSignal.timeout(600000)})
    const final = new URL(response.url)
    if (!response.ok || final.protocol !== 'https:' ||
        !['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(final.hostname))
      throw Error('Official Electron download failed')
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(file, {flags:'wx'}))
    await checkArchive(file)
    if (fs.existsSync(archive)) throw Error('Another Electron download completed; rerun this command')
    await fsp.rename(file, archive)
    await fsp.rmdir(temp)
  }
  archive = await checkArchive(archive)
}

// Use Windows .NET's zip extraction for the already-verified official archive
// in a new sibling directory; compare an existing dist byte for byte.
const stage = await fsp.mkdtemp(path.join(fs.realpathSync(pkg), '.electron-verified-'))
const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command',
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:MANBO_ZIP, $env:MANBO_STAGE)"],
  {env:{...process.env,MANBO_ZIP:archive,MANBO_STAGE:stage}, windowsHide:true,stdio:'inherit'})
const dist = path.join(pkg, 'dist')
const files = async (dir, prefix='') => {
  const result = []
  for (const entry of await fsp.readdir(path.join(dir,prefix), {withFileTypes:true})) {
    const rel = path.join(prefix, entry.name)
    if (entry.isDirectory()) result.push(...await files(dir,rel))
    else if (entry.isFile()) result.push(rel)
    else throw Error('Unexpected special file in Electron installation')
  }
  return result.sort()
}
if (fs.existsSync(dist)) {
  const actualDir = fs.lstatSync(dist)
  if (!actualDir.isDirectory() || actualDir.isSymbolicLink()) throw Error('Unexpected Electron dist link')
  const expectedFiles = await files(stage), actualFiles = await files(dist)
  // Upstream install.js moves the archive's type declarations to the package.
  if (expectedFiles.includes('electron.d.ts') && !actualFiles.includes('electron.d.ts')) {
    if (await sha256(path.join(pkg,'electron.d.ts')) !== await sha256(path.join(stage,'electron.d.ts'))) throw Error('Existing Electron declaration digest differs')
    expectedFiles.splice(expectedFiles.indexOf('electron.d.ts'),1)
  }
  if (JSON.stringify(expectedFiles) !== JSON.stringify(actualFiles)) throw Error('Existing Electron dist differs from the official archive; reinstall dependencies in a clean checkout')
  for (const file of expectedFiles) {
    if (await sha256(path.join(stage,file)) !== await sha256(path.join(dist,file))) throw Error('Existing Electron dist digest differs; reinstall dependencies in a clean checkout')
  }
  // Only remove our own freshly created, verified staging directory.
  if (fs.realpathSync(stage) !== stage || path.dirname(stage) !== fs.realpathSync(pkg) || !path.basename(stage).startsWith('.electron-verified-')) throw Error('Unexpected verification directory')
  await fsp.rm(stage,{recursive:true})
} else {
  const types = path.join(stage,'electron.d.ts')
  if (fs.existsSync(types)) {
    await fsp.copyFile(types,path.join(pkg,'electron.d.ts'))
    await fsp.unlink(types)
  }
  await fsp.rename(stage, dist)
}
await fsp.writeFile(path.join(pkg,'path.txt'),'electron.exe')
if ((await fsp.readFile(path.join(dist,'version'),'utf8')).trim().replace(/^v/,'') !== version) throw Error('Extracted Electron version mismatch')

// Verify the runtime without starting an app, opening a profile or contacting
// any model provider. Do not inherit Node preload arguments.
const env = {...process.env,ELECTRON_RUN_AS_NODE:'1'}
for (const name of Object.keys(env)) {
  if (/^(NODE_OPTIONS|NODE_PATH|ELECTRON_OVERRIDE_DIST_PATH|ELECTRON_NO_ASAR|ELECTRON_ENABLE_LOGGING|ELECTRON_ENABLE_STACK_DUMPING)$/i.test(name)) delete env[name]
}
const runtime = JSON.parse(execFileSync(path.join(dist,'electron.exe'), ['-p','JSON.stringify({electron:process.versions.electron,arch:process.arch})'],
  {cwd:root,env,windowsHide:true,encoding:'utf8',timeout:30000}))
if (runtime.electron !== version || runtime.arch !== 'x64') throw Error('Electron executable runtime version mismatch')
console.log(`Electron ${version} Windows x64 verified (SHA-256 ${expected})`)
