const PREVIEW_STYLE = `<style>
[data-editable] { outline: 1px dashed rgba(15,76,129,.45); outline-offset: 3px; cursor: text; }
[data-editable]:hover { outline: 1px dashed rgba(15,76,129,.85); }
[data-editable]:focus { outline: 2px solid #0f4c81; outline-offset: 3px; }
.wc-var { background:#e8f1fb; color:#0f4c81; border:1px solid #b7d1ea; border-radius:4px; padding:0 4px; font-weight:600; white-space:nowrap; }
.wc-var-unknown { background:#fdeaea; color:#c0392b; border:1px dashed #e2a19a; }
.wc-ac { position:fixed; top:8px; right:8px; z-index:99; display:none; background:#ffffff; border:1px solid #dde7f1; border-radius:10px; box-shadow:0 4px 16px rgba(15,44,80,.15); font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif; min-width:200px; max-height:220px; overflow:auto; }
.wc-ac button { display:flex; width:100%; align-items:center; justify-content:space-between; gap:10px; padding:7px 10px; font-size:13px; border:0; background:transparent; cursor:pointer; text-align:left; }
.wc-ac button[data-active="1"] { background:#e8f1fb; }
.wc-ac .wc-ac-label { color:#7a8ba1; font-size:11px; }
</style>`

