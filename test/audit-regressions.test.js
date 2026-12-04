import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeIntake } from '../lib/intake.js'
import { parsePillars } from '../lib/derive.js'
import { chartToText } from '../lib/gateway.js'
import { registerAuditTool, registerCastTool } from '../lib/tool.js'
import { DEFAULTS, setSettings } from '../lib/settings.js'

const tool = register => {
  let registered
  register({ tools: { register(value) { registered = value } } })
  return registered
}

test('strict intake rejects missing elements and lenient applies its threshold', () => {
  const fixture = { systems: ['紫微斗数'], chartData: '命宫 午，财帛宫，官禄宫，夫妻宫，兄弟宫。' }
  try {
    for (const [strictness, coverageThreshold, status] of [
      ['strict', 0, 'need_data'], ['lenient', 100, 'need_data'],
      ['lenient', 30, 'ready'], ['balanced', 100, 'ready'],
    ]) {
      setSettings({ ...DEFAULTS, strictness, coverageThreshold })
      assert.equal(analyzeIntake(fixture).status, status)
    }
  } finally { setSettings(DEFAULTS) }
})

test('chart labels survive nested conversion and four pillars may repeat', () => {
  assert.equal(chartToText({ pillars: { 日柱: '甲子' } }), 'pillars.日柱：甲子')
  const result = parsePillars('甲子 乙丑 甲子 丁卯')
  assert.deepEqual(result.day, result.year)
  assert.equal(parsePillars('年柱：月柱：日柱：时柱：').source, 'none')
  assert.equal(parsePillars('年柱：甲子；月柱：乙丑').hour, undefined)
})

test('canonical astrology label enables both derive and entity audit, and audit can be off', async () => {
  const intake = analyzeIntake({ systems: ['星座星盘'], chartData: '月亮 8° 天蝎；金星 5° 双子；火星 14° 白羊；第一宫' })
  assert.equal(intake.facts.astro.points.length, 3)
  const audit = tool(registerAuditTool)
  try {
    setSettings({ ...DEFAULTS, auditMode: 'strict' })
    const args = { systems: ['星座星盘'], chartData: '月亮 8° 天蝎', answer: '木星显示了这里的倾向。' }
    const result = await audit.execute(args)
    assert.ok(result.findings.some(f => f.code === 'unsourced'))
    assert.equal(result.pass, false)
    setSettings({ ...DEFAULTS, auditMode: 'warn' })
    const warned = await audit.execute(args)
    assert.equal(warned.pass, true)
    assert.ok(warned.findings.some(f => f.code === 'unsourced'))
    setSettings({ ...DEFAULTS, auditMode: 'off' })
    const disabled = await audit.execute(args)
    assert.equal(disabled.skipped, true)
    assert.deepEqual(disabled.findings, [])
  } finally { setSettings(DEFAULTS) }
})

test('registered cast tool defaults an empty library and filters mock response', async () => {
  const original = globalThis.fetch
  let request
  try {
    globalThis.fetch = async (_url, init) => {
      request = init
      return { ok: true, json: async () => ({
        chart: { nested: { Birth_Date: 'test-date', location: '测试地点', label: '资料：测试问题' }, 宫: '命宫' },
        warnings: ['测试地点'],
      }) }
    }
    const cast = tool(registerCastTool)
    const result = await cast.execute({ system: '紫微斗数', location: '测试地点', question: '测试问题' })
    assert.equal(JSON.parse(request.body).library, 'iztro')
    assert.equal(request.redirect, 'error')
    assert.equal(result.library, 'iztro')
    assert.equal(result.chart.nested.label, '资料：[已省略]')
    assert.equal(result.chart.nested.Birth_Date, undefined)
    assert.equal(result.chart.nested.location, undefined)
    assert.deepEqual(result.warnings, ['[已省略]'])
    assert.match(result.material, /宫：命宫/)
  } finally { globalThis.fetch = original }
})
