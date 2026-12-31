'use strict'
const $ = id => document.getElementById(id)

// Everything from outside (search results, imported files) is only ever added as text.
function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  for (const [k, v] of Object.entries(props?.aria || {})) node.setAttribute('aria-' + k, v)
  node.append(...children)
  return node
}
function svg(path, size, filled) {
  return '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 32 32" fill="' + (filled ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>'
}

/* ---------- Settings, kept in this browser only ---------- */

const KEY = 'webradio'
const DEFAULTS = {
  title: '網路收音機', place: {name: '臺北市', lat: 25.04, lon: 121.56},
  added: [], removed: [], stars: [], last: '', volume: 60, h12: false, lunar: true, calendar: true
}
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : ''
const isStream = url => { try { return new URL(url).protocol === 'https:' } catch { return false } }
const urls = list => Array.isArray(list) ? [...new Set(list.filter(u => typeof u === 'string' && isStream(u)))].slice(0, 500) : []

function cleanStation(s) {
  const name = text(s?.name, 60), url = text(s?.url, 1000)
  return name && isStream(url) ? {name, url, group: text(s.group, 30) || '自訂', region: text(s.region, 30)} : null
}
function clean(data) {
  const d = data && typeof data === 'object' ? data : {}, p = d.place
  const seen = new Set()
  return {
    title: text(d.title, 20) || DEFAULTS.title,
    place: p && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && text(p.name, 40)
      ? {name: text(p.name, 40), lat: Number(p.lat), lon: Number(p.lon)} : DEFAULTS.place,
    added: (Array.isArray(d.added) ? d.added : []).map(cleanStation).filter(s => s && !seen.has(s.url) && seen.add(s.url)).slice(0, 300),
    removed: urls(d.removed), stars: urls(d.stars), last: text(d.last, 1000),
    volume: d.volume >= 0 && d.volume <= 100 ? Math.round(d.volume) : DEFAULTS.volume,
    h12: d.h12 === true, lunar: d.lunar !== false, calendar: d.calendar !== false
  }
}
function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) } catch { return null }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private window or full */ }
}
let settings = clean(read(KEY))
const save = () => write(KEY, settings)

/* ---------- Clock, lunar date and calendar ---------- */

let shownTime = '', shownDay = '', monthShift = 0
const lunarFormat = new Intl.DateTimeFormat('zh-TW-u-ca-chinese', {month: 'long', day: 'numeric'})
function lunarText(d) {
  const parts = lunarFormat.formatToParts(d), get = type => parts.find(p => p.type === type)?.value
  const month = get('month')
  if (!month) return ''
  return '農曆 ' + month.replace(/^(閏?)(冬月|十一月)$/, '$1十一月（冬月）').replace(/^(閏?)(臘月|十二月)$/, '$1十二月（臘月）') +
    ' ' + get('day').replace(/日$/, '') + ' 日'
}
function tick() {
  const d = new Date(), hour = d.getHours()
  const value = String(settings.h12 ? hour % 12 || 12 : hour).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  const suffix = settings.h12 ? (hour < 12 ? '上午' : '下午') : ''
  if (value + suffix !== shownTime) {
    shownTime = value + suffix
    $('time').replaceChildren(...Array.from(value, c => c === ':' ? el('i', {}, c) : el('b', {}, c)))
    if (suffix) $('time').append(el('small', {}, suffix))
    $('time').dateTime = value
  }
  if (d.toDateString() !== shownDay) {
    shownDay = d.toDateString()
    $('date').textContent = d.getMonth() + 1 + ' 月 ' + d.getDate() + ' 日 週' + '日一二三四五六'[d.getDay()]
    $('lunar').textContent = lunarText(d)
    drawMonth()
    refreshWeather()
  }
  if (stopAt && Date.now() >= stopAt) { setSleep(0); stop('定時停止') }
}
function drawMonth() {
  const now = new Date(), first = new Date(now.getFullYear(), now.getMonth() + monthShift, 1)
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  $('month').textContent = first.getFullYear() + ' 年 ' + (first.getMonth() + 1) + ' 月'
  const cells = Array.from('日一二三四五六', x => el('b', {}, x))
  for (let i = 0; i < first.getDay(); i++) cells.push(el('span'))
  for (let n = 1; n <= count; n++) {
    const today = !monthShift && n === now.getDate()
    cells.push(el('span', {className: today ? 'today' : '', aria: today ? {current: 'date'} : {}}, String(n)))
  }
  $('days').replaceChildren(...cells)
}
const moveMonth = n => { monthShift = n ? monthShift + n : 0; drawMonth() }

