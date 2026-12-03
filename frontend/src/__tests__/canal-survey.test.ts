import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import CanalRouteView from '@/views/CanalRouteView.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import { CANAL_SCENARIO, createCanalSeed } from '@/data/canal-seed'
import {
  buildRouteSegments,
  claimMeasurementInState,
  claimSurveyInState,
  parseDepth,
  recordReadingInState,
  traceSample,
  traceSurvey,
  type WaterSupplementSurvey,
} from '@/domain/canal'
import { listRows } from '@/data/local-store'
import {
  acceptCanalMeasurement,
  claimCanalSurvey,
  receiveLateReadingAndAccept,
  recordCanalReading,
  resetCanalDemo,
  runNorthCanalScenario,
  transferCanalSample,
} from '@/api/canal-service'

const {
  surveyId,
  surveyCode,
  upstreamSampleId,
  downstreamSampleId,
  downstreamMeasurementKey,
  upstreamMeasurementKey,
  rechecker,
} = CANAL_SCENARIO

beforeEach(() => {
  resetCanalDemo()
})

describe('canal route domain', () => {
  it('按同一灌溉批次把上下游样点排成一段，并保留待测 D 而不是 0', () => {
    const state = createCanalSeed()
    const segments = buildRouteSegments(state)
    const northCurrent = segments.find((segment) => segment.batch.id === CANAL_SCENARIO.batchId)

    expect(northCurrent).toBeTruthy()
    expect(northCurrent?.nodes.map((node) => node.sample.id)).toEqual([upstreamSampleId, downstreamSampleId])
    expect(northCurrent?.nodes[0].gate.order).toBeLessThan(northCurrent?.nodes[1].gate.order ?? 0)

    const downstream = state.samples.find((sample) => sample.id === downstreamSampleId)!
    expect(downstream.depthCm).toBeNull()
    expect(downstream.status).toBe('pending')
    expect(northCurrent?.pendingCount).toBe(1)
    expect(northCurrent?.complete).toBe(false)

    const routeMarkupDepth = downstream.depthCm === null ? '' : String(downstream.depthCm)
    expect(routeMarkupDepth).toBe('')
  })

  it('不同灌溉批次即使共用北渠渠口，也不会串成同一段', () => {
    const state = createCanalSeed()
    const segments = buildRouteSegments(state, 'north')
    expect(segments).toHaveLength(2)
    for (const segment of segments) {
      expect(segment.nodes.every((node) => node.sample.batchId === segment.batch.id)).toBe(true)
    }
    const currentIds = segments.find((s) => s.batch.id === CANAL_SCENARIO.batchId)!.nodes.map((n) => n.sample.id)
    const oldIds = segments.find((s) => s.batch.id === 'B-N-20261126')!.nodes.map((n) => n.sample.id)
    expect(currentIds).toContain(downstreamSampleId)
    expect(oldIds).toContain('S-N-20261126-D')
    expect(currentIds).not.toContain('S-N-20261126-D')
  })

  it('区分未知 null 与实测零深度', () => {
    expect(parseDepth('')).toBeNull()
    expect(parseDepth(null)).toBeNull()
    expect(parseDepth('0')).toBe(0)
    expect(parseDepth(0)).toBe(0)
    expect(() => parseDepth('abc')).toThrow(/不小于 0/)
    expect(() => parseDepth('-1')).toThrow(/不小于 0/)
  })
})

