<template>
  <section class="canal-page" data-testid="canal-route-page">
    <header class="canal-header">
      <div class="canal-title">
        <h2>渠系积水路线与补水勘查</h2>
        <p>按上游到下游排列渠段；同一灌溉批次的上下游样点才串成一段。已量深度显示数值，未量渠口保留“待测”记号，未知深度不会按 0 处理。</p>
      </div>
      <div class="canal-header-actions">
        <label class="actor-field">
          <span>当前办理人</span>
          <input v-model="claimActor" list="canal-actor-options" data-testid="current-actor" placeholder="陈苗" />
          <datalist id="canal-actor-options">
            <option value="陈苗"></option>
            <option value="林禾"></option>
            <option value="周河"></option>
            <option value="赵晴"></option>
          </datalist>
        </label>
        <button class="btn primary" data-testid="open-reading-form" type="button" @click="openReading()">
          手机录入积水读数
        </button>
      </div>
    </header>

    <div v-if="fromGrowth" class="growth-entry-inline" data-testid="canal-from-growth">
      <span>已从「生长监测」关联入口进入。请领取补水勘查记录，核对缺测样点和后到读数由谁复测。</span>
      <RouterLink to="/growth" class="link">返回生长监测</RouterLink>
    </div>

    <div class="canal-stats" data-testid="canal-stats">
      <article v-for="(item, index) in stats" :key="item.label" class="canal-stat-card" :data-testid="`canal-stat-${index}`">
        <span>{{ item.label }}</span>
        <strong>{{ item.value }}</strong>
      </article>
    </div>

    <p v-if="errorMessage" class="canal-alert error" data-testid="canal-error" role="alert">{{ errorMessage }}</p>
    <p v-if="noticeMessage" class="canal-alert success" data-testid="canal-message" role="status">{{ noticeMessage }}</p>

    <section class="scenario-strip" data-testid="scenario-strip">
      <ol class="scenario-steps">
        <li :class="{ done: Boolean(mainUpSample) }" data-testid="scenario-step-u">
          <b>08:30 · U=12</b>
          <span>周河手机录到北渠上游</span>
        </li>
        <li :class="{ done: Boolean(mainSurvey) }" data-testid="scenario-step-create">
          <b>08:42 · 转出勘查</b>
          <span>林禾形成北渠下游补水勘查</span>
        </li>
        <li :class="{ done: Boolean(mainSurvey?.claimedBy) }" data-testid="scenario-step-claim">
          <b>09:05 · 复测员打开</b>
          <span>陈苗从生长监测入口领取</span>
        </li>
        <li :class="{ done: mainDownSample?.status === 'measured' }" data-testid="scenario-step-d-arrive">
          <b>09:12 · D=3 到达</b>
          <span>晚于复测员打开窗口</span>
        </li>
        <li :class="{ done: Boolean(mainDownClaim) }" data-testid="scenario-step-d-claim">
          <b>09:15 · 接续 D</b>
          <span>追溯接下 D 的复测人</span>
        </li>
      </ol>
      <div class="scenario-actions">
        <button class="btn primary" data-testid="run-north-scenario" type="button" :disabled="busy" @click="runScenario">
          {{ busy ? '正在重演…' : '一键重演题面时序' }}
        </button>
        <button class="btn" data-testid="reset-canal-demo" type="button" @click="resetDemo">恢复初始题面</button>
      </div>
    </section>

    <section class="route-map-card" aria-labelledby="route-map-title">
      <div class="map-toolbar">
        <h3 id="route-map-title">渠系路线简图</h3>
        <div class="filter-tabs" role="group" aria-label="按渠别筛选">
          <button
            v-for="filter in canalFilters"
            :key="filter.value"
            type="button"
            class="filter-tab"
            :class="{ active: canalFilter === filter.value }"
            :data-testid="`canal-filter-${filter.value}`"
            @click="canalFilter = filter.value"
          >
            {{ filter.label }}
          </button>
        </div>
      </div>
      <p class="map-legend">
        <span class="legend-item"><i class="legend-swatch measured"></i>已量积水</span>
        <span class="legend-item"><i class="legend-swatch pending"></i>待测渠口（深度未知，不等于 0）</span>
        <span class="legend-item"><i class="legend-line"></i>仅串联同灌溉批次</span>
      </p>

      <div v-if="!segments.length" class="empty-state">当前渠别暂无同批次路线</div>

      <article
        v-for="segment in segments"
        :key="segment.batch.id"
        class="segment-card"
        :data-testid="`segment-${segment.batch.id}`"
        :data-batch-id="segment.batch.id"
      >
        <header class="segment-header">
          <div>
            <h4>{{ segment.canalName }} · {{ segment.batch.name }}</h4>
            <span class="segment-subtitle">{{ segment.batch.code }} · {{ segment.batch.irrigationDate }} · 上下游按水流方向排列</span>
          </div>
          <span
            class="segment-badge"
            :class="segment.complete ? 'complete' : 'pending'"
            :data-testid="`segment-status-${segment.batch.id}`"
          >
            {{ segment.complete ? `本批次已齐测 · ${segment.measuredCount} 点` : `待测 ${segment.pendingCount} 口 · 已量 ${segment.measuredCount} 点` }}
          </span>
        </header>

        <div class="route-track" :data-testid="`route-track-${segment.batch.id}`">
          <template v-for="(node, index) in segment.nodes" :key="node.sample.id">
            <div
              class="route-node"
              :class="node.sample.depthCm === null ? 'is-pending' : 'is-measured'"
              :data-testid="`route-node-${node.sample.id}`"
              :data-gate-id="node.gate.id"
              :data-batch-id="segment.batch.id"
              :data-status="node.sample.status"
              :data-depth="node.sample.depthCm === null ? '' : String(node.sample.depthCm)"
            >
              <div class="node-flow">{{ index === 0 ? '上游起点' : roleText(node.sample.role) }}</div>
              <div class="node-gate">{{ node.gate.gateName }}</div>
              <div class="node-code">{{ node.gate.gateCode }} · {{ node.sample.label }} · {{ roleText(node.sample.role) }}</div>
              <div class="node-depth" :data-testid="`depth-value-${node.sample.id}`">
                <template v-if="node.sample.depthCm !== null">
                  <strong>{{ node.sample.label }}={{ node.sample.depthCm }}</strong>
                  <span>cm</span>
                </template>
                <template v-else>
                  <strong class="pending-mark" :data-testid="`pending-depth-${node.sample.id}`">待测</strong>
                  <span>深度未知</span>
                </template>
              </div>
              <div class="node-meta">{{ node.sample.recorder ?? '记录人未回传' }} · {{ formatEventTime(node.sample.recordedAt) }}</div>
              <div class="node-actions">
                <button
                  v-if="claimFor(node.sample)"
                  class="link claimed-link"
                  type="button"
                  disabled
                  :data-testid="`transferred-sample-${node.sample.id}`"
                >
                  已由 {{ claimFor(node.sample)?.surveyCode }} 接手
                </button>
                <button
                  v-else-if="node.sample.status === 'measured'"
                  class="link"
                  type="button"
                  :data-testid="`transfer-sample-${node.sample.id}`"
                  @click="openTransfer(node.sample)"
                >
                  转给生长监测
                </button>
                <button
                  v-if="node.sample.status === 'pending'"
                  class="link"
                  type="button"
                  :data-testid="`record-reading-${node.sample.id}`"
                  @click="openReading(node.sample)"
                >
                  录入读数
                </button>
              </div>
            </div>

            <div
              v-if="index < segment.nodes.length - 1"
              class="route-connector"
              :class="{ 'is-dashed': isNextPending(segment.nodes, index) }"
              :data-testid="`route-connector-${node.sample.id}-to-${segment.nodes[index + 1].sample.id}`"
              aria-hidden="true"
            >
              <span class="connector-label">同批次水流</span>
              <span class="connector-arrow">→</span>
            </div>
          </template>
        </div>
      </article>
    </section>

    <section class="survey-workspace">
      <aside class="survey-list-panel" data-testid="survey-list-panel">
        <div class="panel-title">
          <h3>补水勘查事项</h3>
          <span class="count-bubble">{{ state.surveys.length }}</span>
        </div>
        <button
          v-for="survey in state.surveys"
          :key="survey.id"
          type="button"
          class="survey-card"
          :class="{ active: selectedSurvey?.id === survey.id }"
          :data-testid="`survey-card-${survey.code}`"
          @click="selectSurvey(survey.id)"
        >
          <div class="survey-card-code">{{ survey.code }}</div>
          <strong>{{ survey.title }}</strong>
          <div class="survey-card-meta">
            <span class="status-pill" :data-status="survey.status">{{ survey.status }}</span>
            <span>{{ survey.claimedBy ?? '待领取' }}</span>
          </div>
          <small>缺测 {{ pendingCount(survey) }} 项 · 已接手测量 {{ claimCount(survey) }} 项</small>
        </button>
      </aside>

      <article v-if="selectedSurvey && trace" class="survey-detail-panel" :data-testid="`survey-detail-${selectedSurvey.code}`">
        <header class="detail-header">
          <div>
            <div class="detail-code">{{ selectedSurvey.code }} · {{ selectedSurvey.status }}</div>
            <h3>{{ selectedSurvey.title }}</h3>
            <p>{{ selectedSurvey.remark }}</p>
          </div>
          <RouterLink class="btn ghost growth-back" to="/growth" data-testid="back-to-growth">
            生长监测：{{ selectedSurvey.growthCode ?? '未关联' }}
          </RouterLink>
        </header>

        <div class="claim-panel" data-testid="survey-claim-panel">
          <template v-if="!selectedSurvey.claimedBy">
            <label class="claim-actor">
              <span>复测领取人</span>
              <input v-model="claimActor" data-testid="survey-claim-actor" placeholder="陈苗" />
            </label>
            <button class="btn primary" data-testid="claim-survey-button" type="button" @click="claimSelected">
              从生长监测入口领取
            </button>
            <span class="claim-hint">领取即打开同一渠段勘查；请先核对缺测 D，再处理晚到读数。</span>
          </template>
          <template v-else>
            <div class="claimed-info" data-testid="survey-claimed-info">
              <strong>已领取/打开：{{ selectedSurvey.claimedBy }}（{{ selectedSurvey.claimedByRole ?? '长势复测人' }}）</strong>
              <span>领取时间 {{ formatEventTime(selectedSurvey.claimedAt) }} · 关联生长记录 {{ selectedSurvey.growthCode ?? '未关联' }}</span>
            </div>
            <button class="btn" data-testid="complete-recheck-button" type="button" @click="completeRecheck">
              完成复测
            </button>
          </template>
        </div>

        <h4 class="detail-section-title">同批次样点核对</h4>
        <div class="table-scroll">
          <table class="sample-table" data-testid="survey-sample-table">
            <thead>
              <tr>
                <th>渠口 / 位置</th>
                <th>积水深度</th>
                <th>测量来源</th>
                <th>接手勘查 / 复测人</th>
                <th>办理</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="sample in surveySamples" :key="sample.id" :data-testid="`survey-sample-row-${sample.id}`">
                <td>
                  <strong>{{ gateName(sample.gateId) }}</strong>
                  <small>{{ sample.label }} · {{ roleText(sample.role) }}<br />{{ sample.measurementKey }}</small>
                </td>
                <td
                  class="depth-cell"
                  :class="sample.depthCm === null ? 'depth-pending' : 'depth-measured'"
                  :data-testid="`survey-depth-${sample.id}`"
                >
                  <template v-if="sample.depthCm !== null">{{ sample.label }}={{ sample.depthCm }} cm</template>
                  <template v-else>
                    <span class="pending-mark">待测</span>
                    <small>未知，不计为 0</small>
                  </template>
                </td>
                <td>
                  {{ sample.recorder ?? '—' }}
                  <small>{{ formatEventTime(sample.recordedAt) }}</small>
                </td>
                <td :data-testid="`claim-owner-${sample.id}`">
                  <template v-if="claimFor(sample)">
                    <strong>{{ claimFor(sample)?.surveyCode }}</strong>
                    <small>
                      {{ claimFor(sample)?.acceptedBy }} · {{ stageText(claimFor(sample)?.stage) }}<br />
                      {{ formatEventTime(claimFor(sample)?.acceptedAt) }}
                    </small>
                  </template>
                  <span v-else class="muted">尚未被勘查接手</span>
                </td>
                <td class="row-actions">
                  <button
                    v-if="sample.status === 'pending'"
                    class="link"
                    type="button"
                    data-testid="detail-record-reading"
                    @click="openReading(sample)"
                  >
                    录入/回传读数
                  </button>
                  <button
                    v-else-if="!claimFor(sample)"
                    class="link"
                    type="button"
                    data-testid="detail-accept-measurement"
                    @click="acceptSample(sample)"
                  >
                    由本勘查接下
                  </button>
                  <span v-else class="muted">唯一接手已锁定</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="late-d-panel" data-testid="late-d-panel">
          <h4>后到读数追踪（题面北渠 D）</h4>
          <p v-if="mainDownSample && mainDownSample.depthCm === null" data-testid="d-still-pending">
            北渠下游 D 尚未回传，页面继续保留“待测”；复测员打开勘查后，D=3 才可能到达。
          </p>
          <p v-else-if="mainDownSample" :data-testid="`d-arrived-${mainDownSample.depthCm}`">
            D={{ mainDownSample.depthCm }} cm 已由 {{ mainDownSample.recorder }} 于 {{ formatEventTime(mainDownSample.recordedAt) }} 回传。
          </p>
          <div class="late-d-actions">
            <button class="btn primary" data-testid="receive-accept-d-button" type="button" @click="receiveAndAcceptD">
              D=3 到达并由当前勘查接下
            </button>
            <button class="btn" data-testid="run-scenario-from-detail" type="button" @click="runScenario">
              一键重演完整题面
            </button>
          </div>
          <div v-if="mainDownClaim" class="d-trace-result" data-testid="d-owner-trace">
            <span>能从手上的勘查追到接下 D 的人：</span>
            <strong>{{ mainDownClaim.acceptedBy }}</strong>
            <span>（{{ mainDownClaim.role ?? '长势复测人' }}）；接手事项：</span>
            <strong>{{ mainDownClaim.surveyCode }}</strong>
            <span>；{{ formatEventTime(mainDownClaim.acceptedAt) }}</span>
          </div>
        </div>

        <h4 class="detail-section-title">办理轨迹与溯源</h4>
        <ol class="trace-timeline" data-testid="trace-timeline">
          <li v-for="event in trace.events" :key="event.id" class="trace-event" :data-testid="`trace-event-${event.id}`">
            <time>{{ formatEventTime(event.at) }}</time>
            <div>
              <strong>{{ event.actor }}</strong>
              <span v-if="event.role" class="event-role">（{{ event.role }}）</span>
              <p>{{ event.message }}</p>
            </div>
          </li>
        </ol>
      </article>

      <aside v-else class="survey-detail-panel empty-detail" data-testid="survey-detail-empty">
        请选择一条补水勘查记录进行领取与核对。
      </aside>
    </section>

    <div v-if="showReading" class="modal-backdrop" data-testid="reading-modal" @click.self="showReading = false">
      <form class="modal canal-modal" @submit.prevent="submitReading">
        <h3>手机录入积水深度</h3>
        <label class="modal-field">
          <span>渠口样点</span>
          <select v-model="readingForm.sampleId" data-testid="reading-sample-select">
            <option v-for="sample in readingSampleOptions" :key="sample.id" :value="sample.id">
              {{ batchCode(sample.batchId) }} · {{ gateName(sample.gateId) }} · {{ sample.label }}（{{ sample.depthCm === null ? '待测' : `${sample.depthCm} cm` }}）
            </option>
          </select>
        </label>
        <label class="modal-field">
          <span>积水深度（cm）</span>
          <input v-model="readingForm.depth" type="number" min="0" step="0.1" required data-testid="reading-depth-input" placeholder="例如 3；实测为 0 才填 0" />
        </label>
        <label class="modal-field">
          <span>记录人</span>
          <input v-model="readingForm.recorder" required data-testid="reading-recorder-input" />
        </label>
        <p class="modal-tip">未知深度请取消录入并保留“待测”记号；只有真正量到 0 cm 时才能填写 0。</p>
        <div class="modal-actions">
          <button class="btn" type="button" data-testid="cancel-reading" @click="showReading = false">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-reading">保存读数</button>
        </div>
      </form>
    </div>

    <div v-if="showTransfer" class="modal-backdrop" data-testid="transfer-modal" @click.self="showTransfer = false">
      <form class="modal canal-modal" @submit.prevent="submitTransfer">
        <h3>把积水样点转给生长监测</h3>
        <div v-if="transferSample" class="transfer-summary" data-testid="transfer-sample-summary">
          <strong>{{ gateName(transferSample.gateId) }} · {{ transferSample.label }}={{ transferSample.depthCm }} cm</strong>
          <span>{{ batchCode(transferSample.batchId) }} · 记录人 {{ transferSample.recorder }}</span>
        </div>
        <label class="modal-field">
          <span>转办巡田员</span>
          <input v-model="transferForm.actor" required data-testid="transfer-actor-input" />
        </label>
        <label class="modal-field">
          <span>勘查标题（可选）</span>
          <input v-model="transferForm.title" maxlength="80" data-testid="transfer-title-input" placeholder="默认按渠段和下游渠口命名" />
        </label>
        <p class="modal-tip">提交后会在生长监测模块生成关联记录，并建立补水勘查；同一渠口同次测量只能被一个勘查事项接手。</p>
        <div class="modal-actions">
          <button class="btn" type="button" data-testid="cancel-transfer" @click="showTransfer = false">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-transfer">形成补水勘查记录</button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  acceptCanalMeasurement,
  claimCanalSurvey,
  completeCanalRecheck,
  getCanalState,
  receiveLateReadingAndAccept,
  recordCanalReading,
  resetCanalDemo,
  runNorthCanalScenario,
  transferCanalSample,
} from '@/api/canal-service'
import { CANAL_SCENARIO } from '@/data/canal-seed'
import {
  buildRouteSegments,
  formatEventTime,
  traceSurvey,
  type CanalState,
  type PondingSample,
  type RouteSegment,
  type WaterSupplementSurvey,
} from '@/domain/canal'

