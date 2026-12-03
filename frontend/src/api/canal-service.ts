import { resetRows, listRows, saveRows } from '@/data/local-store'
import { resetCanalState, loadCanalState, saveCanalState } from '@/data/canal-store'
import { CANAL_SCENARIO } from '@/data/canal-seed'
import type { EntryRow } from '@/data/types'
import {
  CanalDomainError,
  buildRouteSegments,
  claimMeasurementInState,
  claimSurveyInState,
  completeRecheckInState,
  createSurveyFromSampleInState,
  recordReadingInState,
  traceSurvey,
  traceSample,
  type CanalState,
  type ClaimMeasurementInput,
  type ClaimSurveyInput,
  type CompleteRecheckInput,
  type CreateSurveyInput,
  type MeasurementClaim,
  type PondingSample,
  type RecordReadingInput,
  type RouteSegment,
  type SurveyTrace,
  type WaterSupplementSurvey,
} from '@/domain/canal'

export interface CanalActionResult<T = unknown> {
  ok: boolean
  message: string
  state: CanalState
  data?: T
}

function cloneState(state: CanalState): CanalState {
  return JSON.parse(JSON.stringify(state)) as CanalState
}

type MutationOutcome<T> = { message: string; data: T }

function executeMutation<T>(work: (state: CanalState) => MutationOutcome<T>): CanalActionResult<T> {
  const current = loadCanalState()
  const state = cloneState(current)
  try {
    const outcome = work(state)
    saveCanalState(state)
    return { ok: true, message: outcome.message, state, data: outcome.data }
  } catch (error) {
    const message = error instanceof Error ? error.message : '渠系勘查操作失败'
    return { ok: false, message, state: current }
  }
}

/** 在生长监测模块中落一条关联记录，使复测人能从生长监测入口找到勘查。 */
function linkGrowthEntry(state: CanalState, survey: WaterSupplementSurvey): void {
  const rows = listRows('growth')
  const existing = rows.find((row) => String(row.canalSurveyCode ?? '') === survey.code)
  if (existing) {
    survey.growthEntryId = Number(existing.id)
    survey.growthCode = String(existing['登记编号'] ?? survey.code)
    return
  }

  const batch = state.batches.find((item) => item.id === survey.batchId)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const growthCode = `GROW-${String(id).padStart(4, '0')}`
  const row: EntryRow = {
    id,
    status: '待确认',
    pending: true,
    abnormal: false,
    '株高厘米': '待复测',
    '叶片数量': '待复测',
    '果穗状态': '渠系补水复测',
    '测量日期': batch?.irrigationDate ?? survey.createdAt.slice(0, 10),
    '登记编号': growthCode,
    '负责人': survey.claimedBy ?? survey.createdBy,
    '生效版本': 'v1.0',
    '备注说明': `关联补水勘查 ${survey.code}（${survey.title}）。请核对同批次缺测样点及后到读数复测人；未知积水深度不得记为 0。`,
    canalSurveyCode: survey.code,
  }
  saveRows('growth', [...rows, row])
  survey.growthEntryId = id
  survey.growthCode = growthCode
}

export function getCanalState(): CanalState {
  return loadCanalState()
}

export function getRouteSegments(canalId: string = 'all'): RouteSegment[] {
  return buildRouteSegments(loadCanalState(), canalId)
}

export function getSurveyTrace(surveyId: string): SurveyTrace {
  return traceSurvey(loadCanalState(), surveyId)
}

export function getSampleTrace(sampleIdOrKey: string) {
  return traceSample(loadCanalState(), sampleIdOrKey)
}

export function recordCanalReading(input: RecordReadingInput): CanalActionResult<PondingSample> {
  return executeMutation((state) => {
    const sample = recordReadingInState(state, input)
    return {
      message: `已录入 ${sample.label}=${sample.depthCm} cm（${sample.recorder ?? '记录人'}）`,
      data: sample,
    }
  })
}

export function transferCanalSample(input: CreateSurveyInput): CanalActionResult<WaterSupplementSurvey> {
  return executeMutation((state) => {
    const survey = createSurveyFromSampleInState(state, input)
    linkGrowthEntry(state, survey)
    return {
      message: `已将积水样点转给生长监测，形成补水勘查 ${survey.code}`,
      data: survey,
    }
  })
}