const PREVIEW_SCRIPT = `<script>(function () {
  var KNOWN = window.__WC_VARS__ || []
  var lastZone = null
  var ac = { open: false, items: [], index: 0, zone: null, caret: null, token: '' }
  var panel = null

  function send(msg) { parent.postMessage(Object.assign({ source: 'wc-preview' }, msg), '*') }
  function zones() { return Array.prototype.slice.call(document.querySelectorAll('[data-editable]')) }
  function fieldOf(zone) { return zone.getAttribute('data-editable') }

  function chipSpan(name) {
    var span = document.createElement('span')
    span.setAttribute('class', KNOWN.indexOf(name) !== -1 ? 'wc-var' : 'wc-var wc-var-unknown')
    span.setAttribute('data-var', name)
    span.setAttribute('contenteditable', 'false')
    span.textContent = '{{' + name + '}}'
    return span
  }

  function caretAfterLastChip(zone) {
    var chips = zone.querySelectorAll('.wc-var')
    if (!chips.length) return
    var range = document.createRange()
    range.setStartAfter(chips[chips.length - 1])
    range.collapse(true)
    var selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  }

  function chipify(zone, restoreCaret) {
    var walker = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT, null, false)
    var nodes = []
    while (walker.nextNode()) {
      var current = walker.currentNode
      if (current.parentNode && current.parentNode.classList && current.parentNode.classList.contains('wc-var')) continue
      nodes.push(current)
    }
    nodes.forEach(function (node) {
      var text = node.nodeValue
      if (!text || text.indexOf('{{') === -1) return
      var fragment = document.createDocumentFragment()
      var pattern = /\\{\\{\\s*(\\w+)\\s*\\}\\}/g
      var match
      var last = 0
      while ((match = pattern.exec(text))) {
        if (match.index > last) fragment.appendChild(document.createTextNode(text.slice(last, match.index)))
        fragment.appendChild(chipSpan(match[1]))
        last = match.index + match[0].length
      }
      if (last < text.length) fragment.appendChild(document.createTextNode(text.slice(last)))
      node.parentNode.replaceChild(fragment, node)
    })
    if (restoreCaret) caretAfterLastChip(zone)
  }

  var BLOCK = { DIV: true, P: true, LI: true }

  function serialize(zone) {
    var out = ''
    function walk(node) {
      Array.prototype.forEach.call(node.childNodes, function (child) {
        if (child.nodeType === 3) { out += child.nodeValue; return }
        if (child.nodeType !== 1) return
        if (child.hasAttribute('data-var')) { out += '{{' + child.getAttribute('data-var') + '}}'; return }
        if (child.tagName === 'BR') { out += '\\n'; return }
        var block = !!BLOCK[child.tagName]
        if (block) out += '\\n'
        walk(child)
        if (block) out += '\\n'
      })
    }
    walk(zone)
    return out.replace(/\\u00a0/g, ' ').replace(/\\n{3,}/g, '\\n\\n')
  }

  function textBeforeCaret(zone) {
    var selection = window.getSelection()
    if (!selection.rangeCount) return ''
    var range = selection.getRangeAt(0)
    if (!zone.contains(range.endContainer)) return ''
    var pre = range.cloneRange()
    pre.selectNodeContents(zone)
    pre.setEnd(range.endContainer, range.endOffset)
    return pre.toString()
  }

  function ensurePanel() {
    if (panel) return panel
    panel = document.createElement('div')
    panel.setAttribute('class', 'wc-ac')
    panel.setAttribute('role', 'listbox')
    panel.setAttribute('aria-label', 'Подсказки переменных')
    document.body.appendChild(panel)
    return panel
  }

  function renderPanel() {
    var el = ensurePanel()
    el.innerHTML = ''
    ac.items.forEach(function (key, index) {
      var button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('role', 'option')
      button.setAttribute('data-key', key)
      if (index === ac.index) button.setAttribute('data-active', '1')
      var code = document.createElement('span')
      code.textContent = '{{' + key + '}}'
      button.appendChild(code)
      var label = document.createElement('span')
      label.setAttribute('class', 'wc-ac-label')
      label.textContent = (window.__WC_VAR_LABELS__ && window.__WC_VAR_LABELS__[key]) || key
      button.appendChild(label)
      button.addEventListener('mousedown', function (event) { event.preventDefault(); applyItem(key) })
      el.appendChild(button)
    })
    el.style.display = ac.open ? 'block' : 'none'
  }

  function closePanel() {
    ac.open = false
    ac.items = []
    ac.zone = null
    ac.caret = null
    ac.token = ''
    if (panel) panel.style.display = 'none'
  }

  function refreshPanel(zone) {
    var match = /\\{\\{(\\w*)$/.exec(textBeforeCaret(zone))
    if (!match) { closePanel(); return }
    var typed = match[1].toLowerCase()
    var items = KNOWN.filter(function (key) { return key.toLowerCase().indexOf(typed) !== -1 })
    if (!items.length) { closePanel(); return }
    ac.open = true
    ac.zone = zone
    ac.items = items
    ac.index = Math.min(ac.index, items.length - 1)
    ac.token = match[0]
    var selection = window.getSelection()
    if (selection && selection.rangeCount) {
      ac.caret = { node: selection.getRangeAt(0).endContainer, offset: selection.getRangeAt(0).endOffset }
    }
    renderPanel()
  }

  function applyItem(key) {
    var zone = ac.zone
    var caret = ac.caret
    var token = ac.token
    closePanel()
    if (!zone || !caret) return
    var selection = window.getSelection()
    if (!selection || !selection.rangeCount) return
    var chip = chipSpan(key)
    try {
      var range = document.createRange()
      range.setEnd(caret.node, caret.offset)
      range.setStart(caret.node, caret.offset - token.length)
      range.deleteContents()
      range.insertNode(chip)
      var after = document.createRange()
      after.setStartAfter(chip)
      after.collapse(true)
      selection.removeAllRanges()
      selection.addRange(after)
    } catch (error) {
      var fallback = selection.getRangeAt(0)
      fallback.insertNode(chip)
      var afterFallback = document.createRange()
      afterFallback.setStartAfter(chip)
      afterFallback.collapse(true)
      selection.removeAllRanges()
      selection.addRange(afterFallback)
    }
    send({ type: 'edit', field: fieldOf(zone), text: serialize(zone) })
  }

  function insertValue(value) {
    var active = document.activeElement
    var zone = active && active.hasAttribute && active.hasAttribute('data-editable') ? active : lastZone
    if (!zone) return
    zone.focus()
    var selection = window.getSelection()
    if (!selection.rangeCount) return
    var range = selection.getRangeAt(0)
    range.deleteContents()
    range.insertNode(document.createTextNode(value))
    chipify(zone, true)
    send({ type: 'edit', field: fieldOf(zone), text: serialize(zone) })
  }

  function syncZone(zone, text) {
    if (document.activeElement === zone || typeof text !== 'string') return
    zone.innerHTML = ''
    text.split('\\n').forEach(function (line, index) {
      if (index) zone.appendChild(document.createElement('br'))
      zone.appendChild(document.createTextNode(line))
    })
    chipify(zone, false)
  }

  zones().forEach(function (zone) {
    zone.setAttribute('contenteditable', 'true')
    chipify(zone, false)
    zone.addEventListener('input', function (event) {
      var data = event.data || ''
      if (data.indexOf('}}') !== -1) chipify(zone, true)
      refreshPanel(zone)
      send({ type: 'edit', field: fieldOf(zone), text: serialize(zone) })
    })
    zone.addEventListener('keyup', function (event) {
      if (event.key === 'Escape' || event.altKey || event.ctrlKey || event.metaKey) return
      refreshPanel(zone)
    })
    zone.addEventListener('keydown', function (event) {
      if (event.code === 'KeyA' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        var all = document.createRange()
        all.selectNodeContents(zone)
        var selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(all)
        return
      }
      if (!ac.open) return
      if (event.key === 'ArrowDown') { event.preventDefault(); ac.index = (ac.index + 1) % ac.items.length; renderPanel(); return }
      if (event.key === 'ArrowUp') { event.preventDefault(); ac.index = (ac.index - 1 + ac.items.length) % ac.items.length; renderPanel(); return }
      if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); applyItem(ac.items[ac.index]); return }
      if (event.key === 'Escape') { event.preventDefault(); closePanel() }
    })
    zone.addEventListener('focus', function () {
      lastZone = zone
      send({ type: 'focus', field: fieldOf(zone) })
    })
    zone.addEventListener('blur', function () { send({ type: 'blur', field: fieldOf(zone) }) })
    zone.addEventListener('mousedown', function (event) {
      lastZone = zone
      if (document.activeElement === zone) return
      event.preventDefault()
      zone.focus()
      var x = event.clientX
      var y = event.clientY
      setTimeout(function () {
        if (document.activeElement !== zone) zone.focus()
        var range = null
        if (document.caretRangeFromPoint) {
          range = document.caretRangeFromPoint(x, y)
        } else if (document.caretPositionFromPoint) {
          var position = document.caretPositionFromPoint(x, y)
          if (position) {
            range = document.createRange()
            range.setStart(position.offsetNode, position.offset)
            range.collapse(true)
          }
        }
        if (range && zone.contains(range.startContainer)) {
          var selection = window.getSelection()
          selection.removeAllRanges()
          selection.addRange(range)
        }
      }, 0)
    })
  })

  document.addEventListener('click', function (event) {
    var target = event.target
    if (target && target.closest && target.closest('a')) event.preventDefault()
  })

  window.addEventListener('message', function (event) {
    var data = event.data || {}
    if (data.source !== 'wc-studio') return
    if (data.command === 'insert') { insertValue(data.value); return }
    if (data.command === 'sync') {
      zones().forEach(function (zone) { syncZone(zone, fieldOf(zone) === 'title' ? data.title : data.body) })
    }
  })

  send({ type: 'ready' })
})()</script>`

export function buildPreviewDoc(html: string, variables: { key: string; label: string }[]) {
  const keys = variables.map(item => item.key)
  const labels = Object.fromEntries(variables.map(item => [item.key, item.label]))
  const injection = `${PREVIEW_STYLE}<script>window.__WC_VARS__=${JSON.stringify(keys)};window.__WC_VAR_LABELS__=${JSON.stringify(labels)};</script>${PREVIEW_SCRIPT}`
  if (html.includes('</body>')) return html.replace('</body>', `${injection}</body>`)
  return `${html}${injection}`
}