const route = useRoute()
const querySurveyId = Array.isArray(route.query.surveyId) ? route.query.surveyId[0] : route.query.surveyId
const state = ref<CanalState>(getCanalState())
const canalFilter = ref<'all' | 'north' | 'south'>('all')
const selectedId = ref<string>(
  typeof querySurveyId === 'string' && querySurveyId
    ? querySurveyId
    : state.value.surveys[0]?.id ?? CANAL_SCENARIO.surveyId,
)
const claimActor = ref<string>(CANAL_SCENARIO.rechecker)
const errorMessage = ref('')
const noticeMessage = ref('')
const busy = ref(false)

const showReading = ref(false)
const readingForm = ref<{ sampleId: string; depth: string; recorder: string }>({
  sampleId: CANAL_SCENARIO.downstreamSampleId,
  depth: String(CANAL_SCENARIO.lateDownstreamDepth),
  recorder: CANAL_SCENARIO.canalRecorder,
})
const showTransfer = ref(false)
const transferForm = ref<{ sampleId: string; actor: string; title: string }>({
  sampleId: '',
  actor: CANAL_SCENARIO.transferActor,
  title: '',
})

const canalFilters = [
  { value: 'all' as const, label: '全部渠别' },
  { value: 'north' as const, label: '北渠' },
  { value: 'south' as const, label: '南渠' },
]

