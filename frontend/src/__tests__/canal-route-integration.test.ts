import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import App from '@/App.vue'
import router from '@/router'
import { resetCanalDemo } from '@/api/canal-service'
import { CANAL_SCENARIO } from '@/data/canal-seed'

describe('actual app router integration', () => {
  beforeEach(() => resetCanalDemo())

  it('从侧边栏 /canal 渲染渠系页并完成题面接续', async () => {
    await router.push('/canal')
    await router.isReady()
    const wrapper = mount(App, { global: { plugins: [router] } })
    await Promise.resolve()
    await Promise.resolve()

    expect(wrapper.find('[data-testid="canal-route-page"]').exists()).toBe(true)
    expect(wrapper.find('a.nav-item[href="/canal"]').text()).toContain('渠系补水简图')

    await wrapper.find('[data-testid="claim-survey-button"]').trigger('click')
    await wrapper.find('[data-testid="receive-accept-d-button"]').trigger('click')
    await Promise.resolve()

    expect(wrapper.find(`[data-testid="route-node-${CANAL_SCENARIO.downstreamSampleId}"]`).attributes('data-depth')).toBe('3')
    expect(wrapper.find('[data-testid="d-owner-trace"]').text()).toContain(CANAL_SCENARIO.rechecker)
  })
})