describe('北渠 U=12 → 领取勘查 → D=3 晚到 → 唯一接手追溯', () => {
  it('完整服务时序保证 D 在复测员领取后到达，且只能由一个勘查接下', () => {
    let state = resetCanalDemo()
    const mainSurvey = state.surveys.find((survey) => survey.id === surveyId)!
    expect(mainSurvey.claimedBy).toBeNull()
    expect(state.samples.find((s) => s.id === downstreamSampleId)?.depthCm).toBeNull()
    expect(state.claims[downstreamMeasurementKey]).toBeUndefined()

    // U=12 在题面初始数据中已经由主勘查转办接手。
    const uClaim = state.claims[upstreamMeasurementKey]
    expect(uClaim?.surveyCode).toBe(surveyCode)
    expect(uClaim?.acceptedBy).toBe(CANAL_SCENARIO.transferActor)

    // 复测员从生长监测关联入口领取并打开勘查。
    const claimed = claimCanalSurvey({
      surveyId,
      actor: rechecker,
      at: CANAL_SCENARIO.surveyClaimedAt,
    })
    expect(claimed.ok).toBe(true)
    expect(claimed.data?.claimedBy).toBe(rechecker)

    // D 尚未到达时，不能把未知深度交给勘查。
    const earlyAccept = acceptCanalMeasurement({
      surveyId,
      sampleId: downstreamSampleId,
      actor: rechecker,
    })
    expect(earlyAccept.ok).toBe(false)
    expect(earlyAccept.message).toContain('待测')

    // D=3 在打开窗口之后才由手机回传。
    const recorded = recordCanalReading({
      sampleId: downstreamSampleId,
      depthCm: 3,
      recorder: CANAL_SCENARIO.canalRecorder,
      at: CANAL_SCENARIO.downstreamReceivedAt,
    })
    expect(recorded.ok).toBe(true)
    expect(recorded.data?.depthCm).toBe(3)
    expect(recorded.data?.status).toBe('measured')

    // 主勘查接下 D。
    const accepted = acceptCanalMeasurement({
      surveyId,
      sampleId: downstreamSampleId,
      actor: rechecker,
      stage: 'late-reading',
      at: CANAL_SCENARIO.downstreamClaimedAt,
    })
    expect(accepted.ok).toBe(true)
    expect(accepted.data?.acceptedBy).toBe(rechecker)

    state = claimed.state
    state = accepted.state
    expect(state.claims[downstreamMeasurementKey]?.surveyCode).toBe(surveyCode)

    // 跨批次的南渠勘查不能接手北渠 D。
    const southCompetitor = transferCanalSample({
      sampleId: 'S-S-20261203-U',
      actor: '赵晴',
      title: '南渠转办的跨批次勘查',
    })
    expect(southCompetitor.ok).toBe(true)
    const southCompetitorId = southCompetitor.data!.id
    const southClaim = claimCanalSurvey({ surveyId: southCompetitorId, actor: '赵晴' })
    expect(southClaim.ok).toBe(true)
    const crossBatch = acceptCanalMeasurement({
      surveyId: southCompetitorId,
      sampleId: downstreamSampleId,
      actor: '赵晴',
    })
    expect(crossBatch.ok).toBe(false)
    expect(crossBatch.message).toContain('同一灌溉批次')

    // 同一北渠批次的另一个勘查事项也不能重复接下 D。
    const duplicateState = createCanalSeed()
    claimSurveyInState(duplicateState, {
      surveyId,
      actor: rechecker,
      at: CANAL_SCENARIO.surveyClaimedAt,
    })
    recordReadingInState(duplicateState, {
      sampleId: downstreamSampleId,
      depthCm: 3,
      recorder: CANAL_SCENARIO.canalRecorder,
      at: CANAL_SCENARIO.downstreamReceivedAt,
    })
    claimMeasurementInState(duplicateState, {
      surveyId,
      sampleId: downstreamSampleId,
      actor: rechecker,
      at: CANAL_SCENARIO.downstreamClaimedAt,
    })
    const competitorSurvey: WaterSupplementSurvey = {
      ...duplicateState.surveys[0],
      id: 'SV-COMPETITOR-ND',
      code: 'BS-COMPETITOR-ND',
      status: '勘查中',
      claimedBy: '赵晴',
      claimedByRole: '长势复测人',
      events: [],
    }
    duplicateState.surveys.push(competitorSurvey)
    expect(() =>
      claimMeasurementInState(duplicateState, {
        surveyId: competitorSurvey.id,
        sampleId: downstreamSampleId,
        actor: '赵晴',
      }),
    ).toThrow(/只能由一个勘查事项接手/)

    // 从手上的主勘查可找到早到 U 和接下 D 的人。
    const trace = traceSurvey(state, surveyId)
    expect(trace.pendingSamples).toHaveLength(0)
    expect(trace.earlyMeasurements.map((sample) => sample.id)).toContain(upstreamSampleId)
    const dTrace = traceSample(state, downstreamMeasurementKey)
    expect(dTrace.sample.depthCm).toBe(3)
    expect(dTrace.claim?.acceptedBy).toBe(rechecker)
    expect(dTrace.claim?.surveyCode).toBe(surveyCode)
    expect(dTrace.survey?.code).toBe(surveyCode)

    const eventTimes = trace.events.map((event) => Date.parse(event.at))
    expect(eventTimes).toEqual([...eventTimes].sort((a, b) => a - b))
    expect(trace.events.some((event) => event.message.includes('U=12'))).toBe(true)
    expect(trace.events.some((event) => event.message.includes('D=3') && event.actor === rechecker)).toBe(true)
  })

  it('一键题面时序会重置并完成 U 到 D 的完整链路', () => {
    const result = runNorthCanalScenario()
    expect(result.ok).toBe(true)
    expect(result.data?.sample.depthCm).toBe(3)
    expect(result.data?.claim.acceptedBy).toBe(rechecker)

    const state = result.state
    expect(state.surveys.find((s) => s.id === surveyId)?.status).toBe('待复测')
    expect(state.claims[downstreamMeasurementKey]?.acceptedBy).toBe(rechecker)
    expect(state.claims[upstreamMeasurementKey]?.surveyId).toBe(surveyId)
  })

  it('转出样点时同步在生长监测模块建立关联记录', () => {
    const result = transferCanalSample({
      sampleId: 'S-S-20261203-D',
      actor: '林禾',
    })
    expect(result.ok).toBe(true)
    const survey = result.data!
    expect(survey.growthModule).toBe('growth')
    expect(survey.growthCode).toMatch(/^GROW-\d+$/)

    const growthRows = listRows('growth')
    const linked = growthRows.find((row) => row.canalSurveyCode === survey.code)
    expect(linked).toBeTruthy()
    expect(linked?.['登记编号']).toBe(survey.growthCode)
    expect(String(linked?.['备注说明'] ?? '')).toContain(survey.code)
  })

  it('已被主勘查接手的 U=12 不能再次转给其他勘查', () => {
    const result = transferCanalSample({ sampleId: upstreamSampleId, actor: '赵晴' })
    expect(result.ok).toBe(false)
    expect(result.message).toContain(surveyCode)
  })

  it('实测零深度可以保存为 0，不会被待测逻辑吞掉', () => {
    const result = recordCanalReading({
      sampleId: downstreamSampleId,
      depthCm: 0,
      recorder: CANAL_SCENARIO.canalRecorder,
    })
    expect(result.ok).toBe(true)
    expect(result.data?.depthCm).toBe(0)
    expect(result.state.samples.find((s) => s.id === downstreamSampleId)?.status).toBe('measured')
  })
})