const fromGrowth = computed(() => route.query.from === 'growth')
const segments = computed<RouteSegment[]>(() => buildRouteSegments(state.value, canalFilter.value))
const allSegments = computed<RouteSegment[]>(() => buildRouteSegments(state.value, 'all'))
const selectedSurvey = computed<WaterSupplementSurvey | null>(
  () =>
    state.value.surveys.find((survey) => survey.id === selectedId.value || survey.code === selectedId.value) ??
    state.value.surveys[0] ??
    null,
)
const trace = computed(() => (selectedSurvey.value ? traceSurvey(state.value, selectedSurvey.value.id) : null))
const surveySamples = computed<PondingSample[]>(() => trace.value?.samples ?? [])
const readingSampleOptions = computed<PondingSample[]>(() => state.value.samples)
const transferSample = computed<PondingSample | null>(
  () => state.value.samples.find((sample) => sample.id === transferForm.value.sampleId) ?? null,
)

const mainSurvey = computed<WaterSupplementSurvey | null>(
  () => state.value.surveys.find((survey) => survey.id === CANAL_SCENARIO.surveyId) ?? null,
)
const mainUpSample = computed<PondingSample | null>(
  () => state.value.samples.find((sample) => sample.id === CANAL_SCENARIO.upstreamSampleId) ?? null,
)
const mainDownSample = computed<PondingSample | null>(
  () => state.value.samples.find((sample) => sample.id === CANAL_SCENARIO.downstreamSampleId) ?? null,
)
const mainDownClaim = computed(() => state.value.claims[CANAL_SCENARIO.downstreamMeasurementKey] ?? null)