/* ---------- Weather ---------- */

const SUN = 'M10 16a6 6 0 1 0 12 0a6 6 0 1 0-12 0M16 2v4M16 26v4M2 16h4M26 16h4M6 6l3 3M23 23l3 3M6 26l3-3M23 9l3-3'
const CLOUD = 'M8 20a6 6 0 0 1 0-12a9 9 0 0 1 17 2a5 5 0 0 1 0 10Z'
function sky(c) {
  if (c === 0) return ['晴', SUN]
  if (c <= 2) return ['多雲', 'M4 16a5 5 0 0 1 9-5M8 2v3M1 7l2 2M15 5l-2 2M9 26a5 5 0 0 1 0-10a8 8 0 0 1 15 1a4.5 4.5 0 0 1 0 9Z']
  if (c === 3) return ['陰', CLOUD]
  if (c <= 48) return ['霧', 'M6 6h20M2 12h18M25 12h5M5 18h22M2 24h8M15 24h14']
  if (c >= 95) return ['雷雨', CLOUD + 'M17 21l-4 5h6l-4 5']
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return ['雪', CLOUD + 'M10 25l4 4m0-4l-4 4M20 25l4 4m0-4l-4 4']
  return [c <= 57 ? '毛毛雨' : c === 61 ? '小雨' : c === 63 ? '中雨' : c <= 67 ? '大雨' : '陣雨', CLOUD + 'M10 24l-2 5M17 24l-2 5M24 24l-2 5']
}
function drawWeather(d) {
  const days = []
  for (let i = 0; i < 4; i++) {
    const date = d?.time?.[i], code = d?.weather_code?.[i], low = d?.temperature_2m_min?.[i], high = d?.temperature_2m_max?.[i]
    if (!date || ![code, low, high].every(Number.isFinite)) return false
    const [, m, n] = date.split('-').map(Number), week = '日一二三四五六'[new Date(date + 'T12:00:00Z').getUTCDay()]
    const [name, path] = sky(code), icon = el('div')
    icon.innerHTML = svg(path, 34)
    days.push(el('div', {}, el('span', {}, (i ? m + '/' + n : '今天') + ' 週' + week), icon.firstChild, el('span', {}, name),
      el('strong', {}, Math.round(low) + '–' + Math.round(high) + '°')))
  }
  $('forecast').className = ''
  $('forecast').replaceChildren(...days)
  return true
}
let weatherRequest = 0
async function refreshWeather() {
  const {name, lat, lon} = settings.place, id = lat + ',' + lon, request = ++weatherRequest
  $('openPlace').textContent = name + ' ▾ 四日天氣'
  const saved = read(KEY + '-weather')
  const usable = saved?.id === id && saved.day === new Date().toDateString()
  const drawn = usable && drawWeather(saved.daily)
  if (drawn && Date.now() - saved.at < 3600000) return
  const message = t => { $('forecast').className = 'message'; $('forecast').textContent = t }
  if (!drawn) message('讀取中…')
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=4', {signal: AbortSignal.timeout(12000)})
    const daily = (await r.json()).daily
    if (request !== weatherRequest) return
    if (!drawWeather(daily)) throw new Error('forecast')
    write(KEY + '-weather', {id, daily, at: Date.now(), day: new Date().toDateString()})
  } catch {
    if (request === weatherRequest && !drawn) message('暫時無法取得天氣，稍後會再試。')
  }
}

