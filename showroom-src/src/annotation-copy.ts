export interface AnnotationCopy {
  screen: number
  label: string
  question: string
  explanation: string
  action: string
  target: string
  placement: 'left' | 'right'
}

const chinese: AnnotationCopy[] = [
  { screen: 0, label: '—', question: 'JDV9382TDP', explanation: '低平板半挂车 · 挖机运输', action: '', target: 'main_frame', placement: 'left' },
  { screen: 1, label: '01', question: '主车架', explanation: '货物载荷经主纵梁传到牵引端和三根轴', action: '', target: 'main_frame', placement: 'right' },
  { screen: 2, label: '02', question: '鹅颈', explanation: '接牵引车鞍座，把高度留在前端', action: '', target: 'gooseneck', placement: 'left' },
  { screen: 3, label: '03', question: '低货台', explanation: '装车后总高控制在 4 m 以内；底板分块铺设', action: '', target: 'deck_plate', placement: 'right' },
  { screen: 4, label: '04', question: '三轴', explanation: '总质量 38000 kg · 钢板弹簧悬挂', action: '', target: 'axle_2_L', placement: 'right' },
  { screen: 5, label: '05', question: '后置爬梯', explanation: '工程机械自行上车，弹簧助力翻转', action: '', target: 'ramp_L', placement: 'left' },
  { screen: 6, label: '06', question: '整车', explanation: '喷粉涂装 · 侧防护与反光标识符合国标', action: '', target: 'main_frame', placement: 'left' },
  { screen: 7, label: '—', question: '选配', explanation: '颜色与配置（按钮：进入选配）', action: '', target: 'main_frame', placement: 'left' },
]
const english: AnnotationCopy[] = [
  { screen: 0, label: '—', question: 'JDV9382TDP', explanation: 'Low-bed semi-trailer · Excavator transport', action: '', target: 'main_frame', placement: 'left' },
  { screen: 1, label: '01', question: 'Main frame', explanation: 'The main beams carry the load to the tractor and three axles', action: '', target: 'main_frame', placement: 'right' },
  { screen: 2, label: '02', question: 'Gooseneck', explanation: 'Connects to the tractor fifth wheel while keeping the deck low', action: '', target: 'gooseneck', placement: 'left' },
  { screen: 3, label: '03', question: 'Low deck', explanation: 'Segmented deck plates create a low loading surface', action: '', target: 'deck_plate', placement: 'right' },
  { screen: 4, label: '04', question: 'Three axles', explanation: 'Three-axle running gear with leaf-spring suspension', action: '', target: 'axle_2_L', placement: 'right' },
  { screen: 5, label: '05', question: 'Rear ramps', explanation: 'Spring-assisted ramps for loading construction equipment', action: '', target: 'ramp_L', placement: 'left' },
  { screen: 6, label: '06', question: 'Complete vehicle', explanation: 'Exterior illustration; final equipment and finish follow the confirmed order', action: '', target: 'main_frame', placement: 'left' },
  { screen: 7, label: '—', question: 'Paint selection', explanation: 'Choose a body colour and side-guard colour', action: '', target: 'main_frame', placement: 'left' },
]
export const annotationCopy = new URLSearchParams(window.location.search).get('lang') === 'en' ? english : chinese
