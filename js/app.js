'use strict';
/* Lógica principal: ruteo por hash, sesiones, historial, progresión,
   edición de rutina, import/export y ajustes. */

const KG_PER_LB = 0.45359237;
let routine = null;
let settings = { unit: 'kg', restSec: 100 };
let pendingImport = null; // rutina validada esperando confirmación
let saveTimer = null;

const $ = sel => document.querySelector(sel);

function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
function uid(){ return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function todayISO(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function fmtDate(iso){ if (!iso) return ''; const p = iso.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
function fmtSecs(sec){ const m = Math.floor(sec / 60), s = sec % 60; return m + ':' + String(s).padStart(2, '0'); }
function round2(n){ return Math.round(n * 100) / 100; }

const byDateDesc = (a, b) => a.date === b.date ? (b.startedAt || 0) - (a.startedAt || 0) : (a.date < b.date ? 1 : -1);
const byDateAsc = (a, b) => a.date === b.date ? (a.startedAt || 0) - (b.startedAt || 0) : (a.date < b.date ? -1 : 1);

// ---- unidades: siempre guardamos kg; convertimos solo al mostrar ----
function kgToDisplay(kg){
  if (settings.unit === 'lb') return Math.round(kg / KG_PER_LB); // redondeo a 1 lb
  return Math.round(kg * 2) / 2; // redondeo a 0,5 kg
}
function displayToKg(v){
  const n = parseFloat(String(v).replace(',', '.'));
  if (isNaN(n)) return null;
  return settings.unit === 'lb' ? n * KG_PER_LB : n;
}
function fmtWeight(kg, withUnit){
  if (kg == null) return '—';
  const v = kgToDisplay(kg);
  const s = (settings.unit === 'kg' && !Number.isInteger(v)) ? v.toFixed(1) : String(v);
  return withUnit === false ? s : s + ' ' + settings.unit;
}

// ---- helpers de UI ----
let toastId = null;
function toast(msg, ms){
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastId); toastId = setTimeout(() => el.classList.remove('show'), ms || 2200);
}
function setView(html){
  const root = document.createElement('div');
  root.innerHTML = html;
  $('#view').replaceChildren(root);
  window.scrollTo(0, 0);
  return root;
}
function setNav(name){
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.nav === name));
}
function download(name, content, type){
  const blob = new Blob([content], { type: type + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---- ruteo ----
function route(){
  const parts = (location.hash || '#/home').split('/');
  const view = parts[1] || 'home', a = parts[2], b = parts[3], c = parts[4];
  switch (view) {
    case 'home': return renderHome();
    case 'session': return b === 'ex' ? renderSessionExercise(a, c) : renderSession(a);
    case 'history': return a ? renderHistoryDetail(a) : renderHistory();
    case 'progress': return renderProgress();
    case 'routine': return renderRoutine();
    case 'exercise': return renderExerciseEditor(a, b);
    case 'import': return renderImportPreview();
    case 'settings': return renderSettings();
    default: return renderHome();
  }
}

// ---- íconos de línea (heredan el color del texto) ----
const ICON_CLOCK = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>';

// ---- colores: todo dentro de la familia del naranja ----
/* Cada día de la rutina toma una familia (hacia el rojo, el amarillo o lo oscuro)
   y cada grupo muscular del día un tono: fuerte el primero, claro el segundo.
   El naranja puro queda reservado para las acciones (ver styles.css). */
const TONE_FAMILIES = [['#e8472b', '#f58f73'], ['#ffb21a', '#ffd98a'], ['#b5532a', '#dba183']];
const TONE_ABS = '#f3e6d2', TONE_OTHER = '#8d9198';
const isAbsGroup = g => /abdomin/i.test(g || '');

function dayGroups(day){
  const gs = [];
  ((day && day.exercises) || []).forEach(x => {
    const g = (x.group || '').trim();
    if (g && !/^opcional$/i.test(g) && !isAbsGroup(g) && !gs.includes(g)) gs.push(g);
  });
  return gs;
}
function dayTones(dayId){
  const di = routine.days.findIndex(d => d.id === dayId);
  return di < 0 ? [TONE_OTHER, TONE_OTHER] : TONE_FAMILIES[di % TONE_FAMILIES.length];
}
function groupColor(dayId, group){
  if (isAbsGroup(group)) return TONE_ABS;
  const gi = dayGroups(routine.days.find(d => d.id === dayId)).indexOf((group || '').trim());
  return gi === 0 || gi === 1 ? dayTones(dayId)[gi] : TONE_OTHER;
}
// grupo muscular de una entrada de sesión (las sesiones viejas no lo guardaban)
function entryGroup(s, en){
  if (en.step === 'abs') return 'Abdominales';
  if (en.group) return en.group;
  const day = routine.days.find(d => d.id === s.dayId);
  const meta = day && (day.exercises.find(x => x.id === en.exerciseId) || day.exercises.find(x => x.name === en.name));
  if (meta && meta.group) return meta.group;
  return (routine.absPool || []).some(p => p.name === en.name) ? 'Abdominales' : '';
}
function musTag(group, color, extra){
  return `<span class="mus" style="--c:${color}">${esc(group)}${extra || ''}</span>`;
}
// barra partida: un tramo por grupo muscular, proporcional a sus ejercicios
function daySplitHTML(day, style){
  const gs = dayGroups(day);
  if (!gs.length) return '';
  return `<div class="split"${style ? ` style="${style}"` : ''}>` + gs.map(g =>
    `<i style="flex:${day.exercises.filter(x => (x.group || '').trim() === g).length};--c:${groupColor(day.id, g)}"></i>`
  ).join('') + '</div>';
}

function isoOf(d){
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// "hoy", "ayer" o "hace N días" para una fecha ISO
function agoText(iso){
  const p = iso.split('-').map(Number);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const n = Math.round((t - new Date(p[0], p[1] - 1, p[2])) / 86400000);
  return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : 'hace ' + n + ' días';
}

// ---- inicio ----
/* Orden sugerido de las rutinas: primero la que menos hiciste en las últimas
   4 semanas; si empatan, la que hace más tiempo no hacés. */
function rankDays(sessions){
  const since = new Date(); since.setDate(since.getDate() - 28);
  const sinceISO = isoOf(since);
  const info = routine.days.map(d => ({ day: d, n: 0, last: '' }));
  sessions.forEach(s => {
    const e = info.find(i => i.day.id === s.dayId);
    if (!e) return;
    if (s.date > e.last) e.last = s.date;
    if (s.date >= sinceISO) e.n++;
  });
  return info.sort((a, b) => a.n - b.n || (a.last < b.last ? -1 : a.last > b.last ? 1 : 0));
}

let homeName = '';
async function renderHome(){
  setNav('home');
  const sessions = await getAllSessions();
  const open = sessions.filter(s => s.status === 'open').sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0] || null;
  const ranked = rankDays(sessions);
  const now = new Date();
  homeName = (window.Sync && Sync.status().name) || '';

  let html = `<div class="date-line">${esc(now.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }))}</div>
    <h1 class="apptitle">Hola${homeName ? ', ' + esc(homeName) : ''}</h1>`;

  const tagsOf = day => dayGroups(day).map(g =>
    musTag(g, groupColor(day.id, g), ' · ' + day.exercises.filter(x => (x.group || '').trim() === g).length)).join('');

  let heroDayId = null;
  if (open) {
    heroDayId = open.dayId;
    const dn = open.entries.filter(en => en.done).length;
    html += `<a class="hero" href="#/session/${open.id}">
      <span class="tag">Sesión en curso</span>
      <div class="name">${esc(open.dayName)}</div>
      ${daySplitHTML(routine.days.find(d => d.id === open.dayId))}
      <p>Empezada ${agoText(open.date)} · ${dn} de ${open.entries.length} ejercicios hechos</p>
      <span class="btn-primary">Continuar</span></a>`;
  } else if (ranked.length) {
    const r = ranked[0];
    heroDayId = r.day.id;
    html += `<div class="hero">
      <span class="tag">Hoy te toca</span>
      <div class="name">${esc(r.day.name)}</div>
      ${daySplitHTML(r.day)}
      <div class="tags">${tagsOf(r.day)}</div>
      <p>${r.last ? 'La última vez fue ' + agoText(r.last) : 'Todavía no la hiciste'}</p>
      <button class="btn-primary" data-day="${esc(r.day.id)}">Empezar</button></div>`;
  }

  // semana (lunes a domingo): cada día entrenado toma los tonos de su rutina
  const monday = new Date(now); monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const today = todayISO();
  html += '<div class="section-label">Esta semana</div><div class="week">';
  ['L', 'M', 'M', 'J', 'V', 'S', 'D'].forEach((lb, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const iso = isoOf(d);
    const ses = sessions.filter(s => s.date === iso).sort(byDateDesc)[0];
    const t = ses ? dayTones(ses.dayId) : null;
    html += `<span class="${iso === today ? 'today' : ''}"><i${t ? ` style="background:linear-gradient(135deg,${t[0]} 50%,${t[1]} 50%)"` : ''}></i>${lb}</span>`;
  });
  html += '</div>';

  const rest = ranked.filter(r => r.day.id !== heroDayId);
  if (rest.length) {
    html += `<div class="section-label">${open ? 'Empezar otra rutina' : 'Otras rutinas'}</div><div class="minis">` +
      rest.map(r => `<button class="mini" data-day="${esc(r.day.id)}">${daySplitHTML(r.day)}<span class="n">${esc(r.day.name)}</span><small>${r.last ? agoText(r.last) : 'sin registros'}</small></button>`).join('') +
      '</div>';
  }

  const root = setView(html);
  root.querySelectorAll('[data-day]').forEach(btn =>
    btn.addEventListener('click', () => startSession(btn.dataset.day))
  );
}

async function startSession(dayId){
  const day = routine.days.find(d => d.id === dayId);
  if (!day) return;
  const s = {
    id: 's' + Date.now(),
    dayId: day.id,
    dayName: day.name,
    date: todayISO(),
    startedAt: Date.now(),
    status: 'open',
    flowV: 2, // flujo por pasos: a. abs, b. calor, c. ejercicios, d. elongación
    warmupDone: false,
    stretchesDone: false,
    entries: day.exercises.map(x => ({
      exerciseId: x.id,
      name: x.name,
      type: x.type || 'reps',
      group: x.group || '',
      done: false,
      sets: Array.from({ length: x.sets || 3 }, () => ({ w: null, r: null }))
    }))
  };
  await putSession(s);
  location.hash = '#/session/' + s.id;
}

// ---- sesión de entrenamiento ----
const DEFAULT_VARIANTS = ['Barra', 'Mancuernas', 'Máquina', 'Hammer', 'Polea', 'Smith', 'Peso corporal'];

function findPrev(others, name, variant){
  const scan = want => {
    for (const o of others) {
      const en = (o.entries || []).find(x => x.name === name && (want === undefined || (x.variant || null) === want));
      if (en) {
        const sets = en.sets.filter(t => t.w != null || t.r != null);
        if (sets.length) return { date: o.date, sets, variant: en.variant || null };
      }
    }
    return null;
  };
  // primero la última vez con el mismo equipo; si no hay, la última vez a secas
  return (variant ? scan(variant) : null) || scan(undefined);
}

/* Últimas `n` veces que se registró un ejercicio (más reciente primero).
   Trae una fila extra para poder comparar la más vieja contra su anterior. */
function findHistory(others, name, n){
  const rows = [];
  for (const o of others) {
    const en = (o.entries || []).find(x => x.name === name);
    if (!en) continue;
    const sets = en.sets.filter(t => t.w != null || t.r != null);
    if (!sets.length) continue;
    const ws = sets.filter(t => t.w != null && t.w > 0).map(t => t.w);
    const rs = sets.filter(t => t.r != null).map(t => t.r);
    rows.push({
      date: o.date,
      variant: en.variant || null,
      sets,
      hasW: ws.length > 0,
      maxW: ws.length ? Math.max(...ws) : null,
      bestR: rs.length ? Math.max(...rs) : null
    });
    if (rows.length > n) break;
  }
  return rows;
}

/* Tabla visual del historial: fecha, peso máximo (con barra y tendencia contra
   la vez anterior), reps por serie y equipo. Si el equipo cambió respecto de
   la vez anterior se marca con ⇄; las filas de otro equipo que el elegido hoy
   se atenúan. */
function histTableHTML(hist, curVariant, isTime, n){
  if (!hist.length) return '<div class="hist-empty">Sin historial todavía: es la primera vez que lo registrás.</div>';
  const rows = hist.slice(0, n);
  const metric = r => r.hasW ? kgToDisplay(r.maxW) : (r.bestR || 0);
  const scaleW = Math.max(1, ...rows.filter(r => r.hasW).map(metric));
  const scaleR = Math.max(1, ...rows.filter(r => !r.hasW).map(metric));
  const thisYear = todayISO().slice(0, 4);
  const anyW = rows.some(r => r.hasW);

  let html = '';
  const last = rows[0];
  if (curVariant && last.variant && last.variant !== curVariant) {
    html += `<div class="hist-note">⇄ Hoy cambiás de equipo: la última vez fue con <b>${esc(last.variant)}</b></div>`;
  }
  html += `<table><thead><tr><th>Fecha</th><th>${anyW ? 'Peso máx (' + settings.unit + ')' : (isTime ? 'Mejor (seg)' : 'Mejor (reps)')}</th><th>${isTime ? 'Seg' : 'Reps'}</th><th>Equipo</th></tr></thead><tbody>`;
  rows.forEach((r, i) => {
    const older = hist[i + 1] || null;
    const changed = !!(older && r.variant && older.variant && r.variant !== older.variant);
    // la tendencia solo tiene sentido contra la vez anterior con el mismo equipo
    let trend = '';
    if (older && !changed && older.hasW === r.hasW) {
      const d = Math.round((metric(r) - metric(older)) * 10) / 10;
      trend = d > 0 ? `<span class="trend up">▲ +${d}</span>`
        : d < 0 ? `<span class="trend down">▼ ${String(d).replace('-', '−')}</span>`
        : '<span class="trend eq">=</span>';
    }
    const p = fmtDate(r.date).split('/');
    const dateLbl = p[0] + '/' + p[1] + (p[2] !== thisYear ? '/' + p[2].slice(2) : '');
    const val = r.hasW ? fmtWeight(r.maxW, false) : (r.bestR != null ? r.bestR : '—');
    const pct = Math.max(6, Math.round(metric(r) / (r.hasW ? scaleW : scaleR) * 100));
    const reps = r.sets.map(t => t.r != null ? t.r : '—').join('·');
    const dim = curVariant && r.variant && r.variant !== curVariant;
    html += `<tr class="${dim ? 'dim' : ''}${changed ? ' chg' : ''}">
      <td class="hist-date">${dateLbl}</td>
      <td><span class="hist-w">${val}</span>${trend}<div class="hist-bar"><i style="width:${pct}%"></i></div></td>
      <td class="hist-reps">${esc(reps)}</td>
      <td>${r.variant
        ? `<span class="eq-chip${changed ? ' changed' : ''}">${changed ? '⇄ ' : ''}${esc(r.variant)}</span>${changed ? `<div class="hist-was">antes: ${esc(older.variant)}</div>` : ''}`
        : '<span class="hist-reps">—</span>'}</td>
    </tr>`;
  });
  return html + '</tbody></table>';
}

function setRowHTML(ei, si, t){
  const w = t.w != null ? fmtWeight(t.w, false) : '';
  const r = t.r != null ? t.r : '';
  return `<div class="set-row" data-ei="${ei}" data-si="${si}">
    <span class="set-n">${si + 1}</span>
    <input class="in-w" type="number" inputmode="decimal" step="any" min="0" placeholder="0" value="${w}">
    <input class="in-r" type="number" inputmode="numeric" step="1" min="0" placeholder="0" value="${r}">
    <button class="btn-timer${t.rest ? ' rested' : ''}" title="${t.rest ? 'Descanso cumplido — tocá para repetirlo' : 'Arrancar descanso'}">${t.rest ? '✓' : ICON_CLOCK}</button>
  </div>`;
}

// El timer avisa acá cuando el descanso de una serie se cumple (o se salta):
// marcamos la serie con ✓, en la sesión y en pantalla si está visible.
let liveSession = null;
window.onRestDone = async ctx => {
  if (!ctx || !ctx.sid) return;
  const s = (liveSession && liveSession.id === ctx.sid) ? liveSession : await getSession(ctx.sid);
  if (!s || !s.entries[ctx.ei] || !s.entries[ctx.ei].sets[ctx.si]) return;
  s.entries[ctx.ei].sets[ctx.si].rest = 1;
  await putSession(s);
  const btn = document.querySelector(`.set-row[data-ei="${ctx.ei}"][data-si="${ctx.si}"] .btn-timer`);
  if (btn) { btn.textContent = '✓'; btn.classList.add('rested'); btn.title = 'Descanso cumplido — tocá para repetirlo'; }
};

function setsSummary(en){
  const sets = en.sets.filter(t => t.w != null || t.r != null);
  if (!sets.length) return '';
  return sets.map(t => (t.w != null ? fmtWeight(t.w, false) : '—') + '×' + (t.r != null ? t.r : '—')).join(' · ') + ' ' + settings.unit;
}
function prevSummary(prev){
  return prev.sets.map(t => (t.w != null ? fmtWeight(t.w, false) : '—') + '×' + (t.r != null ? t.r : '—')).join(' · ');
}

/* Hub del día: avance por tramos, pasos (abs, calor, ejercicios, elongación) y
   los ejercicios agrupados por músculo. Cada ejercicio se completa en su vista. */
async function renderSession(id){
  setNav('home');
  const s = await getSession(id);
  if (!s) { toast('No se encontró la sesión'); location.hash = '#/home'; return; }
  liveSession = s;
  const day = routine.days.find(d => d.id === s.dayId);
  const others = (await getAllSessions()).filter(x => x.id !== s.id).sort(byDateDesc);
  const isDone = s.status === 'done';

  // flujo por pasos (a. abdominales, b. calentamiento, c. ejercicios, d. elongación);
  // sesiones viejas (sin flowV) siguen con el flujo simple de ejercicios
  const flow2 = (s.flowV || 1) >= 2;
  const absEn = s.entries.find(en => en.step === 'abs');
  const absIdx = s.entries.indexOf(absEn);
  const pool = (routine.absPool && routine.absPool.length) ? routine.absPool : DEFAULT_ABS_POOL;

  const pend = [], ready = [];
  s.entries.forEach((en, ei) => {
    if (!isDone && en.step === 'abs' && !en.done) return; // el paso a. lo maneja el stepper
    ((en.done || isDone) ? ready : pend).push([en, ei]);
  });

  const stretches = (day && day.stretches) || [];
  const step = isDone ? '' :
    flow2 && !(absEn && absEn.done) ? 'abs' :
    flow2 && !s.warmupDone ? 'warm' :
    pend.length ? 'ex' : 'stretch';

  // barra de avance: un tramo por ejercicio, en el tono de su músculo
  const segs = s.entries.map(en =>
    `<i class="${en.done ? 'on' : ''}" style="--c:${groupColor(s.dayId, entryGroup(s, en))}"></i>`);
  if (flow2 && !absEn) segs.unshift(`<i style="--c:${TONE_ABS}"></i>`);

  let html = `<div class="session-head">
    <a class="back" href="${isDone ? '#/history/' + s.id : '#/home'}">‹ ${isDone ? 'Historial' : 'Inicio'}</a>
    <h2>${esc(s.dayName)}</h2>
    ${!isDone ? `<div class="segbar">${segs.join('')}</div>` : ''}
    <label class="date-row">Fecha <input type="date" id="sessDate" value="${esc(s.date)}"></label>
  </div>`;

  if (!isDone && flow2) {
    const order = ['abs', 'warm', 'ex', 'stretch'];
    const labels = ['Abs', 'Calor', 'Ejercicios', 'Elongación'];
    const cur = order.indexOf(step);
    html += '<div class="steps">' + order.map((k, i) =>
      `<div class="step${i < cur ? ' done' : i === cur ? ' on' : ''}">${i < cur ? '✓ ' : ''}${labels[i]}</div>`
    ).join('') + '</div>';
  }

  const metaOf = en => day ? (day.exercises.find(x => x.id === en.exerciseId) || day.exercises.find(x => x.name === en.name)) : null;
  const lastTxt = prev => {
    const ws = prev.sets.filter(t => t.w != null && t.w > 0).map(t => t.w);
    return ws.length ? fmtWeight(Math.max(...ws)) : prevSummary(prev);
  };
  const rowHTML = ([en, ei]) => {
    const done = en.done || isDone;
    const cur = setsSummary(en);
    let sub;
    if (done) sub = (en.variant ? en.variant + ' · ' : '') + (cur || 'Sin datos');
    else if (cur) sub = 'En curso: ' + cur;
    else {
      const meta = metaOf(en), prev = findPrev(others, en.name);
      sub = [meta ? meta.sets + ' × ' + meta.repsTarget : '', prev ? 'última ' + lastTxt(prev) : ''].filter(Boolean).join(' · ')
        || 'Tocá para cargar las series';
    }
    return `<a class="rw${done ? ' done' : ''}" href="#/session/${s.id}/ex/${ei}">
      <div><div class="nm">${esc(en.name)}</div><small>${esc(sub)}</small></div><span class="st">${done ? '✓' : '›'}</span></a>`;
  };
  // filas agrupadas por músculo, con abdominales al final
  const groupsHTML = list => {
    const order = [], map = new Map();
    list.forEach(it => {
      const g = entryGroup(s, it[0]) || 'Otros';
      if (!map.has(g)) { map.set(g, []); order.push(g); }
      map.get(g).push(it);
    });
    order.sort((a, b) => (isAbsGroup(a) ? 1 : 0) - (isAbsGroup(b) ? 1 : 0));
    return order.map(g => {
      const items = map.get(g);
      const dn = items.filter(it => it[0].done || isDone).length;
      return `<div class="gh">${musTag(g, groupColor(s.dayId, g))}<small>${dn} de ${items.length}</small></div>
        <div class="rows">${items.map(rowHTML).join('')}</div>`;
    }).join('');
  };

  // --- paso a: abdominales ---
  if (step === 'abs') {
    html += `<div class="gh">${musTag('Abdominales', TONE_ABS)}<small>${absEn ? 'el de hoy' : 'elegí el de hoy'}</small></div>`;
    if (absEn) {
      html += `<div class="rows">${rowHTML([absEn, absIdx])}</div>
        <button id="absChange" class="btn-ghost">Elegir otro abdominal</button>`;
    } else {
      html += '<div class="rows">' + pool.map((p, pi) => {
        const prev = findPrev(others, p.name);
        return `<button class="rw abs-opt" data-abs="${pi}">
          <div><div class="nm">${esc(p.name)}</div><small>${esc((p.sets || 3) + ' × ' + (p.repsTarget || '10-15'))}${prev ? ' · última ' + esc(lastTxt(prev)) : ''}</small></div>
          <span class="st">›</span></button>`;
      }).join('') + '</div>';
    }
  }

  // --- paso b: entrada en calor ---
  if (step === 'warm') {
    const machine = settings.warmupMode === 'machine';
    html += `<div class="section-label">Entrada en calor</div>
      <div class="card">
        <div class="ex-name">5 minutos de correr</div>
        <div class="variants">
          <button class="chip${machine ? '' : ' on'}" data-warmmode="timer">Con reloj acá</button>
          <button class="chip${machine ? ' on' : ''}" data-warmmode="machine">En cinta (sin reloj)</button>
        </div>
        <div class="card-sub" style="margin-top:10px">${machine
          ? 'La cinta ya te marca el tiempo: marcá acá cuando termines.'
          : 'Ritmo suave. Arrancá el reloj o marcalo cuando termines.'}</div>
        ${machine ? '' : `<div id="restInline" class="rest-inline" hidden>
          <div class="rest-top"><span id="riLabel">Corriendo</span><b id="riTime">5:00</b></div>
          <div class="rest-track"><div id="riBar"></div></div>
          <div class="rest-btns"><button id="riMinus">−15s</button><button id="riPlus">+15s</button><button id="riSkip">Parar</button></div>
        </div>
        <button id="warmStart" class="btn-ghost">Arrancar 5:00</button>`}
        <button id="warmDoneBtn" class="btn-primary">Terminé el calentamiento</button>
      </div>`;
  }

  // --- paso c: ejercicios, agrupados por músculo ---
  if (step === 'ex') {
    html += `<div class="section-label">Elegí el próximo · ${pend.length} restante${pend.length === 1 ? '' : 's'}</div>` +
      groupsHTML(s.entries.map((en, ei) => [en, ei]).filter(it => !(it[0].step === 'abs' && !it[0].done)));
  }

  // --- paso d: elongación: un tilde por estiramiento; al marcar el último
  // la sesión se guarda sola ---
  if (step === 'stretch') {
    if (stretches.length && !s.stretchesDone) {
      const ticks = s.stretchTicks || {};
      const nDone = stretches.filter((_, i) => ticks[i]).length;
      html += `<div class="section-label">Elongación · tildá cada una al terminarla (${nDone}/${stretches.length})</div><div class="card">` +
        stretches.map((x, i) => `<div class="stretch-item${ticks[i] ? ' done' : ''}">${stretchMediaHTML(x)}
          <div class="stretch-info">${esc(x.name)}${x.url ? `<br><a href="${esc(x.url)}" target="_blank" rel="noopener">ver más ↗</a>` : ''}</div>
          <button class="stretch-tick${ticks[i] ? ' on' : ''}" data-st="${i}" title="${ticks[i] ? 'Hecha — tocá para desmarcar' : 'Marcar como hecha'}">${ticks[i] ? '✓' : ''}</button></div>`).join('') +
        `<div class="card-sub">Al tildar la última, la sesión se guarda sola.</div>
        <button id="stretchSkip" class="btn-ghost">Saltar lo que falta y guardar sesión</button></div>`;
    } else {
      html += `<div class="card"><div class="ex-name">¡Día completo!</div>
        <div class="card-sub">${s.stretchesDone ? 'Ejercicios y elongación listos.' : 'Todos los ejercicios listos.'} Confirmá para guardar la sesión.</div>
        <button id="finishBtn" class="btn-primary">Finalizar y guardar sesión</button></div>`;
    }
  }

  if (step !== 'ex' && ready.length) {
    html += `<div class="section-label">${isDone ? 'Ejercicios · tocá uno para editarlo' : 'Hechos'}</div>` + groupsHTML(ready);
  }

  if (!isDone) {
    html += `<details class="more"><summary>Más opciones</summary>
      ${step !== 'stretch' ? `<button id="finishEarly" class="btn-ghost">Finalizar ahora (incompleta)</button>` : ''}
      <button id="discardBtn" class="btn-danger">Descartar sesión</button>
    </details>`;
  } else {
    html += `<div class="session-actions"><div class="card-sub" style="text-align:center">Los cambios se guardan solos al editar cada ejercicio.</div></div>`;
  }

  const root = setView(html);
  const q = sel => root.querySelector(sel);
  q('#sessDate').addEventListener('change', async e => {
    if (e.target.value) { s.date = e.target.value; await putSession(s); }
  });
  const finish = async () => {
    s.status = 'done'; s.finishedAt = Date.now();
    await putSession(s);
    toast('Sesión guardada');
    location.hash = '#/home';
  };

  // paso a: elegir / cambiar abdominal
  root.querySelectorAll('.abs-opt').forEach(b => b.addEventListener('click', async () => {
    const p = pool[+b.dataset.abs];
    if (!p) return;
    s.entries.unshift({
      exerciseId: 'abs',
      name: p.name,
      type: p.type === 'time' ? 'time' : 'reps',
      step: 'abs',
      group: 'Abdominales',
      done: false,
      sets: Array.from({ length: p.sets || 3 }, () => ({ w: null, r: null }))
    });
    await putSession(s);
    location.hash = '#/session/' + s.id + '/ex/0';
  }));
  if (q('#absChange')) q('#absChange').addEventListener('click', async () => {
    const hasData = absEn && absEn.sets.some(t => t.w != null || t.r != null);
    if (hasData && !confirm('Este abdominal ya tiene series cargadas. ¿Descartarlas y elegir otro?')) return;
    s.entries.splice(absIdx, 1);
    await putSession(s);
    renderSession(id);
  });

  // paso b: calentamiento
  root.querySelectorAll('[data-warmmode]').forEach(b => b.addEventListener('click', async () => {
    if (settings.warmupMode === b.dataset.warmmode) return;
    settings.warmupMode = b.dataset.warmmode; // se acuerda para la próxima
    if (b.dataset.warmmode === 'machine') Timer.skip();
    await setKV('settings', settings);
    renderSession(id);
  }));
  if (q('#warmStart')) q('#warmStart').addEventListener('click', () =>
    Timer.start(300, { label: 'Corriendo', done: '¡Calentamiento listo!' }));
  if (q('#warmDoneBtn')) q('#warmDoneBtn').addEventListener('click', async () => {
    Timer.skip();
    s.warmupDone = true;
    await putSession(s);
    toast('Calentamiento listo');
    renderSession(id); // pasa solo al paso c
  });

  // paso d: tilde por estiramiento; el último tilde (o saltar) guarda la sesión
  root.querySelectorAll('.stretch-tick').forEach(b => b.addEventListener('click', async () => {
    const i = +b.dataset.st;
    s.stretchTicks = s.stretchTicks || {};
    if (s.stretchTicks[i]) delete s.stretchTicks[i];
    else s.stretchTicks[i] = 1;
    if (stretches.length && stretches.every((_, j) => s.stretchTicks[j])) {
      s.stretchesDone = true;
      await finish();
      return;
    }
    await putSession(s);
    renderSession(id);
  }));
  if (q('#stretchSkip')) q('#stretchSkip').addEventListener('click', async () => {
    s.stretchesDone = true;
    await finish();
  });
  if (q('#finishBtn')) q('#finishBtn').addEventListener('click', finish);
  if (q('#finishEarly')) q('#finishEarly').addEventListener('click', () => {
    const left = s.entries.filter(en => !en.done).length;
    if (confirm(`Te quedan ${left} ejercicio${left === 1 ? '' : 's'} sin marcar. ¿Finalizar la sesión igual?`)) finish();
  });
  if (q('#discardBtn')) q('#discardBtn').addEventListener('click', async () => {
    if (confirm('¿Descartar esta sesión y sus datos?')) {
      await deleteSession(s.id);
      toast('Sesión descartada');
      location.hash = '#/home';
    }
  });
}

/* Vista de un ejercicio: cargás las series, descansás con el timer y lo marcás
   como terminado para volver al hub del día. Todo se autoguarda. */
async function renderSessionExercise(id, eiRaw){
  setNav('home');
  const s = await getSession(id);
  if (!s) { toast('No se encontró la sesión'); location.hash = '#/home'; return; }
  liveSession = s;
  const ei = parseInt(eiRaw, 10);
  const en = s.entries[ei];
  if (!en) { location.hash = '#/session/' + s.id; return; }
  const day = routine.days.find(d => d.id === s.dayId);
  let meta = day ? (day.exercises.find(x => x.id === en.exerciseId) || day.exercises.find(x => x.name === en.name)) : null;
  if (!meta && en.step === 'abs') {
    const p = ((routine.absPool && routine.absPool.length) ? routine.absPool : DEFAULT_ABS_POOL).find(x => x.name === en.name);
    if (p) meta = { group: 'Abdominales', grip: '', sets: p.sets || 3, repsTarget: p.repsTarget || '10-15', restSec: settings.restSec, url: p.url || '', variants: ['Con peso', 'Sin peso', 'Con banda'] };
  }
  const others = (await getAllSessions()).filter(x => x.id !== s.id).sort(byDateDesc);
  const HIST_N = 4;
  const hist = findHistory(others, en.name, HIST_N);
  const isTime = en.type === 'time';
  const isDone = s.status === 'done';
  const doneN = s.entries.filter(x => x.done).length;
  const variants = (meta && Array.isArray(meta.variants) && meta.variants.length) ? meta.variants : DEFAULT_VARIANTS;

  const group = entryGroup(s, en);
  const gcol = groupColor(s.dayId, group);

  let html = `<div class="session-head">
    <a class="back" href="#/session/${s.id}">‹ ${esc(s.dayName)}${isDone ? '' : ` · ${doneN} de ${s.entries.length}`}</a>
    ${group ? musTag(group, gcol) : ''}
    <h2>${esc(en.name)}</h2>
    ${meta ? `<div class="ex-meta">Objetivo ${esc(meta.sets + ' × ' + meta.repsTarget)} · descanso ${fmtSecs(meta.restSec || settings.restSec)}</div>
      ${meta.grip ? `<div class="ex-meta">${esc(meta.grip)}</div>` : ''}` : ''}
    ${meta && meta.url ? `<a class="demo" href="${esc(meta.url)}" target="_blank" rel="noopener">Ver demo ↗</a>` : ''}
  </div>
  <section class="exercise">
    <div class="variants">${variants.map(v => `<button class="chip${(en.variant || '') === v ? ' on' : ''}" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>
    <div class="hist" style="--c:${gcol}">
      <div class="hist-title">Últimas ${HIST_N} veces</div>
      <div id="histBox">${histTableHTML(hist, en.variant || null, isTime, HIST_N)}</div>
    </div>
    <div class="sets" data-ei="${ei}">
      <div class="set-row set-row-head"><span>#</span><span>Peso (${settings.unit})</span><span>${isTime ? 'Seg' : 'Reps'}</span><span></span></div>`;
  en.sets.forEach((t, si) => { html += setRowHTML(ei, si, t); });
  html += `</div>
    <div id="restInline" class="rest-inline" hidden>
      <div class="rest-top"><span id="riLabel">Descanso</span><b id="riTime">0:00</b></div>
      <div class="rest-track"><div id="riBar"></div></div>
      <div class="rest-btns"><button id="riMinus">−15s</button><button id="riPlus">+15s</button><button id="riSkip">Saltar</button></div>
    </div>
    <button class="btn-ghost add-set">+ serie</button>
  </section>
  <div class="session-actions">
    ${!isDone && !en.done ? `<button id="exDone" class="btn-primary">Terminé este ejercicio</button>` : ''}
    ${!isDone && en.done ? `<a class="btn-primary" href="#/session/${s.id}">Volver a la rutina del día</a>
      <button id="exUndone" class="btn-ghost">Marcar como pendiente</button>` : ''}
    ${isDone ? `<a class="btn-primary" href="#/session/${s.id}">Volver</a>` : ''}
    <div class="savehint" id="saveHint"></div>
  </div>`;

  const root = setView(html);
  const hint = root.querySelector('#saveHint');
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      await putSession(s);
      if (hint) {
        hint.textContent = 'Guardado ✓';
        setTimeout(() => { if (hint.textContent === 'Guardado ✓') hint.textContent = ''; }, 1500);
      }
    }, 300);
  };

  root.addEventListener('input', e => {
    const row = e.target.closest('.set-row');
    if (!row || row.classList.contains('set-row-head')) return;
    const t = en.sets[+row.dataset.si];
    if (e.target.classList.contains('in-w')) t.w = displayToKg(e.target.value);
    if (e.target.classList.contains('in-r')) {
      const n = parseFloat(e.target.value);
      t.r = isNaN(n) ? null : n;
    }
    save();
  });

  root.addEventListener('click', async e => {
    const chip = e.target.closest('.chip');
    if (chip) {
      en.variant = en.variant === chip.dataset.v ? null : chip.dataset.v;
      root.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.v === en.variant));
      // refresca la tabla: atenúa otros equipos y avisa si hoy cambia
      root.querySelector('#histBox').innerHTML = histTableHTML(hist, en.variant || null, isTime, HIST_N);
      save();
      return;
    }
    const tbtn = e.target.closest('.btn-timer');
    if (tbtn) {
      // tocar el ✓ vuelve a arrancar el descanso para esa serie
      const si = +tbtn.closest('.set-row').dataset.si;
      if (en.sets[si]) en.sets[si].rest = 0;
      tbtn.innerHTML = ICON_CLOCK; tbtn.classList.remove('rested'); tbtn.title = 'Descanso en curso';
      save();
      Timer.start((meta && meta.restSec) || settings.restSec, { ctx: { sid: s.id, ei, si } });
      return;
    }
    if (e.target.closest('.add-set')) {
      en.sets.push({ w: null, r: null });
      root.querySelector('.sets').insertAdjacentHTML('beforeend', setRowHTML(ei, en.sets.length - 1, en.sets[en.sets.length - 1]));
      save();
      return;
    }
    if (e.target.id === 'exDone' || e.target.id === 'exUndone') {
      en.done = e.target.id === 'exDone';
      clearTimeout(saveTimer);
      await putSession(s);
      if (en.done) toast('Ejercicio listo');
      location.hash = '#/session/' + s.id;
    }
  });
}