/* ---------- Choosing a region ---------- */

function setPlace(name, lat, lon) {
  settings.place = {name, lat, lon}
  save()
  refreshWeather()
  $('placeBox').close()
}
function drawPlaces(regions) {
  $('places').replaceChildren(...Object.entries(regions).map(([name, [lat, lon]]) =>
    el('button', {type: 'button', onclick: () => setPlace(name, lat, lon), aria: {pressed: name === settings.place.name}}, name)))
}
$('placeForm').onsubmit = async e => {
  e.preventDefault()
  const button = $('placeForm').querySelector('button')
  button.disabled = true
  $('placeResults').replaceChildren()
  $('placeNote').textContent = '搜尋中…'
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({
      q: $('placeName').value.trim(), format: 'jsonv2', limit: 6, featureType: 'settlement', 'accept-language': 'zh-TW'
    }), {signal: AbortSignal.timeout(12000)})
    if (!r.ok) throw new Error(r.status)
    const found = await r.json()
    // Names can list several spellings ("法国;法國") and a postcode: keep the last spelling only.
    $('placeResults').replaceChildren(...found.map(p => {
      const parts = p.display_name.split(', ').map(x => x.split(';').pop()).filter(x => !/^[\d-]+$/.test(x))
      return el('button', {type: 'button', onclick: () => setPlace(parts[0].slice(0, 40), Number(p.lat).toFixed(2) * 1, Number(p.lon).toFixed(2) * 1)}, parts.join('，'))
    }))
    $('placeNote').textContent = found.length ? '請選一個：' : '找不到。請試完整地名，例如「恆春鎮」。'
  } catch {
    $('placeNote').textContent = '目前無法搜尋，請稍後再試，或從下方選縣市。'
  }
  button.disabled = false
}
$('here').onclick = () => {
  if (!navigator.geolocation) { $('placeNote').textContent = '這個瀏覽器不支援定位。'; return }
  $('placeNote').textContent = '定位中…'
  // Two decimals (about 1 km) are enough for a forecast.
  navigator.geolocation.getCurrentPosition(
    p => { $('placeNote').textContent = ''; setPlace('目前位置', p.coords.latitude.toFixed(2) * 1, p.coords.longitude.toFixed(2) * 1) },
    () => { $('placeNote').textContent = '無法取得位置，請改用搜尋或選縣市。' }, {timeout: 15000, maximumAge: 600000})
}

/* ---------- Stations ---------- */

let builtin = [], current = null
function stations() {
  const list = builtin.filter(s => !settings.removed.includes(s.url)).concat(settings.added)
  const star = s => settings.stars.indexOf(s.url)
  return list.filter(s => star(s) >= 0).sort((a, b) => star(a) - star(b)).concat(list.filter(s => star(s) < 0))
}
const has = url => stations().some(s => s.url === url)
function addStation(s) {
  settings.removed = settings.removed.filter(u => u !== s.url)
  if (!has(s.url)) settings.added.push(s)
  save()
  drawList()
  drawStation()
}
function removeStation(s) {
  settings.added = settings.added.filter(x => x.url !== s.url)
  settings.stars = settings.stars.filter(u => u !== s.url)
  if (builtin.some(x => x.url === s.url)) settings.removed.push(s.url)
  save()
  drawList()
  drawStation()
}
function toggleStar(s) {
  if (settings.stars.includes(s.url)) settings.stars = settings.stars.filter(u => u !== s.url)
  else settings.stars.push(s.url)
  save()
  drawList()
  drawStation()
}
function drawStation() {
  $('kind').textContent = current ? [current.group, current.region].filter(Boolean).join(' · ') : ''
  $('name').textContent = current ? current.name : '還沒有電台，請按「選台」加入'
  const starred = !!current && settings.stars.includes(current.url)
  $('star').hidden = !current || !has(current.url)
  $('star').textContent = starred ? '★' : '☆'
  $('star').setAttribute('aria-pressed', starred)
  $('play').disabled = !current
  $('prev').disabled = $('next').disabled = stations().length < 2
}
function drawList() {
  const list = stations(), groups = new Map()
  for (const s of list) {
    const g = settings.stars.includes(s.url) ? '★ 收藏' : s.group
    groups.set(g, (groups.get(g) || []).concat(s))
  }
  const nodes = []
  for (const [g, items] of groups) {
    nodes.push(el('h3', {}, g))
    for (const s of items) {
      const starred = settings.stars.includes(s.url)
      nodes.push(el('div', {className: 'item'},
        el('button', {type: 'button', className: 'mark', onclick: () => toggleStar(s), aria: {label: (starred ? '取消收藏 ' : '收藏 ') + s.name}}, starred ? '★' : '☆'),
        el('button', {type: 'button', className: 'pick', onclick: () => { play(s); $('stationsBox').close() }, aria: {pressed: s.url === current?.url}},
          s.name, el('small', {}, s.region)),
        el('button', {type: 'button', onclick: () => removeStation(s), aria: {label: '移除 ' + s.name}}, '移除')))
    }
  }
  $('list').replaceChildren(...nodes)
  $('restore').hidden = !settings.removed.length
}

