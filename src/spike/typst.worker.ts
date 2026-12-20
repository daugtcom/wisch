import init, { TypstCompilerBuilder } from '@myriaddreamin/typst-ts-web-compiler'
import wasm from '@myriaddreamin/typst-ts-web-compiler/wasm?url'

async function start() {
  await init({ module_or_path: wasm })
  const builder = new TypstCompilerBuilder()
  builder.set_dummy_access_model()
  const compiler = await builder.build()
  self.onmessage = () => {
    compiler.add_source('/probe.typ', '#rect(width: 1cm, height: 1cm)')
    self.postMessage(compiler.get_ast('/probe.typ') ? 'ready' : 'empty AST')
  }
  self.postMessage('loaded')
}

start().catch(error => self.postMessage(String(error)))