// ---- historial ----
function countSets(s){
  let n = 0;
  for (const en of s.entries) n += en.sets.filter(t => t.w != null || t.r != null).length;
  return n;
}
function totalVolume(s){
  let v = 0;
  for (const en of s.entries) for (const t of en.sets) if (t.w != null && t.r != null) v += t.w * t.r;
  return v;
}

async function renderHistory(){
  setNav('history');
  const sessions = (await getAllSessions()).sort(byDateDesc);
  let html = '<h1 class="apptitle">Historial</h1>';
  if (!sessions.length) html += '<p class="empty">Todavía no hay sesiones.<br>Arrancá una desde Inicio.</p>';
  for (const s of sessions) {
    html += `<a class="card card-row" href="#/history/${s.id}">
      <div>${daySplitHTML(routine.days.find(d => d.id === s.dayId))}<div class="card-title">${esc(s.dayName)}</div>
      <div class="card-sub">${fmtDate(s.date)}${s.status === 'open' ? ' · en curso' : ''} · ${countSets(s)} series · vol. ${fmtWeight(totalVolume(s))}</div></div>
      <div class="chev">›</div></a>`;
  }
  setView(html);
}

async function renderHistoryDetail(id){
  setNav('history');
  const s = await getSession(id);
  if (!s) { location.hash = '#/history'; return; }
  let html = `<div class="session-head"><a class="back" href="#/history">‹ Historial</a>
    <h2>${esc(s.dayName)}</h2>
    <div class="card-sub">${fmtDate(s.date)}${s.status === 'open' ? ' · en curso' : ''} · volumen total ${fmtWeight(totalVolume(s))}</div></div>`;
  for (const en of s.entries) {
    const sets = en.sets.filter(t => t.w != null || t.r != null);
    const g = entryGroup(s, en);
    html += `<div class="card">${g ? musTag(g, groupColor(s.dayId, g)) : ''}<div class="ex-name">${esc(en.name)}${en.variant ? ' · ' + esc(en.variant) : ''}</div>` +
      (sets.length
        ? `<div class="detail-sets">${sets.map((t, i) => `<span class="pill">${i + 1}: ${t.w != null ? fmtWeight(t.w, false) : '—'}×${t.r != null ? t.r : '—'}${en.type === 'time' ? '″' : ''}</span>`).join('')}</div>`
        : '<div class="card-sub">Sin datos</div>') +
      '</div>';
  }
  html += `<div class="session-actions">
    <a class="btn-primary" href="#/session/${s.id}">Editar sesión</a>
    <button id="delSess" class="btn-danger">Borrar sesión</button></div>`;
  const root = setView(html);
  root.querySelector('#delSess').addEventListener('click', async () => {
    if (confirm('¿Borrar esta sesión? No se puede deshacer.')) {
      await deleteSession(s.id);
      toast('Sesión borrada');
      location.hash = '#/history';
    }
  });
}

