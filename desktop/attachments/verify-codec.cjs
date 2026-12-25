// Run under Electron, using only a fresh profile provided by the fixture launcher.
const {app,safeStorage}=require('electron'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict')
const {crc32}=require('node:zlib')
const {nativeImage}=require('electron')
const profile=process.argv[2]
if(!profile||path.dirname(path.resolve(profile)).toLowerCase()!==path.resolve(os.tmpdir()).toLowerCase()||!path.basename(profile).startsWith('manbo-image-fixture-'))throw Error('isolated fixture required')
app.setPath('userData',profile);app.disableHardwareAcceleration()
app.on('window-all-closed',()=>{})
app.whenReady().then(async()=>{
  const {ImageVault}=await import('./vault.mjs')
  const {syntheticPair}=await import('../../scripts/p681-fixture-image.mjs')
  const a=syntheticPair()[0]
  // Fixed small, synthetic single-color JPEG + WebP assets; no EXIF or real user data.
  const jpg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAANABEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDi6KKK+ZP3EKKKKAP/2Q==','base64'),webp=Buffer.from('UklGRkgAAABXRUJQVlA4IDwAAAAwAwCdASoRAA0APm0skUWkIqGYBABABsSgC7LoB+AACEUAAP7wm0P/kFywuuRr/8gP+QH/ID/+PguzAAA=','base64')
  const root=path.join(profile,'vault'),v=new ImageVault({directory:root,safeStorage}),scope='synthetic-source-a'
  for(const [mime,bytes] of [['image/png',a],['image/jpeg',jpg],['image/webp',webp]]){
    const ref=await v.import(scope,{mime,bytes})
    assert.ok(ref.width&&ref.height);const res=await v.model(scope,[ref]);assert.equal(res.length,1)
    const small=await v.preview(scope,ref);assert.ok(small.bytes.length>40)
    assert.deepEqual(await v.import(scope,{mime,bytes}),ref)
    const reopened=new ImageVault({directory:root,safeStorage});assert.deepEqual(await reopened.model(scope,[ref]),res)
    const other=await reopened.import('synthetic-source-b',{mime,bytes});assert.notEqual(other.id,ref.id)
    await assert.rejects(v.preview('synthetic-source-b',ref))
    console.log('real sandbox codec + DPAPI + restart',mime,ref.width,ref.height,ref.bytes)
  }
  const original=nativeImage.createFromBuffer(a),src=original.toBitmap(),{width:w,height:h}=original.getSize()
  for(let o=1;o<=8;o++){
    const tiff=Buffer.alloc(26);tiff.write('II');tiff.writeUInt16LE(42,2);tiff.writeUInt32LE(8,4);tiff.writeUInt16LE(1,8);tiff.writeUInt16LE(0x112,10);tiff.writeUInt16LE(3,12);tiff.writeUInt32LE(1,14);tiff.writeUInt16LE(o,18)
    const chunk=Buffer.alloc(12+tiff.length);chunk.writeUInt32BE(tiff.length);chunk.write('eXIf',4);tiff.copy(chunk,8);chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4)
    const ref=await v.import(scope,{mime:'image/png',bytes:Buffer.concat([a.subarray(0,33),chunk,a.subarray(33)])})
    const {bytes}=await v.preview(scope,ref,{full:true});assert.equal(bytes.includes(Buffer.from('eXIf')),false)
    const x=nativeImage.createFromBuffer(bytes);assert.deepEqual(x.getSize(),o>=5?{width:h,height:w}:{width:w,height:h})
    const dest=x.toBitmap(),ww=x.getSize().width
    for(let i=0;i<w;i++)for(let j=0;j<h;j++){
      const [dx,dy]=[[i,j],[w-1-i,j],[w-1-i,h-1-j],[i,h-1-j],[j,i],[h-1-j,i],[h-1-j,w-1-i],[j,w-1-i]][o-1]
      assert.equal(dest.readUInt32LE((dy*ww+dx)*4),src.readUInt32LE((j*w+i)*4),'orientation '+o)
    }
  }
  console.log('PNG EXIF all eight orientations: dimensions + exact pixels + metadata removal passed')
  console.log('P68 IMAGE CODEC PASS');app.exit(0)
}).catch(e=>{console.error(e.message);app.exit(1)})
