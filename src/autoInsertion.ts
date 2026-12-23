import { Disposable, Document, events, InsertChange, Position, snippetManager, TextDocument, Thenable, workspace } from 'coc.nvim'

export function activateAutoInsertion(provider: (kind: 'autoQuote' | 'autoClose', document: TextDocument, position: Position) => Thenable<string>, supportedLanguages: { [id: string]: boolean }, disposables: Disposable[]): void {

  let bufnr: number
  let anyIsEnabled = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const isEnabled = {
    'autoQuote': false,
    'autoClose': false
  }
  workspace.document.then(doc => {
    if (disposed) return
    bufnr = doc.bufnr
    updateEnabledState(doc.bufnr)
  })

  disposables.push({
    dispose: () => {
      disposed = true
      if (timeout) clearTimeout(timeout)
      timeout = undefined
    }
  })

  function updateEnabledState(bufnr: number) {
    anyIsEnabled = false
    const document = workspace.getDocument(bufnr)
    if (!document || !document.attached) return
    if (!supportedLanguages[document.textDocument.languageId]) {
      return
    }
    const configurations = workspace.getConfiguration('html', document.uri)
    isEnabled['autoQuote'] = configurations.get<boolean>('autoCreateQuotes') ?? false
    isEnabled['autoClose'] = configurations.get<boolean>('autoClosingTags') ?? false
    anyIsEnabled = isEnabled['autoQuote'] || isEnabled['autoClose']
  }

  events.on('BufEnter', async bn => {
    bufnr = bn
    if (timeout) clearTimeout(timeout)
    let doc = workspace.getDocument(bufnr)
    if (!doc) {
      doc = await workspace.document
    }
    if (disposed) return
    updateEnabledState(doc ? doc.bufnr : -1)
  }, null, disposables)

  events.on('TextInsert', (bufnr: number, info: InsertChange, character: string) => {
    if (!anyIsEnabled) return
    let doc = workspace.getDocument(bufnr)
    if (!doc || !doc.attached || !supportedLanguages[doc.textDocument.languageId]) return
    if (timeout) clearTimeout(timeout)
    let position: Position = {
      line: info.lnum - 1,
      character: info.pre.length
    }
    if (isEnabled['autoQuote'] && character === '=') {
      doAutoInsert('autoQuote', doc, position, character)
    } else if (isEnabled['autoClose'] && (character === '>' || character === '/')) {
      doAutoInsert('autoClose', doc, position, character)
    }
  }, null, disposables)

  function doAutoInsert(kind: 'autoQuote' | 'autoClose', document: Document, position: Position, character: string) {
    const changedtick = document.changedtick
      ;(document as any).patchChange(true)
    // Macros record typed keys only. Recording can stop during the debounce
    // or start while the server is preparing the snippet.
    const recording = workspace.nvim.call('reg_recording').catch(() => true)
    timeout = setTimeout(async () => {
      timeout = undefined
      if (await recording || disposed) return
      let text: string
      try {
        text = await provider(kind, document.textDocument, position)
        if (!text || disposed) return
        if (!await workspace.nvim.eval("empty(reg_recording()) && mode() =~# '^[iR]'")) return
      } catch {
        return
      }
      if (disposed || !isEnabled[kind] || bufnr !== document.bufnr || document.changedtick !== changedtick) return
      const end = { ...position }
      if (character === '/' && document.getline(position.line)[position.character] === '>') {
        end.character++
      }
      workspace.nvim.call('coc#_cancel', [], true)
      snippetManager.insertSnippet(text, true, {start: position, end})
    }, 100)
  }
}