// ---- stats del período (mes / año / todo) ----
let statsPeriod = 'month';
const MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function statsHTML(sessions){
  const now = todayISO();
  const inPeriod =
    statsPeriod === 'month' ? s => s.date.slice(0, 7) === now.slice(0, 7) :
    statsPeriod === 'year' ? s => s.date.slice(0, 4) === now.slice(0, 4) :
    () => true;
  const label = statsPeriod === 'month' ? 'este mes' : statsPeriod === 'year' ? 'este año' : 'histórico';
  const ss = sessions.filter(inPeriod);
  let sets = 0, vol = 0;
  ss.forEach(s => { sets += countSets(s); vol += totalVolume(s); });

  let html = `<div class="seg stats-seg">
    <button class="seg-btn ${statsPeriod === 'month' ? 'on' : ''}" data-p="month">Este mes</button>
    <button class="seg-btn ${statsPeriod === 'year' ? 'on' : ''}" data-p="year">Este año</button>
    <button class="seg-btn ${statsPeriod === 'all' ? 'on' : ''}" data-p="all">Todo</button>
  </div>
  <div class="stat-grid">
    <div class="stat-box"><div class="stat-num">${ss.length}</div><div class="stat-lbl">sesiones</div></div>
    <div class="stat-box"><div class="stat-num">${sets}</div><div class="stat-lbl">series</div></div>
    <div class="stat-box"><div class="stat-num">${fmtTick(kgToDisplay(vol))}</div><div class="stat-lbl">volumen (${settings.unit})</div></div>
  </div>`;

  // balance entre días: cuántas veces hiciste cada día de la rutina en el período
  const cnt = new Map();
  routine.days.forEach(d => cnt.set(d.id, { name: d.name, n: 0, last: '', day: d }));
  ss.forEach(s => {
    let e = cnt.get(s.dayId);
    if (!e) { // el día ya no existe en la rutina: agrupamos por nombre
      for (const v of cnt.values()) if (v.name === s.dayName) { e = v; break; }
      if (!e) { e = { name: s.dayName, n: 0, last: '', day: null }; cnt.set('x:' + s.dayName, e); }
    }
    e.n++;
    if (s.date > e.last) e.last = s.date;
  });
  const rows = [...cnt.values()];
  if (rows.length) {
    const maxN = Math.max(1, ...rows.map(r => r.n));
    html += `<div class="card"><div class="chart-title">Balance de días (${label})</div>`;
    rows.forEach(r => {
      const w = 'width:' + Math.round(r.n / maxN * 100) + '%';
      const bar = !r.n ? '' : (r.day && daySplitHTML(r.day, w)) || `<div class="split" style="${w}"><i style="flex:1;--c:${TONE_OTHER}"></i></div>`;
      html += `<div class="bal-row">
        <div class="bal-name">${esc(r.name)}</div>
        <div class="bal-n">${r.n}</div>
        <div class="bal-track">${bar}</div>
      </div>`;
    });
    const dayRows = routine.days.map(d => cnt.get(d.id));
    if (dayRows.length > 1) {
      const dMin = Math.min(...dayRows.map(r => r.n)), dMax = Math.max(...dayRows.map(r => r.n));
      if (dMax > dMin) {
        const cand = dayRows.filter(r => r.n === dMin).sort((a, b) => (a.last || '') < (b.last || '') ? -1 : 1)[0];
        html += `<div class="bal-hint">Venís desparejo: te conviene hacer <b>${esc(cand.name)}</b> (${dMin} ${dMin === 1 ? 'vez' : 'veces'} contra ${dMax}).</div>`;
      } else if (dMax > 0) {
        html += '<div class="bal-hint">Venís parejo entre los días.</div>';
      }
    }
    html += '</div>';
  }

  // series por músculo en el período, cada una en su tono
  const mus = new Map();
  ss.forEach(s => s.entries.forEach(en => {
    const n = en.sets.filter(t => t.w != null || t.r != null).length;
    if (!n) return;
    const g = entryGroup(s, en) || 'Otros';
    const e = mus.get(g) || { n: 0, c: groupColor(s.dayId, g) };
    e.n += n;
    mus.set(g, e);
  }));
  if (mus.size) {
    const maxM = Math.max(...[...mus.values()].map(e => e.n));
    html += `<div class="card"><div class="chart-title">Series por músculo (${label})</div>` +
      [...mus.entries()].sort((a, b) => b[1].n - a[1].n).map(([g, e]) =>
        `<div class="mrow">${musTag(g, e.c)}<div class="mbar"><i style="width:${Math.max(3, Math.round(e.n / maxM * 100))}%;--c:${e.c}"></i></div><span>${e.n}</span></div>`
      ).join('') + '</div>';
  }

  // desglose: sesiones por mes (en "este año") o por año (en "todo")
  if (statsPeriod !== 'month' && ss.length) {
    const bucket = new Map();
    const keyOf = statsPeriod === 'year' ? s => s.date.slice(5, 7) : s => s.date.slice(0, 4);
    ss.forEach(s => bucket.set(keyOf(s), (bucket.get(keyOf(s)) || 0) + 1));
    const keys = statsPeriod === 'year'
      ? Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))
      : [...bucket.keys()].sort();
    const lbl = statsPeriod === 'year' ? k => MONTHS_ES[+k - 1] : k => k;
    const maxB = Math.max(1, ...keys.map(k => bucket.get(k) || 0));
    html += `<div class="card"><div class="chart-title">Sesiones por ${statsPeriod === 'year' ? 'mes' : 'año'}</div><div class="mini-bars">` +
      keys.map(k => {
        const n = bucket.get(k) || 0;
        return `<div class="mini-bar"><i>${n || ''}</i><div style="height:${Math.round(n / maxB * 56)}px"></div><span>${lbl(k)}</span></div>`;
      }).join('') +
      '</div></div>';
  }
  return html;
}

