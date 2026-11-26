import './style.css'
import { parsePartsSpec, type PartsSpec } from './assembly'
import { parseCameraShots, type CameraShot } from './cameraRig'
import { createVehicleViewer, type VehicleViewer } from './scene'
import { createAnnotations } from './annotations'
import { parseConfiguratorConfig, type ConfiguratorConfig } from './paint'

const stage = document.querySelector<HTMLElement>('#stage')!
const story = document.querySelector<HTMLElement>('#story')!
const loading = document.querySelector<HTMLElement>('#loading')!
const loadingBar = document.querySelector<HTMLElement>('#loading-bar')!
const loadingValue = document.querySelector<HTMLElement>('#loading-value')!
const currentLabel = document.querySelector<HTMLElement>('#screen-current')!
const configPanel = document.querySelector<HTMLElement>('#config-panel')!

const english = new URLSearchParams(window.location.search).get('lang') === 'en'
document.documentElement.lang = english ? 'en' : 'zh-CN'
document.title = english ? 'JDV9382TDP · Ouyang Jude' : 'JDV9382TDP · 欧阳聚德'
if (english) {
  document.querySelector<HTMLElement>('.brand__name')!.textContent = 'OUYANG JUDE'
  const inquiry = document.querySelector<HTMLAnchorElement>('.inquiry')!
  inquiry.textContent = 'Enquire'
  inquiry.href = '/configurator.html?model=JDV9382TDP'
  document.querySelector<HTMLElement>('.loading__label span')!.textContent = 'Loading vehicle model'
  document.querySelector<HTMLElement>('.bottom-progress')!.setAttribute('aria-label', 'Assembly progress')
  document.querySelector<HTMLElement>('.scroll-hint__mouse')!.textContent = 'Scroll down to continue assembly'
  document.querySelector<HTMLElement>('.scroll-hint__touch')!.textContent = 'Swipe up to continue assembly'
  document.querySelector<HTMLElement>('#config-panel')!.setAttribute('aria-label', 'Body colour selection')
}
const backgroundMode = import.meta.env.DEV && new URLSearchParams(window.location.search).get('bg') === 'navy' ? 'navy' : 'studio'
document.body.dataset.bg = backgroundMode

let viewer: VehicleViewer | null = null
let activeScreen = -1
let screenPosition = 0
let scrollFrame = 0
let configurator: ConfiguratorConfig | null = null
let panelVisible = false
const selectedColors = new Map<string, string>()
const annotations = createAnnotations(() => viewer)

function englishColorName(color: ConfiguratorConfig['colors'][number]) {
  const names: Record<string, string> = {
    ral3020: 'Jude Red', ral3000: 'Flame Red', ral2017: 'Traffic Orange', ral1007: 'Narcissus Yellow',
    ral9016: 'Traffic White', ral7040: 'Window Grey', ral5012: 'Light Blue', ral5002: 'Ultramarine Blue',
    ral6016: 'Turquoise Green', ral9005: 'Jet Black', other: 'Other',
  }
  if (color.id === 'custom') return color.name
  return names[color.id] ?? color.name
}

function groupLabel(id: string) {
  if (!english) return id === 'body' ? '车架 / 鹅颈 / 货台' : '侧护板'
  return id === 'body' ? 'Frame / gooseneck / deck' : 'Side guards'
}

