// Phasing budget under the run report (SIM_124, SIM_126) and Freeze into maneuvers (SIM_123). Everything comes from plan.csv
// (plan.phasing from parsePlanCsv), so a loaded file shows the same budget as a fresh run.
import { S } from './boot.js';
import { $, download, el } from './dom.js';
import { renderForm } from './form.js';

var current = null;

function days(t) { return (t / 86400).toFixed(3) + ' d'; }
function fmtDv(v) { return (v >= 0 ? '+' : '') + v.toFixed(Math.abs(v) < 0.1 ? 4 : 3); }
function burnText(b) {
  if (!b) return '';
  var r = b.dvLvlh[0], a = b.dvLvlh[1];
  return fmtDv(a) + (Math.abs(r) >= 5e-5 ? ' (radial ' + fmtDv(r) + ')' : '') + ' m/s at ' + days(b.t);
}
function burnOf(r, kind) { return r.burns.filter(function (b) { return b.kind === kind; })[0] || null; }

// budget CSV: one row per table row, then the totals (SIM_126)
export function budgetCsv(ph) {
  var L = ['sat_name,slot,slot_deg,phase_change_deg,delta_a_m,entry_t_s,entry_dv_m_s,exit_t_s,exit_dv_along_m_s,exit_dv_radial_m_s,trim_t_s,trim_dv_m_s,dv_total_m_s,propellant_kg,time_to_slot_s,slot_error_m,drift_m_per_day,converged'];
  var n = function (x, d) { return x === null || x === undefined ? '' : x.toFixed(d); };
  ph.sats.forEach(function (r) {
    var e = burnOf(r, 'entry'), x = burnOf(r, 'exit'), t = burnOf(r, 'trim');
    L.push([r.name, r.slot, n(r.slotDeg, 6), n(r.phaseChangeDeg, 6), n(r.da, 3), e ? e.t : '', e ? e.dvLvlh[1] : '', x ? x.t : '', x ? x.dvLvlh[1] : '', x ? x.dvLvlh[0] : '', t ? t.t : '', t ? t.dvLvlh[1] : '',
      n(r.dvTotal, 6), n(r.propellant, 6), n(r.timeToSlot, 3), n(r.slotError, 3), n(r.driftPerDay, 3), r.converged ? 'yes' : 'no'].join(','));
  });
  var T = ph.totals;
  L.push(['TOTAL', '', '', '', '', '', '', '', '', '', '', '', n(T.dv, 6), n(T.propellant, 6), n(T.campaign, 3), n(T.worst, 3), '', ''].join(','));
  return L.join('\n') + '\n';
}

export function renderBudget(plan) {
  var box = $('phBox'), ph = plan && plan.phasing; current = plan;
  if (!ph) { box.hidden = true; return; }
  box.hidden = false;
  var head = $('phTable').tHead.rows[0], tb = $('phTable').tBodies[0], tf = $('phTable').tFoot, prop = ph.isp !== null;
  var cols = ['Satellite', 'Slot', 'Phase change', 'Δa', 'Entry burn', 'Exit burn', 'Trim burn', 'Total Δv'].concat(prop ? ['Propellant'] : []).concat(['In slot', 'Slot error']);
  head.textContent = ''; cols.forEach(function (c) { head.appendChild(el('th', c)); });
  tb.textContent = ''; tf.textContent = '';
  ph.sats.forEach(function (r) {
    var tr = el('tr'), cell = function (t, cls) { tr.appendChild(el('td', t, cls || 'num')); };
    tr.appendChild(el('td', r.name));
    cell(r.slot + ' (' + r.slotDeg.toFixed(1) + '°)'); cell((r.phaseChangeDeg >= 0 ? '+' : '') + r.phaseChangeDeg.toFixed(2) + '°'); cell((r.da >= 0 ? '+' : '') + (r.da / 1000).toFixed(2) + ' km');
    ['entry', 'exit', 'trim'].forEach(function (k) { cell(burnText(burnOf(r, k))); });
    cell(r.dvTotal.toFixed(3) + ' m/s'); if (prop) cell(r.propellant.toFixed(3) + ' kg');
    cell(r.burns.length ? days(r.timeToSlot) : 'at start');
    cell(r.slotError === null ? 'n/a' : r.slotError.toFixed(0) + ' m', 'num ' + (r.slotError !== null && r.slotError <= ph.tol ? 'ok' : 'warn'));
    tr.title = r.converged ? 'Refined in ' + r.iterations + ' step' + (r.iterations === 1 ? '' : 's') + '; drift after the last burn ' + (r.driftPerDay === null ? 'n/a' : r.driftPerDay.toFixed(0) + ' m/day') : 'Refinement did not reach the tolerance';
    tb.appendChild(tr);
  });
  var T = ph.totals, fr = el('tr'), fc = function (t, cls) { fr.appendChild(el('td', t, cls || 'num')); };
  fr.appendChild(el('td', 'Batch total', 'tot')); fc(''); fc(''); fc(''); fc(''); fc(''); fc('');
  fc(T.dv.toFixed(3) + ' m/s'); if (prop) fc(T.propellant.toFixed(3) + ' kg'); fc(days(T.campaign)); fc(T.worst === null ? 'n/a' : T.worst.toFixed(0) + ' m', 'num ' + (T.worst !== null && T.worst <= ph.tol ? 'ok' : 'warn'));
  tf.appendChild(fr);
  $('phSummary').textContent = ph.sats.length + ' satellites into ' + ph.sats.length + ' slots, ring at ' + ph.ringDeg.toFixed(2) + '° from the batch\'s mean position; reference orbit ' +
    ((ph.reference.a - (plan.parent.shape === 'earth_default' ? S.EARTH.a : plan.parent.radius)) / 1000).toFixed(1) + ' km, ' + ph.reference.i.toFixed(2) + '°, period ' + (ph.reference.period / 60).toFixed(2) + ' min. Tolerance ' + ph.tol + ' m. Burns are in the LVLH frame; the Phasing tab has the trade chart.';
  $('phNote').textContent = '';
}

export function init() {
  $('phCsv').addEventListener('click', function () { if (current && current.phasing) download('phasing-budget.csv', budgetCsv(current.phasing), 'text/csv'); });
  $('phFreeze').addEventListener('click', function () {
    if (!current || !current.phasing) return;
    var ed = null; try { ed = JSON.parse($('config').value); } catch (e) { ed = null; }
    var changed = !ed || JSON.stringify(ed) !== JSON.stringify(current.meta.config), frozen = S.freezePhasing(current.meta.config, current.phasing);
    $('config').value = JSON.stringify(frozen, null, 2); renderForm();
    var n = current.phasing.sats.reduce(function (s, r) { return s + r.burns.length; }, 0);
    $('phNote').textContent = 'Frozen: ' + n + ' burns written to maneuvers and the phasing block removed. Run to fly them as ordinary burns.' + (changed ? ' The editor had changes since this run; Freeze used the config of the run.' : '');
  });
}