export function claimCanalSurvey(input: ClaimSurveyInput): CanalActionResult<WaterSupplementSurvey> {
  return executeMutation((state) => {
    const survey = claimSurveyInState(state, input)
    return {
      message: `${survey.claimedBy} 已领取并打开 ${survey.code}`,
      data: survey,
    }
  })
}

export function acceptCanalMeasurement(input: ClaimMeasurementInput): CanalActionResult<MeasurementClaim> {
  return executeMutation((state) => {
    const claim = claimMeasurementInState(state, input)
    return {
      message: `测量 ${claim.measurementKey} 已由勘查 ${claim.surveyCode} 的 ${claim.acceptedBy} 接下`,
      data: claim,
    }
  })
}

export interface LateReadingAndClaimInput extends ClaimMeasurementInput {
  depthCm: number | string
  recorder: string
  receivedAt?: string
}

/** 后到读数到达并由已领取的勘查一次性接下；两步在同一状态事务内完成。 */
export function receiveLateReadingAndAccept(
  input: LateReadingAndClaimInput,
): CanalActionResult<{ sample: PondingSample; claim: MeasurementClaim }> {
  return executeMutation((state) => {
    const sample = recordReadingInState(state, {
      sampleId: input.sampleId,
      measurementKey: input.measurementKey,
      depthCm: input.depthCm,
      recorder: input.recorder,
      at: input.receivedAt,
      surveyId: input.surveyId,
    })
    const claim = claimMeasurementInState(state, {
      surveyId: input.surveyId,
      sampleId: sample.id,
      actor: input.actor,
      actorRole: input.actorRole,
      stage: 'late-reading',
      at: input.at ?? input.receivedAt,
    })
    return {
      message: `${sample.label}=${sample.depthCm} cm 已到达，并由 ${claim.acceptedBy} 所在勘查 ${claim.surveyCode} 接下复测`,
      data: { sample, claim },
    }
  })
}

export function completeCanalRecheck(input: CompleteRecheckInput): CanalActionResult<WaterSupplementSurvey> {
  return executeMutation((state) => {
    const survey = completeRecheckInState(state, input)
    return { message: `勘查 ${survey.code} 已完成复测`, data: survey }
  })
}

/** 恢复题面初始数据：北渠 U=12 已转勘查、D=3 尚待测、勘查待复测员领取。 */
export function resetCanalDemo(): CanalState {
  resetCanalState()
  resetRows('growth')
  return loadCanalState()
}

/** 按题面固定时序推进：陈苗领取 → D=3 晚到 → 陈苗接下 D。 */
export function runNorthCanalScenario(): CanalActionResult<{
  survey: WaterSupplementSurvey
  sample: PondingSample
  claim: MeasurementClaim
}> {
  resetCanalDemo()
  const claimed = claimCanalSurvey({
    surveyId: CANAL_SCENARIO.surveyId,
    actor: CANAL_SCENARIO.rechecker,
    actorRole: '长势复测人',
    at: CANAL_SCENARIO.surveyClaimedAt,
  })
  if (!claimed.ok || !claimed.data) {
    return { ok: false, message: claimed.message, state: loadCanalState() }
  }
  const accepted = receiveLateReadingAndAccept({
    surveyId: CANAL_SCENARIO.surveyId,
    sampleId: CANAL_SCENARIO.downstreamSampleId,
    depthCm: CANAL_SCENARIO.lateDownstreamDepth,
    recorder: CANAL_SCENARIO.canalRecorder,
    actor: CANAL_SCENARIO.rechecker,
    actorRole: '长势复测人',
    receivedAt: CANAL_SCENARIO.downstreamReceivedAt,
    at: CANAL_SCENARIO.downstreamClaimedAt,
  })
  if (!accepted.ok || !accepted.data) {
    return { ok: false, message: accepted.message, state: loadCanalState() }
  }
  return {
    ok: true,
    message: `题面时序已完成：U=12 早到测量可在勘查中追溯；D=3 由 ${CANAL_SCENARIO.rechecker} 接下`,
    state: loadCanalState(),
    data: { survey: claimed.data, sample: accepted.data.sample, claim: accepted.data.claim },
  }
}

export function isCanalDomainError(error: unknown): error is CanalDomainError {
  return error instanceof CanalDomainError
}