describe('CanalRouteView 组件验收', () => {
  async function mountCanal() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/canal', name: 'canal', component: CanalRouteView },
      ],
    })
    await router.push('/canal')
    await router.isReady()
    const wrapper = mount(CanalRouteView, { global: { plugins: [router] } })
    await Promise.resolve()
    return wrapper
  }

  it('页面展示 U=12、D 待测，并可领取后录入 D=3 且追踪陈苗', async () => {
    const wrapper = await mountCanal()

    expect(wrapper.find('[data-testid="canal-route-page"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('U=12')
    expect(wrapper.find(`[data-testid="pending-depth-${downstreamSampleId}"]`).text()).toContain('待测')
    expect(wrapper.find(`[data-testid="route-node-${downstreamSampleId}"]`).attributes('data-depth')).toBe('')
    expect(wrapper.find('[data-testid="claim-survey-button"]').exists()).toBe(true)

    await wrapper.find('[data-testid="claim-survey-button"]').trigger('click')
    expect(wrapper.find('[data-testid="survey-claimed-info"]').text()).toContain(rechecker)

    await wrapper.find('[data-testid="receive-accept-d-button"]').trigger('click')
    await Promise.resolve()

    const dNode = wrapper.find(`[data-testid="route-node-${downstreamSampleId}"]`)
    expect(dNode.attributes('data-depth')).toBe('3')
    expect(wrapper.find(`[data-testid="depth-value-${downstreamSampleId}"]`).text()).toContain('D=3')
    expect(wrapper.find('[data-testid="d-owner-trace"]').text()).toContain(rechecker)
    expect(wrapper.find('[data-testid="d-owner-trace"]').text()).toContain(surveyCode)
    expect(wrapper.find('[data-testid="trace-timeline"]').text()).toContain('U=12')
  })
})

describe('WorkbenchView 生长监测入口', () => {
  it('生长监测页面显示渠系补水勘查关联入口和领取链接', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/growth', name: 'growth', component: WorkbenchView }],
    })
    await router.push('/growth')
    await router.isReady()
    const wrapper = mount(WorkbenchView, {
      props: { moduleKey: 'growth' },
      global: { plugins: [router] },
    })
    await Promise.resolve()
    await Promise.resolve()

    const entry = wrapper.find('[data-testid="growth-canal-entry"]')
    expect(entry.exists()).toBe(true)
    const link = wrapper.find(`[data-testid="growth-canal-survey-${surveyCode}"]`)
    expect(link.exists()).toBe(true)
    expect(link.text()).toContain('北渠下游渠口补水勘查')
    expect(link.attributes('href')).toContain('/canal')
    expect(link.attributes('href')).toContain('from=growth')
    expect(link.attributes('href')).toContain(surveyId)
  })
})