const stats = computed(() => [
  { label: '路线批次', value: allSegments.value.length },
  { label: '已量积水点', value: state.value.samples.filter((sample) => sample.status === 'measured').length },
  { label: '待测渠口', value: state.value.samples.filter((sample) => sample.status === 'pending').length },
  { label: '补水勘查', value: state.value.surveys.length },
  { label: '唯一接手测量', value: Object.keys(state.value.claims).length },
])

watch(
  () => route.query.surveyId,
  (value) => {
    if (typeof value === 'string' && value) selectedId.value = value
  },
)

function applyResult(result: { ok: boolean; message: string; state: CanalState }): boolean {
  state.value = result.state
  if (!result.ok) {
    errorMessage.value = result.message
    noticeMessage.value = ''
    return false
  }
  errorMessage.value = ''
  noticeMessage.value = result.message
  return true
}

function selectSurvey(surveyId: string): void {
  selectedId.value = surveyId
  errorMessage.value = ''
  noticeMessage.value = ''
}

function claimFor(sample: PondingSample) {
  return state.value.claims[sample.measurementKey]
}

function gateName(gateId: string): string {
  return state.value.gates.find((gate) => gate.id === gateId)?.gateName ?? gateId
}

function batchCode(batchId: string): string {
  return state.value.batches.find((batch) => batch.id === batchId)?.code ?? batchId
}

