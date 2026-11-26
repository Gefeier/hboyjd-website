import * as THREE from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'

interface StudioConfig {
  environment: string
  environment_strength: number
  background_srgb: string
  three_tone_mapping: 'ACESFilmicToneMapping'
  three_exposure: number
  lights: {
    name: string
    position: [number, number, number]
    target: [number, number, number]
    size: [number, number]
    three_intensity: number
  }[]
  paint: {
    color: string
    metalness: number
    roughness: number
    clearcoat: number
    clearcoatRoughness: number
  }
  goose_override: {
    roughness: number
    clearcoat: number
  }
}

export async function applyStudio({ renderer, scene, model, baseUrl = './' }: {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  model: THREE.Object3D
  baseUrl?: string
}) {
  const cfg = await (await fetch(new URL('lighting.json', new URL(baseUrl, location.href)))).json() as StudioConfig
  RectAreaLightUniformsLib.init()
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE[cfg.three_tone_mapping]
  renderer.toneMappingExposure = cfg.three_exposure
  scene.background = new THREE.Color(cfg.background_srgb)
  const hdr = await new HDRLoader().loadAsync(new URL(cfg.environment, new URL(baseUrl, location.href)).href)
  hdr.mapping = THREE.EquirectangularReflectionMapping
  const pmrem = new THREE.PMREMGenerator(renderer)
  const environment = pmrem.fromEquirectangular(hdr)
  scene.environment = environment.texture
  scene.environmentIntensity = cfg.environment_strength
  hdr.dispose()
  pmrem.dispose()
  const group = new THREE.Group()
  group.name = 'Plan133WhiteStudio'
  scene.add(group)
  for (const lightConfig of cfg.lights) {
    const light = new THREE.RectAreaLight(0xffffff, lightConfig.three_intensity, ...lightConfig.size)
    light.name = lightConfig.name
    light.position.fromArray(lightConfig.position)
    light.lookAt(...lightConfig.target)
    group.add(light)
  }
  const seen = new Map<THREE.Material, THREE.Material>()
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    object.castShadow = true
    object.receiveShadow = true
    const prepare = (source: THREE.Material) => {
      if (seen.has(source)) return seen.get(source)!
      if (!['painted_frame', 'deck', 'painted_recess', 'deck_relief'].includes(source.name)) return source
      const material = new THREE.MeshPhysicalMaterial()
      THREE.MeshStandardMaterial.prototype.copy.call(material, source as THREE.MeshStandardMaterial)
      material.defines = { STANDARD: '', PHYSICAL: '' }
      material.color.set(cfg.paint.color)
      Object.assign(material, {
        metalness: cfg.paint.metalness,
        roughness: cfg.paint.roughness,
        clearcoat: cfg.paint.clearcoat,
        clearcoatRoughness: cfg.paint.clearcoatRoughness,
        ior: 1.5,
      })
      if (source.userData.r10_surface?.startsWith('goose_')) Object.assign(material, cfg.goose_override)
      seen.set(source, material)
      return material
    }
    object.material = Array.isArray(object.material) ? object.material.map(prepare) : prepare(object.material)
  })
  const key = new THREE.DirectionalLight(0xffffff, 0.35)
  key.position.set(-1, 5.8, 6)
  key.target.position.set(0, 1.1, 0)
  key.castShadow = true
  Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.5, far: 35 })
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.normalBias = 0.008
  key.shadow.bias = -0.00008
  key.shadow.radius = 8
  key.shadow.blurSamples = 16
  group.add(key, key.target)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.VSMShadowMap
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 120),
    new THREE.ShadowMaterial({ color: 0x34383d, opacity: 0.18, depthWrite: false }),
  )
  floor.name = 'StudioShadowFloor'
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -0.004
  floor.receiveShadow = true
  group.add(floor)
  renderer.shadowMap.needsUpdate = true
  return {
    group,
    environment,
    dispose() {
      scene.remove(group)
      environment.dispose()
      floor.geometry.dispose()
      floor.material.dispose()
    },
  }
}