// ---- progresión ----
let progressSel = null;
async function renderProgress(){
  setNav('progress');
  const sessions = (await getAllSessions()).sort(byDateAsc);
  const names = [];
  routine.days.forEach(d => d.exercises.forEach(x => { if (!names.includes(x.name)) names.push(x.name); }));
  (routine.absPool || []).forEach(p => { if (!names.includes(p.name)) names.push(p.name); });
  sessions.forEach(s => s.entries.forEach(en => { if (!names.includes(en.name)) names.push(en.name); }));
  if (!names.length) { setView('<h1 class="apptitle">Progreso</h1><p class="empty">No hay ejercicios.</p>'); return; }
  const sel = names.includes(progressSel) ? progressSel : names[0];

  const pts = [];
  for (const s of sessions) {
    const en = s.entries.find(x => x.name === sel);
    if (!en) continue;
    const sets = en.sets.filter(t => t.w != null && t.r != null && t.r > 0);
    if (!sets.length) continue;
    pts.push({
      date: s.date,
      max: Math.max.apply(null, sets.map(t => t.w)),
      vol: sets.reduce((a, t) => a + t.w * t.r, 0)
    });
  }

  let html = `<h1 class="apptitle">Progreso</h1>
    ${statsHTML(sessions)}
    <div class="section-label">Por ejercicio</div>
    <select id="progSel" class="input">${names.map(n => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  if (!pts.length) {
    html += '<p class="empty">Sin datos todavía para este ejercicio.<br>Registrá alguna sesión primero.</p>';
  } else {
    html += `<div class="card"><div class="chart-title">Peso máximo por sesión (${settings.unit})</div><div id="chartMax"></div></div>
      <div class="card"><div class="chart-title">Volumen total por sesión (peso × reps, ${settings.unit})</div><div id="chartVol"></div></div>`;
  }
  const root = setView(html);
  root.querySelectorAll('.stats-seg .seg-btn').forEach(b => b.addEventListener('click', () => {
    statsPeriod = b.dataset.p;
    renderProgress();
  }));
  root.querySelector('#progSel').addEventListener('change', e => {
    progressSel = e.target.value;
    renderProgress();
  });
  if (pts.length) {
    const labels = pts.map(p => fmtDate(p.date).slice(0, 5));
    renderLineChart(root.querySelector('#chartMax'), labels, pts.map(p => kgToDisplay(p.max)));
    renderLineChart(root.querySelector('#chartVol'), labels, pts.map(p => Math.round(kgToDisplay(p.vol))));
  }
}

// ---- edición de rutina ----
async function renderRoutine(){
  setNav('routine');
  let html = '<h1 class="apptitle">Rutina</h1>';
  routine.days.forEach(d => {
    html += `<div class="card"><div class="ex-name">${esc(d.name)}</div><div class="ex-list">`;
    d.exercises.forEach((x, i) => {
      html += `<div class="ex-row">
        <div class="ex-row-info"><div>${esc(x.name)}</div><div class="card-sub">${esc(x.group)} · ${x.sets} x ${esc(x.repsTarget)}${x.type === 'time' ? ' (tiempo)' : ''}</div></div>
        <div class="ex-row-btns">
          <button class="btn-icon mv" data-d="${esc(d.id)}" data-i="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn-icon mv" data-d="${esc(d.id)}" data-i="${i}" data-dir="1" ${i === d.exercises.length - 1 ? 'disabled' : ''}>↓</button>
          <a class="btn-icon" href="#/exercise/${esc(d.id)}/${esc(x.id)}">✎</a>
          <button class="btn-icon del" data-d="${esc(d.id)}" data-i="${i}">✕</button>
        </div></div>`;
    });
    html += `</div><a class="btn-ghost" href="#/exercise/${esc(d.id)}/new">+ Agregar ejercicio</a></div>`;
  });
  html += `<div class="card">
    <div class="ex-name">Importar / Exportar</div>
    <button id="impRoutine" class="btn-ghost">Importar rutina (JSON)</button>
    <input type="file" id="impFile" accept=".json,application/json" hidden>
    <button id="expRoutine" class="btn-ghost">Exportar rutina (JSON)</button>
    <button id="expHistJson" class="btn-ghost">Exportar historial (JSON)</button>
    <button id="expHistCsv" class="btn-ghost">Exportar historial (CSV)</button>
    <div class="card-sub">El esquema JSON está documentado en el README del proyecto.</div>
  </div>`;
  const root = setView(html);

  root.querySelectorAll('.mv').forEach(b => b.addEventListener('click', async () => {
    const d = routine.days.find(x => x.id === b.dataset.d);
    const i = +b.dataset.i, j = i + (+b.dataset.dir);
    const it = d.exercises.splice(i, 1)[0];
    d.exercises.splice(j, 0, it);
    await setKV('routine', routine);
    renderRoutine();
  }));
  root.querySelectorAll('.del').forEach(b => b.addEventListener('click', async () => {
    const d = routine.days.find(x => x.id === b.dataset.d);
    const i = +b.dataset.i;
    if (confirm('¿Borrar "' + d.exercises[i].name + '" de la rutina?')) {
      d.exercises.splice(i, 1);
      await setKV('routine', routine);
      renderRoutine();
    }
  }));
  root.querySelector('#expRoutine').addEventListener('click', () =>
    download('rutina.json', JSON.stringify(routine, null, 2), 'application/json'));
  root.querySelector('#impRoutine').addEventListener('click', () => root.querySelector('#impFile').click());
  root.querySelector('#impFile').addEventListener('change', onImportFile);
  root.querySelector('#expHistJson').addEventListener('click', async () => {
    const ss = (await getAllSessions()).sort(byDateAsc);
    download('historial.json', JSON.stringify(ss, null, 2), 'application/json');
  });
  root.querySelector('#expHistCsv').addEventListener('click', async () => {
    const ss = (await getAllSessions()).sort(byDateAsc);
    const q = t => '"' + String(t).replace(/"/g, '""') + '"';
    let csv = 'fecha,dia,ejercicio,equipo,serie,peso_kg,reps_o_seg\n';
    for (const s of ss) for (const en of s.entries) en.sets.forEach((t, i) => {
      if (t.w == null && t.r == null) return;
      csv += [s.date, q(s.dayName), q(en.name), q(en.variant || ''), i + 1, t.w != null ? round2(t.w) : '', t.r != null ? t.r : ''].join(',') + '\n';
    });
    download('historial.csv', csv, 'text/csv');
  });
}

// ---- import de rutina ----
function strOr(v){ return typeof v === 'string' ? v : ''; }
function validateRoutine(obj){
  const errors = [];
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj))
    return { ok: false, errors: ['La raíz debe ser un objeto con la propiedad "days".'] };
  if (!Array.isArray(obj.days) || !obj.days.length)
    return { ok: false, errors: ['Falta "days": lista con al menos un día.'] };
  const days = obj.days.map((d, di) => {
    if (typeof d !== 'object' || d === null) { errors.push(`Día ${di + 1}: debe ser un objeto.`); return null; }
    if (!d.name || typeof d.name !== 'string') errors.push(`Día ${di + 1}: falta "name" (texto).`);
    if (!Array.isArray(d.exercises) || !d.exercises.length) errors.push(`Día ${di + 1}: falta "exercises" (lista con al menos un ejercicio).`);
    const exercises = (Array.isArray(d.exercises) ? d.exercises : []).map((x, xi) => {
      const tag = `Día ${di + 1}, ejercicio ${xi + 1}`;
      if (typeof x !== 'object' || x === null) { errors.push(`${tag}: debe ser un objeto.`); return null; }
      if (!x.name || typeof x.name !== 'string') errors.push(`${tag}: falta "name".`);
      const sets = Number(x.sets);
      if (x.sets != null && (!Number.isInteger(sets) || sets < 1 || sets > 20)) errors.push(`${tag}: "sets" debe ser un entero entre 1 y 20.`);
      if (x.type != null && x.type !== 'reps' && x.type !== 'time') errors.push(`${tag}: "type" debe ser "reps" o "time".`);
      const rest = Number(x.restSec);
      if (x.restSec != null && (isNaN(rest) || rest < 5 || rest > 3600)) errors.push(`${tag}: "restSec" debe ser un número entre 5 y 3600.`);
      return {
        id: typeof x.id === 'string' ? x.id : uid(),
        group: strOr(x.group),
        name: String(x.name || ''),
        grip: strOr(x.grip),
        sets: Number.isInteger(sets) && sets > 0 ? sets : 3,
        repsTarget: strOr(x.repsTarget) || '8-12',
        type: x.type === 'time' ? 'time' : 'reps',
        restSec: !isNaN(rest) && rest >= 5 ? rest : DEFAULT_REST,
        url: strOr(x.url),
        variants: Array.isArray(x.variants) ? x.variants.map(v => String(v).trim()).filter(Boolean).slice(0, 20) : []
      };
    }).filter(Boolean);
    const stretches = Array.isArray(d.stretches)
      ? d.stretches.filter(t => t && t.name).map(t => ({ name: String(t.name), url: strOr(t.url), media: strOr(t.media) }))
      : [];
    return { id: typeof d.id === 'string' ? d.id : uid(), name: String(d.name || `Día ${di + 1}`), exercises, stretches };
  }).filter(Boolean);
  const absPool = Array.isArray(obj.absPool)
    ? obj.absPool.filter(p => p && p.name).map(p => ({
        name: String(p.name),
        type: p.type === 'time' ? 'time' : 'reps',
        sets: Number.isInteger(Number(p.sets)) && Number(p.sets) > 0 ? Math.min(20, Number(p.sets)) : 3,
        repsTarget: strOr(p.repsTarget) || '10-15',
        url: strOr(p.url)
      }))
    : null;
  if (errors.length) return { ok: false, errors };
  return { ok: true, routine: { version: 1, days, absPool: (absPool && absPool.length) ? absPool : DEFAULT_ABS_POOL } };
}

async function onImportFile(e){
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let obj;
  try { obj = JSON.parse(await f.text()); }
  catch (err) { alert('El archivo no es JSON válido:\n' + err.message); return; }
  const res = validateRoutine(obj);
  if (!res.ok) { alert('La rutina no es válida:\n\n- ' + res.errors.join('\n- ')); return; }
  pendingImport = res.routine;
  location.hash = '#/import';
}

function renderImportPreview(){
  setNav('routine');
  if (!pendingImport) { location.hash = '#/routine'; return; }
  let html = `<div class="session-head"><a class="back" href="#/routine">‹ Rutina</a><h2>Vista previa de importación</h2>
    <div class="card-sub">Esto reemplaza tu rutina actual. El historial de sesiones no se toca.</div></div>`;
  pendingImport.days.forEach(d => {
    html += `<div class="card"><div class="ex-name">${esc(d.name)}</div><ul class="preview-list">` +
      d.exercises.map(x => `<li>${esc(x.name)} — ${x.sets} x ${esc(x.repsTarget)}${x.type === 'time' ? ' (tiempo)' : ''}</li>`).join('') +
      `</ul>` +
      (d.stretches.length ? `<div class="card-sub">${d.stretches.length} estiramientos</div>` : '') +
      '</div>';
  });
  html += `<div class="session-actions">
    <button id="impOk" class="btn-primary">Confirmar e importar</button>
    <button id="impNo" class="btn-ghost">Cancelar</button></div>`;
  const root = setView(html);
  root.querySelector('#impOk').addEventListener('click', async () => {
    routine = pendingImport;
    pendingImport = null;
    await setKV('routine', routine);
    toast('Rutina importada ✓');
    location.hash = '#/routine';
  });
  root.querySelector('#impNo').addEventListener('click', () => {
    pendingImport = null;
    location.hash = '#/routine';
  });
}

// ---- editor de ejercicio ----
function renderExerciseEditor(dayId, exId){
  setNav('routine');
  const day = routine.days.find(d => d.id === dayId);
  if (!day) { location.hash = '#/routine'; return; }
  const isNew = exId === 'new';
  const x = isNew
    ? { group: '', name: '', grip: '', sets: 3, repsTarget: '8-12', type: 'reps', restSec: settings.restSec, url: '', variants: [] }
    : day.exercises.find(e => e.id === exId);
  if (!x) { location.hash = '#/routine'; return; }

  const root = setView(`
    <div class="session-head"><a class="back" href="#/routine">‹ Rutina</a>
    <h2>${isNew ? 'Nuevo ejercicio' : 'Editar ejercicio'}</h2><div class="card-sub">${esc(day.name)}</div></div>
    <div class="card form">
      <label>Nombre<input id="f-name" class="input" value="${esc(x.name)}"></label>
      <label>Grupo muscular<input id="f-group" class="input" value="${esc(x.group)}"></label>
      <label>Agarre<input id="f-grip" class="input" value="${esc(x.grip)}"></label>
      <label>Equipos / variantes (separar con coma)<input id="f-variants" class="input" placeholder="Barra, Mancuernas, Máquina…" value="${esc((x.variants || []).join(', '))}"></label>
      <div class="card-sub">Si lo dejás vacío, en la sesión vas a ver la lista estándar (Barra, Mancuernas, Máquina, Hammer, Polea, Smith, Peso corporal).</div>
      <div class="form-row">
        <label>Series<input id="f-sets" class="input" type="number" min="1" max="20" value="${x.sets}"></label>
        <label>Reps objetivo<input id="f-reps" class="input" value="${esc(x.repsTarget)}"></label>
      </div>
      <div class="form-row">
        <label>Tipo<select id="f-type" class="input">
          <option value="reps" ${x.type !== 'time' ? 'selected' : ''}>Repeticiones</option>
          <option value="time" ${x.type === 'time' ? 'selected' : ''}>Tiempo (seg)</option>
        </select></label>
        <label>Descanso (seg)<input id="f-rest" class="input" type="number" min="5" value="${x.restSec || settings.restSec}"></label>
      </div>
      <label>URL de demo<input id="f-url" class="input" type="url" placeholder="https://..." value="${esc(x.url)}"></label>
    </div>
    <div class="session-actions"><button id="f-save" class="btn-primary">Guardar</button></div>`);

  root.querySelector('#f-save').addEventListener('click', async () => {
    const name = root.querySelector('#f-name').value.trim();
    if (!name) { toast('Poné un nombre'); return; }
    const data = {
      name,
      group: root.querySelector('#f-group').value.trim(),
      grip: root.querySelector('#f-grip').value.trim(),
      sets: Math.max(1, parseInt(root.querySelector('#f-sets').value) || 3),
      repsTarget: root.querySelector('#f-reps').value.trim() || '8-12',
      type: root.querySelector('#f-type').value,
      restSec: Math.max(5, parseInt(root.querySelector('#f-rest').value) || settings.restSec),
      url: root.querySelector('#f-url').value.trim(),
      variants: root.querySelector('#f-variants').value.split(',').map(t => t.trim()).filter(Boolean)
    };
    if (isNew) day.exercises.push(Object.assign({ id: uid() }, data));
    else Object.assign(x, data);
    await setKV('routine', routine);
    toast('Guardado ✓');
    location.hash = '#/routine';
  });
}

// ---- ajustes ----
function parseFirebaseCfg(text){
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  // acepta el snippet tal cual lo da la consola de Firebase (objeto JS, no JSON estricto)
  const t = m[0]
    .replace(/(^|[^:])\/\/.*$/gm, '$1') // comentarios; no toca "https://..."
    .replace(/'/g, '"')
    .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
    .replace(/,\s*([}\]])/g, '$1');
  try {
    const o = JSON.parse(t);
    return o && o.apiKey && o.projectId ? o : null;
  } catch (e) { return null; }
}

function syncCardHTML(){
  if (!window.Sync) return '';
  const st = Sync.status();
  let inner;
  if (!st.configured) {
    inner = `<div class="card-sub">Guardá el historial en la nube (Firebase, gratis) para tenerlo igual en todos tus dispositivos. Los pasos para crear el proyecto están en el README.</div>
      <textarea id="sy-cfg" class="input" rows="5" placeholder="Pegá acá el objeto firebaseConfig que te da la consola de Firebase"></textarea>
      <button id="sy-save" class="btn-ghost">Guardar configuración</button>`;
  } else {
    const txt = {
      loading: 'Cargando…',
      signedout: 'Configurado. Falta iniciar sesión.',
      syncing: 'Sincronizando…',
      ok: 'Sincronizado ✓' + (st.email ? ' — ' + st.email : ''),
      error: st.lastError || 'Error'
    }[st.state] || st.state;
    inner = `<div class="card-sub">${esc(txt)}</div>`;
    if (st.builtin) inner += `<div class="card-sub">La configuración está grabada en la app: no se pierde aunque borres cookies o datos del sitio.</div>`;
    if (st.email) {
      inner += `<button id="sy-now" class="btn-ghost">Sincronizar ahora</button>
        <button id="sy-out" class="btn-ghost">Cerrar sesión</button>`;
    } else if (st.state !== 'loading') {
      inner += `<button id="sy-login" class="btn-primary">Iniciar sesión con Google</button>`;
    }
    if (!st.builtin) inner += `<button id="sy-del" class="btn-danger">Quitar configuración de este dispositivo</button>`;
  }
  return `<div class="card form"><div class="ex-name">Sincronización</div>${inner}</div>`;
}

async function renderSettings(){
  setNav('settings');
  const root = setView(`
    <h1 class="apptitle">Ajustes</h1>
    <div class="card form">
      <label>Unidad de peso
        <div class="seg">
          <button id="u-kg" class="seg-btn ${settings.unit === 'kg' ? 'on' : ''}">kg</button>
          <button id="u-lb" class="seg-btn ${settings.unit === 'lb' ? 'on' : ''}">lb</button>
        </div>
      </label>
      <div class="card-sub">Los pesos se guardan siempre en kg: podés cambiar de unidad sin romper el historial.</div>
      <label>Descanso por defecto (segundos)<input id="s-rest" class="input" type="number" min="5" value="${settings.restSec}"></label>
      <button id="s-notif" class="btn-ghost">Activar notificaciones del timer</button>
    </div>
    ${syncCardHTML()}
    <div class="card form">
      <button id="s-wipe" class="btn-danger">Borrar TODOS los datos</button>
      <div class="card-sub">Rutina, historial y ajustes de este dispositivo. Hacé backups desde "Rutina".</div>
    </div>`);

  const setUnit = async u => {
    settings.unit = u;
    await setKV('settings', settings);
    renderSettings();
  };
  root.querySelector('#u-kg').addEventListener('click', () => setUnit('kg'));
  root.querySelector('#u-lb').addEventListener('click', () => setUnit('lb'));
  root.querySelector('#s-rest').addEventListener('change', async e => {
    const v = parseInt(e.target.value);
    if (v >= 5) { settings.restSec = v; await setKV('settings', settings); toast('Guardado ✓'); }
  });
  root.querySelector('#s-notif').addEventListener('click', async () => {
    if (!('Notification' in window)) { toast('Este navegador no soporta notificaciones'); return; }
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'Notificaciones activadas ✓' : 'Permiso no otorgado');
  });
  root.querySelector('#s-wipe').addEventListener('click', async () => {
    if (confirm('¿Borrar rutina, historial y ajustes? No se puede deshacer.') && confirm('¿Seguro? Es la última confirmación.')) {
      await wipeAll();
      location.hash = '#/home';
      location.reload();
    }
  });

  // sincronización (los botones existen según el estado)
  const q = id => root.querySelector(id);
  if (q('#sy-save')) q('#sy-save').addEventListener('click', () => {
    const cfg = parseFirebaseCfg(q('#sy-cfg').value);
    if (!cfg) { alert('No pude leer la configuración. Pegá el objeto firebaseConfig completo (con apiKey y projectId) tal cual lo da la consola de Firebase.'); return; }
    Sync.setup(cfg);
    toast('Configuración guardada ✓');
    renderSettings();
  });
  if (q('#sy-login')) q('#sy-login').addEventListener('click', () => Sync.signIn());
  if (q('#sy-now')) q('#sy-now').addEventListener('click', () => Sync.syncNow());
  if (q('#sy-out')) q('#sy-out').addEventListener('click', () => Sync.signOut());
  if (q('#sy-del')) q('#sy-del').addEventListener('click', () => {
    if (confirm('¿Quitar la configuración de sincronización de este dispositivo? No borra nada en la nube ni el historial local.')) Sync.remove();
  });
}

// ---- arranque ----
async function migrate(){
  // v2: sacamos "Plancha con peso o rueda abdominal" también de rutinas ya guardadas
  if (await getKV('migr-noplank')) return;
  let changed = false;
  routine.days.forEach(d => {
    const before = d.exercises.length;
    d.exercises = d.exercises.filter(x => x.id !== 'd3e8' && !/plancha con peso o rueda/i.test(x.name || ''));
    if (d.exercises.length !== before) changed = true;
  });
  // sin sello de edición: que esto no pise una rutina más nueva en la nube
  if (changed) await setKV('routine', routine, true);
  await setKV('migr-noplank', 1, true);
}

async function migrateV3(){
  // v3: días sin número ("Día 1 - Pecho..." -> "Pecho..."), los abdominales salen
  // de las listas de los días (ahora son el paso a. de cada sesión) y se agrega
  // el pool de abdominales elegibles.
  if (await getKV('migr-v3')) return;
  let changed = false;
  routine.days.forEach(d => {
    const nn = String(d.name || '').replace(/^\s*d[ií]a\s*\d+\s*[-–—:]\s*/i, '');
    if (nn && nn !== d.name) { d.name = nn; changed = true; }
    const before = d.exercises.length;
    d.exercises = d.exercises.filter(x => !/abdomin/i.test(x.group || ''));
    if (d.exercises.length !== before) changed = true;
  });
  if (!Array.isArray(routine.absPool) || !routine.absPool.length) {
    routine.absPool = DEFAULT_ABS_POOL;
    changed = true;
  }
  if (changed) await setKV('routine', routine, true);
  await setKV('migr-v3', 1, true);
}

async function migrateV31(){
  // v3.1: en el pool de abs, "Elevación de piernas tumbado" sale y entran
  // "Elevación de piernas en paralelas (máquina de dips)" y "Crunch en colchoneta".
  if (await getKV('migr-v31')) return;
  if (Array.isArray(routine.absPool)) {
    let changed = false;
    const i = routine.absPool.findIndex(p => /elevaci[oó]n de piernas tumbado/i.test(p.name || ''));
    if (i >= 0) { routine.absPool.splice(i, 1); changed = true; }
    const adds = DEFAULT_ABS_POOL.filter(p =>
      /paralelas|colchoneta/i.test(p.name) && !routine.absPool.some(x => x.name === p.name));
    if (adds.length) { routine.absPool.splice(2, 0, ...adds); changed = true; }
    if (changed) await setKV('routine', routine, true);
  }
  await setKV('migr-v31', 1, true);
}

async function main(){
  await initDB();
  const r = await getKV('routine');
  if (r) routine = r;
  else { routine = DEFAULT_ROUTINE; await setKV('routine', routine, true); } // seed: sin sello de edición
  await migrate();
  await migrateV3();
  await migrateV31();
  settings = Object.assign({ unit: 'kg', restSec: 100 }, (await getKV('settings')) || {});
  window.addEventListener('hashchange', route);
  route();
  Timer.resume();
  if (window.Sync) {
    Sync.onChange(() => {
      const h = location.hash || '#/home';
      if (h.startsWith('#/settings')) renderSettings();
      else if (h.startsWith('#/home') && (Sync.status().name || '') !== homeName) renderHome();
    });
    Sync.init();
  }
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}
main();