function roleText(role: PondingSample['role']): string {
  if (role === 'upstream') return '上游'
  if (role === 'downstream') return '下游'
  return '中游'
}

function stageText(stage: string | undefined): string {
  if (stage === 'transfer') return '转办接手'
  if (stage === 'late-reading') return '后到读数复测'
  if (stage === 'recheck') return '复测接手'
  return '测量接手'
}

function pendingCount(survey: WaterSupplementSurvey): number {
  return state.value.samples.filter((sample) => sample.batchId === survey.batchId && sample.depthCm === null).length
}

function claimCount(survey: WaterSupplementSurvey): number {
  return Object.values(state.value.claims).filter((claim) => claim.surveyId === survey.id).length
}

function isNextPending(nodes: Array<{ sample: PondingSample }>, index: number): boolean {
  return nodes[index + 1]?.sample.depthCm === null
}

function openReading(sample?: PondingSample): void {
  const target =
    sample ??
    surveySamples.value.find((item) => item.status === 'pending') ??
    mainDownSample.value ??
    state.value.samples[0]
  readingForm.value = {
    sampleId: target?.id ?? CANAL_SCENARIO.downstreamSampleId,
    depth:
      target?.depthCm !== null && target?.depthCm !== undefined
        ? String(target.depthCm)
        : target?.id === CANAL_SCENARIO.downstreamSampleId
          ? String(CANAL_SCENARIO.lateDownstreamDepth)
          : '',
    recorder: target?.recorder ?? CANAL_SCENARIO.canalRecorder,
  }
  errorMessage.value = ''
  showReading.value = true
}

function submitReading(): void {
  const result = recordCanalReading({
    sampleId: readingForm.value.sampleId,
    depthCm: readingForm.value.depth,
    recorder: readingForm.value.recorder,
  })
  if (applyResult(result)) {
    showReading.value = false
    const sample = state.value.samples.find((item) => item.id === readingForm.value.sampleId)
    if (sample && selectedSurvey.value && sample.batchId !== selectedSurvey.value.batchId) {
      const survey = state.value.surveys.find((item) => item.batchId === sample.batchId)
      if (survey) selectedId.value = survey.id
    }
  }
}

