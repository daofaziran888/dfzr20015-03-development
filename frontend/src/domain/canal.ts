/**
 * 渠系积水路线与补水勘查领域逻辑。
 *
 * 关键不变量：
 * 1. 路线只按「同一灌溉批次」串联上下游样点；
 * 2. 深度为 null 表示待测，绝不能按 0 处理；实测积水为 0 时才是数字 0；
 * 3. 同一个渠口、同一轮测量（measurementKey）只能被一个补水勘查事项接手；
 * 4. 勘查、测量、领取和后到读数接手均保留事件轨迹，可追到具体办理人。
 */

export type DepthStatus = 'measured' | 'pending'
export type SurveyStatus = '待领取' | '勘查中' | '待复测' | '已完成' | '已撤回'
export type ActorRole = '巡渠员' | '巡田员' | '长势复测人' | '系统'
export type EventType =
  | 'sample-recorded'
  | 'reading-received'
  | 'survey-created'
  | 'survey-claimed'
  | 'measurement-transferred'
  | 'measurement-claimed'
  | 'survey-completed'
  | 'survey-withdrawn'
  | 'note'

export interface CanalGate {
  id: string
  canalId: string
  canalName: string
  gateCode: string
  gateName: string
  direction: 'upstream' | 'midstream' | 'downstream'
  /** 沿水流方向的顺序，数字越小越靠上游。 */
  order: number
}

export interface IrrigationBatch {
  id: string
  code: string
  canalId: string
  canalName: string
  name: string
  irrigationDate: string
  expectedGateIds: string[]
}

export interface PondingSample {
  id: string
  /** 渠口 + 灌溉批次 + 测量轮次，唯一标识「同一渠口的同次测量」。 */
  measurementKey: string
  batchId: string
  gateId: string
  label: 'U' | 'M' | 'D'
  role: 'upstream' | 'midstream' | 'downstream'
  /** null = 尚未回传的待测深度；0 是已经量到的真实积水深度。 */
  depthCm: number | null
  status: DepthStatus
  unit: 'cm'
  round: number
  recordedAt: string | null
  recorder: string | null
}

export interface CanalEvent {
  id: string
  at: string
  type: EventType
  actor: string
  role?: ActorRole | string
  message: string
  surveyId?: string
  sampleId?: string
  measurementKey?: string
  depthCm?: number | null
}

export type ClaimStage = 'transfer' | 'late-reading' | 'recheck'

export interface MeasurementClaim {
  measurementKey: string
  sampleId: string
  surveyId: string
  surveyCode: string
  /** 实际接下该次测量的人。 */
  acceptedBy: string
  acceptedAt: string
  stage: ClaimStage
  role?: ActorRole | string
  eventId: string
}

export interface WaterSupplementSurvey {
  id: string
  code: string
  title: string
  batchId: string
  canalId: string
  targetGateId: string
  /** 勘查中作为证据/上下文的样点。 */
  sourceSampleIds: string[]
  /** 本批次应核对的全部样点，包括仍待测的下游口。 */
  expectedSampleIds: string[]
  growthModule: 'growth'
  growthEntryId: number | null
  growthCode: string | null
  status: SurveyStatus
  createdBy: string
  createdByRole: ActorRole | string
  createdAt: string
  claimedBy: string | null
  claimedByRole: ActorRole | string | null
  claimedAt: string | null
  openedAt: string | null
  rechecker: string | null
  remark?: string
  events: CanalEvent[]
}

export interface CanalState {
  version: 1
  gates: CanalGate[]
  batches: IrrigationBatch[]
  samples: PondingSample[]
  surveys: WaterSupplementSurvey[]
  claims: Record<string, MeasurementClaim>
  activity: CanalEvent[]
  sequence: {
    event: number
    survey: number
  }
}

export class CanalDomainError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanalDomainError'
  }
}

export interface RouteNode {
  sample: PondingSample
  gate: CanalGate
}

export interface RouteSegment {
  batch: IrrigationBatch
  canalId: string
  canalName: string
  nodes: RouteNode[]
  measuredCount: number
  pendingCount: number
  complete: boolean
}

export interface RecordReadingInput {
  sampleId?: string
  measurementKey?: string
  depthCm: number | string | null
  recorder: string
  at?: string
  surveyId?: string
  note?: string
}

export interface CreateSurveyInput {
  sampleId: string
  actor: string
  actorRole?: ActorRole | string
  title?: string
  targetGateId?: string
  at?: string
  remark?: string
}

