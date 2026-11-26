import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { AssemblyTimeline, type PartsSpec } from './assembly'
import { applyStudio } from './three-studio'
import { CameraRig, type CameraMode, type CameraShot, type CameraShotsFile } from './cameraRig'
import { PartRevealManager, loadDisplayEdges, loadAdditionalFullEdges } from './reveal'
import { PROTOTYPE_CONFIG } from './config'
import { createStudioPipeline } from './studio'
import { PaintController, type ConfiguratorConfig } from './paint'

interface ViewerOptions {
  surface: HTMLElement
  modelUrl: string
  spec: PartsSpec
  shotsFile: CameraShotsFile
  configurator: ConfiguratorConfig
  backgroundMode: 'studio' | 'navy'
  onProgress: (progress: number) => void
  onModeChange: (mode: CameraMode) => void
}

async function fetchModel(url: string, onProgress: (progress: number) => void) {
  if (url.endsWith('.glb.gz') && typeof DecompressionStream === 'undefined') return fetchModel(url.slice(0, -3), onProgress)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`模型加载失败：HTTP ${response.status}`)
  const total = Number(response.headers.get('content-length')) || 2969336
  if (!response.body) {
    const data = await response.arrayBuffer()
    if (!url.endsWith('.glb.gz')) return data
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.length
    onProgress(Math.min(0.9, received / total * 0.9))
  }
  const data = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    data.set(chunk, offset)
    offset += chunk.length
  }
  if (url.endsWith('.glb.gz')) return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  return data.buffer
}
export async function createVehicleViewer({ surface, modelUrl, spec, shotsFile, configurator, backgroundMode, onProgress, onModeChange }: ViewerOptions) {
  const scene = new THREE.Scene()
  scene.background = null
  const camera = new THREE.PerspectiveCamera(35, 1, 0.2, 100)
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1
  renderer.localClippingEnabled = true
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  renderer.setClearColor(0x000000, 0)
  const canvas = renderer.domElement
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'JDV9382TDP low-bed semi-trailer assembly and paint configurator. Scroll to assemble, then drag to rotate and choose colours.' : 'JDV9382TDP 三维悬浮拼装与原地选配。滚动拼装，最后一屏拖动环绕并按分区换色。')
  surface.replaceChildren(canvas)

  onProgress(0.02)
  const data = await fetchModel(modelUrl, onProgress)
  onProgress(0.94)
  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  const gltf = await loader.parseAsync(data, new URL('.', new URL(modelUrl, window.location.href)).href)
  const root = new THREE.Group()
  root.name = 'JDV9382TDP_V14_PARTS'
  const model = gltf.scene
  root.add(model)
  scene.add(root)

  const replacements = new Map<THREE.Material, THREE.Material>()
  let triangleCount = 0
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    triangleCount += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3
    object.castShadow = true
    object.receiveShadow = true
    const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material]
    const prepared = sourceMaterials.map(source => {
      const cached = replacements.get(source)
      if (cached) return cached
      let material: THREE.MeshStandardMaterial = source as THREE.MeshStandardMaterial
      if (material.name === 'rubber_tires') {
        material.color.set('#1c1d1f')
        material.roughness = 0.94
        material.metalness = 0
      }
      if (material.name === 'metal_rims') {
        material.metalness = 0.74
        material.roughness = 0.34
      }
      if (material.name.startsWith('brand_')) {
        object.castShadow = false
        material.roughness = 0.8
      }
      replacements.set(source, material)
      return material
    })
    object.material = Array.isArray(object.material) ? prepared : prepared[0]
  })

  const studioPreset = await applyStudio({ renderer, scene, model, baseUrl: '/assets/studio/' })
  scene.background = null
  const paint = new PaintController(model, configurator)
  const navyRimLight = new THREE.RectAreaLight('#b9d1ff', 0, 7, 2.5)
  navyRimLight.name = 'NavyConfiguratorRim'
  navyRimLight.position.set(3.5, 4.5, -4.5)
  navyRimLight.lookAt(0, 1.1, 0)
  scene.add(navyRimLight)
  const studioLightBaselines = new Map<string, number>([['KeySoftbox', 12], ['RimSoftbox', 18], ['FrontFill', 5]])

  const initialBox = new THREE.Box3().setFromObject(model)
  if (initialBox.isEmpty()) throw new Error('模型没有可显示的网格')
  const initialCenter = initialBox.getCenter(new THREE.Vector3())
  model.position.set(-initialCenter.x, -initialBox.min.y + PROTOTYPE_CONFIG.model.suspensionHeight, -initialCenter.z)
  root.updateMatrixWorld(true)
  const assembledBounds = new THREE.Box3().setFromObject(root)
  const center = assembledBounds.getCenter(new THREE.Vector3())

  const assembly = new AssemblyTimeline(spec)
  const registeredParts = assembly.bindParts(root)
  assembly.hideSmallPartsWhenExploded(['landing_legs', 'side_guard_L', 'side_guard_R'])
  assembly.setScreenPosition(0)
  root.updateMatrixWorld(true)
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const edgeManifestUrl = new URL('./edges/manifest.json', new URL(modelUrl, window.location.href)).href
  const emptyEdges = new Map(Object.keys(spec.explode.parts).map(name => [name, { display: new ArrayBuffer(0), full: new ArrayBuffer(0) }]))
  const reveal = new PartRevealManager(root, spec, paint, groundPlane, emptyEdges)
  reveal.setIntroProgress(0)
  reveal.setScreenPosition(0)
  let displayEdgesPromise: Promise<Map<string, { display: ArrayBuffer; full: ArrayBuffer }>> | null = null
  const fullEdgesRequested = new Set<string>()
  function loadDisplayEdgesAfterPaint() {
    if (!displayEdgesPromise) {
      displayEdgesPromise = new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        .then(() => loadDisplayEdges(spec, edgeManifestUrl, false))
        .then(edges => { reveal.setEdges(edges); surface.dataset.edgeState = 'display-ready'; return edges })
        .catch(error => { surface.dataset.edgeState = 'display-error'; console.warn('Progressive display edges unavailable', error); return new Map() })
    }
    return displayEdgesPromise
  }
  function requestFullEdges(position: number) {
    const screen = Math.floor(position)
    if (screen < 2) return
    let names: string[]
    if (screen === 2) names = ['gooseneck']
    else if (screen === 3) names = ['main_frame', 'deck_plate']
    else if (screen === 4) names = Object.keys(spec.explode.parts).filter(name => name.startsWith('axle_'))
    else if (screen === 5) names = ['ramp_L', 'ramp_R', 'tail_plate']
    else names = Object.keys(spec.explode.parts)
    names = names.filter(name => name in spec.explode.parts && !fullEdgesRequested.has(name))
    if (!names.length) return
    names.forEach(name => fullEdgesRequested.add(name))
    void loadDisplayEdgesAfterPaint()
      .then(display => loadAdditionalFullEdges(edgeManifestUrl, names, display))
      .then(edges => { reveal.setEdges(edges); surface.dataset.edgeState = 'detail-ready' })
      .catch(error => { names.forEach(name => fullEdgesRequested.delete(name)); surface.dataset.edgeState = 'detail-error'; console.warn('Progressive detail edges unavailable', error) })
  }

  const paintWhitelist = new Map(configurator.groups.flatMap(group => group.parts.map(part => [part.name, new Set(part.materials)])))
  function getProtectedMaterials() {
    const protectedMaterials: { part: string; material: string; color: string; textured: boolean }[] = []
    for (const name of Object.keys(spec.explode.parts)) {
      const object = root.getObjectByName(name)
      if (!object) continue
      object.traverse(child => {
        if (!(child instanceof THREE.Mesh)) return
        let ancestor = child.parent
        while (ancestor && ancestor !== object) {
          if (ancestor.name.endsWith('_WIRE')) return
          ancestor = ancestor.parent
        }
        const materials = Array.isArray(child.material) ? child.material : [child.material]
        for (const material of materials) {
          if (paintWhitelist.get(name)?.has(material.name)) continue
          const standard = material as THREE.MeshStandardMaterial
          protectedMaterials.push({
            part: name,
            material: material.name,
            color: standard.color ? `#${standard.color.getHexString()}` : '',
            textured: Boolean(standard.map),
          })
        }
      })
    }
    return protectedMaterials.sort((a, b) => `${a.part}/${a.material}/${a.color}`.localeCompare(`${b.part}/${b.material}/${b.color}`))
  }
  const initialProtectedMaterials = getProtectedMaterials()
  const initialProtectedSignature = JSON.stringify(initialProtectedMaterials)
  let protectedMaterials = initialProtectedMaterials

  const shadowCanvas = document.createElement('canvas')
  shadowCanvas.width = shadowCanvas.height = 256
  const context = shadowCanvas.getContext('2d')!
  const gradient = context.createRadialGradient(128, 128, 12, 128, 128, 126)
  gradient.addColorStop(0, 'rgba(58,63,69,0.24)')
  gradient.addColorStop(0.55, 'rgba(58,63,69,0.1)')
  gradient.addColorStop(1, 'rgba(58,63,69,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 256, 256)
  const shadowTexture = new THREE.CanvasTexture(shadowCanvas)
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry((assembledBounds.max.x - assembledBounds.min.x) * 1.25, 7),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
  )
  contactShadow.rotation.x = -Math.PI / 2
  contactShadow.position.set(center.x, 0.002, center.z)
  contactShadow.renderOrder = 1
  scene.add(contactShadow)

  const rig = new CameraRig({ surface, camera, shotsFile, onModeChange })
  const studio = createStudioPipeline(renderer, scene, camera, surface)
  let portraitFitScale = 1
  let configuratorOffsetX = 0
  let configuratorOffsetY = 0
  let configuratorFitArea: Record<string, number> = {}

  function projectModelPoints() {
    const projected: THREE.Vector3[] = []
    for (const name of Object.keys(spec.explode.parts)) {
      const object = root.getObjectByName(name)
      if (!object) continue
      const bounds = new THREE.Box3().setFromObject(object)
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) projected.push(new THREE.Vector3(x, y, z).project(camera))
        }
      }
    }
    return projected
  }

  function fitModelToViewport(delta: number) {
    const state = rig.getState()
    const portrait = surface.clientWidth < 700 && surface.clientHeight > surface.clientWidth
    const target = new THREE.Vector3(...state.targetPosition)
    if (state.configuratorActive) {
      const width = surface.clientWidth
      const height = surface.clientHeight
      const stageRect = surface.getBoundingClientRect()
      const panelRect = document.querySelector<HTMLElement>('#config-panel')!.getBoundingClientRect()
      const mobile = width < 700
      const left = mobile ? 10 : 24
      const right = mobile ? width - 10 : Math.max(left + 100, panelRect.left - stageRect.left - 24)
      const top = mobile ? 12 : 26
      const bottom = height - (mobile ? 12 : 34)
      const availableWidth = right - left
      const availableHeight = bottom - top
      const points = projectModelPoints()
      const xs = points.map(point => (point.x + 1) * width / 2)
      const ys = points.map(point => (1 - point.y) * height / 2)
      const minX = Math.min(...xs)
      const maxX = Math.max(...xs)
      const minY = Math.min(...ys)
      const maxY = Math.max(...ys)
      const spanX = Math.max(1, maxX - minX)
      const spanY = Math.max(1, maxY - minY)
      const targetScale = THREE.MathUtils.clamp(Math.min(availableWidth * 0.96 / spanX, availableHeight * 0.64 / spanY), 0.65, 1.32)
      portraitFitScale = THREE.MathUtils.damp(portraitFitScale, targetScale, 6, delta)
      camera.position.sub(target).multiplyScalar(portraitFitScale).add(target)
      camera.lookAt(target)

      const desiredX = left + availableWidth / 2
      const desiredY = top + availableHeight * (mobile ? 0.4 : 0.34)
      const currentX = (minX + maxX) / 2
      const currentY = (minY + maxY) / 2
      configuratorOffsetX = THREE.MathUtils.damp(configuratorOffsetX, currentX - desiredX, 7, delta)
      configuratorOffsetY = THREE.MathUtils.damp(configuratorOffsetY, currentY - desiredY, 7, delta)
      const shift = shotsFile.shots[7].shift ?? [0, 0]
      camera.setViewOffset(
        width,
        height,
        -(mobile ? 0 : shift[0]) * width + configuratorOffsetX,
        shift[1] * height + configuratorOffsetY,
        width,
        height,
      )
      configuratorFitArea = { left, right, top, bottom, desiredX, desiredY, targetScale, offsetX: configuratorOffsetX, offsetY: configuratorOffsetY }
      return
    }

    configuratorOffsetX = configuratorOffsetY = 0
    const shouldFit = portrait && [0, 6].includes(state.shotIndex)
    let targetScale = 1
    if (shouldFit) {
      const projected = projectModelPoints()
      const xs = projected.map(point => point.x)
      const ys = projected.map(point => point.y)
      const spanX = Math.max(...xs) - Math.min(...xs)
      const spanY = Math.max(...ys) - Math.min(...ys)
      const ratio = Math.max(spanX / 1.68, spanY / 1.4)
      if (ratio > 1) targetScale = Math.min(4, ratio)
    }
    portraitFitScale = THREE.MathUtils.damp(portraitFitScale, targetScale, 6, delta)
    if (shouldFit && portraitFitScale > 1.0001) {
      camera.position.sub(target).multiplyScalar(portraitFitScale).add(target)
      camera.lookAt(target)
    }
  }

  function resize() {
    const rect = surface.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    renderer.setSize(rect.width, rect.height, false)
    reveal.setViewport(rect.width, rect.height)
    studio.resize(rect.width, rect.height)
    camera.aspect = rect.width / rect.height
    camera.updateProjectionMatrix()
  }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(surface)
  resize()

  let animationFrame = 0
  let lastTime = performance.now()
  let fpsStart = lastTime
  let fpsFrames = 0
  let fps = 0
  let ready = false
  let introStart: number | null = null

  function render(now: number) {
    const delta = Math.min(0.5, Math.max(0, (now - lastTime) / 1000))
    lastTime = now
    if (introStart === null) introStart = now
    reveal.setIntroProgress((now - introStart) / 1200)
    rig.update(delta, now)
    fitModelToViewport(delta)
    reveal.updateCamera(camera)
    if (reveal.consumeShadowDirty()) renderer.shadowMap.needsUpdate = true
    const state = rig.getState()
    const blackSelected = configurator.groups.some(group => paint.getColor(group.id)?.id === 'ral9005')
    const whiteSelected = backgroundMode === 'studio' && state.configuratorActive && configurator.groups.some(group => paint.getColor(group.id)?.id === 'ral9016')
    const rimTarget = backgroundMode === 'navy' && state.configuratorActive ? (blackSelected ? 17 : 10) : whiteSelected ? 8 : 0
    navyRimLight.intensity = THREE.MathUtils.damp(navyRimLight.intensity, rimTarget, 4, delta)
    scene.environmentIntensity = THREE.MathUtils.damp(scene.environmentIntensity, whiteSelected ? 0.18 : 0.35, 4, delta)
    for (const [name, baseline] of studioLightBaselines) {
      const light = studioPreset.group.getObjectByName(name) as THREE.RectAreaLight | undefined
      if (light) light.intensity = THREE.MathUtils.damp(light.intensity, whiteSelected ? baseline * 0.5 : baseline, 4, delta)
    }
    studio.render(state.targetPosition as [number, number, number], state.shotIndex, reveal.hasWireWork)
    surface.dataset.cameraY = state.cameraY.toFixed(4)
    surface.dataset.targetY = state.targetY.toFixed(4)
    surface.dataset.elevation = state.elevationDegrees.toFixed(3)
    surface.dataset.theta = state.theta.toFixed(5)
    fpsFrames++
    if (now - fpsStart >= 750) {
      fps = fpsFrames * 1000 / (now - fpsStart)
      surface.dataset.fps = fps.toFixed(1)
      fpsFrames = 0
      fpsStart = now
    }
    if (!ready) {
      ready = true
      surface.dataset.modelState = 'ready'
      surface.dataset.modelReadyMs = performance.now().toFixed(1)
      surface.dataset.specVersion = spec.version
      surface.dataset.registeredParts = String(registeredParts)
      surface.dataset.triangles = String(Math.round(triangleCount))
      surface.dataset.meshopt = 'true'
      surface.dataset.reflection = 'none'
      surface.dataset.toneMapping = 'ACESFilmic'
      surface.dataset.paint = '#8B1D23'
      onProgress(1)
      void loadDisplayEdgesAfterPaint()
    }
    animationFrame = requestAnimationFrame(render)
  }
  animationFrame = requestAnimationFrame(render)

  return {
    assembly,
    setReferenceShot(shot: CameraShot) {
      rig.setReferenceShot(shot)
    },
    setScreenPosition(position: number) {
      rig.setScreenPosition(position)
      const index = Math.min(7, Math.floor(position))
      const local = position - index
      const linear = THREE.MathUtils.clamp((local - 0.35) / 0.45, 0, 1)
      const assemblyPosition = index + linear * linear * (3 - 2 * linear)
      assembly.setScreenPosition(assemblyPosition)
      reveal.setScreenPosition(assemblyPosition)
      requestFullEdges(position)
      renderer.shadowMap.needsUpdate = true
    },
    setPaint(hex: string) {
      const color = configurator.colors.find(item => item.hex?.toUpperCase() === hex.toUpperCase())
      if (!color) throw new Error(`颜色 ${hex} 不在 configurator.json 色板中`)
      paint.setAllColors(color.id)
      protectedMaterials = getProtectedMaterials()
      surface.dataset.paint = color.hex!.toUpperCase()
    },
    setPaintGroup(groupId: string, colorId: string) {
      paint.setGroupColor(groupId, colorId)
      protectedMaterials = getProtectedMaterials()
      const selected = paint.getColor(groupId)!
      if (groupId === 'body' && selected.hex) surface.dataset.paint = selected.hex.toUpperCase()
    },
    getModelProjection() {
      root.updateMatrixWorld(true)
      const rect = surface.getBoundingClientRect()
      const points = projectModelPoints().map(ndc => ({
        x: rect.left + (ndc.x + 1) * rect.width / 2,
        y: rect.top + (1 - ndc.y) * rect.height / 2,
        z: ndc.z,
      }))
      const xs = points.map(point => point.x)
      const ys = points.map(point => point.y)
      return {
        points,
        bounds: { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) },
      }
    },
    getPartProjection(name: string) {
      const object = root.getObjectByName(name)
      if (!object) return { found: false } as const
      root.updateMatrixWorld(true)
      let samples = object.userData.annotationSamples as THREE.Vector3[] | undefined
      if (!samples) {
        const collected: THREE.Vector3[] = []
        object.traverse(child => {
          if (!(child instanceof THREE.Mesh)) return
          let ancestor = child.parent
          while (ancestor && ancestor !== object) {
            if (ancestor.name.endsWith('_WIRE')) return
            ancestor = ancestor.parent
          }
          const positions = child.geometry.attributes.position
          const stride = Math.max(1, Math.ceil(positions.count / 80))
          for (let index = 0; index < positions.count; index += stride) {
            const point = new THREE.Vector3().fromBufferAttribute(positions, index)
            child.updateWorldMatrix(true, false)
            child.localToWorld(point)
            collected.push(object.worldToLocal(point))
          }
        })
        const stride = Math.max(1, Math.ceil(collected.length / 360))
        samples = collected.filter((_, index) => index % stride === 0)
        object.userData.annotationSamples = samples
      }
      const box = new THREE.Box3().setFromObject(object)
      const rect = surface.getBoundingClientRect()
      const project = (point: THREE.Vector3) => {
        const ndc = point.project(camera)
        return {
          x: rect.left + (ndc.x + 1) * rect.width / 2,
          y: rect.top + (1 - ndc.y) * rect.height / 2,
          z: ndc.z,
        }
      }
      const center = project(box.getCenter(new THREE.Vector3()))
      const corners: THREE.Vector3[] = []
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z))
        }
      }
      const points = corners.map(project).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y))
      const surfacePoints = samples.map((point, vertex) => ({ ...project(point.clone().applyMatrix4(object.matrixWorld)), vertex }))
      const xs = points.map(point => point.x)
      const ys = points.map(point => point.y)
      return {
        found: true,
        visible: object.visible,
        center,
        bounds: {
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        },
        surfacePoints,
        revealProgress: reveal.getDebugState().find(part => part.name === name)?.progress ?? 1,
      }
    },
    getState() {
      const parts = assembly.getDebugState()
      return {
        ...rig.getState(),
        cameraPosition: camera.position.toArray(),
        cameraNear: camera.near,
        cameraFar: camera.far,
        portraitFitScale,
        configuratorFitArea,
        fps,
        readyMs: Number(surface.dataset.modelReadyMs),
        triangles: Math.round(triangleCount),
        registeredParts,
        specVersion: spec.version,
        backgroundMode,
        navyRimIntensity: navyRimLight.intensity,
        meshopt: true,
        reflection: false,
        toneMapping: 'ACESFilmic',
        shadowType: renderer.shadowMap.type === THREE.VSMShadowMap ? 'VSMShadowMap' : 'PCFSoftShadowMap',
        environment: 'studio-softboxes.hdr PMREM',
        environmentIntensity: scene.environmentIntensity,
        studioPreset: 'Plan133WhiteStudio',
        clearcoat: 0.8,
        paintRoughness: 0.28,
        paintColor: paint.getColor('body')!.hex?.toUpperCase() ?? 'UNCHANGED',
        configurator: paint.getState(),
        protectedUnchanged: JSON.stringify(protectedMaterials) === initialProtectedSignature,
        protectedMaterials,
        edgeCount: reveal.edgeCount,
        edgeSource: 'delivered-display-f32',
        gooseFinish: Array.from(paint.materials).filter(material => material.userData.r10_surface?.startsWith('goose_')).map(material => ({
          name: material.name,
          roughness: material.roughness,
          clearcoat: material.clearcoat,
        })),
        reveal: reveal.getDebugState(),
        studio: studio.getState(),
        hiddenSmallParts: parts.filter(part => !part.visible).length,
        parts,
      }
    },
    dispose() {
      cancelAnimationFrame(animationFrame)
      resizeObserver.disconnect()
      rig.dispose()
      studio.dispose()
      studioPreset.dispose()
      shadowTexture.dispose()
      renderer.dispose()
    },
  }
}

export type VehicleViewer = Awaited<ReturnType<typeof createVehicleViewer>>