function openTransfer(sample: PondingSample): void {
  transferForm.value = { sampleId: sample.id, actor: CANAL_SCENARIO.transferActor, title: '' }
  errorMessage.value = ''
  showTransfer.value = true
}

function submitTransfer(): void {
  const result = transferCanalSample({
    sampleId: transferForm.value.sampleId,
    actor: transferForm.value.actor,
    title: transferForm.value.title || undefined,
  })
  if (applyResult(result) && result.data) {
    showTransfer.value = false
    selectedId.value = result.data.id
  }
}

function claimSelected(): void {
  if (!selectedSurvey.value) return
  const result = claimCanalSurvey({
    surveyId: selectedSurvey.value.id,
    actor: claimActor.value,
    actorRole: '长势复测人',
  })
  applyResult(result)
}

function acceptSample(sample: PondingSample): void {
  if (!selectedSurvey.value) return
  const result = acceptCanalMeasurement({
    surveyId: selectedSurvey.value.id,
    sampleId: sample.id,
    actor: claimActor.value,
    actorRole: '长势复测人',
    stage: 'late-reading',
  })
  applyResult(result)
}

function receiveAndAcceptD(): void {
  const surveyId = selectedSurvey.value?.id ?? CANAL_SCENARIO.surveyId
  const actor = claimActor.value.trim() || CANAL_SCENARIO.rechecker
  const result = receiveLateReadingAndAccept({
    surveyId,
    sampleId: CANAL_SCENARIO.downstreamSampleId,
    depthCm: CANAL_SCENARIO.lateDownstreamDepth,
    recorder: CANAL_SCENARIO.canalRecorder,
    actor,
    actorRole: '长势复测人',
  })
  if (applyResult(result)) {
    selectedId.value = CANAL_SCENARIO.surveyId
  }
}

function completeRecheck(): void {
  if (!selectedSurvey.value) return
  const result = completeCanalRecheck({
    surveyId: selectedSurvey.value.id,
    actor: claimActor.value,
  })
  applyResult(result)
}

function resetDemo(): void {
  state.value = resetCanalDemo()
  selectedId.value = CANAL_SCENARIO.surveyId
  claimActor.value = CANAL_SCENARIO.rechecker
  errorMessage.value = ''
  noticeMessage.value = '已恢复题面初始状态：U=12 已转勘查，D=3 待测，北渠勘查等待陈苗领取。'
}