/* ---------- Player ---------- */

const audio = $('audio')
const ICONS = {
  play: svg('M10 5l17 11-17 11Z', 40, true), stop: svg('M8 8h16v16H8Z', 40, true),
  prev: svg('M16 7L6 16l10 9ZM27 7L17 16l10 9Z', 32, true), next: svg('M5 7l10 9-10 9ZM16 7l10 9-10 9Z', 32, true),
  loud: svg('M4 12v8h5l7 6V6l-7 6ZM21 11a7 7 0 0 1 0 10M25 7a13 13 0 0 1 0 18', 28), muted: svg('M4 12v8h5l7 6V6l-7 6ZM21 12l8 8M29 12l-8 8', 28)
}
let wanted = false, tries = 0, retryTimer, watchTimer, stopAt = 0

function show(message) {
  $('state').textContent = message
  $('trial').hidden = !message
  $('trialText').textContent = current ? current.name + '：' + message : message
  $('trialStop').hidden = !wanted
  $('play').innerHTML = wanted ? ICONS.stop : ICONS.play
  $('play').setAttribute('aria-label', wanted ? '停止' : '播放')
  document.title = (wanted && current ? current.name + ' · ' : '') + settings.title
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = wanted ? 'playing' : 'none'
}
function unload() {
  clearTimeout(retryTimer)
  clearTimeout(watchTimer)
  audio.removeAttribute('src')
  audio.load()
}
function watch() {
  clearTimeout(watchTimer)
  watchTimer = setTimeout(retry, 20000)
}
function connect() {
  clearTimeout(retryTimer)
  watch()
  audio.src = current.url
  // Other failures also raise the "error" event, which tries again.
  audio.play().catch(e => { if (e.name === 'NotAllowedError' && wanted) stop('瀏覽器擋下了播放，請再按一次') })
}
function play(s) {
  current = s
  settings.last = s.url
  save()
  tries = 0
  unload()
  drawStation()
  if (/\.m3u8($|\?)/i.test(s.url) && !audio.canPlayType('application/vnd.apple.mpegurl')) {
    return stop('這個瀏覽器不能播放這一台，請改用新版 Chrome、Edge 或 Safari')
  }
  wanted = true
  show('連線中…')
  if ('mediaSession' in navigator && window.MediaMetadata) {
    navigator.mediaSession.metadata = new MediaMetadata({title: s.name, artist: settings.title, artwork: [{src: 'icon-512.png', sizes: '512x512', type: 'image/png'}]})
  }
  connect()
}
function stop(message) {
  wanted = false
  unload()
  show(message || '已停止')
}
function retry() {
  if (!wanted) return
  unload()
  if (tries >= 3) return stop('目前連不上這一台，請稍後再試或換一台')
  tries++
  show('重新連線中（第 ' + tries + ' 次）…')
  retryTimer = setTimeout(connect, [2, 5, 10][tries - 1] * 1000)
}
function step(n) {
  const list = stations()
  if (!list.length) return
  const at = list.findIndex(s => s.url === current?.url)
  const s = list[at < 0 ? 0 : (at + n + list.length) % list.length]
  if (wanted) return play(s)
  current = s
  settings.last = s.url
  save()
  drawStation()
  show('')
}
const toggle = () => wanted ? stop() : current && play(current)