function updateConfiguratorLinks() {
  if (!configurator) return
  const url = new URL(configurator.links.configurator, window.location.origin)
  const legacyPaint: Record<string, string> = {
    ral3020: 'jude-red', ral3000: 'flame-red', ral2017: 'orange', ral1007: 'jude-yellow', ral9016: 'white',
    ral7040: 'silver', ral5012: 'light-blue', ral5002: 'dongyue-blue', ral6016: 'green', ral9005: 'black',
  }
  for (const group of configurator.groups) {
    const color = configurator.colors.find(item => item.id === selectedColors.get(group.id))!
    const parameter = group.id === 'body' ? 'body' : 'sideGuard'
    url.searchParams.set(parameter + 'Color', color.ral || color.id)
    if (color.hex) url.searchParams.set(parameter + 'ColorHex', color.hex.toUpperCase())
    if (group.id === 'body') {
      const oldPaint = legacyPaint[color.id]
      if (oldPaint) url.searchParams.set('paint', oldPaint)
      else if (color.id === 'custom') {
        url.searchParams.set('paint', 'custom')
        url.searchParams.set('customColor', color.hex!.replace('#', '').toUpperCase())
      } else url.searchParams.delete('paint')
    }
  }
  url.searchParams.set('source', '3d-assembly')
  configPanel.querySelector<HTMLAnchorElement>('[data-more]')!.href = url.href
  const inquiryUrl = new URL(url)
  inquiryUrl.searchParams.set('inquiry', '1')
  configPanel.querySelector<HTMLAnchorElement>('[data-inquiry]')!.href = inquiryUrl.href
}

function syncPaintControls() {
  if (!configurator) return
  for (const group of configurator.groups) {
    const selected = selectedColors.get(group.id)
    const color = configurator.colors.find(item => item.id === selected)!
    const output = configPanel.querySelector<HTMLOutputElement>('[data-color-name="' + group.id + '"]')
    if (output) output.value = english ? (englishColorName(color) + ' ' + (color.ral || '')).trim() : color.value
    configPanel.querySelectorAll<HTMLButtonElement>('button[data-group="' + group.id + '"]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.color === selected))
    })
  }
  const custom = Array.from(selectedColors.values()).includes('other')
  const note = configPanel.querySelector<HTMLElement>('[data-custom-note]')
  if (note) {
    note.hidden = !custom
    note.textContent = english ? '“Other” does not change the model colour. Please confirm the paint card when requesting a quote.' : '「其他」不改变当前车身，请在询价时备注颜色。'
  }
  configPanel.dataset.customColor = String(custom)
  updateConfiguratorLinks()
}

function buildConfigurator(config: ConfiguratorConfig) {
  configurator = config
  config.groups.forEach(group => { if (!selectedColors.has(group.id)) selectedColors.set(group.id, config.defaultColor) })
  configPanel.innerHTML = `
    <header class="config-panel__header">
      <div><span class="config-panel__step">${english ? '08 / COLOUR' : '08 / 选配'}</span><h2>${english ? 'Body colours' : '车身配色'}</h2></div>
      <button class="config-panel__reset" type="button" data-reset>${english ? 'Reassemble' : '重新拼装'}</button>
    </header>
    <p class="config-panel__hint">${english ? 'Drag the vehicle to see it from different angles' : '拖动车身，查看不同角度'}</p>
    <div class="config-panel__groups"></div>
    <p class="config-panel__custom-note" data-custom-note hidden></p>
    <footer class="config-panel__actions">
      <a class="config-panel__more" data-more href="/configurator.html?model=JDV9382TDP">${english ? 'More options' : '更多配置'} <span aria-hidden="true">↗</span></a>
      <a class="config-panel__inquiry" data-inquiry href="/configurator.html?model=JDV9382TDP">${english ? 'Enquire' : '询价'}</a>
    </footer>`
  const groups = configPanel.querySelector<HTMLElement>('.config-panel__groups')!
  for (const group of config.groups) {
    const section = document.createElement('section')
    section.className = 'paint-group'
    section.dataset.paintGroup = group.id
    const header = document.createElement('div')
    header.className = 'paint-group__header'
    const title = document.createElement('h3')
    title.textContent = groupLabel(group.id)
    const output = document.createElement('output')
    output.dataset.colorName = group.id
    output.setAttribute('aria-live', 'polite')
    header.append(title, output)
    const swatches = document.createElement('div')
    swatches.className = 'paint-group__swatches'
    swatches.setAttribute('role', 'group')
    swatches.setAttribute('aria-label', groupLabel(group.id))
    for (const color of config.colors) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = color.id === 'other' ? 'paint-swatch paint-swatch--other' : 'paint-swatch'
      button.dataset.group = group.id
      button.dataset.color = color.id
      button.style.setProperty('--swatch', color.displayHex || 'transparent')
      const displayName = english ? englishColorName(color) : color.name
      const colorDetail = english ? (displayName + ' ' + (color.ral || '')).trim() : color.value
      button.setAttribute('aria-label', groupLabel(group.id) + ': ' + colorDetail)
      button.title = colorDetail
      const chip = document.createElement('span')
      chip.className = 'paint-swatch__chip'
      chip.setAttribute('aria-hidden', 'true')
      if (color.id === 'other') chip.textContent = '?'
      const name = document.createElement('span')
      name.className = 'paint-swatch__name'
      name.textContent = displayName
      button.append(chip, name)
      if (color.ral) {
        const ral = document.createElement('span')
        ral.className = 'paint-swatch__ral'
        ral.textContent = color.ral
        button.append(ral)
      }
      button.addEventListener('click', () => {
        selectedColors.set(group.id, color.id)
        viewer?.setPaintGroup(group.id, color.id)
        syncPaintControls()
      })
      swatches.append(button)
    }
    section.append(header, swatches)
    groups.append(section)
  }
  configPanel.querySelector<HTMLButtonElement>('[data-reset]')!.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  })
  syncPaintControls()
}