export interface ClaimSurveyInput {
  surveyId: string
  actor: string
  actorRole?: ActorRole | string
  at?: string
}

export interface ClaimMeasurementInput {
  surveyId: string
  sampleId?: string
  measurementKey?: string
  actor: string
  actorRole?: ActorRole | string
  stage?: ClaimStage
  at?: string
}

export interface CompleteRecheckInput {
  surveyId: string
  actor: string
  conclusion?: string
  at?: string
}

export function timeValue(value: string): number {
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? 0 : ms
}

export function formatEventTime(value: string | null | undefined): string {
  if (!value) return '时间未记录'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 空字符串/null/undefined 表示未知；数字 0 会被保留为实测零深度。 */
export function parseDepth(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) {
    throw new CanalDomainError('积水深度需为不小于 0 的数字；尚未回传时请保留“待测”，不能填未知为 0')
  }
  return numeric
}

export function findSample(state: CanalState, selector: { sampleId?: string; measurementKey?: string }): PondingSample | undefined {
  if (selector.sampleId) return state.samples.find((item) => item.id === selector.sampleId)
  if (selector.measurementKey) return state.samples.find((item) => item.measurementKey === selector.measurementKey)
  return undefined
}

export function findSurvey(state: CanalState, surveyId: string): WaterSupplementSurvey {
  const survey = state.surveys.find((item) => item.id === surveyId || item.code === surveyId)
  if (!survey) throw new CanalDomainError(`没有找到补水勘查记录：${surveyId}`)
  return survey
}

export function findGate(state: CanalState, gateId: string): CanalGate {
  const gate = state.gates.find((item) => item.id === gateId)
  if (!gate) throw new CanalDomainError(`没有找到渠口：${gateId}`)
  return gate
}

function nextEventId(state: CanalState): string {
  state.sequence.event += 1
  return `EV-RUNTIME-${String(state.sequence.event).padStart(4, '0')}`
}

function appendEvent(
  state: CanalState,
  event: Omit<CanalEvent, 'id'> & { id?: string },
  survey?: WaterSupplementSurvey,
): CanalEvent {
  const full: CanalEvent = {
    id: event.id ?? nextEventId(state),
    at: event.at ?? new Date().toISOString(),
    type: event.type,
    actor: event.actor,
    role: event.role,
    message: event.message,
    surveyId: event.surveyId,
    sampleId: event.sampleId,
    measurementKey: event.measurementKey,
    depthCm: event.depthCm,
  }
  state.activity.push(full)
  if (survey && !survey.events.some((item) => item.id === full.id)) {
    survey.events.push(full)
  }
  return full
}

export function buildRouteSegments(state: CanalState, canalId: string = 'all'): RouteSegment[] {
  return state.batches
    .filter((batch) => canalId === 'all' || batch.canalId === canalId)
    .map((batch) => {
      const nodes = state.samples
        .filter((sample) => sample.batchId === batch.id)
        .map((sample) => {
          const gate = state.gates.find((item) => item.id === sample.gateId)
          return gate ? { sample, gate } : null
        })
        .filter((node): node is RouteNode => node !== null)
        .sort((a, b) => a.gate.order - b.gate.order || a.sample.label.localeCompare(b.sample.label))
      const pendingCount = nodes.filter((node) => node.sample.depthCm === null || node.sample.status === 'pending').length
      const measuredCount = nodes.length - pendingCount
      return {
        batch,
        canalId: batch.canalId,
        canalName: batch.canalName,
        nodes,
        measuredCount,
        pendingCount,
        complete: nodes.length > 0 && pendingCount === 0,
      }
    })
    .sort((a, b) => {
      if (a.canalId !== b.canalId) return a.canalId.localeCompare(b.canalId)
      return b.batch.irrigationDate.localeCompare(a.batch.irrigationDate)
    })
}

export function samplesForSurvey(state: CanalState, survey: WaterSupplementSurvey): PondingSample[] {
  return state.samples
    .filter((sample) => sample.batchId === survey.batchId)
    .sort((a, b) => {
      const ga = state.gates.find((g) => g.id === a.gateId)?.order ?? 0
      const gb = state.gates.find((g) => g.id === b.gateId)?.order ?? 0
      return ga - gb
    })
}

export function claimForSample(state: CanalState, sample: PondingSample): MeasurementClaim | undefined {
  return state.claims[sample.measurementKey]
}