audio.onplaying = () => { if (wanted) { clearTimeout(watchTimer); show('播放中') } }
audio.onwaiting = () => { if (wanted && audio.getAttribute('src')) { watch(); show('緩衝中…') } }
audio.ontimeupdate = () => { if (audio.currentTime > 10) tries = 0 }
audio.onerror = () => { if (audio.getAttribute('src')) retry() }
audio.onended = () => Number.isFinite(audio.duration) ? stop('播放完畢') : retry()
// Paused from outside the page, such as unplugged headphones or a phone call.
audio.onpause = () => { if (wanted && !audio.ended && audio.getAttribute('src')) stop() }
addEventListener('online', () => { if (wanted) { tries = 0; unload(); connect() } })

if ('mediaSession' in navigator) {
  const actions = {play: () => current && play(current), pause: () => stop(), stop: () => stop(), previoustrack: () => step(-1), nexttrack: () => step(1)}
  for (const [name, action] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(name, action) } catch { /* not supported here */ }
  }
}

function drawVolume() {
  $('volume').value = settings.volume
  $('level').textContent = audio.muted ? '靜音' : settings.volume + '%'
  $('mute').innerHTML = audio.muted ? ICONS.muted : ICONS.loud
  $('mute').setAttribute('aria-pressed', audio.muted)
}
$('volume').oninput = () => {
  settings.volume = Number($('volume').value)
  audio.volume = settings.volume / 100
  audio.muted = false
  drawVolume()
}
$('volume').onchange = save
$('mute').onclick = () => { audio.muted = !audio.muted; drawVolume() }

function setSleep(minutes) {
  stopAt = minutes ? Date.now() + minutes * 60000 : 0
  $('sleep').value = String(minutes)
  $('sleepAt').textContent = stopAt ? new Date(stopAt).toTimeString().slice(0, 5) + ' 停止' : ''
}
$('sleep').onchange = () => setSleep(Number($('sleep').value))

/* ---------- Finding new stations ---------- */

const COUNTRIES = {'': '全部', TW: '台灣', HK: '香港', MO: '澳門', CN: '中國', JP: '日本', KR: '韓國', SG: '新加坡', MY: '馬來西亞', TH: '泰國', VN: '越南', ID: '印尼', PH: '菲律賓',
  US: '美國', CA: '加拿大', GB: '英國', IE: '愛爾蘭', FR: '法國', DE: '德國', AT: '奧地利', CH: '瑞士', NL: '荷蘭', BE: '比利時', IT: '義大利', ES: '西班牙', PT: '葡萄牙',
  DK: '丹麥', SE: '瑞典', NO: '挪威', FI: '芬蘭', PL: '波蘭', CZ: '捷克', AU: '澳洲', NZ: '紐西蘭', BR: '巴西', AR: '阿根廷', MX: '墨西哥', IN: '印度', ZA: '南非'}
const TAGS = {'': '全部', classical: '古典音樂', jazz: '爵士', news: '新聞', talk: '談話', pop: '流行', rock: '搖滾', oldies: '老歌', ambient: '環境音樂', 'new age': 'New Age', 'easy listening': '輕音樂', electronic: '電子', country: '鄉村', kids: '兒童', culture: '文化', 'public radio': '公共電台'}
const SERVERS = ['de1', 'at1', 'fi1']