function setConfiguratorVisible(visible: boolean) {
  if (visible === panelVisible) return
  panelVisible = visible
  configPanel.classList.toggle('is-visible', visible)
  configPanel.setAttribute('aria-hidden', String(!visible))
  configPanel.inert = !visible
  document.body.classList.toggle('is-configuring', visible)
}

function buildStory(spec: PartsSpec) {
  spec.screens.forEach(screen => {
    const section = document.createElement('section')
    section.className = 'story-step'
    section.id = `screen-${screen.index}`
    section.dataset.screen = String(screen.index)
    story.append(section)
  })
}

function updateScroll() {
  scrollFrame = 0
  if (window.scrollY > 2) document.body.classList.add('has-scrolled')
  const firstScreen = story.querySelector<HTMLElement>('.story-step')
  if (!firstScreen) return
  const screenHeight = firstScreen.getBoundingClientRect().height || window.innerHeight
  screenPosition = Math.min(7, Math.max(0, window.scrollY / screenHeight))
  const nextActive = Math.min(7, Math.round(screenPosition))
  const configuring = screenPosition >= 6.995
  viewer?.setScreenPosition(screenPosition)
  setConfiguratorVisible(configuring)
  document.body.classList.toggle('is-final-screen', configuring)
  stage.dataset.screenPosition = screenPosition.toFixed(3)
  document.documentElement.style.setProperty('--story-progress', String(screenPosition / 7))

  if (nextActive === activeScreen) return
  activeScreen = nextActive
  stage.dataset.activeScreen = String(activeScreen)
  currentLabel.textContent = String(activeScreen + 1).padStart(2, '0')
  story.querySelectorAll<HTMLElement>('.story-step').forEach((section, index) => {
    section.classList.toggle('is-active', index === activeScreen)
  })
}

function requestScrollUpdate() {
  if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll)
}