export function surveyForClaim(state: CanalState, claim: MeasurementClaim | undefined): WaterSupplementSurvey | undefined {
  return claim ? state.surveys.find((survey) => survey.id === claim.surveyId) : undefined
}

/** 手机/巡渠员录入读数；待回填的 null 样点在此时变成实测值。 */
export function recordReadingInState(state: CanalState, input: RecordReadingInput): PondingSample {
  const sample = findSample(state, input)
  if (!sample) throw new CanalDomainError('没有找到要回填的渠口样点')
  const recorder = input.recorder.trim()
  if (!recorder) throw new CanalDomainError('请填写记录人，便于追溯读数来源')
  const depth = parseDepth(input.depthCm)
  if (depth === null) {
    throw new CanalDomainError('该读数仍未知；请保留“待测”状态，不能把未知积水深度写成 0')
  }
  const existingClaim = state.claims[sample.measurementKey]
  if (sample.status === 'measured' && existingClaim) {
    throw new CanalDomainError(`该次测量已由勘查 ${existingClaim.surveyCode} 接手，读数不能直接覆盖`)
  }
  const gate = findGate(state, sample.gateId)
  const at = input.at ?? new Date().toISOString()
  sample.depthCm = depth
  sample.status = 'measured'
  sample.recordedAt = at
  sample.recorder = recorder

  const survey = input.surveyId ? findSurvey(state, input.surveyId) : undefined
  appendEvent(
    state,
    {
      at,
      type: 'reading-received',
      actor: recorder,
      role: '巡渠员',
      message: `手机回传${sample.label}=${depth} cm（${gate.gateName}）${input.note ? `；${input.note}` : ''}`,
      surveyId: survey?.id,
      sampleId: sample.id,
      measurementKey: sample.measurementKey,
      depthCm: depth,
    },
    survey,
  )
  return sample
}

function createClaim(
  state: CanalState,
  survey: WaterSupplementSurvey,
  sample: PondingSample,
  acceptedBy: string,
  stage: ClaimStage,
  at: string,
  role: ActorRole | string | undefined,
): MeasurementClaim {
  const existing = state.claims[sample.measurementKey]
  if (existing) {
    throw new CanalDomainError(
      `同一渠口的同次测量只能由一个勘查事项接手：${sample.label} 已由 ${existing.surveyCode}（${existing.acceptedBy}）接手`,
    )
  }
  const event = appendEvent(state, {
    at,
    type: stage === 'transfer' ? 'measurement-transferred' : 'measurement-claimed',
    actor: acceptedBy,
    role,
    message:
      stage === 'transfer'
        ? `积水样点 ${sample.label}=${sample.depthCm ?? '待测'} cm 转入勘查 ${survey.code}`
        : `勘查 ${survey.code} 接下后到读数 ${sample.label}=${sample.depthCm ?? '待测'} cm，由 ${acceptedBy} 复测`,
    surveyId: survey.id,
    sampleId: sample.id,
    measurementKey: sample.measurementKey,
    depthCm: sample.depthCm,
  }, survey)
  const claim: MeasurementClaim = {
    measurementKey: sample.measurementKey,
    sampleId: sample.id,
    surveyId: survey.id,
    surveyCode: survey.code,
    acceptedBy,
    acceptedAt: at,
    stage,
    role,
    eventId: event.id,
  }
  state.claims[sample.measurementKey] = claim
  return claim
}