function runScenario(): void {
  busy.value = true
  try {
    const result = runNorthCanalScenario()
    state.value = result.state
    selectedId.value = CANAL_SCENARIO.surveyId
    claimActor.value = CANAL_SCENARIO.rechecker
    if (result.ok) {
      errorMessage.value = ''
      noticeMessage.value = result.message
    } else {
      errorMessage.value = result.message
      noticeMessage.value = ''
    }
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.canal-page { display: flex; flex-direction: column; gap: 16px; }
.canal-header { display: flex; justify-content: space-between; gap: 18px; align-items: flex-start; flex-wrap: wrap; }
.canal-title h2 { margin: 0 0 6px; }
.canal-title p { margin: 0; max-width: 820px; color: var(--muted); font-size: 13px; line-height: 1.7; }
.canal-header-actions { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }
.actor-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.actor-field input, .claim-actor input, .modal-field input, .modal-field select { min-height: 40px; border: 1px solid #9eafa4; border-radius: 7px; padding: 8px 10px; font: inherit; background: #fff; }
.actor-field input { width: 132px; }
.growth-entry-inline { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; background: #e7f0e4; border: 1px solid #b9cfb0; color: #244536; border-radius: 10px; padding: 12px 14px; font-size: 13px; }
.canal-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; }
.canal-stat-card { background: #fff; border: 1px solid var(--border); border-top: 3px solid #708c70; border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 4px; }
.canal-stat-card span { color: var(--muted); font-size: 12px; }
.canal-stat-card strong { font: 600 25px/1.2 "IBM Plex Mono", monospace; }
.canal-alert { margin: 0; border-radius: 8px; padding: 10px 12px; font-size: 13px; }
.canal-alert.error { background: #fef3f2; border: 1px solid #fecdca; color: #b42318; }
.canal-alert.success { background: #ecfdf3; border: 1px solid #abefc6; color: #067647; }
.scenario-strip { display: grid; grid-template-columns: 1fr auto; gap: 14px; align-items: center; background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
.scenario-steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
.scenario-steps li { position: relative; padding: 10px 10px 10px 12px; border-left: 3px solid #cbd5e1; background: #f8faf8; border-radius: 8px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.scenario-steps li.done { border-left-color: #2f7d5b; background: #eef7f1; }
.scenario-steps b { font-size: 12px; color: #244536; white-space: nowrap; }
.scenario-steps span { font-size: 11px; color: var(--muted); line-height: 1.45; }
.scenario-actions { display: flex; flex-direction: column; gap: 8px; }
.route-map-card, .survey-list-panel, .survey-detail-panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; }
.route-map-card { padding: 16px; }
.map-toolbar { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; }
.map-toolbar h3 { margin: 0; font-size: 18px; }
.filter-tabs { display: flex; gap: 6px; background: #eef2ee; border-radius: 999px; padding: 3px; }
.filter-tab { border: 0; background: transparent; border-radius: 999px; padding: 7px 14px; cursor: pointer; font: inherit; font-size: 13px; color: #50665e; }
.filter-tab.active { background: #175849; color: #fff; font-weight: 700; }
.map-legend { display: flex; flex-wrap: wrap; gap: 14px; margin: 10px 0 14px; color: var(--muted); font-size: 12px; }
.legend-item { display: inline-flex; align-items: center; gap: 6px; }
.legend-swatch { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
.legend-swatch.measured { background: #2f7d5b; }
.legend-swatch.pending { background: #fff; border: 2px dashed #b45309; }
.legend-line { width: 22px; height: 0; border-top: 2px solid #708c70; display: inline-block; }
.segment-card { border: 1px solid #d7e1d9; border-radius: 12px; padding: 14px; margin-bottom: 14px; background: linear-gradient(180deg, #fbfdfb, #fff); }
.segment-card:last-child { margin-bottom: 0; }
.segment-header { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; flex-wrap: wrap; margin-bottom: 12px; }
.segment-header h4 { margin: 0 0 4px; font-size: 16px; }
.segment-subtitle { color: var(--muted); font-size: 12px; }
.segment-badge { border-radius: 999px; padding: 5px 11px; font-size: 12px; font-weight: 700; white-space: nowrap; }
.segment-badge.complete { background: #e7f4ec; color: #176b45; }
.segment-badge.pending { background: #fff4e5; color: #9a5b06; border: 1px solid #f0c987; }
.route-track { display: flex; align-items: stretch; gap: 0; overflow-x: auto; padding: 4px 2px 10px; }
.route-node { flex: 0 0 218px; border-radius: 12px; padding: 13px; border: 2px solid #b7d0c1; background: #f7fbf8; display: flex; flex-direction: column; gap: 5px; min-height: 236px; }
.route-node.is-pending { border-style: dashed; border-color: #d09a45; background: #fffaf0; }
.route-node.is-measured { box-shadow: 0 6px 18px rgb(23 88 73 / 8%); }
.node-flow { font-size: 11px; color: #50665e; font-weight: 700; letter-spacing: .04em; }
.node-gate { font-size: 15px; font-weight: 800; color: #192e27; }
.node-code { font-size: 11px; color: var(--muted); min-height: 30px; }
.node-depth { display: flex; align-items: baseline; gap: 5px; margin: 2px 0; }
.node-depth strong { font: 800 28px/1.1 "IBM Plex Mono", monospace; color: #175849; }
.node-depth span { color: var(--muted); font-size: 12px; }
.is-pending .node-depth strong.pending-mark { color: #b45309; font-size: 24px; }
.pending-mark { display: inline-block; border: 1.5px dashed #b45309; color: #9a5b06; background: #fff7e8; border-radius: 6px; padding: 2px 8px; font-weight: 800; }
.node-meta { font-size: 11px; color: var(--muted); line-height: 1.45; }
.node-actions { margin-top: auto; display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.claimed-link { color: #64748b !important; cursor: not-allowed; min-height: auto; text-align: left; }
.route-connector { flex: 0 0 74px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; color: #2f7d5b; }
.connector-label { writing-mode: vertical-rl; font-size: 10px; color: #708c70; letter-spacing: .12em; }
.connector-arrow { font-size: 28px; line-height: 1; font-weight: 800; }
.route-connector.is-dashed { color: #b45309; }
.route-connector.is-dashed .connector-arrow { border-top: 0; }
.survey-workspace { display: grid; grid-template-columns: minmax(260px, 340px) minmax(0, 1fr); gap: 16px; align-items: start; }
.survey-list-panel { padding: 14px; max-height: none; }
.panel-title { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.panel-title h3 { margin: 0; font-size: 17px; }
.count-bubble { background: #e6ede7; color: #344e40; border-radius: 999px; padding: 2px 9px; font-size: 12px; font-weight: 700; }
.survey-card { width: 100%; text-align: left; border: 1px solid var(--border); background: #fbfdfb; border-radius: 10px; padding: 12px; margin-bottom: 10px; cursor: pointer; font: inherit; display: flex; flex-direction: column; gap: 7px; }
.survey-card.active { border-color: #175849; box-shadow: 0 0 0 2px rgb(23 88 73 / 14%); background: #f1f7f3; }
.survey-card-code { font: 700 12px "IBM Plex Mono", monospace; color: #175849; }
.survey-card strong { font-size: 14px; line-height: 1.4; }
.survey-card-meta { display: flex; justify-content: space-between; gap: 8px; align-items: center; font-size: 12px; color: var(--muted); }
.survey-card small { color: var(--muted); font-size: 11px; }
.status-pill { border-radius: 999px; padding: 2px 8px; font-weight: 700; background: #eef2f7; color: #475467; }
.status-pill[data-status="待领取"] { background: #fff4e5; color: #9a5b06; }
.status-pill[data-status="勘查中"] { background: #e8f0fe; color: #1d4ed8; }
.status-pill[data-status="待复测"] { background: #f3e8ff; color: #7e22ce; }
.status-pill[data-status="已完成"] { background: #e7f4ec; color: #176b45; }
.survey-detail-panel { padding: 18px; min-width: 0; }
.empty-detail { color: var(--muted); display: grid; place-items: center; min-height: 220px; }
.detail-header { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; border-bottom: 1px solid var(--border); padding-bottom: 14px; margin-bottom: 14px; }
.detail-code { font: 700 12px "IBM Plex Mono", monospace; color: #175849; margin-bottom: 4px; }
.detail-header h3 { margin: 0 0 6px; font-size: 21px; }
.detail-header p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.65; max-width: 720px; }
.growth-back { white-space: nowrap; text-decoration: none; }
.claim-panel { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: #f4f8f5; border: 1px solid #d3e0d7; border-radius: 10px; padding: 12px; margin-bottom: 16px; }
.claim-actor { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #344e40; }
.claim-actor input { width: 130px; min-height: 38px; }
.claim-hint { flex-basis: 100%; color: var(--muted); font-size: 12px; }
.claimed-info { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 220px; font-size: 13px; }
.claimed-info span { color: var(--muted); font-size: 12px; }
.detail-section-title { margin: 18px 0 10px; font-size: 16px; }
.sample-table { width: 100%; border-collapse: collapse; background: #fff; }
.sample-table th, .sample-table td { border-bottom: 1px solid var(--border); padding: 10px; font-size: 13px; text-align: left; vertical-align: top; }
.sample-table th { background: #e6ede7; color: #344e40; white-space: nowrap; }
.sample-table td small { display: block; color: var(--muted); font-size: 11px; margin-top: 3px; line-height: 1.45; }
.depth-cell.depth-measured { font-weight: 800; color: #175849; white-space: nowrap; }
.depth-cell.depth-pending { color: #9a5b06; }
.muted { color: var(--muted); font-size: 12px; }
.late-d-panel { margin-top: 16px; border: 1px solid #ead9b8; background: #fffdf7; border-radius: 12px; padding: 14px; }
.late-d-panel h4 { margin: 0 0 8px; }
.late-d-panel p { margin: 0 0 10px; font-size: 13px; line-height: 1.6; }
.late-d-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.d-trace-result { margin-top: 12px; padding: 10px 12px; border-radius: 8px; background: #eef7f1; border: 1px solid #b9dcc8; color: #1d4b38; font-size: 13px; line-height: 1.7; }
.trace-timeline { list-style: none; margin: 0; padding: 0; border-left: 2px solid #cbd5e1; }
.trace-event { display: grid; grid-template-columns: 132px 1fr; gap: 12px; padding: 0 0 14px 14px; position: relative; }
.trace-event::before { content: ''; position: absolute; left: -7px; top: 4px; width: 12px; height: 12px; border-radius: 50%; background: #175849; border: 2px solid #fff; box-shadow: 0 0 0 1px #175849; }
.trace-event time { font: 600 11px/1.5 "IBM Plex Mono", monospace; color: var(--muted); padding-top: 2px; }
.trace-event strong { font-size: 13px; }
.event-role { color: var(--muted); font-size: 12px; }
.trace-event p { margin: 3px 0 0; font-size: 13px; line-height: 1.6; }
.canal-modal { width: min(520px, 100%); }
.modal-field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 12px; font-size: 13px; color: #344e40; }
.modal-field input, .modal-field select { width: 100%; }
.modal-tip { background: #fff7e8; border: 1px solid #f0d9a8; color: #8a5205; border-radius: 8px; padding: 9px 11px; font-size: 12px; line-height: 1.6; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.transfer-summary { background: #f1f7f3; border: 1px solid #cfe0d5; border-radius: 9px; padding: 11px 12px; margin-bottom: 12px; display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.transfer-summary span { color: var(--muted); font-size: 12px; }
@media (max-width: 1100px) {
  .survey-workspace { grid-template-columns: 1fr; }
  .scenario-strip { grid-template-columns: 1fr; }
  .scenario-actions { flex-direction: row; }
  .scenario-actions .btn { flex: 1; }
}
@media (max-width: 720px) {
  .scenario-steps { grid-template-columns: 1fr; }
  .canal-header-actions { width: 100%; }
  .actor-field { flex: 1; }
  .actor-field input { width: 100%; }
  .route-node { flex-basis: 190px; min-height: 220px; }
  .route-connector { flex-basis: 46px; }
  .trace-event { grid-template-columns: 1fr; gap: 3px; }
  .claim-panel { align-items: stretch; }
  .claim-actor { width: 100%; }
  .claim-actor input { flex: 1; }
}
</style>
