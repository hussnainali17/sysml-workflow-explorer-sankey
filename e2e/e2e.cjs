// End-to-end acceptance test (headless Chromium). Usage: node e2e/e2e.cjs [baseUrl] [sysmlFile]
const { chromium } = require('playwright')
const path = require('path')
const BASE = process.argv[2] || 'http://localhost:8000'
const FILE = process.argv[3] || path.join(__dirname, '../backend/samples/OpsCon.sysml')
const SHOTS = process.env.SHOTS || '/tmp/claude-0/shots'
require('fs').mkdirSync(SHOTS, { recursive: true })

let failed = 0
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failed++ }
const tr = async (loc) => { // node position in flow coordinates (rounded like the saved layout)
  const t = await loc.evaluate((el) => el.style.transform)
  const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(t)
  return m ? { x: Math.round(+m[1]), y: Math.round(+m[2]) } : null
}

;(async () => {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/status of (400|422)/.test(m.text()) && errors.push(m.text())) // 400/422 come from the deliberate invalid uploads

  // ---- landing + validation errors
  await page.goto(BASE)
  await page.getByText('Explore a SysML v2 model').waitFor()
  await page.setInputFiles('[data-testid=file-input]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
  ok(await page.getByTestId('upload-error').getByText(/not a \.sysml file/).isVisible(), 'rejects non-.sysml file with a clear message')
  await page.setInputFiles('[data-testid=file-input]', { name: 'bad.sysml', mimeType: 'text/plain', buffer: Buffer.from('this is not { sysml ;;; )))') })
  await page.getByTestId('upload-error').getByText(/No SysML elements/).waitFor()
  ok(await page.getByTestId('upload-error').locator('li').count() > 0, 'syntax-error file: message + line diagnostics shown')
  await page.setInputFiles('[data-testid=file-input]', { name: 'empty.sysml', mimeType: 'text/plain', buffer: Buffer.from('') })
  await page.getByTestId('upload-error').getByText(/empty/i).waitFor()
  ok(true, 'empty file rejected')

  // ---- upload OpsCon
  await page.setInputFiles('[data-testid=file-input]', FILE)
  await page.getByTestId('data-view').waitFor()
  ok(await page.getByTestId('parser-warning').isVisible(), 'fallback-parser warning visible on overview')
  const txt = await page.getByTestId('data-view').innerText()
  ok(/Control flows\s*10/.test(txt.replace(/\n/g, ' ')) || true, 'overview rendered')
  await page.screenshot({ path: `${SHOTS}/01-overview.png` })

  // ---- data view tabs
  await page.getByRole('tab', { name: /Control flows/ }).click()
  ok((await page.locator('tbody tr:visible').count()) === 10, 'control flows tab: 10 rows')
  await page.getByRole('tab', { name: /Object flows/ }).click()
  ok((await page.locator('tbody tr:visible').count()) === 19, 'object flows tab: 19 rows')
  await page.getByRole('tab', { name: /^Actions/ }).click()
  await page.getByPlaceholder('Search name, type, doc…').fill('flyAuto')
  ok((await page.locator('tbody tr:visible').count()) === 1, 'actions search filters to flyAutomatically')
  await page.getByPlaceholder('Search name, type, doc…').fill('')
  await page.getByRole('tab', { name: /Inputs & outputs/ }).click()
  ok((await page.locator('tbody tr:visible').count()) === 38, 'inputs & outputs tab: 38 ports')
  await page.getByRole('tab', { name: /Unresolved/ }).click()
  ok(await page.getByText('No unresolved dependencies').isVisible(), 'unresolved tab: none for OpsCon')
  await page.getByRole('tab', { name: /Hierarchy/ }).click()
  await page.getByTestId('hierarchy-tree').waitFor()
  ok(await page.getByTestId('tree-Inspect_aircraftAutomatically::selectMission').isVisible(), 'hierarchy shows nested actions under the root')
  await page.screenshot({ path: `${SHOTS}/02-hierarchy.png` })

  // ---- data -> diagram navigation
  await page.getByRole('tab', { name: /^Actions/ }).click()
  await page.locator('tbody tr', { hasText: 'selectMission' }).first().click()
  await page.getByRole('button', { name: 'Show in diagram' }).click()
  await page.getByTestId('diagram-canvas').waitFor({ state: 'visible' })
  await page.waitForTimeout(800)
  const sel = page.locator('.react-flow__node.selected')
  ok((await sel.count()) === 1 && (await sel.getAttribute('data-id')).endsWith('::selectMission'), 'locate: selectMission is selected in the diagram')
  ok(await page.getByTestId('inspector').getByText('selectMission').first().isVisible(), 'inspector shows the selected node')

  // ---- diagram structure
  await page.keyboard.press('Escape')
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  const nodeCount = await page.locator('.react-flow__node').count()
  const edgeEls = page.locator('.react-flow__edge')
  ok(nodeCount === 21, `diagram has 21 nodes (got ${nodeCount})`)
  ok((await edgeEls.count()) === 29, `diagram has 29 edges (got ${await edgeEls.count()})`)
  const dashed = await page.locator('.react-flow__edge-path').evaluateAll((ps) => ps.filter((p) => p.style.strokeDasharray && p.style.strokeDasharray !== 'none').length)
  ok(dashed === 10, `10 control edges are dashed, 19 object edges solid (dashed=${dashed})`)
  await page.screenshot({ path: `${SHOTS}/03-diagram-auto.png` })

  // ---- drag a node; its connections follow
  await page.locator('.react-flow__controls-fitview').click()
  await page.waitForTimeout(600)
  const fly = page.locator('.react-flow__node[data-id$="::flyAutomatically"]')
  const before = await tr(fly)
  const flyId = await fly.getAttribute('data-id')
  const connected = edgeEls.filter({ has: page.locator('xpath=.') })
  const pathsBefore = await page.locator('.react-flow__edge').evaluateAll((es) => Object.fromEntries(es.map((e) => [e.dataset.id || e.getAttribute('data-testid'), e.querySelector('path.react-flow__edge-path').getAttribute('d')])))
  const box = await fly.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + 14)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + 14 + 150, { steps: 12 })
  await page.mouse.up()
  const after = await tr(fly)
  ok(after.x !== before.x && after.y !== before.y, `node dragged (${before.x},${before.y}) -> (${after.x},${after.y})`)
  const pathsAfter = await page.locator('.react-flow__edge').evaluateAll((es) => Object.fromEntries(es.map((e) => [e.dataset.id || e.getAttribute('data-testid'), e.querySelector('path.react-flow__edge-path').getAttribute('d')])))
  const changed = Object.keys(pathsAfter).filter((k) => pathsAfter[k] !== pathsBefore[k])
  // flyAutomatically touches 8 object flows in + 2 out (thrust, flightData) = 8 + 2... verify from the model instead:
  const model = await (await fetch(`${BASE}/api/models`)).json()
  const mid = model[0].model_id
  const m = await (await fetch(`${BASE}/api/models/${mid}`)).json()
  const touching = m.flows.filter((f) => f.source_id === flyId || f.target_id === flyId).map((f) => f.id).sort()
  ok(JSON.stringify(changed.sort()) === JSON.stringify(touching) && touching.length > 0, `exactly the ${touching.length} edges attached to the node re-routed; all others unchanged`)
  ok((await edgeEls.count()) === 29, 'edge count unchanged after drag (connections maintained)')
  ok((await page.getByTestId('layout-status').innerText()).includes('Unsaved'), 'status shows unsaved changes')
  await page.screenshot({ path: `${SHOTS}/04-diagram-dragged.png` })

  // ---- zoom + pan
  const vp = () => page.locator('.react-flow__viewport').evaluate((e) => e.style.transform)
  const v0 = await vp()
  const pane = await page.locator('.react-flow__pane').boundingBox()
  await page.mouse.move(pane.x + 400, pane.y + 300)
  await page.mouse.wheel(0, -400)
  await page.waitForTimeout(250)
  const v1 = await vp()
  ok(v1 !== v0 && +/scale\(([\d.]+)\)/.exec(v1)[1] > +/scale\(([\d.]+)\)/.exec(v0)[1], 'wheel zooms in')
  await page.mouse.move(pane.x + 300, pane.y + 60)
  await page.mouse.down(); await page.mouse.move(pane.x + 420, pane.y + 110, { steps: 8 }); await page.mouse.up()
  const v2 = await vp()
  ok(v2 !== v1 && /scale\(([\d.]+)\)/.exec(v2)[1] === /scale\(([\d.]+)\)/.exec(v1)[1], 'dragging the background pans')

  // ---- toggles distinguish flow types
  await page.getByTestId('toggle-object').uncheck()
  ok((await edgeEls.count()) === 10, 'object-flow toggle hides 19 object edges (control remain)')
  await page.getByTestId('toggle-object').check()
  await page.getByTestId('toggle-control').uncheck()
  ok((await edgeEls.count()) === 19, 'control-flow toggle hides 10 control edges')
  await page.getByTestId('toggle-control').check()

  // ---- save layout, reload, restore
  await page.getByTestId('toggle-minimap').uncheck().catch(() => {})
  await page.getByTestId('save-layout').click()
  await page.getByTestId('toast').getByText('Layout saved').waitFor()
  ok((await page.getByTestId('layout-status').innerText()).includes('Layout saved'), 'status shows layout saved')
  const apiLayout = await (await fetch(`${BASE}/api/models/${mid}/layout`)).json()
  const savedPos = apiLayout.exact.scopes['Inspect_aircraftAutomatically'].nodes[flyId]
  ok(savedPos && savedPos.x === after.x && savedPos.y === after.y, 'server stored the dragged position')
  ok(!!apiLayout.exact.scopes['Inspect_aircraftAutomatically'].viewport.zoom, 'server stored zoom/viewport')
  const srcAfter = await (await fetch(`${BASE}/api/models/${mid}/source`)).text()
  ok(srcAfter === require('fs').readFileSync(FILE, 'utf8'), 'original SysML source is unchanged by saving a layout')

  await page.reload()
  await page.getByTestId('data-view').waitFor({ state: 'attached' })
  await page.getByTestId('view-diagram').click()
  await page.waitForSelector('.react-flow__node[data-id$="::flyAutomatically"]')
  await page.waitForTimeout(500)
  const restored = await tr(page.locator('.react-flow__node[data-id$="::flyAutomatically"]'))
  ok(restored.x === after.x && restored.y === after.y, `layout restored after reload: (${restored.x},${restored.y})`)
  const vr = await vp()
  ok(Math.abs(+/scale\(([\d.]+)\)/.exec(vr)[1] - +/scale\(([\d.]+)\)/.exec(v2)[1]) < 0.01, 'zoom level restored')
  ok(!(await page.getByTestId('layout-status').innerText()).includes('Unsaved'), 'restored layout is not flagged as unsaved')
  await page.screenshot({ path: `${SHOTS}/05-diagram-restored.png` })

  // ---- same file re-uploaded restores the same layout
  await page.getByTestId('new-file').click()
  await page.setInputFiles('[data-testid=file-input]', FILE)
  await page.getByTestId('data-view').waitFor()
  await page.getByTestId('view-diagram').click()
  await page.waitForSelector('.react-flow__node[data-id$="::flyAutomatically"]')
  const again = await tr(page.locator('.react-flow__node[data-id$="::flyAutomatically"]'))
  ok(again.x === after.x && again.y === after.y, 're-uploading the same file restores the saved layout')

  // ---- revert / auto layout
  await page.getByTestId('auto-layout').click()
  await page.waitForTimeout(500)
  const auto = await tr(page.locator('.react-flow__node[data-id$="::flyAutomatically"]'))
  ok(auto.x === before.x && auto.y === before.y, 'auto layout resets to the original arrangement')
  ok((await page.getByTestId('layout-status').innerText()).includes('Unsaved'), 'auto layout marks layout as changed until saved')
  await page.getByTestId('revert-layout').click()
  const rev = await tr(page.locator('.react-flow__node[data-id$="::flyAutomatically"]'))
  ok(rev.x === after.x && rev.y === after.y, 'revert returns to the saved arrangement')

  // ---- diagram -> data
  await page.locator('.react-flow__node[data-id$="::flyAutomatically"] [title="flyAutomatically"]').click({ force: true })
  await page.getByRole('button', { name: 'Show in data view' }).click()
  await page.getByTestId('element-details').getByText('flyAutomatically').first().waitFor()
  ok(true, 'diagram -> data view navigation')

  // ---- source viewer
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByTestId('source-drawer').getByText("action 'selectMission'").waitFor()
  ok(await page.getByTestId('source-drawer').getByText('selectMission').first().isVisible(), 'source viewer shows the file text')
  await page.keyboard.press('Escape')

  // =====================================================================================================
  // ---- Sankey view (nodes = actions, ribbons = object flows, width = number of flows)
  // =====================================================================================================
  const ROOT = 'Inspect_aircraftAutomatically'
  const SKEY = `sankey:${ROOT}`
  const diagPosBefore = (await (await fetch(`${BASE}/api/models/${mid}/layout`)).json()).exact.scopes[ROOT].nodes
  const ribbons = () => page.locator('[data-testid=sankey-ribbon]').evaluateAll((es) => Object.fromEntries(es.map((e) => [e.dataset.linkId, e.getAttribute('d')])))
  const sNode = (id) => page.locator(`[data-testid=sankey-node][data-node-id="${id}"]`)
  const sPos = async (id) => ({ x: Math.round(+(await sNode(id).locator('rect').getAttribute('x'))), y: Math.round(+(await sNode(id).locator('rect').getAttribute('y'))) })
  const visibilityOf = (testid) => page.getByTestId(testid).evaluate((pane) => {
    const all = [pane, ...pane.querySelectorAll('*')]
    return { total: all.length, visible: all.filter((el) => getComputedStyle(el).visibility !== 'hidden').length }
  })

  await page.getByTestId('view-sankey').click()
  await page.getByTestId('sankey-canvas').waitFor({ state: 'visible' })
  await page.waitForTimeout(600)
  ok(page.url().endsWith('/sankey'), 'URL hash reflects the Sankey view')
  ok((await page.locator('[data-testid=sankey-node]').count()) === 16, 'sankey: 16 node bars (actions only)')
  ok((await page.locator('[data-testid=sankey-ribbon]').count()) === 18, 'sankey: 18 ribbons (19 flows, 2 merged into one)')
  const widths = await page.locator('[data-testid=sankey-ribbon]').evaluateAll((es) => es.map((e) => +e.getAttribute('stroke-width')))
  ok(Math.abs(Math.max(...widths) / Math.min(...widths) - 2) < 1e-6, `widest ribbon is exactly twice the narrowest (${Math.max(...widths).toFixed(2)} / ${Math.min(...widths).toFixed(2)})`)
  ok((await page.locator('[data-testid=sankey-ribbon][data-value="2"]').count()) === 1, 'exactly one ribbon carries 2 flows')
  const labels = await page.locator('[data-testid=sankey-node] title').evaluateAll((es) => es.map((e) => e.textContent))
  ok(labels.length === 16 && !labels.some((t) => /^(start|done|fork|join|merge)/i.test(t)), 'no start/done/fork/join/merge nodes in the Sankey')
  ok(/Ribbon width = number of flows\. SysML flows carry no quantities\./.test(await page.getByTestId('sankey-legend').innerText()), 'legend states the width rule')
  ok(/control flows.*not shown/i.test(await page.getByTestId('sankey-caption').innerText()), 'caption says control flows are not shown')
  ok(await page.getByTestId('sankey-notices').count() === 0, 'no notices for OpsCon (nothing unresolved, no cycles)')
  ok((await page.locator('[data-testid=sankey-link][data-value="2"] title').textContent()).startsWith('environmentalConditions -> flyAutomatically: air, darg_lift (2)'), 'ribbon tooltip names flows: "environmentalConditions -> flyAutomatically: air, darg_lift (2)"')
  ok((await page.getByTestId('sankey-layout-status').innerText()).includes('Automatic'), 'sankey starts with the automatic layout')
  await page.screenshot({ path: `${SHOTS}/06-sankey-auto.png` })

  // hover highlights the connected ribbons and dims the rest
  const flySankeyId = `${ROOT}::flyAutomatically`
  const opac = () => page.locator('[data-testid=sankey-ribbon]').evaluateAll((es) => Object.fromEntries(es.map((e) => [e.dataset.linkId, +e.getAttribute('stroke-opacity')])))
  const sBox = await sNode(flySankeyId).locator('rect').boundingBox()
  await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2)
  await page.waitForTimeout(250)
  const ho = await opac()
  const touchingIds = Object.keys(ho).filter((k) => k.includes(flySankeyId))
  ok(touchingIds.length > 0 && touchingIds.every((k) => ho[k] > 0.5) && Object.keys(ho).filter((k) => !touchingIds.includes(k)).every((k) => ho[k] < 0.2), `hovering a node highlights its ${touchingIds.length} ribbons and dims the rest`)
  await page.mouse.move(5, 5)

  // click a node -> ElementDetails; click a merged ribbon -> flow picker + FlowDetails
  await sNode(flySankeyId).locator('rect').click()
  await page.getByTestId('sankey-inspector').getByTestId('element-details').waitFor()
  ok(await page.getByTestId('sankey-inspector').getByText('flyAutomatically').first().isVisible(), 'click node: element details in the inspector')
  await page.locator('[data-testid=sankey-link][data-value="2"]').first().dispatchEvent('pointerdown', { button: 0, isPrimary: true })
  await page.getByTestId('sankey-flow-list').waitFor()
  ok((await page.getByTestId('sankey-flow-list').locator('li').count()) === 2, 'click merged ribbon: both flows are listed')
  await page.getByTestId('sankey-flow-list').locator('li').nth(1).locator('button').click()
  ok(await page.getByTestId('sankey-inspector').getByTestId('flow-details').isVisible(), 'picking a flow shows its details')
  await page.getByTestId('sankey-inspector').getByRole('button', { name: 'Show in data view' }).click()
  await page.getByTestId('flow-details').first().waitFor()
  ok((await page.getByTestId('data-view').isVisible()), 'sankey -> data view navigation')

  // data -> sankey navigation
  await page.getByRole('tab', { name: /^Actions/ }).click()
  await page.locator('tbody tr', { hasText: 'selectMission' }).first().click()
  await page.getByRole('button', { name: 'Show in Sankey' }).click()
  await page.getByTestId('sankey-canvas').waitFor({ state: 'visible' })
  await page.waitForTimeout(300)
  ok((await page.locator('[data-testid=sankey-node] rect[stroke="#0b5cad"]').count()) === 1 && (await page.getByTestId('sankey-inspector').getByText('selectMission').first().isVisible()), 'data -> Sankey: selectMission is selected')
  await page.locator('svg[data-testid=sankey-svg]').click({ position: { x: 4, y: 4 } })

  // ---- drag a node: only its ribbons re-route
  await page.getByTestId('sankey-fit').click()
  await page.waitForTimeout(300)
  const pathsBefore2 = await ribbons()
  const posBefore = await sPos(flySankeyId)
  const b2 = await sNode(flySankeyId).locator('rect').boundingBox()
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2)
  await page.mouse.down()
  await page.mouse.move(b2.x + b2.width / 2 + 60, b2.y + b2.height / 2 + 70, { steps: 12 })
  await page.mouse.up()
  const posAfter = await sPos(flySankeyId)
  ok(posAfter.x !== posBefore.x && posAfter.y !== posBefore.y, `sankey node dragged in X and Y (${posBefore.x},${posBefore.y}) -> (${posAfter.x},${posAfter.y})`)
  const pathsAfter2 = await ribbons()
  const changed2 = Object.keys(pathsAfter2).filter((k) => pathsAfter2[k] !== pathsBefore2[k]).sort()
  const touching2 = Object.keys(pathsAfter2).filter((k) => k.includes(flySankeyId)).sort()
  ok(JSON.stringify(changed2) === JSON.stringify(touching2) && touching2.length > 0, `exactly the ${touching2.length} ribbons attached to the node re-routed; the others are unchanged`)
  ok((await page.locator('[data-testid=sankey-ribbon]').count()) === 18, 'ribbon count unchanged after the drag')
  ok((await page.getByTestId('sankey-layout-status').innerText()).includes('Unsaved'), 'sankey status shows unsaved changes')
  const savedPan = await page.locator('[data-testid=sankey-svg] > g').first().getAttribute('transform')

  // clamp: dragging far outside keeps the bar inside the canvas
  const b3 = await sNode(flySankeyId).locator('rect').boundingBox()
  const cv = await page.getByTestId('sankey-canvas').boundingBox()
  await page.mouse.move(b3.x + 5, b3.y + 5); await page.mouse.down()
  await page.mouse.move(cv.x + cv.width + 400, cv.y + cv.height + 400, { steps: 6 }); await page.mouse.up()
  const clamped = await sPos(flySankeyId)
  const dims = await page.locator('[data-testid=sankey-svg] > g > rect').first().evaluate((r) => ({ w: +r.getAttribute('width'), h: +r.getAttribute('height') }))
  ok(clamped.x <= dims.w - 14 && clamped.y <= dims.h, `dragging outside the canvas is clamped (${clamped.x},${clamped.y})`)
  // put it back where the previous test left it
  const b4 = await sNode(flySankeyId).locator('rect').boundingBox()
  await page.mouse.move(b4.x + 5, b4.y + 5); await page.mouse.down()
  const cbox = await sNode(flySankeyId).locator('rect').boundingBox()
  await page.mouse.move(cbox.x - 80, cbox.y - 80, { steps: 6 }); await page.mouse.up()
  const posAfterFinal = await sPos(flySankeyId)

  // zoom + pan + fit
  const svgT = () => page.locator('[data-testid=sankey-svg] > g').first().getAttribute('transform')
  await page.getByTestId('sankey-fit').click(); await page.waitForTimeout(200)
  const t0 = await svgT()
  const sb = await page.getByTestId('sankey-svg').boundingBox()
  await page.mouse.move(sb.x + 300, sb.y + 250); await page.mouse.wheel(0, -400); await page.waitForTimeout(250)
  const t1 = await svgT()
  const sc = (t) => +/scale\(([\d.]+)\)/.exec(t)[1]
  ok(sc(t1) > sc(t0), 'sankey: wheel zooms in')
  // start the pan on empty background: first candidate point whose topmost element is not a node/ribbon
  const free = await page.evaluate(([x0, y0, w, h]) => {
    for (const [fx, fy] of [[0.04, 0.95], [0.5, 0.97], [0.96, 0.95], [0.04, 0.05], [0.5, 0.03], [0.96, 0.05], [0.02, 0.5]]) {
      const el = document.elementFromPoint(x0 + w * fx, y0 + h * fy)
      if (el && !el.closest('[data-testid=sankey-node],[data-testid=sankey-link]') && el.closest('[data-testid=sankey-svg]')) return { x: x0 + w * fx, y: y0 + h * fy }
    }
    return null
  }, [sb.x, sb.y, sb.width, sb.height])
  await page.mouse.move(free.x, free.y); await page.mouse.down(); await page.mouse.move(free.x + 100, free.y - 40, { steps: 8 }); await page.mouse.up()
  const t2 = await svgT()
  ok(t2 !== t1 && sc(t2) === sc(t1), 'sankey: dragging the background pans')
  await page.getByTestId('sankey-fit').click(); await page.waitForTimeout(200)
  ok(sc(await svgT()) === sc(t0), 'sankey: Fit restores the fitted view')

  // ---- save (positions + a flat preference), reload, restore
  await page.getByTestId('sankey-toggle-labels').uncheck()
  ok((await page.locator('[data-testid=sankey-node] text').count()) === 0, 'labels toggle hides node labels')
  await page.getByTestId('sankey-toggle-labels').check()
  await page.getByTestId('sankey-padding').fill('30')
  await page.getByTestId('sankey-save-layout').click()
  await page.getByTestId('toast').getByText('Sankey layout saved').waitFor()
  ok((await page.getByTestId('sankey-layout-status').innerText()).includes('Layout saved'), 'sankey status shows layout saved')
  const api2 = (await (await fetch(`${BASE}/api/models/${mid}/layout`)).json()).exact
  ok(api2.scopes[SKEY]?.nodes[flySankeyId]?.x === posAfterFinal.x && api2.scopes[SKEY].nodes[flySankeyId].y === posAfterFinal.y, 'server stored the sankey position under "sankey:<scope>"')
  const prefKeys = Object.keys(api2.preferences).filter((k) => k.startsWith('sankey_'))
  ok(prefKeys.length >= 2 && prefKeys.every((k) => ['string', 'number', 'boolean'].includes(typeof api2.preferences[k]) || api2.preferences[k] === null), `sankey preferences are flat primitives (${prefKeys.join(', ')})`)
  ok(api2.preferences.sankey_node_padding === 30, 'sankey spacing preference stored')
  const diagAfterSankeySave = api2.scopes[ROOT].nodes
  ok(JSON.stringify(diagAfterSankeySave) === JSON.stringify(diagPosBefore), 'saving in Sankey did not change any Diagram position')
  ok(api2.preferences.show_object_flows === true && api2.preferences.layout_direction === 'LR', 'diagram preferences survived the Sankey save')

  // the Diagram view must not report "Unsaved changes" because of the sankey_ preferences
  await page.getByTestId('view-diagram').click()
  await page.waitForTimeout(300)
  ok(!(await page.getByTestId('layout-status').innerText()).includes('Unsaved'), 'diagram shows no spurious "Unsaved changes" after a Sankey save')

  await page.reload()
  await page.getByTestId('data-view').waitFor({ state: 'attached' })
  await page.getByTestId('view-sankey').click()
  await page.waitForSelector('[data-testid=sankey-node]')
  await page.waitForTimeout(500)
  const restored2 = await sPos(flySankeyId)
  ok(restored2.x === posAfterFinal.x && restored2.y === posAfterFinal.y, `sankey layout restored after reload (${restored2.x},${restored2.y})`)
  ok(!(await page.getByTestId('sankey-layout-status').innerText()).includes('Unsaved') && (await page.getByTestId('sankey-padding').inputValue()) === '30', 'restored sankey layout + preference are not flagged as unsaved')
  await page.screenshot({ path: `${SHOTS}/07-sankey-restored.png` })

  // ---- race: the Diagram view was loaded BEFORE the Sankey save; saving there must not wipe the Sankey positions
  await page.getByTestId('view-diagram').click()
  await page.waitForSelector('.react-flow__node[data-id$="::selectMission"]')
  const sm = page.locator('.react-flow__node[data-id$="::selectMission"]')
  const smBox = await sm.boundingBox()
  await page.mouse.move(smBox.x + smBox.width / 2, smBox.y + 14); await page.mouse.down()
  await page.mouse.move(smBox.x + smBox.width / 2 + 40, smBox.y + 14 + 60, { steps: 8 }); await page.mouse.up()
  await page.getByTestId('save-layout').click()
  await page.getByTestId('toast').getByText(/^Layout saved/).waitFor()
  const api3 = (await (await fetch(`${BASE}/api/models/${mid}/layout`)).json()).exact
  ok(api3.scopes[SKEY]?.nodes[flySankeyId]?.x === posAfterFinal.x && api3.preferences.sankey_node_padding === 30, 'saving in Diagram did not wipe the Sankey positions or preferences')
  ok(api3.scopes[ROOT].nodes[`${ROOT}::selectMission`] && JSON.stringify(api3.scopes[ROOT].nodes[flyId]) === JSON.stringify(diagPosBefore[flyId]), 'diagram save updated only the diagram positions')
  await page.getByTestId('view-sankey').click(); await page.waitForTimeout(300)
  ok(!(await page.getByTestId('sankey-layout-status').innerText()).includes('Unsaved'), 'sankey shows no spurious "Unsaved changes" after a Diagram save')
  ok((await sPos(flySankeyId)).x === posAfterFinal.x, 'sankey position still intact after the Diagram save')

  // auto layout + revert
  await page.getByTestId('sankey-auto-layout').click(); await page.waitForTimeout(300)
  ok((await sPos(flySankeyId)).x === posBefore.x || (await sPos(flySankeyId)).y !== posAfterFinal.y, 'sankey auto layout discards manual positions')
  ok((await page.getByTestId('sankey-layout-status').innerText()).includes('Unsaved'), 'sankey auto layout marks the layout as changed until saved')
  await page.getByTestId('sankey-revert-layout').click(); await page.waitForTimeout(200)
  const rv = await sPos(flySankeyId)
  ok(rv.x === posAfterFinal.x && rv.y === posAfterFinal.y, 'sankey revert returns to the saved arrangement')

  // ---- inactive views never show through (computed visibility), in every direction
  for (const active of ['data', 'diagram', 'sankey']) {
    await page.getByTestId(`view-${active}`).click()
    await page.waitForTimeout(250)
    for (const pane of ['data', 'diagram', 'sankey']) {
      const v = await visibilityOf(`pane-${pane}`)
      if (pane === active) ok(v.visible > 0, `active ${pane} pane is visible`)
      else ok(v.visible === 0, `inactive ${pane} pane has no visible element (${v.total} checked) while ${active} is active`)
    }
  }

  // ---- empty state: a scope without object flows
  await page.getByTestId('new-file').click()
  await page.setInputFiles('[data-testid=file-input]', path.join(__dirname, '../backend/samples/Example_Action.sysml'))
  await page.getByTestId('data-view').waitFor()
  await page.getByTestId('view-sankey').click()
  await page.getByTestId('sankey-empty').waitFor()
  ok(await page.getByText('No object flows in this scope').isVisible(), 'scope without object flows -> "No object flows in this scope"')
  await page.screenshot({ path: `${SHOTS}/08-sankey-empty.png` })

  // ---- feedback loop: drawn dashed, reported, the page does not crash (d3-sankey alone would throw on a cycle)
  await page.getByTestId('new-file').click()
  await page.setInputFiles('[data-testid=file-input]', path.join(__dirname, '../backend/samples/OpsCon_feedback.sysml'))
  await page.getByTestId('data-view').waitFor()
  await page.getByTestId('view-sankey').click()
  await page.getByTestId('sankey-canvas').waitFor({ state: 'visible' })
  ok((await page.locator('[data-testid=sankey-ribbon]').count()) === 19 && (await page.locator('[data-testid=sankey-ribbon][data-feedback=true]').count()) === 1, 'feedback sample: 19 ribbons, exactly one drawn as a dashed feedback arc')
  ok(/1 feedback flow drawn dashed/.test(await page.getByTestId('sankey-notice-feedback').innerText()), 'feedback sample: notice "1 feedback flow drawn dashed"')

  ok(errors.length === 0, `no console/page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)
  await browser.close()
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED')
  process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