/** 巡田员把一个已量积水样点转给生长监测，生成补水勘查记录。 */
export function createSurveyFromSampleInState(state: CanalState, input: CreateSurveyInput): WaterSupplementSurvey {
  const actor = input.actor.trim()
  if (!actor) throw new CanalDomainError('请填写转办巡田员')
  const sample = findSample(state, { sampleId: input.sampleId })
  if (!sample) throw new CanalDomainError('没有找到要转接的积水样点')
  if (sample.depthCm === null || sample.status !== 'measured') {
    throw new CanalDomainError('待测样点不能作为已量积水转办；请先保留待测并等待读数，不能按 0 处理')
  }
  if (state.claims[sample.measurementKey]) {
    const claim = state.claims[sample.measurementKey]
    throw new CanalDomainError(`该样点已由勘查 ${claim.surveyCode} 接手，不能重复形成勘查事项`)
  }
  const batch = state.batches.find((item) => item.id === sample.batchId)
  if (!batch) throw new CanalDomainError(`没有找到灌溉批次：${sample.batchId}`)
  const gate = findGate(state, sample.gateId)
  const sameBatch = state.samples.filter((item) => item.batchId === batch.id)
  const downstreamGate = state.gates
    .filter((item) => item.canalId === batch.canalId && item.direction === 'downstream')
    .sort((a, b) => a.order - b.order)[0]
  const targetGateId =
    input.targetGateId ?? (sample.role === 'downstream' ? sample.gateId : downstreamGate?.id ?? sample.gateId)
  const targetGate = findGate(state, targetGateId)
  const at = input.at ?? new Date().toISOString()

  state.sequence.survey += 1
  const datePart = at.slice(0, 10).replace(/-/g, '')
  const survey: WaterSupplementSurvey = {
    id: `SV-RUNTIME-${state.sequence.survey}-${Date.now()}`,
    code: `BS-${datePart}-${String(state.sequence.survey).padStart(2, '0')}`,
    title: input.title?.trim() || `${batch.canalName}${targetGate.gateName}补水勘查`,
    batchId: batch.id,
    canalId: batch.canalId,
    targetGateId,
    sourceSampleIds: sameBatch.filter((item) => item.status === 'measured').map((item) => item.id),
    expectedSampleIds: sameBatch.map((item) => item.id),
    growthModule: 'growth',
    growthEntryId: null,
    growthCode: null,
    status: '待领取',
    createdBy: actor,
    createdByRole: input.actorRole ?? '巡田员',
    createdAt: at,
    claimedBy: null,
    claimedByRole: null,
    claimedAt: null,
    openedAt: null,
    rechecker: null,
    remark: input.remark?.trim() || `由 ${gate.gateName} 的 ${sample.label}=${sample.depthCm} cm 样点转生长监测`,
    events: [],
  }
  state.surveys.unshift(survey)
  appendEvent(
    state,
    {
      at,
      type: 'survey-created',
      actor,
      role: survey.createdByRole,
      message: `形成补水勘查记录 ${survey.code}：${survey.title}；同批次核对 ${sameBatch.length} 个样点`,
      surveyId: survey.id,
      sampleId: sample.id,
      measurementKey: sample.measurementKey,
      depthCm: sample.depthCm,
    },
    survey,
  )
  createClaim(state, survey, sample, actor, 'transfer', at, survey.createdByRole)
  return survey
}

/** 长势复测人从生长监测关联入口领取并打开勘查。 */
export function claimSurveyInState(state: CanalState, input: ClaimSurveyInput): WaterSupplementSurvey {
  const survey = findSurvey(state, input.surveyId)
  const actor = input.actor.trim()
  if (!actor) throw new CanalDomainError('请填写领取勘查的长势复测人')
  if (survey.status === '已撤回') throw new CanalDomainError('该勘查已撤回，不能领取')
  if (survey.claimedBy && survey.claimedBy !== actor) {
    throw new CanalDomainError(`该勘查已由 ${survey.claimedBy} 领取并打开，不能重复领取`)
  }
  const at = input.at ?? new Date().toISOString()
  const firstClaim = !survey.claimedBy
  survey.claimedBy = actor
  survey.claimedByRole = input.actorRole ?? '长势复测人'
  survey.claimedAt = survey.claimedAt ?? at
  survey.openedAt = survey.openedAt ?? at
  survey.rechecker = survey.rechecker ?? actor
  if (survey.status === '待领取') survey.status = '勘查中'
  if (firstClaim) {
    const pending = samplesForSurvey(state, survey).filter((sample) => sample.depthCm === null)
    appendEvent(
      state,
      {
        at,
        type: 'survey-claimed',
        actor,
        role: survey.claimedByRole,
        message: `从生长监测关联入口领取并打开勘查；需核对 ${pending.length} 个待测样点${pending.length ? `：${pending.map((item) => item.label).join('、')}` : ''}`,
        surveyId: survey.id,
      },
      survey,
    )
  }
  return survey
}