async function searchStations(query) {
  for (const server of SERVERS) {
    try {
      const r = await fetch('https://' + server + '.api.radio-browser.info/json/stations/search?' + query, {signal: AbortSignal.timeout(9000)})
      if (r.ok) return await r.json()
    } catch { /* try the next server */ }
  }
  throw new Error('search')
}
$('searchForm').onsubmit = async e => {
  e.preventDefault()
  const name = $('searchName').value.trim(), countrycode = $('searchCountry').value, tag = $('searchTag').value
  if (!name && !countrycode && !tag) { $('searchNote').textContent = '請至少填一項。'; return }
  const button = $('searchForm').querySelector('button')
  button.disabled = true
  $('results').replaceChildren()
  $('searchNote').textContent = '搜尋中…'
  try {
    const query = new URLSearchParams({limit: 60, is_https: true, hidebroken: true, order: 'clickcount', reverse: true})
    if (name) query.set('name', name)
    if (countrycode) query.set('countrycode', countrycode)
    if (tag) query.set('tag', tag)
    const seen = new Set(), hls = audio.canPlayType('application/vnd.apple.mpegurl')
    const found = (await searchStations(query)).map(s => ({
      station: cleanStation({name: s.name, url: s.url_resolved || s.url, group: TAGS[tag] && tag ? TAGS[tag] : '自訂', region: COUNTRIES[s.countrycode] || text(s.country, 30)}),
      detail: [s.codec, s.bitrate ? s.bitrate + 'k' : ''].filter(Boolean).join(' '), hls: s.hls
    })).filter(x => x.station && (hls || !x.hls) && !seen.has(x.station.url) && seen.add(x.station.url))
    $('results').replaceChildren(...found.map(({station, detail}) => {
      const add = el('button', {type: 'button', disabled: has(station.url)}, has(station.url) ? '已加入' : '加入')
      add.onclick = () => { addStation(station); add.disabled = true; add.textContent = '已加入' }
      return el('div', {className: 'item'},
        el('div', {className: 'grow'}, el('strong', {}, station.name), el('small', {}, [station.region, detail].filter(Boolean).join(' · '))),
        el('button', {type: 'button', onclick: () => play(station), aria: {label: '試聽 ' + station.name}}, '試聽'), add)
    }))
    $('searchNote').textContent = found.length ? '找到 ' + found.length + ' 台。加入前請先試聽。' : '找不到，請換個名稱、國家或類型。'
  } catch {
    $('searchNote').textContent = '目前無法搜尋，請稍後再試。'
  }
  button.disabled = false
}

function customStation() {
  const url = $('customUrl').value.trim()
  if (!isStream(url)) { $('customNote').textContent = '網址必須是 https:// 開頭。'; return null }
  const s = cleanStation({name: $('customName').value || '試聽', url, group: '自訂'})
  return s
}
$('customTry').onclick = () => { const s = customStation(); if (s) play(s) }
$('customForm').onsubmit = e => {
  e.preventDefault()
  const s = customStation()
  if (!s) return
  const known = has(s.url)
  addStation(s)
  if (current?.url === s.url) { current = s; drawStation() }
  $('customNote').textContent = known ? '這個網址已經在清單裡。' : '已加入「' + s.name + '」。'
  if (!known) $('customForm').reset()
}

/* ---------- Dialogs and settings ---------- */

