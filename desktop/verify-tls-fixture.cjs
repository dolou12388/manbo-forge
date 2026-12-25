// Synthetic HTTPS fixture certificates, never installed into system trust.
// OpenSSL is used only to generate a disposable self-signed key/certificate.
'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {execFileSync}=require('node:child_process')

function executable(){
  if(process.env.MANBO_TEST_OPENSSL)return process.env.MANBO_TEST_OPENSSL
  try{
    execFileSync('openssl',['version'],{stdio:'ignore',windowsHide:true})
    return 'openssl'
  }catch{}
  if(process.platform==='win32'){
    try{
      const git=execFileSync('where.exe',['git.exe'],{encoding:'utf8',windowsHide:true}).split(/\r?\n/).find(Boolean)
      if(git){
        const candidate=path.resolve(path.dirname(git),'..','usr','bin','openssl.exe')
        if(fs.existsSync(candidate))return candidate
      }
    }catch{}
  }
  throw Error('HTTPS fixture requires OpenSSL or Git for Windows; add openssl to PATH or set MANBO_TEST_OPENSSL')
}
function fixtureCertificate(){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-fixture-cert-'))
  const keyPath=path.join(directory,'fixture.key'),certPath=path.join(directory,'fixture.crt')
  try{
    execFileSync(executable(),[
      'req','-x509','-newkey','rsa:2048','-nodes','-sha256','-days','1',
      '-keyout',keyPath,'-out',certPath,
      '-subj','/CN=fixture-public.example.net',
      '-addext','subjectAltName=DNS:fixture-public.example.net,DNS:manbo.cloud,DNS:guide.example.org'
    ],{windowsHide:true,stdio:'ignore'})
    return {key:fs.readFileSync(keyPath),cert:fs.readFileSync(certPath)}
  }finally{
    // Only our freshly created files/directory. Nothing is imported to trust stores.
    for(const file of [keyPath,certPath])if(fs.existsSync(file))fs.unlinkSync(file)
    fs.rmdirSync(directory)
  }
}
module.exports={fixtureCertificate}