async function start() {
  try {
    const base = import.meta.env.BASE_URL
    const [response, shotsResponse, configResponse] = await Promise.all([
      fetch(`${base}parts-spec.json`),
      fetch(`${base}camera-shots.json`),
      fetch(`${base}configurator.json`),
    ])
    if (!response.ok) throw new Error(`parts-spec.json 加载失败：HTTP ${response.status}`)
    if (!shotsResponse.ok) throw new Error(`camera-shots.json 加载失败：HTTP ${shotsResponse.status}`)
    if (!configResponse.ok) throw new Error(`configurator.json 加载失败：HTTP ${configResponse.status}`)
    const spec = parsePartsSpec(await response.json())
    const shotsFile = parseCameraShots(await shotsResponse.json())
    const config = parseConfiguratorConfig(await configResponse.json())
    const query = new URLSearchParams(window.location.search)
    const customHexRaw = query.get('customColor')
    const customHex = customHexRaw && /^(?:#)?[0-9a-f]{6}$/i.test(customHexRaw) ? '#' + customHexRaw.replace('#', '').toUpperCase() : null
    if (customHex) config.colors.push({ id: 'custom', name: english ? 'Custom colour' : '自定义颜色', ral: '', value: english ? 'Custom colour' : '自定义颜色', displayHex: customHex, hex: customHex })
    const legacyPaint = query.get('paint')
    const legacyIds: Record<string, string> = {
      'jude-red': 'ral3020', 'flame-red': 'ral3000', orange: 'ral2017', 'jude-yellow': 'ral1007', white: 'ral9016',
      silver: 'ral7040', 'light-blue': 'ral5012', 'dongyue-blue': 'ral5002', green: 'ral6016', black: 'ral9005', custom: 'custom',
    }
    function resolveQueryColor(rawValues: Array<string | null>) {
      for (const rawValue of rawValues) {
        if (!rawValue) continue
        const raw = legacyIds[rawValue.toLowerCase()] ?? rawValue
        const match = config.colors.find(color => [color.id, color.ral, color.name, color.value, color.hex, color.displayHex].some(value => value && value.toLowerCase() === raw.toLowerCase()))
        if (match) return match.id
        const hex = /^(?:#)?[0-9a-f]{6}$/i.test(raw) ? '#' + raw.replace('#', '').toUpperCase() : null
        const byHex = hex && config.colors.find(color => color.hex?.toUpperCase() === hex || color.displayHex?.toUpperCase() === hex)
        if (byHex) return byHex.id
      }
      return null
    }
    if (legacyPaint) {
      const selected = resolveQueryColor([legacyPaint, customHex])
      if (selected) config.groups.forEach(group => selectedColors.set(group.id, selected))
    }
    for (const group of config.groups) {
      const prefix = group.id === 'body' ? 'body' : 'sideGuard'
      const selected = resolveQueryColor([query.get(prefix + 'Color'), query.get(prefix + 'ColorHex')])
      if (selected) selectedColors.set(group.id, selected)
    }
    buildConfigurator(config)
    buildStory(spec)
    updateScroll()

    viewer = await createVehicleViewer({
      surface: stage,
      modelUrl: "/assets/models/plan133-r14/v14-parts.glb.gz",
      spec,
      shotsFile,
      configurator: config,
      backgroundMode,
      onProgress(progress) {
        const percent = Math.round(progress * 100)
        loadingBar.style.transform = `scaleX(${progress})`
        loadingValue.textContent = String(percent).padStart(2, '0')
        if (progress === 1) {
          loading.classList.add('is-complete')
          window.setTimeout(() => loading.remove(), 500)
        }
      },
      onModeChange(mode) {
        document.body.dataset.cameraMode = mode
      },
    })
    selectedColors.forEach((colorId, groupId) => viewer?.setPaintGroup(groupId, colorId))
    updateScroll()
  } catch (error) {
    stage.dataset.modelState = 'error'
    loading.classList.add('has-error')
    loading.querySelector('.loading__label span')!.textContent = error instanceof Error ? error.message : (english ? 'The model failed to load' : '原型加载失败')
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.textContent = english ? 'Reload' : '重新加载'
    retry.addEventListener('click', () => window.location.reload())
    loading.append(retry)
  }
}

window.addEventListener('scroll', requestScrollUpdate, { passive: true })
window.addEventListener('resize', requestScrollUpdate, { passive: true })

declare global {
  interface Window {
    __OYJD_PROTOTYPE__: {
      getState: () => Record<string, unknown> | null
      getPartProjection: (name: string) => ReturnType<VehicleViewer['getPartProjection']> | null
      getModelProjection: () => ReturnType<VehicleViewer['getModelProjection']> | null
      setReferenceShot: (shot: CameraShot) => void
    }
  }
}

if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('verify') === '1') {
  window.__OYJD_PROTOTYPE__ = {
    getState: () => viewer ? { ...viewer.getState(), activeScreen, screenPosition, panelVisible, annotation: annotations.getState() } : null,
    getPartProjection: name => viewer?.getPartProjection(name) ?? null,
    getModelProjection: () => viewer?.getModelProjection() ?? null,
    setReferenceShot: shot => viewer?.setReferenceShot(shot),
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    annotations.dispose()
    viewer?.dispose()
  })
}

start()