function openTab(id) {
  for (const b of document.querySelectorAll('[data-tab]')) {
    b.setAttribute('aria-pressed', b.dataset.tab === id)
    $(b.dataset.tab).hidden = b.dataset.tab !== id
  }
}
function applySettings() {
  $('title').textContent = settings.title
  $('lunar').hidden = !settings.lunar
  $('calendar').hidden = !settings.calendar
  document.querySelector('main').className = settings.calendar ? '' : 'nocal'
  $('setTitle').value = settings.title
  $('setH12').checked = settings.h12
  $('setLunar').checked = settings.lunar
  $('setCalendar').checked = settings.calendar
  audio.volume = settings.volume / 100
  shownTime = shownDay = ''
  drawVolume()
  drawStation()
  show($('state').textContent)
  tick()
}
function restart(data) {
  settings = clean(data)
  save()
  stop('')
  current = stations().find(s => s.url === settings.last) || stations()[0] || null
  applySettings()
  show('')
}
$('setTitle').onchange = () => { settings.title = text($('setTitle').value, 20) || DEFAULTS.title; save(); applySettings() }
for (const [id, key] of [['setH12', 'h12'], ['setLunar', 'lunar'], ['setCalendar', 'calendar']]) {
  $(id).onchange = () => { settings[key] = $(id).checked; save(); applySettings() }
}
$('export').onclick = () => {
  const link = el('a', {href: URL.createObjectURL(new Blob([JSON.stringify(settings, null, 2)], {type: 'application/json'})), download: 'webradio-settings.json'})
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
$('import').onclick = () => $('importFile').click()
$('importFile').onchange = async () => {
  const file = $('importFile').files[0]
  $('importFile').value = ''
  if (!file) return
  try {
    const data = JSON.parse(await file.text())
    if (!data || !Array.isArray(data.added)) throw new Error('format')
    restart(data)
    $('settingsNote').textContent = '已匯入設定。'
  } catch {
    $('settingsNote').textContent = '這不是收音機的設定檔，沒有任何變更。'
  }
}
let resetArmed
$('reset').onclick = () => {
  if (!resetArmed) {
    $('reset').textContent = '會清除自訂的電台與地區，再按一次確認'
    resetArmed = setTimeout(() => { resetArmed = 0; $('reset').textContent = '全部恢復預設' }, 5000)
    return
  }
  clearTimeout(resetArmed)
  resetArmed = 0
  $('reset').textContent = '全部恢復預設'
  restart(null)
  $('settingsNote').textContent = '已恢復預設。'
}
$('restore').onclick = () => { settings.removed = []; save(); drawList(); current ||= stations()[0]; drawStation() }

for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => openTab(b.dataset.tab)
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close()
for (const d of document.querySelectorAll('dialog')) d.onclick = e => { if (e.target === d) d.close() }
$('openStations').onclick = () => { drawList(); openTab('listTab'); $('stationsBox').showModal() }
$('openPlace').onclick = () => { drawPlaces(regions); $('placeResults').replaceChildren(); $('placeNote').textContent = ''; $('placeBox').showModal() }
$('openSettings').onclick = () => { $('settingsNote').textContent = ''; $('settingsBox').showModal() }
$('monthPrev').onclick = () => moveMonth(-1)
$('monthNext').onclick = () => moveMonth(1)
$('month').onclick = () => moveMonth(0)
$('prev').innerHTML = ICONS.prev
$('next').innerHTML = ICONS.next
$('prev').onclick = () => step(-1)
$('next').onclick = () => step(1)
$('play').onclick = toggle
$('trialStop').onclick = () => stop()
$('star').onclick = () => current && toggleStar(current)
$('searchCountry').append(...Object.entries(COUNTRIES).map(([value, name]) => el('option', {value}, name)))
$('searchCountry').value = 'TW'
$('searchTag').append(...Object.entries(TAGS).map(([value, name]) => el('option', {value}, name)))

/* ---------- Start ---------- */

let regions = {}
// iPhone and iPad ignore the page's volume, so the slider would do nothing there.
audio.volume = .5
if (audio.volume !== .5) { $('volumeRow').hidden = true; $('noVolume').hidden = false }

applySettings()
setInterval(tick, 1000)
setInterval(refreshWeather, 900000)
Promise.all(['stations.json', 'regions.json'].map(f => fetch(f).then(r => r.json()))).then(([list, places]) => {
  builtin = list.map(cleanStation).filter(Boolean)
  regions = places
  current = stations().find(s => s.url === settings.last) || stations()[0] || null
  drawStation()
}).catch(() => { $('name').textContent = '電台清單讀取失敗，請重新整理' })
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {})
