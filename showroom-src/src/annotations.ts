import { annotationCopy } from './annotation-copy'
import type { VehicleViewer } from './scene'

interface Point {
  x: number
  y: number
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))
const smooth = (from: number, to: number, value: number) => {
  const linear = clamp((value - from) / (to - from))
  return linear * linear * (3 - 2 * linear)
}

function setNumericText(element: HTMLElement, text: string) {
  element.replaceChildren()
  element.dataset.copy = text
  let cursor = 0
  for (const match of text.matchAll(/\d+/g)) {
    const index = match.index!
    if (index > cursor) element.append(document.createTextNode(text.slice(cursor, index)))
    const digits = document.createElement('span')
    digits.className = 'annotation__digits'
    digits.textContent = match[0]
    element.append(digits)
    cursor = index + match[0].length
  }
  if (cursor < text.length) element.append(document.createTextNode(text.slice(cursor)))
}

export function createAnnotations(getViewer: () => VehicleViewer | null) {
  const layer = document.querySelector<HTMLElement>('#annotations')!
  const svg = document.querySelector<SVGSVGElement>('#annotation-lines')!
  const leader = document.querySelector<SVGPathElement>('#annotation-leader')!
  const dimension = document.querySelector<SVGPathElement>('#dimension-guide')!
  const alignment = document.querySelector<SVGPathElement>('#alignment-guide')!
  const crossH = document.querySelector<SVGLineElement>('#annotation-cross-h')!
  const crossV = document.querySelector<SVGLineElement>('#annotation-cross-v')!
  const card = document.querySelector<HTMLElement>('#annotation-card')!
  const label = document.querySelector<HTMLElement>('#annotation-label')!
  const question = document.querySelector<HTMLElement>('#annotation-headline')!
  const explanation = document.querySelector<HTMLElement>('#annotation-detail')!
  const action = document.querySelector<HTMLElement>('#annotation-action')!
  let frame = 0
  let activeIndex = -1
  let state: Record<string, unknown> = { activeIndex, visible: false }

  function update() {
    const viewer = getViewer()
    const viewerState = viewer?.getState()
    const position = typeof viewerState?.scrollPosition === 'number' ? viewerState.scrollPosition : 0
    const index = Math.min(7, Math.max(0, Math.round(position)))
    const copy = annotationCopy[index]
    const presence = viewerState?.readyMs ? 1 - smooth(0.08, 0.34, Math.abs(position - index)) : 0
    const questionPresence = viewerState?.readyMs ? 1 - smooth(0.45, 0.65, Math.abs(position - index)) : 0
    const projection = questionPresence > 0 ? viewer?.getPartProjection(copy.target) : null
    const revealProgress = index === 0 || index >= 6 ? 1 : projection?.revealProgress ?? 0
    const drawProgress = smooth(0.55, 0.94, revealProgress)
    const textProgress = smooth(0.25, 0.9, drawProgress)
    const actionProgress = 1

    if (index !== activeIndex) {
      activeIndex = index
      setNumericText(label, copy.label)
      setNumericText(question, copy.question)
      setNumericText(explanation, copy.explanation)
      setNumericText(action, copy.action)
      card.dataset.screen = String(index)
      card.dataset.part = copy.target
      card.dataset.placement = copy.placement
      layer.dataset.activeIndex = String(index)
    }

    const mobile = window.matchMedia('(max-width: 700px)').matches
    const visible = Boolean(projection?.found && questionPresence > 0.001)
    layer.classList.toggle('is-visible', visible)
    layer.classList.toggle('is-mobile', mobile)
    layer.style.setProperty('--annotation-presence', String(presence))
    layer.style.setProperty('--annotation-text', String(presence * textProgress))
    layer.style.setProperty('--annotation-action', String(presence * actionProgress))
    svg.style.opacity = String(presence * drawProgress)
    card.style.opacity = String(questionPresence)
    question.style.opacity = String(questionPresence)
    explanation.style.opacity = String(presence * textProgress)
    action.style.opacity = String(presence * actionProgress)
    card.setAttribute('aria-hidden', String(!visible))

    let anchor: Point | null = null
    let anchorVertex = -1
    let path = ''
    let dimensionPath = ''
    let alignmentPath = ''
    if (visible && projection?.found) {
      const rect = card.getBoundingClientRect()
      let nearestDistance = Number.POSITIVE_INFINITY
      for (const point of projection.surfacePoints) {
        if (point.z < -1 || point.z > 1 || point.x < 12 || point.x > window.innerWidth - 12 || point.y < 104 || point.y > window.innerHeight - 90) continue
        if (point.x > rect.left - 12 && point.x < rect.right + 12 && point.y > rect.top - 12 && point.y < rect.bottom + 12) continue
        const dx = Math.max(rect.left - point.x, 0, point.x - rect.right)
        const dy = Math.max(rect.top - point.y, 0, point.y - rect.bottom)
        const distance = Math.hypot(dx, dy)
        if (distance < nearestDistance) {
          nearestDistance = distance
          anchor = { x: point.x, y: point.y }
          anchorVertex = point.vertex
        }
      }

      if (anchor) {
        const surfaceAnchor = anchor
        if (mobile) {
          const target = {
            x: Math.min(rect.right, Math.max(rect.left, surfaceAnchor.x)),
            y: rect.top,
          }
          const distance = Math.max(1, Math.hypot(target.x - surfaceAnchor.x, target.y - surfaceAnchor.y))
          const length = Math.min(38, Math.max(18, distance * 0.22))
          const end = {
            x: surfaceAnchor.x + (target.x - surfaceAnchor.x) / distance * length,
            y: surfaceAnchor.y + (target.y - surfaceAnchor.y) / distance * length,
          }
          path = `M ${surfaceAnchor.x.toFixed(2)} ${surfaceAnchor.y.toFixed(2)} L ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
        } else {
          const end = {
            x: Math.min(rect.right, Math.max(rect.left, surfaceAnchor.x)),
            y: Math.min(rect.bottom, Math.max(rect.top, surfaceAnchor.y)),
          }
          if (surfaceAnchor.x < rect.left) end.x = rect.left
          else if (surfaceAnchor.x > rect.right) end.x = rect.right
          else if (surfaceAnchor.y < rect.top) end.y = rect.top
          else if (surfaceAnchor.y > rect.bottom) end.y = rect.bottom
          const elbow = {
            x: surfaceAnchor.x + Math.sign(end.x - surfaceAnchor.x) * Math.min(30, Math.abs(end.x - surfaceAnchor.x) * 0.35),
            y: surfaceAnchor.y + Math.sign(end.y - surfaceAnchor.y) * Math.min(30, Math.abs(end.y - surfaceAnchor.y) * 0.35),
          }
          path = `M ${surfaceAnchor.x.toFixed(2)} ${surfaceAnchor.y.toFixed(2)} L ${elbow.x.toFixed(2)} ${elbow.y.toFixed(2)} L ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
        }
        leader.setAttribute('d', path)
        leader.style.strokeDashoffset = String(1 - drawProgress)
        const crossSize = mobile ? 5 : 6
        crossH.setAttribute('x1', String(surfaceAnchor.x - crossSize))
        crossH.setAttribute('x2', String(surfaceAnchor.x + crossSize))
        crossH.setAttribute('y1', String(surfaceAnchor.y))
        crossH.setAttribute('y2', String(surfaceAnchor.y))
        crossV.setAttribute('x1', String(surfaceAnchor.x))
        crossV.setAttribute('x2', String(surfaceAnchor.x))
        crossV.setAttribute('y1', String(surfaceAnchor.y - crossSize))
        crossV.setAttribute('y2', String(surfaceAnchor.y + crossSize))
      } else {
        leader.setAttribute('d', '')
      }

      const guidePoints = projection.surfacePoints.filter(point => point.z >= -1 && point.z <= 1 && point.x >= 18 && point.x <= window.innerWidth - 18 && point.y >= 108 && point.y <= window.innerHeight - 110)
      if (guidePoints.length) {
        const xs = guidePoints.map(point => point.x)
        const ys = guidePoints.map(point => point.y)
        const left = Math.min(...xs)
        const right = Math.max(...xs)
        const top = Math.min(...ys)
        const bottom = Math.max(...ys)
        const maxWidth = mobile ? 190 : 620
        const width = Math.min(maxWidth, Math.max(mobile ? 48 : 72, right - left))
        const boundsCenter = (left + right) / 2
        const center = Math.min(window.innerWidth - 24 - width / 2, Math.max(24 + width / 2, boundsCenter))
        const minY = mobile ? 112 : 130
        const maxY = Math.max(minY, Math.min(window.innerHeight - (mobile ? 152 : 90), rect.top - 18))
        let y = bottom + (mobile ? 18 : 30)
        if (y > maxY) y = top - (mobile ? 18 : 30)
        y = Math.min(maxY, Math.max(minY, y))
        dimensionPath = `M ${(center - width / 2).toFixed(2)} ${y.toFixed(2)} L ${(center + width / 2).toFixed(2)} ${y.toFixed(2)}`
        dimension.setAttribute('d', dimensionPath)
      } else {
        dimension.setAttribute('d', '')
      }

      if (copy.target !== 'main_frame') {
        const base = viewer!.getPartProjection('main_frame')
        const start = anchor ?? projection.center
        if (base.found) {
          const distance = Math.max(1, Math.hypot(base.center.x - start.x, base.center.y - start.y))
          const length = Math.min(distance, mobile ? 56 : 260)
          const end = {
            x: start.x + (base.center.x - start.x) / distance * length,
            y: start.y + (base.center.y - start.y) / distance * length,
          }
          alignmentPath = `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} L ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
          alignment.setAttribute('d', alignmentPath)
        }
      } else {
        alignment.setAttribute('d', '')
      }
    } else {
      leader.setAttribute('d', '')
      dimension.setAttribute('d', '')
      alignment.setAttribute('d', '')
    }
    dimension.style.opacity = String(questionPresence * 0.65)
    alignment.style.opacity = String(presence * 0.5)

    state = {
      activeIndex,
      visible,
      mobile,
      target: copy.target,
      targetFound: Boolean(projection?.found),
      presence,
      questionPresence,
      revealProgress,
      drawProgress,
      textProgress,
      actionProgress,
      anchor,
      anchorKind: anchor ? 'mesh-vertex' : null,
      anchorVertex,
      path,
      dimensionPath,
      alignmentPath,
      copy: { label: copy.label, question: copy.question, explanation: copy.explanation, action: copy.action },
    }
    frame = requestAnimationFrame(update)
  }

  frame = requestAnimationFrame(update)
  return {
    getState: () => state,
    dispose() {
      cancelAnimationFrame(frame)
      layer.remove()
    },
  }
}