/** 勘查事项接下某个已到达读数；唯一性由 claims[measurementKey] 保证。 */
export function claimMeasurementInState(state: CanalState, input: ClaimMeasurementInput): MeasurementClaim {
  const survey = findSurvey(state, input.surveyId)
  const sample = findSample(state, { sampleId: input.sampleId, measurementKey: input.measurementKey })
  if (!sample) throw new CanalDomainError('没有找到要接手的测量样点')
  const actor = input.actor.trim()
  if (!actor) throw new CanalDomainError('请填写接下读数的复测人')
  if (!survey.claimedBy) {
    throw new CanalDomainError('请先从生长监测关联入口领取补水勘查记录，再接手后到读数')
  }
  if (sample.batchId !== survey.batchId) {
    throw new CanalDomainError('补水勘查只核对同一灌溉批次的样点，不能接手其他批次的渠口测量')
  }
  if (sample.depthCm === null) {
    throw new CanalDomainError('该样点仍是待测状态；D 读数到达前不能由勘查接手一个未知深度')
  }
  const at = input.at ?? new Date().toISOString()
  const claim = createClaim(
    state,
    survey,
    sample,
    actor,
    input.stage ?? 'late-reading',
    at,
    input.actorRole ?? '长势复测人',
  )
  if (survey.status === '勘查中') survey.status = '待复测'
  survey.rechecker = actor
  return claim
}

export function completeRecheckInState(state: CanalState, input: CompleteRecheckInput): WaterSupplementSurvey {
  const survey = findSurvey(state, input.surveyId)
  const actor = input.actor.trim()
  if (!actor) throw new CanalDomainError('请填写完成复测的人')
  if (!survey.claimedBy) throw new CanalDomainError('勘查尚未领取，不能完成复测')
  if (survey.status === '已完成') return survey
  if (survey.status === '已撤回') throw new CanalDomainError('勘查已撤回')
  const pending = samplesForSurvey(state, survey).filter((sample) => sample.depthCm === null)
  if (pending.length) {
    throw new CanalDomainError(`仍有 ${pending.length} 个待测样点（${pending.map((s) => s.label).join('、')}），不能完成复测`)
  }
  survey.status = '已完成'
  survey.rechecker = actor
  appendEvent(
    state,
    {
      at: input.at ?? new Date().toISOString(),
      type: 'survey-completed',
      actor,
      role: '长势复测人',
      message: input.conclusion?.trim() || '同批次上下游积水读数已核对，补水勘查复测完成',
      surveyId: survey.id,
    },
    survey,
  )
  return survey
}

export interface SurveyTrace {
  survey: WaterSupplementSurvey
  samples: PondingSample[]
  events: CanalEvent[]
  claims: MeasurementClaim[]
  earlyMeasurements: PondingSample[]
  pendingSamples: PondingSample[]
  lateClaims: MeasurementClaim[]
}

/** 从手上的勘查反查早到测量、缺测样点和每个后到读数的接手人。 */
export function traceSurvey(state: CanalState, surveyId: string): SurveyTrace {
  const survey = findSurvey(state, surveyId)
  const samples = samplesForSurvey(state, survey)
  const sampleIds = new Set(samples.map((sample) => sample.id))
  const surveyEventIds = new Set(survey.events.map((event) => event.id))
  const relatedActivity = state.activity.filter(
    (event) =>
      event.surveyId === survey.id ||
      (event.sampleId && sampleIds.has(event.sampleId)) ||
      (event.measurementKey && samples.some((sample) => sample.measurementKey === event.measurementKey)),
  )
  const events = [...survey.events, ...relatedActivity.filter((event) => !surveyEventIds.has(event.id))].sort(
    (a, b) => timeValue(a.at) - timeValue(b.at) || a.id.localeCompare(b.id),
  )
  const claims = samples
    .map((sample) => state.claims[sample.measurementKey])
    .filter((claim): claim is MeasurementClaim => Boolean(claim))
    .sort((a, b) => timeValue(a.acceptedAt) - timeValue(b.acceptedAt))
  return {
    survey,
    samples,
    events,
    claims,
    earlyMeasurements: samples.filter((sample) => sample.depthCm !== null && timeValue(sample.recordedAt ?? '') < timeValue(survey.claimedAt ?? survey.createdAt)),
    pendingSamples: samples.filter((sample) => sample.depthCm === null),
    lateClaims: claims.filter((claim) => claim.stage === 'late-reading' || claim.stage === 'recheck'),
  }
}

export function traceSample(state: CanalState, sampleIdOrKey: string) {
  const sample = state.samples.find((item) => item.id === sampleIdOrKey || item.measurementKey === sampleIdOrKey)
  if (!sample) throw new CanalDomainError('没有找到对应积水测量')
  const claim = state.claims[sample.measurementKey]
  const survey = claim ? state.surveys.find((item) => item.id === claim.surveyId) : undefined
  const events = state.activity
    .filter((event) => event.sampleId === sample.id || event.measurementKey === sample.measurementKey)
    .sort((a, b) => timeValue(a.at) - timeValue(b.at))
  return { sample, claim, survey, events }
}
