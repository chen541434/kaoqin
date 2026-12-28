// -*- coding: utf-8 -*-
/**
 * 考勤管理 Web 版 — 工地记工
 * 纯前端单页应用，数据存 localStorage
 * 从 PySide6 桌面版移植，功能对齐
 */

// ============================================================
// 1. 常量 / 模型
// ============================================================
const STATUS_ATTEND = "出勤";
const STATUS_REST = "休息";
const STATUS_LEAVE = "请假";
const STATUS_OVERTIME = "加班";
const STATUS_HALF = "半工";
const ALL_STATUS = [STATUS_ATTEND, STATUS_REST, STATUS_LEAVE, STATUS_OVERTIME, STATUS_HALF];

const STATUS_COEFFICIENT = {};
STATUS_COEFFICIENT[STATUS_ATTEND] = 1;
STATUS_COEFFICIENT[STATUS_OVERTIME] = 1;
STATUS_COEFFICIENT[STATUS_HALF] = 0.5;
STATUS_COEFFICIENT[STATUS_REST] = 0;
STATUS_COEFFICIENT[STATUS_LEAVE] = 0;

const OT_WEEKDAY = "工作日延时";
const OT_WEEKEND = "周末";
const OT_HOLIDAY = "法定节假日";
const OT_NIGHT = "夜间";
const ALL_OT_TYPES = [OT_WEEKDAY, OT_WEEKEND, OT_HOLIDAY, OT_NIGHT];

const DEFAULT_MULTIPLIERS = {};
DEFAULT_MULTIPLIERS[OT_WEEKDAY] = 1.5;
DEFAULT_MULTIPLIERS[OT_WEEKEND] = 2.0;
DEFAULT_MULTIPLIERS[OT_HOLIDAY] = 3.0;
DEFAULT_MULTIPLIERS[OT_NIGHT] = 1.5;

const WAGE_TYPE_DAY = "day";
const WAGE_TYPE_HOUR = "hour";
const CROSS_DAY_SPLIT = "split";
const CROSS_DAY_MERGE = "merge";

const DAY_KIND_WORKDAY = "workday";
const DAY_KIND_WEEKEND = "weekend";
const DAY_KIND_HOLIDAY = "holiday";

const HALF_DAY_HOURS = 4;

const STATUS_COLORS = {
  "出勤": { main: "#22c55e", bg: "#f0fdf4" },
  "休息": { main: "#94a3b8", bg: "#f8fafc" },
  "请假": { main: "#f59e0b", bg: "#fffbeb" },
  "加班": { main: "#ef4444", bg: "#fef2f2" },
  "半工": { main: "#8b5cf6", bg: "#f5f3ff" },
};

// ============================================================
// 2. 数据层 (localStorage)
// ============================================================
const DB = {
  _key: "gongdijigong_",
  _read(key, def) { try { const v = localStorage.getItem(this._key + key); return v ? JSON.parse(v) : def; } catch (e) { return def; } },
  _write(key, val) { localStorage.setItem(this._key + key, JSON.stringify(val)); },

  getProjects(includeDeleted = false) { const all = this._read("projects", []); return includeDeleted ? all : all.filter(p => !p.is_deleted); },
  getProject(id) { return this.getProjects().find(p => p.id === id) || null; },
  insertProject(proj) {
    const projects = this.getProjects(true);
    proj.id = this._nextId(projects); proj.created_at = new Date().toISOString(); proj.is_deleted = 0;
    proj.rules = {}; for (const [t, m] of Object.entries(DEFAULT_MULTIPLIERS)) proj.rules[t] = m;
    projects.push(proj); this._write("projects", projects);
    Undo.push("新增项目 " + proj.name, () => this.deleteProjectPermanent(proj.id));
    return proj.id;
  },
  updateProject(proj) {
    const projects = this.getProjects(true); const idx = projects.findIndex(p => p.id === proj.id);
    if (idx < 0) throw new Error("项目不存在");
    const old = { ...projects[idx] }; projects[idx] = { ...proj, updated_at: new Date().toISOString() };
    this._write("projects", projects);
    Undo.push("修改项目 " + proj.name, () => { const ps = this.getProjects(true); const i = ps.findIndex(p => p.id === proj.id); if (i >= 0) { ps[i] = old; this._write("projects", ps); } });
  },
  softDeleteProject(id) {
    const projects = this.getProjects(true); const p = projects.find(p => p.id === id);
    if (!p) return; const old = p.is_deleted; p.is_deleted = 1; this._write("projects", projects);
    Undo.push("删除项目 " + p.name, () => { const ps = this.getProjects(true); const pp = ps.find(x => x.id === id); if (pp) { pp.is_deleted = old; this._write("projects", ps); } });
  },
  deleteProjectPermanent(id) { this._write("projects", this.getProjects(true).filter(p => p.id !== id)); },

  getRecords(projectId, start, end, includeDeleted = false) {
    let recs = this._read("records", []); if (!includeDeleted) recs = recs.filter(r => !r.is_deleted);
    if (projectId != null) recs = recs.filter(r => r.project_id === projectId);
    if (start) recs = recs.filter(r => r.work_date >= start);
    if (end) recs = recs.filter(r => r.work_date <= end);
    recs.sort((a, b) => a.work_date.localeCompare(b.work_date) || a.id - b.id);
    return recs;
  },
  getRecordByDate(projectId, dateStr) { return this.getRecords(projectId).find(r => r.work_date === dateStr) || null; },
  getRecord(id) { return this._read("records", []).find(r => r.id === id) || null; },
  insertRecord(rec) { const records = this._read("records", []); rec.id = this._nextId(records); rec.created_at = new Date().toISOString(); records.push(rec); this._write("records", records); return rec.id; },
  updateRecord(rec) {
    const records = this._read("records", []); const idx = records.findIndex(r => r.id === rec.id);
    if (idx < 0) throw new Error("记录不存在"); const old = { ...records[idx] }; records[idx] = { ...rec, updated_at: new Date().toISOString() };
    this._write("records", records);
    Undo.push("修改记录 " + rec.work_date, () => { const rs = this._read("records", []); const i = rs.findIndex(r => r.id === rec.id); if (i >= 0) { rs[i] = old; this._write("records", rs); } });
  },
  softDeleteRecord(id) {
    const records = this._read("records", []); const r = records.find(r => r.id === id);
    if (!r) return; if (r.is_locked) throw new Error(r.work_date + " 的记录已锁定，不能删除");
    const old = r.is_deleted; r.is_deleted = 1; this._write("records", records);
    Undo.push("删除记录 " + r.work_date, () => { const rs = this._read("records", []); const rr = rs.find(x => x.id === id); if (rr) { rr.is_deleted = old; this._write("records", rs); } });
  },
  restoreRecord(id) {
    const records = this._read("records", []); const r = records.find(r => r.id === id);
    if (!r || !r.is_deleted) throw new Error("记录不存在或未删除"); r.is_deleted = 0; this._write("records", records);
    Undo.push("恢复记录 " + r.work_date, () => { const rs = this._read("records", []); const rr = rs.find(x => x.id === id); if (rr) { rr.is_deleted = 1; this._write("records", rs); } });
  },
  purgeDeleted() { const all = this._read("records", []); const kept = all.filter(r => !r.is_deleted); const n = all.length - kept.length; this._write("records", kept); return n; },
  getDeletedRecords() { return this._read("records", []).filter(r => r.is_deleted); },

  saveDayEntry(project, dateStr, status, hours, otMin = 0, otType = null, note = "", locked = false, recordId = null) {
    if (!ALL_STATUS.includes(status)) throw new Error("非法状态：" + status);
    const rules = project.rules || {}; const dayKind = Holiday.dayKind(dateStr);
    let otMinDay0 = 0, otFeeDay0 = 0;
    if (otMin && otMin > 0) { otMinDay0 = Math.round(otMin); otFeeDay0 = Calc.overtimeFee(project, otMinDay0, otType, rules); }
    const base = Calc.baseWage(project, status, hours, dayKind, rules);
    const wage = Calc.toCent(base + otFeeDay0);
    let oldPaid = 0; if (recordId != null) { const old = this.getRecord(recordId); if (old) oldPaid = old.is_paid || 0; }
    if (recordId != null) {
      this.updateRecord({ id: recordId, project_id: project.id, work_date: dateStr, status, hours: Calc.effectiveHours(project, status, hours), overtime_min: otMinDay0, overtime_type: otType, wage, note, is_locked: locked ? 1 : 0, is_paid: oldPaid, is_deleted: 0 });
    } else {
      const rid = this.insertRecord({ project_id: project.id, work_date: dateStr, status, hours: Calc.effectiveHours(project, status, hours), overtime_min: otMinDay0, overtime_type: otType, wage, note, is_locked: locked ? 1 : 0, is_paid: 0, is_deleted: 0 });
      recordId = rid;
    }
    return { record_id: recordId, wage, next_day_notes: [] };
  },

  getSetting(key, def = null) { const s = this._read("settings", {}); return s[key] !== undefined ? s[key] : def; },
  setSetting(key, val) { const s = this._read("settings", {}); s[key] = val; this._write("settings", s); },

  getHoliday(dateStr) { return this._read("holidays", []).find(h => h.date === dateStr) || null; },
  upsertHoliday(dateStr, kind, name = null) { const hs = this._read("holidays", []); const idx = hs.findIndex(h => h.date === dateStr); if (idx >= 0) { hs[idx].kind = kind; hs[idx].name = name; } else { hs.push({ date: dateStr, kind, name }); } this._write("holidays", hs); },
  deleteHoliday(dateStr) { this._write("holidays", this._read("holidays", []).filter(h => h.date !== dateStr)); },
  listHolidays() { return this._read("holidays", []).sort((a, b) => a.date.localeCompare(b.date)); },

  undo() { return Undo.pop(); },
  exportAll() { return { projects: this.getProjects(true), records: this._read("records", []), settings: this._read("settings", {}), holidays: this._read("holidays", []), exported_at: new Date().toISOString(), version: 1 }; },
  importAll(data) { if (data.projects) this._write("projects", data.projects); if (data.records) this._write("records", data.records); if (data.settings) this._write("settings", data.settings); if (data.holidays) this._write("holidays", data.holidays); Undo.clear(); },
  _nextId(arr) { return arr.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1; },
};

// ============================================================
// 3. 工资计算引擎
// ============================================================
const Calc = {
  CENT: 0.01, HOURS_STEP: 0.25,
  toCent(v) { return Math.round(Number(v) * 100) / 100; },
  quantizeHours(v) { return Math.round(Number(v) / this.HOURS_STEP) * this.HOURS_STEP; },
  parseHHMM(s) { const p = String(s).trim().split(":"); const h = parseInt(p[0], 10); const m = parseInt(p[1], 10); if (isNaN(h) || isNaN(m) || h < 0 || h >= 24 || m < 0 || m >= 60) throw new Error("时间格式错误：" + s); return h * 60 + m; },
  minutesToHHMM(m) { return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); },
  overtimeHourly(project) { if (project.wage_type === WAGE_TYPE_DAY) { if (project.std_hours_per_day <= 0) throw new Error("项目标准日工时必须大于 0"); return Number(project.day_wage) / Number(project.std_hours_per_day); } return Number(project.hour_wage); },
  effectiveHours(project, status, hours) { if (status === STATUS_HALF) return this.quantizeHours(hours); if (project.time_segments_enabled !== 0) return this.quantizeHours(hours); const std = this.quantizeHours(project.std_hours_per_day); if (status === STATUS_REST || status === STATUS_LEAVE) return 0; return std; },
  _kindMultiplier(rules, dayKind) { if (dayKind === DAY_KIND_WEEKEND) return Number(rules[OT_WEEKEND] || 1); if (dayKind === DAY_KIND_HOLIDAY) return Number(rules[OT_HOLIDAY] || 1); return 1; },
  baseWage(project, status, hours, dayKind, rules) {
    if (status === STATUS_HALF) return this.effectiveHours(project, status, hours) * this.overtimeHourly(project) * this._kindMultiplier(rules, dayKind);
    if (project.wage_type === WAGE_TYPE_DAY) return Number(project.day_wage) * (STATUS_COEFFICIENT[status] || 0);
    return this.effectiveHours(project, status, hours) * Number(project.hour_wage) * this._kindMultiplier(rules, dayKind);
  },
  overtimeFee(project, minutes, otType, rules) { if (!minutes || minutes <= 0) return 0; const mult = (otType && rules[otType]) ? Number(rules[otType]) : 1; return minutes / 60 * this.overtimeHourly(project) * mult; },
  computeWage(project, status, hours, otMin, otType, rules, dayKind = "workday") { return this.toCent(this.baseWage(project, status, hours, dayKind, rules) + this.overtimeFee(project, otMin, otType, rules)); },
  previewOvertime(project, workDate, startHHMM, endHHMM, otType, rules) {
    const s = this.parseHHMM(startHHMM), e = this.parseHHMM(endHHMM); if (e === s) return [];
    const typeMult = (otType && rules[otType]) ? Number(rules[otType]) : 1; const nightMult = Number(rules[OT_NIGHT] || 1); const night = this._nightRanges(project); const hourly = this.overtimeHourly(project);
    let spans; if (e > s) { spans = [[0, s, e]]; } else { spans = [[0, s, 1440]]; if (e > 0) spans.push([1, 0, e]); if (project.cross_day_mode === CROSS_DAY_MERGE) spans = [[0, s, 1440], [0, 0, e]]; }
    const segs = [];
    for (const [off, a, b] of spans) { const cuts = new Set([a, b]); for (const [ns, ne] of night) { if (a < ns && ns < b) cuts.add(ns); if (a < ne && ne < b) cuts.add(ne); } const pts = [...cuts].sort((x, y) => x - y); for (let i = 0; i < pts.length - 1; i++) { const p0 = pts[i], p1 = pts[i + 1]; const minutes = p1 - p0; if (minutes <= 0) continue; const inNight = night.some(([ns, ne]) => ns <= p0 && p1 <= ne); const mult = inNight ? Math.max(typeMult, nightMult) : typeMult; segs.push({ date_offset: off, start_min: p0, end_min: p1, minutes, multiplier: mult, wage: this.toCent(minutes / 60 * hourly * mult) }); } }
    return segs;
  },
  _nightRanges(project) { if (project.time_segments_enabled === 0) return []; const ns = this.parseHHMM(project.night_start || "22:00"); const ne = this.parseHHMM(project.night_end || "06:00"); if (ns === ne) return []; if (ns < ne) return [[ns, ne]]; return [[ns, 1440], [0, ne]]; },
  _fmtWage(v) { const n = Number(v); if (n === Math.floor(n)) return String(Math.floor(n)); return n.toFixed(2); },
};

// ============================================================
// 4. 撤销栈
// ============================================================
const Undo = { _stack: [], limit: 20, push(desc, action) { this._stack.push({ desc, action }); if (this._stack.length > this.limit) this._stack.shift(); }, pop() { const e = this._stack.pop(); if (!e) return null; try { e.action(); } catch (err) { console.error(err); } return e.desc; }, clear() { this._stack = []; } };

// ============================================================
// 5. 节假日 / 农历
// ============================================================
const Holiday = {
  dayKind(dateStr) { const h = DB.getHoliday(dateStr); if (h) return h.kind === "holiday" ? DAY_KIND_HOLIDAY : DAY_KIND_WORKDAY; const d = new Date(dateStr); const day = d.getDay(); if (day === 0 || day === 6) return DAY_KIND_WEEKEND; return DAY_KIND_WORKDAY; },
  isHoliday(dateStr) { return this.dayKind(dateStr) === DAY_KIND_HOLIDAY; },
  reminderDates(project, today) {
    if (!project.start_date || project.id == null) return [];
    const start = new Date(project.start_date); const end = project.end_date ? new Date(project.end_date) : new Date(today.getTime() - 86400000); const last = end < today ? end : new Date(today.getTime() - 86400000); if (last < start) return [];
    const recorded = new Set(DB.getRecords(project.id, start.toISOString().slice(0, 10), last.toISOString().slice(0, 10)).map(r => r.work_date));
    const out = []; const cur = new Date(start);
    while (cur <= last) { const ds = cur.toISOString().slice(0, 10); if (!recorded.has(ds)) { const kind = this.dayKind(ds); const day = cur.getDay(); if (day < 5 || kind === DAY_KIND_WORKDAY) { if (kind !== DAY_KIND_HOLIDAY) out.push(ds); } } cur.setDate(cur.getDate() + 1); }
    return out;
  },
};

const Lunar = {
  lunarInfo: [0x04bd8,0x04ae0,0x0a570,0x054d5,0x0d260,0x0d950,0x16554,0x056a0,0x09ad0,0x055d2,0x04ae0,0x0a5b6,0x0a4d0,0x0d250,0x1d255,0x0b540,0x0d6a0,0x0ada2,0x095b0,0x14977,0x04970,0x0a4b0,0x0b4b5,0x06a50,0x06d40,0x1ab54,0x02b60,0x09570,0x052f2,0x04970,0x06566,0x0d4a0,0x0ea50,0x06e95,0x05ad0,0x02b60,0x186e3,0x092e0,0x1c8d7,0x0c950,0x0d4a0,0x1d8a6,0x0b550,0x056a0,0x1a5b4,0x025d0,0x092d0,0x0d2b2,0x0a950,0x0b557,0x06ca0,0x0b550,0x15355,0x04da0,0x0a5b0,0x14573,0x052b0,0x0a9a8,0x0e950,0x06aa0,0x0aea6,0x0ab50,0x04b60,0x0aae4,0x0a570,0x05260,0x0f263,0x0d950,0x05b57,0x056a0,0x096d0,0x04dd5,0x04ad0,0x0a4d0,0x0d4d4,0x0d250,0x0d558,0x0b540,0x0b6a0,0x195a6,0x095b0,0x049b0,0x0a974,0x0a4b0,0x0b27a,0x06a50,0x06d40,0x0af46,0x0ab60,0x09570,0x04af5,0x04970,0x064b0,0x074a3,0x0ea50,0x06b58,0x055c0,0x0ab60,0x096d5,0x092e0,0x0c960,0x0d954,0x0d4a0,0x0da50,0x07552,0x056a0,0x0abb7,0x025d0,0x092d0,0x0cab5,0x0a950,0x0b4a0,0x0baa4,0x0ad50,0x055d9,0x04ba0,0x0a5b0,0x15176,0x052b0,0x0a930,0x07954,0x06aa0,0x0ad50,0x05b52,0x04b60,0x0a6e6,0x0a4e0,0x0d260,0x0ea65,0x0d530,0x05aa0,0x076a3,0x096d0,0x04afb,0x04ad0,0x0a4d0,0x1d0b6,0x0d250,0x0d520,0x0dd45,0x0b5a0,0x056d0,0x055b2,0x049b0,0x0a577,0x0a4b0,0x0aa50,0x1b255,0x06d20,0x0ada0,0x14b63,0x09370,0x049f8,0x04970,0x064b0,0x168a6,0x0ea50,0x06b20,0x1a6c4,0x0aae0,0x0a2e0,0x0d2e3,0x0c960,0x0d557,0x0d4a0,0x0da50,0x05d55,0x056a0,0x0a6d0,0x055d4,0x052d0,0x0a9b8,0x0a950,0x0b4a0,0x0b6a6,0x0ad50,0x055a0,0x0aba4,0x0a5b0,0x052b0,0x0b273,0x06930,0x07337,0x06aa0,0x0ad50,0x14b55,0x04b60,0x0a570,0x054e4,0x0d160,0x0e968,0x0d520,0x0daa0,0x16aa6,0x056d0,0x04ae0,0x0a9d4,0x0a2d0,0x0d150,0x0f252,0x0d520],
  lunarYearDays(y) { let sum = 348; for (let i = 0x8000; i > 0x8; i >>= 1) sum += (this.lunarInfo[y - 1900] & i) ? 1 : 0; return sum + this.leapDays(y); },
  leapMonth(y) { return this.lunarInfo[y - 1900] & 0xf; },
  leapDays(y) { if (this.leapMonth(y)) return (this.lunarInfo[y - 1900] & 0x10000) ? 30 : 29; return 0; },
  monthDays(y, m) { return (this.lunarInfo[y - 1900] & (0x10000 >> m)) ? 30 : 29; },
  solarToLunar(y, m, d) {
    const baseDate = new Date(1900, 0, 31); const objDate = new Date(y, m - 1, d); let offset = Math.floor((objDate - baseDate) / 86400000);
    let temp = 0, lunarYear;
    for (lunarYear = 1900; lunarYear < 2101 && offset > 0; lunarYear++) { temp = this.lunarYearDays(lunarYear); offset -= temp; }
    if (offset < 0) { offset += temp; lunarYear--; }
    let leap = this.leapMonth(lunarYear); let isLeap = false; let lunarMonth;
    for (lunarMonth = 1; lunarMonth < 13 && offset > 0; lunarMonth++) { if (leap > 0 && lunarMonth === leap + 1 && !isLeap) { --lunarMonth; isLeap = true; temp = this.leapDays(lunarYear); } else { temp = this.monthDays(lunarYear, lunarMonth); } if (isLeap && lunarMonth === leap + 1) isLeap = false; offset -= temp; }
    if (offset === 0 && leap > 0 && lunarMonth === leap + 1) { if (isLeap) { isLeap = false; } else { isLeap = true; --lunarMonth; } }
    if (offset < 0) { offset += temp; --lunarMonth; }
    const lunarDay = offset + 1; const monthNames = ["正","二","三","四","五","六","七","八","九","十","冬","腊"]; const dayNames = ["初一","初二","初三","四","五","六","七","八","九","十","十一","十二","十三","十四","十五","十六","十七","十八","十九","二十","廿一","廿二","廿三","廿四","廿五","廿六","廿七","廿八","廿九","三十"];
    let monthStr = monthNames[lunarMonth - 1] || ""; if (isLeap) monthStr = "闰" + monthStr; let dayStr = dayNames[lunarDay - 1] || String(lunarDay);
    return { year: lunarYear, month: lunarMonth, day: lunarDay, isLeap, monthStr, dayStr };
  },
  getLunarText(y, m, d) { try { const lu = this.solarToLunar(y, m, d); if (lu.day === 1) return lu.monthStr + "月"; return lu.dayStr; } catch (e) { return ""; } },
};

// ============================================================
// 6. 日历组件
// ============================================================
const Calendar = {
  year: 0, month: 0, projectId: null, records: {}, selectedDate: null,

  init(year, month) { const now = new Date(); this.year = year || now.getFullYear(); this.month = (month !== undefined ? month : now.getMonth()); this.render(); },

  render() {
    const grid = document.getElementById("calendar-grid"); grid.innerHTML = "";
    // 星期表头：星期一~日，周六/日红色
    const weekdays = [["星期一",false],["星期二",false],["星期三",false],["星期四",false],["星期五",false],["星期六",true],["星期日",true]];
    for (const [wd, isWeekend] of weekdays) {
      const el = document.createElement("div"); el.className = "cal-weekday" + (isWeekend ? " weekend" : ""); el.textContent = wd; grid.appendChild(el);
    }
    const firstDay = new Date(this.year, this.month, 1); const lastDay = new Date(this.year, this.month + 1, 0);
    const startWeekday = firstDay.getDay(); const daysInMonth = lastDay.getDate(); const prevLastDay = new Date(this.year, this.month, 0).getDate();
    const startStr = this._fmtDate(this.year, this.month, 1); const endStr = this._fmtDate(this.year, this.month, daysInMonth);
    this.records = {};
    if (this.projectId != null) { for (const r of DB.getRecords(this.projectId, startStr, endStr)) this.records[r.work_date] = r; }
    const today = new Date(); const todayStr = this._fmtDate(today.getFullYear(), today.getMonth(), today.getDate());
    // 上月填充
    for (let i = startWeekday - 1; i >= 0; i--) { const d = prevLastDay - i; const pm = this.month === 0 ? 11 : this.month - 1; const py = this.month === 0 ? this.year - 1 : this.year; grid.appendChild(this._makeCell(py, pm, d, true, todayStr)); }
    // 当月
    for (let d = 1; d <= daysInMonth; d++) grid.appendChild(this._makeCell(this.year, this.month, d, false, todayStr));
    // 下月填充
    const totalCells = startWeekday + daysInMonth; const remaining = (7 - totalCells % 7) % 7;
    for (let d = 1; d <= remaining; d++) { const nm = this.month === 11 ? 0 : this.month + 1; const ny = this.month === 11 ? this.year + 1 : this.year; grid.appendChild(this._makeCell(ny, nm, d, true, todayStr)); }
    document.getElementById("ym-year").textContent = this.year + "年"; document.getElementById("ym-month").textContent = String(this.month + 1).padStart(2, "0") + "月";
  },

  _makeCell(year, month, day, otherMonth, todayStr) {
    const ds = this._fmtDate(year, month, day);
    const cell = document.createElement("div");
    cell.className = "cal-cell" + (otherMonth ? " other-month" : "") + (ds === todayStr ? " today" : "");
    cell.dataset.date = ds;
    const rec = this.records[ds];
    // 日期数字（右上）
    const dayEl = document.createElement("div"); dayEl.className = "cal-day"; dayEl.textContent = day; cell.appendChild(dayEl);
    // 农历（日期下方）
    if (!otherMonth) { const lu = Lunar.getLunarText(year, month + 1, day); if (lu) { const luEl = document.createElement("div"); luEl.className = "cal-lunar"; luEl.textContent = lu; cell.appendChild(luEl); } }
    // ⚡ 闪电图标（出勤/半工/加班）
    if (rec && ["出勤","半工","加班"].includes(rec.status)) { const bolt = document.createElement("div"); bolt.className = "cal-bolt"; bolt.textContent = "⚡"; cell.appendChild(bolt); }
    // 工资（右下）
    if (rec && rec.wage > 0) { const wageEl = document.createElement("div"); wageEl.className = "cal-wage"; wageEl.textContent = "¥" + this._fmtWage(rec.wage); cell.appendChild(wageEl); }
    // 状态圆点（非出勤/半工/加班）
    if (rec && !["出勤","半工","加班"].includes(rec.status)) { const dot = document.createElement("div"); dot.className = "cal-status-dot"; dot.style.background = STATUS_COLORS[rec.status]?.main || "#ccc"; cell.appendChild(dot); }
    // 锁定图标
    if (rec && rec.is_locked) { const lock = document.createElement("div"); lock.className = "cal-lock-icon"; lock.textContent = rec.is_paid ? "🔒" : "🔓"; cell.appendChild(lock); }
    // 备注图标
    if (rec && rec.note) { const note = document.createElement("div"); note.className = "cal-note-icon"; note.textContent = "✎"; cell.appendChild(note); }
    // 事件
    cell.addEventListener("click", () => this.onCellClick(ds));
    cell.addEventListener("contextmenu", (e) => { e.preventDefault(); this.onCellContextMenu(ds, e); });
    // 手机长按触发菜单
    let _pressTimer = null;
    cell.addEventListener("touchstart", (e) => {
      _pressTimer = setTimeout(() => {
        e.preventDefault();
        this.onCellContextMenu(ds, { clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
      }, 500);
    }, { passive: true });
    cell.addEventListener("touchend", () => clearTimeout(_pressTimer));
    cell.addEventListener("touchmove", () => clearTimeout(_pressTimer));
    cell.addEventListener("touchcancel", () => clearTimeout(_pressTimer));
    return cell;
  },

  _fmtDate(y, m, d) { return y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0"); },
  _fmtWage(v) { const n = Number(v); if (n === Math.floor(n)) return String(Math.floor(n)); return n.toFixed(2); },

  onCellClick(ds) { this.selectedDate = ds; Dialogs.entry(ds); },
  onCellContextMenu(ds, e) { this.selectedDate = ds; this._showContextMenu(ds, e.clientX, e.clientY); },

  _showContextMenu(ds, x, y) {
    const menu = document.getElementById("ctx-menu"); const project = DB.getProject(this.projectId); if (!project) return;
    const items = [];
    for (const s of ["出勤","请假","半工","休息"]) { if (s === "半工") items.push({ label: "标记 半工", submenu: Array.from({length:10}, (_,i) => ({ label: `半工${(i+1)/2}小时`, action: () => this._quickMark(ds, "半工", (i+1)/2) })) }); else items.push({ label: `标记 ${s}`, action: () => this._quickMark(ds, s) }); }
    items.push({ label: "标记 加班", submenu: Array.from({length:10}, (_,i) => ({ label: `加班${(i+1)/2}小时`, action: () => this._quickMarkOt(ds, (i+1)/2) })) });
    items.push({ sep: true }); items.push({ label: "编辑", action: () => Dialogs.entry(ds) }); items.push({ label: "锁定 / 解锁", action: () => this._toggleLock(ds) }); items.push({ sep: true }); items.push({ label: "清除当日考勤", action: () => this._clearDay(ds) });
    menu.innerHTML = "";
    for (const item of items) {
      if (item.sep) { const sep = document.createElement("div"); sep.className = "ctx-sep"; menu.appendChild(sep); }
      else if (item.submenu) { const sub = document.createElement("div"); sub.className = "ctx-item ctx-submenu"; sub.textContent = item.label + " ▸"; const subList = document.createElement("div"); subList.className = "ctx-submenu-list"; for (const si of item.submenu) { const siEl = document.createElement("div"); siEl.className = "ctx-item"; siEl.textContent = si.label; siEl.addEventListener("click", () => { si.action(); menu.classList.remove("show"); }); subList.appendChild(siEl); } sub.appendChild(subList); sub.addEventListener("click", (e) => { if (e.target === sub) sub.classList.toggle("open"); }); menu.appendChild(sub); }
      else { const el = document.createElement("div"); el.className = "ctx-item"; el.textContent = item.label; el.addEventListener("click", () => { item.action(); menu.classList.remove("show"); }); menu.appendChild(el); }
    }
    menu.style.left = x + "px"; menu.style.top = y + "px"; menu.classList.add("show");
    setTimeout(() => { const close = (ev) => { if (!menu.contains(ev.target)) { menu.classList.remove("show"); document.removeEventListener("click", close); } }; document.addEventListener("click", close); }, 0);
  },

  _quickMark(ds, status, hours) {
    const project = DB.getProject(this.projectId); if (!project) return;
    let h = parseFloat(DB.getSetting("last_hours", "8") || "8"); if (isNaN(h) || h <= 0) h = 8; if (status === "休息" || status === "请假") h = 0;
    const existing = DB.getRecordByDate(project.id, ds); if (existing && existing.is_locked) { App.toast(ds + " 的记录已锁定，须先解锁再修改", "error"); return; }
    try { const r = DB.saveDayEntry(project, ds, status, h, 0, null, "", false, existing?.id || null); DB.setSetting("last_status", status); if (h != 0) DB.setSetting("last_hours", String(h)); App.toast(`${ds} ${existing ? "已更新" : "已标记"} ${status} · ¥${Calc._fmtWage(r.wage)}`, "success"); this.render(); Dashboard.render(); } catch (e) { App.toast("标记失败：" + e.message, "error"); }
  },
  _quickMarkOt(ds, hours) {
    const project = DB.getProject(this.projectId); if (!project) return;
    let base = parseFloat(DB.getSetting("last_hours", "8") || "8"); if (isNaN(base) || base <= 0) base = 8;
    const existing = DB.getRecordByDate(project.id, ds); if (existing && existing.is_locked) { App.toast(ds + " 的记录已锁定，须先解锁再修改", "error"); return; }
    try { const r = DB.saveDayEntry(project, ds, "出勤", base, Math.round(hours * 60), OT_WEEKDAY, "", false, existing?.id || null); DB.setSetting("last_status", "出勤"); App.toast(`${ds} 加班 ${hours} 小时 · ¥${Calc._fmtWage(r.wage)}`, "success"); this.render(); Dashboard.render(); } catch (e) { App.toast("标记失败：" + e.message, "error"); }
  },
  _toggleLock(ds) {
    const project = DB.getProject(this.projectId); if (!project) return; const rec = DB.getRecordByDate(project.id, ds); if (!rec) { App.toast(ds + " 无记录", "error"); return; }
    const records = DB._read("records", []); const r = records.find(x => x.id === rec.id);
    if (rec.is_paid) { r.is_locked = 0; r.is_paid = 0; App.toast(ds + " 已解锁并标记为未发放", "success"); } else { r.is_locked = r.is_locked ? 0 : 1; App.toast(ds + " 已" + (r.is_locked ? "锁定" : "解锁"), "success"); }
    DB._write("records", records); this.render(); Dashboard.render();
  },
  _clearDay(ds) {
    const project = DB.getProject(this.projectId); if (!project) return; const existing = DB.getRecordByDate(project.id, ds); if (!existing) { App.toast(ds + " 无考勤记录", "error"); return; }
    try { DB.softDeleteRecord(existing.id); App.toast(ds + " 已清除考勤（可撤销）", "success"); this.render(); Dashboard.render(); } catch (e) { App.toast("清除失败：" + e.message, "error"); }
  },
  gotoToday() { const now = new Date(); this.year = now.getFullYear(); this.month = now.getMonth(); this.render(); },
};

// ============================================================
// 7. 仪表盘
// ============================================================
const Dashboard = {
  render() {
    const container = document.getElementById("dashboard"); if (!container) return;
    const project = DB.getProject(Calendar.projectId); if (!project) { container.innerHTML = ""; return; }
    const now = new Date(); const startStr = Calendar._fmtDate(now.getFullYear(), now.getMonth(), 1); const endStr = Calendar._fmtDate(now.getFullYear(), now.getMonth() + 1, 0);
    const recs = DB.getRecords(project.id, startStr, endStr);
    let attendDays = 0, totalHours = 0, otMin = 0, totalWage = 0; const seen = new Set();
    for (const r of recs) { if (r.status !== "休息" && r.status !== "请假") { if (!seen.has(r.work_date)) { seen.add(r.work_date); attendDays += r.status === "半工" ? 0.5 : 1; } } totalHours += Number(r.hours); otMin += r.overtime_min || 0; totalWage += Number(r.wage); }
    container.innerHTML = `
      <div class="dash-card"><div class="dash-label">出勤天数</div><div class="dash-value">${attendDays}</div></div>
      <div class="dash-card"><div class="dash-label">总工时</div><div class="dash-value">${totalHours.toFixed(1)}h</div></div>
      <div class="dash-card"><div class="dash-label">加班</div><div class="dash-value">${(otMin/60).toFixed(1)}h</div></div>
      <div class="dash-card"><div class="dash-label">本月工资</div><div class="dash-value">¥${Calc._fmtWage(Calc.toCent(totalWage))}</div></div>`;
  },
};

// ============================================================
// 8. 页面管理
// ============================================================
const Pages = {
  current: "calendar",
  _selectedProjId: null,

  show(name) {
    this.current = name;
    document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
    document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
    document.getElementById("page-" + name).classList.add("active");
    document.querySelector(`.nav-item[data-page="${name}"]`)?.classList.add("active");
    if (name === "calendar") { Calendar.render(); Dashboard.render(); }
    if (name === "stats") this.stats();
    if (name === "projects") this.projects();
    if (name === "settings") this.settings();
    if (name === "appearance") this.appearance();
    if (name === "backup") this.backup();
    if (name === "recycle") this.recycle();
    if (name === "intro") this.intro();
  },

  stats() {
    let project = DB.getProject(Calendar.projectId);
    if (!project) { const selVal = document.getElementById("project-select")?.value; if (selVal) { Calendar.projectId = parseInt(selVal); project = DB.getProject(Calendar.projectId); } }
    // 筛选栏
    const filtersEl = document.getElementById("stats-filters");
    const now = new Date(); const year = now.getFullYear(); const month = now.getMonth();
    filtersEl.innerHTML = `
      <label>项目</label><select id="stat-proj">${DB.getProjects().map(p => `<option value="${p.id}" ${p.id===Calendar.projectId?'selected':''}>${this._esc(p.name)}</option>`).join("")}</select>
      <label>状态</label><select id="stat-status"><option value="">全部</option>${ALL_STATUS.map(s => `<option value="${s}">${s}</option>`).join("")}</select>
      <label>年份</label><select id="stat-year">${Array.from({length:5}, (_,i) => year-i).map(y => `<option value="${y}" ${y===year?'selected':''}>${y}</option>`).join("")}</select>
      <label>月份</label><select id="stat-month"><option value="">全部</option>${Array.from({length:12}, (_,i) => `<option value="${i+1}" ${i===month?'selected':''}>${i+1}月</option>`).join("")}</select>
      <button class="btn-primary import-btn" onclick="Dialogs.import()">导入考勤</button>`;
    document.getElementById("stat-proj").onchange = (e) => { Calendar.projectId = parseInt(e.target.value); Calendar.render(); Dashboard.render(); Pages.stats(); };

    if (!project) { document.getElementById("stats-cards").innerHTML = '<p style="color:var(--text-secondary)">请先选择项目</p>'; document.getElementById("stats-table").innerHTML = ""; return; }

    const selYear = parseInt(document.getElementById("stat-year").value);
    const selMonth = document.getElementById("stat-month").value;
    const statProjectId = parseInt(document.getElementById("stat-proj").value);
    const statStatus = document.getElementById("stat-status").value;
    const startStr = Calendar._fmtDate(selYear, selMonth ? parseInt(selMonth)-1 : 0, 1);
    const endStr = selMonth ? Calendar._fmtDate(selYear, parseInt(selMonth)-1 + 1, 0) : "9999-12-31";
    let recs = DB.getRecords(statProjectId, startStr, endStr);
    if (statStatus) recs = recs.filter(r => r.status === statStatus);

    // 上月数据
    const prevMonth = selMonth ? parseInt(selMonth)-2 : month-1; const prevYear = prevMonth < 0 ? selYear-1 : selYear;
    const prevStart = Calendar._fmtDate(prevYear, prevMonth < 0 ? 11 : prevMonth, 1);
    const prevEnd = Calendar._fmtDate(prevYear, (prevMonth < 0 ? 11 : prevMonth) + 1, 0);
    const prevRecs = DB.getRecords(statProjectId, prevStart, prevEnd);

    const summarize = (records) => {
      let attendDays = 0, totalHours = 0, otMin = 0, totalWage = 0; const seen = new Set();
      for (const r of records) { const dayUnit = r.status === "半工" ? 0.5 : 1; if (r.status !== "休息" && r.status !== "请假") { if (!seen.has(r.work_date)) { seen.add(r.work_date); attendDays += dayUnit; } } totalHours += Number(r.hours); otMin += r.overtime_min || 0; totalWage += Number(r.wage); }
      return { attendDays, totalHours, otMin, totalWage };
    };
    const cur = summarize(recs); const prev = summarize(prevRecs);
    const delta = (a, b) => { if (b === 0) return a > 0 ? "↑" : ""; const d = a - b; if (Math.abs(d) < 0.01) return "→"; return (d > 0 ? "↑" : "↓") + Math.abs(d).toFixed(1); };

    document.getElementById("stats-cards").innerHTML = `
      <div class="stat-card"><div class="stat-label">出勤天数</div><div class="stat-value">${cur.attendDays} 天</div><div class="stat-delta">${delta(cur.attendDays, prev.attendDays)} 上月${prev.attendDays}</div></div>
      <div class="stat-card"><div class="stat-label">总工时</div><div class="stat-value">${cur.totalHours.toFixed(1)} h</div><div class="stat-delta">${delta(cur.totalHours, prev.totalHours)} 上月${prev.totalHours.toFixed(1)}h</div></div>
      <div class="stat-card"><div class="stat-label">加班时长</div><div class="stat-value">${(cur.otMin/60).toFixed(1)} h</div><div class="stat-delta">${delta(cur.otMin/60, prev.otMin/60)} 上月${(prev.otMin/60).toFixed(1)}h</div></div>
      <div class="stat-card"><div class="stat-label">总工资</div><div class="stat-value">¥${Calc._fmtWage(Calc.toCent(cur.totalWage))}</div><div class="stat-delta">${delta(cur.totalWage, prev.totalWage)} 上月¥${Calc._fmtWage(Calc.toCent(prev.totalWage))}</div></div>`;

    // 明细表（8列）
    let tableHtml = '<table><thead><tr><th>日期</th><th>分类</th><th>状态</th><th>工时</th><th>加班小时</th><th>工资</th><th>备注</th><th>锁定</th></tr></thead><tbody>';
    if (recs.length === 0) tableHtml += '<tr><td colspan="8" style="text-align:center;color:var(--text-secondary);padding:20px">暂无记录</td></tr>';
    for (const r of recs) {
      const lockText = r.is_locked ? (r.is_paid ? '<span style="color:#22c55e">已锁定</span>' : '<span style="color:#22c55e">已锁定</span>') : "";
      tableHtml += `<tr><td>${r.work_date}</td><td>${this._esc(DB.getProject(r.project_id)?.name || "—")}</td><td style="color:${STATUS_COLORS[r.status]?.main}">${r.status}</td><td>${Number(r.hours)}</td><td>${((r.overtime_min||0)/60).toFixed(1)}</td><td>¥${Calc._fmtWage(r.wage)}</td><td>${(r.note||"").slice(0,20)}</td><td>${lockText}</td></tr>`;
    }
    tableHtml += '</tbody></table>';
    document.getElementById("stats-table").innerHTML = `<div class="stats-detail-header"><h3>明细</h3><label>分类</label><select id="stat-detail-cat"><option value="">全部</option>${ALL_STATUS.map(s => `<option value="${s}">${s}</option>`).join("")}</select><label>工资情况</label><select id="stat-detail-paid"><option value="">全部</option><option value="paid">已发放</option><option value="unpaid">未发放</option></select><button class="btn-secondary" onclick="Export.excel()">导出考勤</button></div>${tableHtml}`;
  },

  projects() {
    const listEl = document.getElementById("proj-list-items"); const configEl = document.getElementById("proj-config-panel");
    const projects = DB.getProjects(); const currentId = Calendar.projectId;
    if (projects.length === 0) {
      listEl.innerHTML = '<p style="color:var(--text-secondary);padding:20px">还没有项目</p>';
      configEl.innerHTML = '<p style="color:var(--text-secondary);text-align:center;padding:40px 0">选择左侧项目查看配置</p>';
      return;
    }
    // 项目列表
    listEl.innerHTML = "";
    for (const p of projects) {
      const totals = this._projectTotals(p);
      const item = document.createElement("div");
      item.className = "proj-list-item" + (p.id === this._selectedProjId ? " active" : "");
      item.innerHTML = `<div class="pli-name">${this._esc(p.name)}</div><div class="pli-meta">出勤 ${totals.days} 天 · 累计 ¥${Calc._fmtWage(Calc.toCent(totals.wage))}</div>`;
      item.addEventListener("click", () => { this._selectedProjId = p.id; Pages.projects(); });
      listEl.appendChild(item);
    }
    // 配置面板
    const selProj = projects.find(p => p.id === this._selectedProjId) || projects[0];
    if (selProj) { this._selectedProjId = selProj.id; this._renderProjectConfig(selProj); }
  },

  _projectTotals(p) {
    const recs = DB.getRecords(p.id); let days = 0; const seen = new Set(); let wage = 0;
    for (const r of recs) { if (r.status !== "休息" && r.status !== "请假") { if (!seen.has(r.work_date)) { seen.add(r.work_date); days += r.status === "半工" ? 0.5 : 1; } } wage += Number(r.wage); }
    return { days, wage };
  },

  _renderProjectConfig(p) {
    const configEl = document.getElementById("proj-config-panel");
    const wageTypeText = p.wage_type === WAGE_TYPE_DAY ? "日薪" : "时薪";
    configEl.innerHTML = `
      <div class="proj-config-header"><h2>${this._esc(p.name)}</h2><div><button class="btn-primary" onclick="Pages._saveProject(${p.id})">保存项目</button><button class="btn-secondary" onclick="Pages._recomputeMonth(${p.id})">按当前配置重算本月工资</button></div></div>
      <div class="proj-config-section"><h3>基本信息</h3>
        <div class="form-row"><div><label>名称</label><input type="text" id="cfg-name" value="${this._esc(p.name)}"></div></div>
        <div class="form-row"><div><label>开工日期</label><input type="date" id="cfg-start" value="${p.start_date || ""}"></div><div><label>预计完工</label><input type="date" id="cfg-end" value="${p.end_date || ""}"></div></div>
      </div>
      <div class="proj-config-section"><h3>计薪配置 · 薪资</h3>
        <div class="form-row"><div><label>计薪方式</label><select id="cfg-wage-type"><option value="day" ${p.wage_type==='day'?'selected':''}>日薪</option><option value="hour" ${p.wage_type==='hour'?'selected':''}>时薪</option></select></div><div><label>标准日工时</label><input type="number" id="cfg-std-hours" step="0.25" value="${p.std_hours_per_day}"></div></div>
        <div class="form-row"><div><label>日薪（元）</label><input type="number" id="cfg-day-wage" step="0.01" value="${p.day_wage}"></div><div><label>时薪（元）</label><input type="number" id="cfg-hour-wage" step="0.01" value="${p.hour_wage}"></div></div>
      </div>
      <div class="proj-config-section"><h3>计薪配置 · 计薪时段 <div style="display:flex;align-items:center;gap:8px;margin-left:auto"><div class="toggle ${p.time_segments_enabled?'on':''}" id="cfg-ts-toggle" onclick="this.classList.toggle('on')"><div class="toggle-knob"></div></div><span style="font-size:12px;color:var(--text-secondary)">${p.time_segments_enabled?'On':'Off'} 启用</span></div></h3>
        <div class="form-row"><div><label>上午上班</label><input type="time" id="cfg-am-start" value="${p.am_start}"></div><div><label>上午下班</label><input type="time" id="cfg-am-end" value="${p.am_end}"></div></div>
        <div class="form-row"><div><label>下午上班</label><input type="time" id="cfg-pm-start" value="${p.pm_start}"></div><div><label>下午下班</label><input type="time" id="cfg-pm-end" value="${p.pm_end}"></div></div>
        <div class="form-row"><div><label>夜间时段起</label><input type="time" id="cfg-night-start" value="${p.night_start}"></div><div><label>夜间时段止</label><input type="time" id="cfg-night-end" value="${p.night_end}"></div></div>
        <div class="form-row"><div><label>跨天归属</label><select id="cfg-cross-day"><option value="split" ${p.cross_day_mode==='split'?'selected':''}>拆分到次日</option><option value="merge" ${p.cross_day_mode==='merge'?'selected':''}>归入当日</option></select></div></div>
      </div>`;
  },

  _saveProject(id) {
    const p = DB.getProject(id); if (!p) return;
    const proj = {
      id, name: document.getElementById("cfg-name").value.trim() || p.name,
      start_date: document.getElementById("cfg-start").value || null, end_date: document.getElementById("cfg-end").value || null,
      wage_type: document.getElementById("cfg-wage-type").value,
      day_wage: parseFloat(document.getElementById("cfg-day-wage").value) || 0, hour_wage: parseFloat(document.getElementById("cfg-hour-wage").value) || 0,
      am_start: document.getElementById("cfg-am-start").value || "08:00", am_end: document.getElementById("cfg-am-end").value || "12:00",
      pm_start: document.getElementById("cfg-pm-start").value || "13:30", pm_end: document.getElementById("cfg-pm-end").value || "18:00",
      night_start: document.getElementById("cfg-night-start").value || "22:00", night_end: document.getElementById("cfg-night-end").value || "06:00",
      cross_day_mode: document.getElementById("cfg-cross-day").value, std_hours_per_day: parseFloat(document.getElementById("cfg-std-hours").value) || 8,
      time_segments_enabled: document.getElementById("cfg-ts-toggle").classList.contains("on") ? 1 : 0, is_deleted: p.is_deleted || 0,
    };
    try { DB.updateProject(proj); App.toast("项目已保存", "success"); Pages.projects(); App.refreshProjectSelect(); Calendar.render(); Dashboard.render(); } catch (e) { App.toast("保存失败：" + e.message, "error"); }
  },

  _recomputeMonth(id) {
    const p = DB.getProject(id); if (!p) return;
    const now = new Date(); const startStr = Calendar._fmtDate(now.getFullYear(), now.getMonth(), 1); const endStr = Calendar._fmtDate(now.getFullYear(), now.getMonth() + 1, 0);
    const recs = DB.getRecords(id, startStr, endStr); const rules = p.rules || {}; let n = 0;
    const records = DB._read("records", []);
    for (const r of recs) { if (r.is_locked) continue; const kind = Holiday.dayKind(r.work_date); const newWage = Calc.computeWage(p, r.status, Number(r.hours), r.overtime_min, r.overtime_type, rules, kind); const rec = records.find(x => x.id === r.id); if (rec) { rec.wage = newWage; n++; } }
    DB._write("records", records); App.toast(`已重算 ${n} 条记录`, "success"); Calendar.render(); Dashboard.render();
  },

  settings() {
    const cards = document.getElementById("settings-cards");
    const items = [
      { icon: '<svg class="sc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 11h2m-1-1v2M3 12h6m-6 0h6m-6 0v6m0 0v-6"/><circle cx="12" cy="12" r="3"/></svg>', title: "外观", desc: "主题、大字模式、日历格悬停上抬幅度", page: "appearance" },
      { icon: '<svg class="sc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>', title: "导出与备份", desc: "Excel / PDF 导出、手动备份、历史备份恢复与目录迁移", page: "backup" },
      { icon: '<svg class="sc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>', title: "回收站", desc: "查看已删除记录并恢复", page: "recycle" },
      { icon: '<svg class="sc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="14" y2="12"/></svg>', title: "软删除项目", desc: "把项目移出列表（记工记录保留，可通过 Ctrl+Z 撤销）", action: () => App.deleteSoftProject() },
      { icon: '<svg class="sc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>', title: "程序简介", desc: "操作方法、各标记说明与常用功能", page: "intro" },
    ];
    cards.innerHTML = items.map(it => `<div class="settings-card" onclick="${it.action ? `(${it.action.toString()})()` : `Pages.show('${it.page}')`}"><${it.icon.includes('svg') ? 'span' : 'div'} class="sc-icon">${it.icon}</${it.icon.includes('svg') ? 'span' : 'div'}><div class="sc-text"><div class="sc-title">${it.title}</div><div class="sc-desc">${it.desc}</div></div><span class="sc-arrow">›</span></div>`).join("");
  },

  appearance() {
    const list = document.getElementById("appearance-list");
    const theme = DB.getSetting("theme_mode", "system"); const fontMode = DB.getSetting("font_mode", "off"); const viewMode = DB.getSetting("calendar_view_mode", "detail"); const liftPx = parseInt(DB.getSetting("cell_lift_px", "4") || "4");
    const setTheme = (t) => { DB.setSetting("theme_mode", t); Theme.apply(t); Pages.appearance(); };
    const setFont = (on) => { DB.setSetting("font_mode", on ? "on" : "off"); document.body.style.fontSize = on ? "16px" : "14px"; Pages.appearance(); };
    const setView = (v) => { DB.setSetting("calendar_view_mode", v); Pages.appearance(); };
    const setLift = (v) => { DB.setSetting("cell_lift_px", String(v)); Pages.appearance(); };
    list.innerHTML = `
      <div class="appearance-item"><div><div class="ai-label">主题模式</div><div class="ai-desc">浅色 / 深色 / 跟随系统</div></div><div class="ai-control"><label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-size:13px"><input type="radio" name="theme" value="light" ${theme==='light'?'checked':''} onchange="setTheme('light')"> 浅色</label><label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-size:13px"><input type="radio" name="theme" value="dark" ${theme==='dark'?'checked':''} onchange="setTheme('dark')"> 深色</label><label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-size:13px"><input type="radio" name="theme" value="system" ${theme==='system'?'checked':''} onchange="setTheme('system')"> 系统</label></div></div>
      <div class="appearance-item"><div><div class="ai-label">大字模式</div><div class="ai-desc">增大全局字号</div></div><div class="ai-control"><div class="toggle ${fontMode==='on'?'on':''}" onclick="setFont(${fontMode!=='on'})"><div class="toggle-knob"></div></div></div></div>
      <div class="appearance-item"><div><div class="ai-label">日历视图</div><div class="ai-desc">详细 / 简易</div></div><div class="ai-control"><label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-size:13px"><input type="radio" name="view" value="detail" ${viewMode==='detail'?'checked':''} onchange="setView('detail')"> 详细</label><label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-size:13px"><input type="radio" name="view" value="simple" ${viewMode==='simple'?'checked':''} onchange="setView('simple')"> 简易</label></div></div>
      <div class="appearance-item"><div><div class="ai-label">悬停上抬 (px)</div><div class="ai-desc">日历格子悬停上抬幅度 0-12</div></div><div class="ai-control"><input type="number" min="0" max="12" value="${liftPx}" style="width:60px;padding:4px 8px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);color:var(--text)" onchange="setLift(this.value)"></div></div>`;
  },

  backup() {
    const c = document.getElementById("backup-content"); const data = DB.exportAll(); const sizeKB = (JSON.stringify(data).length / 1024).toFixed(1);
    c.innerHTML = `
      <div class="backup-section"><h3>数据导出</h3><div style="font-size:13px;color:var(--text-secondary);margin-bottom:12px">当前数据量：${DB.getProjects().length} 个项目，${DB._read("records",[]).length} 条记录，${sizeKB} KB</div>
        <div class="backup-actions"><button class="btn-primary" onclick="Export.excel()">导出 Excel</button><button class="btn-primary" onclick="Export.pdf()">导出 PDF</button><button class="btn-secondary" onclick="Export.downloadBackup()">下载备份文件</button><button class="btn-secondary" onclick="document.getElementById('restore-file').click()">恢复备份</button><input type="file" id="restore-file" accept=".json" style="display:none" onchange="Export.restoreBackup(this)"></div></div>
      <div class="backup-section"><h3>节假日管理</h3><div style="font-size:13px;color:var(--text-secondary);margin-bottom:8px">添加法定节假日或调休补班日</div>
        <div style="display:flex;gap:8px;margin-bottom:12px"><input type="date" id="holiday-date" style="padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);color:var(--text)"><select id="holiday-kind" style="padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);color:var(--text)"><option value="holiday">法定节假日</option><option value="workday">调休补班</option></select><input type="text" id="holiday-name" placeholder="名称（可选）" style="padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);color:var(--text)"><button class="btn-primary" onclick="Pages.addHoliday()">添加</button></div>
        <div id="holiday-list"></div></div>`;
    this._renderHolidays();
  },
  _renderHolidays() { const hs = DB.listHolidays(); const el = document.getElementById("holiday-list"); if (!el) return; if (hs.length === 0) { el.innerHTML = '<p style="color:var(--text-secondary);font-size:13px">暂无节假日记录</p>'; return; } el.innerHTML = hs.map(h => `<div style="display:flex;align-items:center;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)"><span>${h.date} ${h.kind === 'holiday' ? '🏖️' : '💼'} ${h.name || ''}</span><button class="btn-danger" style="padding:2px 8px;font-size:12px" onclick="Pages.deleteHoliday('${h.date}')">删除</button></div>`).join(""); },
  addHoliday() { const date = document.getElementById("holiday-date").value; const kind = document.getElementById("holiday-kind").value; const name = document.getElementById("holiday-name").value; if (!date) { App.toast("请选择日期", "error"); return; } DB.upsertHoliday(date, kind, name || null); App.toast("已添加节假日", "success"); this._renderHolidays(); },
  deleteHoliday(date) { DB.deleteHoliday(date); this._renderHolidays(); },

  recycle() {
    const list = document.getElementById("recycle-list"); const items = DB.getDeletedRecords().sort((a, b) => b.work_date.localeCompare(a.work_date));
    if (items.length === 0) { list.innerHTML = '<p style="color:var(--text-secondary);padding:20px">回收站为空</p>'; return; }
    list.innerHTML = "";
    for (const r of items) { const project = DB.getProject(r.project_id); const item = document.createElement("div"); item.className = "recycle-item"; item.innerHTML = `<div><div style="font-weight:600">${r.work_date}</div><div style="font-size:12px;color:var(--text-secondary)">${project?.name || "未知项目"} · ${r.status} · ¥${Calc._fmtWage(r.wage)}</div></div><div><button class="btn-secondary btn-sm" onclick="App.restoreRecord(${r.id})">恢复</button><button class="btn-danger btn-sm" onclick="App.purgeRecord(${r.id})">彻底删除</button></div>`; list.appendChild(item); }
    const clearBar = document.createElement("div"); clearBar.style.cssText = "margin-top:12px;text-align:right"; clearBar.innerHTML = `<button class="btn-danger" onclick="App.purgeAll()">清空回收站</button>`; list.appendChild(clearBar);
  },

  intro() {
    document.getElementById("intro-content").innerHTML = `<h2>考勤管理 — 工地记工</h2><p>纯前端 Web 版，数据存储在浏览器本地，无需服务器。</p><h3 style="margin-top:16px">主要功能</h3><ul><li><strong>日历记工</strong>：月历视图，点击日期录入出勤/休息/请假/加班/半工</li><li><strong>工资计算</strong>：日薪/时薪制，加班倍率（工作日延时/周末/法定节假日/夜间），跨天拆分</li><li><strong>项目管理</strong>：多项目管理，每个项目独立配置薪资与加班规则</li><li><strong>统计报表</strong>：月度汇总（出勤天数/工时/加班/工资），环比上月</li><li><strong>导出</strong>：Excel（CSV）导出、PDF 打印导出</li><li><strong>导入</strong>：从 Excel 复制粘贴批量导入</li><li><strong>备份恢复</strong>：一键导出/导入全部数据（JSON）</li><li><strong>撤销</strong>：支持 20 步撤销（Ctrl+Z）</li><li><strong>回收站</strong>：软删除可恢复</li><li><strong>主题</strong>：浅色/深色/跟随系统</li><li><strong>PIN 锁</strong>：启动密码保护</li></ul><h3 style="margin-top:16px">快捷操作</h3><ul><li>右键日期 → 一键标记 / 编辑 / 锁定 / 清除</li><li>双击日期 → 打开录入浮窗</li><li>Ctrl+Z → 撤销上一步</li></ul>`;
  },

  _esc(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; },
};

// ============================================================
// 9. 对话框
// ============================================================
const Dialogs = {
  entry(dateStr) {
    const project = DB.getProject(Calendar.projectId); if (!project) { App.toast("请先选择项目", "error"); return; }
    const existing = DB.getRecordByDate(project.id, dateStr);
    const popup = document.getElementById("entry-popup");
    document.getElementById("entry-proj-name").textContent = project.name;
    document.getElementById("entry-date").textContent = `${dateStr}（${this._weekday(dateStr)}）`;
    document.getElementById("entry-status").value = existing?.status || DB.getSetting("last_status", "出勤");
    document.getElementById("entry-hours").value = existing?.hours || DB.getSetting("last_hours", "8");
    document.getElementById("entry-ot-type").value = existing?.overtime_type || "";
    document.getElementById("entry-ot-hours").value = existing ? ((existing.overtime_min||0)/60).toFixed(1) : "0.0";
    document.getElementById("entry-ot-start").value = existing?.overtime_type ? "18:00" : "18:00";
    document.getElementById("entry-ot-end").value = existing?.overtime_type ? "18:00" : "18:00";
    document.getElementById("entry-note").value = existing?.note || "";
    document.getElementById("entry-unpaid").checked = existing?.is_paid ? false : true;
    document.getElementById("entry-locked").checked = existing?.is_locked || false;
    // 预计工资预览
    this._updateWagePreview();
    // 定位
    popup.classList.add("show");
    const isMobile = window.matchMedia("(max-width: 768px)").matches;
    if (isMobile) {
      // CSS 已强制 fixed 全屏，清掉内联坐标避免冲突
      popup.style.left = "";
      popup.style.top = "";
      popup.style.transform = "";
    } else {
      const cell = document.querySelector(`.cal-cell[data-date="${dateStr}"]`);
      if (cell) { const rect = cell.getBoundingClientRect(); const content = document.getElementById("content").getBoundingClientRect(); let x = rect.right + 8 - content.left; if (x + 340 > content.width) x = rect.left - 348 - content.left; if (x < 0) x = 8; let y = rect.top - content.top; if (y + 360 > content.height) y = content.height - 370; popup.style.left = x + "px"; popup.style.top = y + "px"; } else { popup.style.left = "50%"; popup.style.top = "50%"; popup.style.transform = "translate(-50%, -50%)"; }
    }
    // 实时预览
    document.getElementById("entry-status").onchange = () => this._updateWagePreview();
    document.getElementById("entry-hours").oninput = () => this._updateWagePreview();
    document.getElementById("entry-ot-hours").oninput = () => this._updateWagePreview();
    document.getElementById("entry-ot-type").onchange = () => this._updateWagePreview();
    // 保存
    document.getElementById("entry-save").onclick = () => {
      const status = document.getElementById("entry-status").value;
      const hours = parseFloat(document.getElementById("entry-hours").value) || 0;
      const otHours = parseFloat(document.getElementById("entry-ot-hours").value) || 0;
      const otType = document.getElementById("entry-ot-type").value || null;
      const note = document.getElementById("entry-note").value;
      const unpaid = document.getElementById("entry-unpaid").checked;
      const locked = document.getElementById("entry-locked").checked;
      const otMin = Math.round(otHours * 60);
      try {
        const r = DB.saveDayEntry(project, dateStr, status, hours, otMin, otType, note, locked, existing?.id || null);
        if (unpaid) { const records = DB._read("records", []); const rec = records.find(x => x.id === r.record_id); if (rec) { rec.is_paid = 0; rec.is_locked = 1; } DB._write("records", records); }
        DB.setSetting("last_status", status); DB.setSetting("last_hours", String(hours));
        App.toast(`${dateStr} 已保存 · ¥${Calc._fmtWage(r.wage)}`, "success");
        popup.classList.remove("show"); Calendar.render(); Dashboard.render(); if (Pages.current === "stats") Pages.stats();
      } catch (e) { App.toast("保存失败：" + e.message, "error"); }
    };
    document.getElementById("entry-cancel").onclick = () => { popup.classList.remove("show"); };
  },

  _updateWagePreview() {
    const project = DB.getProject(Calendar.projectId); if (!project) return;
    const status = document.getElementById("entry-status").value;
    const hours = parseFloat(document.getElementById("entry-hours").value) || 0;
    const otHours = parseFloat(document.getElementById("entry-ot-hours").value) || 0;
    const otType = document.getElementById("entry-ot-type").value || null;
    const rules = project.rules || {};
    const dayKind = Holiday.dayKind(Calendar.selectedDate || new Date().toISOString().slice(0, 10));
    const base = Calc.baseWage(project, status, hours, dayKind, rules);
    const otFee = Calc.overtimeFee(project, Math.round(otHours * 60), otType, rules);
    const wage = Calc.toCent(base + otFee);
    document.getElementById("entry-wage-preview").textContent = `预计 ¥${wage.toFixed(2)}`;
  },

  _weekday(dateStr) { const d = new Date(dateStr); const days = ["周日","周一","周二","周三","周四","周五","周六"]; return days[d.getDay()]; },

  batch(days) {
    const project = DB.getProject(Calendar.projectId); if (!project) return;
    const overlay = document.getElementById("dlg-batch"); const body = document.getElementById("dlg-batch-body");
    body.innerHTML = `<p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px">将批量补卡 ${days.length} 天</p><div class="form-group"><label>状态</label><select id="batch-status"><option value="出勤">出勤</option><option value="休息">休息</option><option value="请假">请假</option><option value="半工">半工</option></select></div><div class="form-group"><label>工时</label><input type="number" id="batch-hours" step="0.25" value="8"></div>`;
    overlay.classList.add("show");
    document.getElementById("dlg-batch-save").onclick = () => {
      const status = document.getElementById("batch-status").value; const hours = parseFloat(document.getElementById("batch-hours").value) || 0; let saved = 0, skipped = 0;
      for (const ds of days) { try { const existing = DB.getRecordByDate(project.id, ds); if (existing && existing.is_locked) { skipped++; continue; } DB.saveDayEntry(project, ds, status, hours, 0, null, "", false, existing?.id || null); saved++; } catch (e) { skipped++; } }
      App.toast(`批量补卡：保存 ${saved} 天，跳过 ${skipped} 天`, saved > 0 ? "success" : "error"); App.closeDialog("dlg-batch"); Calendar.render(); Dashboard.render();
    };
  },

  import() {
    const overlay = document.getElementById("dlg-import"); overlay.classList.add("show");
    document.getElementById("import-textarea").value = ""; document.getElementById("import-result").innerHTML = "";
    document.getElementById("dlg-import-save").onclick = () => {
      const text = document.getElementById("import-textarea").value; if (!text.trim()) { App.toast("请粘贴数据", "error"); return; }
      const project = DB.getProject(Calendar.projectId); if (!project) { App.toast("请先选择项目", "error"); return; }
      const result = ImportTSV.parse(text); let saved = 0, failed = 0; const errLines = [];
      for (const row of result) { try { const hours = row.status === "休息" || row.status === "请假" ? 0 : row.hours; const existing = DB.getRecordByDate(project.id, row.work_date); DB.saveDayEntry(project, row.work_date, row.status, hours, row.overtime_min || 0, null, row.note, false, existing?.id || null); saved++; } catch (e) { failed++; errLines.push(`行${row.line_no}: ${e.message}`); } }
      document.getElementById("import-result").innerHTML = `<span style="color:#22c55e">成功 ${saved} 条</span> <span style="color:${failed?'var(--danger)':'var(--text-secondary)'}">失败 ${failed} 条</span>` + (errLines.length ? `<br><pre style="font-size:11px;color:var(--danger);margin-top:4px">${errLines.slice(0,5).join("\n")}</pre>` : "");
      if (saved > 0) { App.toast(`导入完成：成功 ${saved} 条`, "success"); Calendar.render(); Dashboard.render(); }
    };
  },

  pinSetting() {
    const overlay = document.createElement("div"); overlay.className = "dialog-overlay show";
    overlay.innerHTML = `<div class="dialog"><div class="dialog-header"><h3>设置 PIN 码</h3><button class="dialog-close" onclick="this.closest('.dialog-overlay').remove()">&times;</button></div><div class="dialog-body"><div class="form-group"><label>新 PIN 码（留空清除）</label><input type="password" id="pin-new" placeholder="输入 PIN 码"></div><div class="form-group"><label>确认 PIN 码</label><input type="password" id="pin-confirm" placeholder="再次输入"></div><div id="pin-msg" style="font-size:12px;min-height:18px"></div></div><div class="dialog-footer"><button class="btn-secondary" onclick="this.closest('.dialog-overlay').remove()">取消</button><button class="btn-primary" id="pin-save-btn">保存</button></div></div>`;
    document.body.appendChild(overlay);
    overlay.querySelector("#pin-save-btn").onclick = () => { const pin = overlay.querySelector("#pin-new").value; const confirm = overlay.querySelector("#pin-confirm").value; if (pin !== confirm) { overlay.querySelector("#pin-msg").textContent = "两次输入不一致"; return; } if (pin) { DB.setSetting("app_pin", btoa(unescape(encodeURIComponent(pin)))); App.toast("PIN 码已设置", "success"); } else { DB.setSetting("app_pin", ""); App.toast("PIN 码已清除", "success"); } overlay.remove(); Pages.settings(); };
  },
};

// ============================================================
// 10. 导出 / 导入
// ============================================================
const Export = {
  excel() {
    const project = DB.getProject(Calendar.projectId); if (!project) { App.toast("请先选择项目", "error"); return; }
    const now = new Date(); const startStr = Calendar._fmtDate(now.getFullYear(), now.getMonth(), 1); const endStr = Calendar._fmtDate(now.getFullYear(), now.getMonth() + 1, 0);
    const recs = DB.getRecords(project.id, startStr, endStr); if (recs.length === 0) { App.toast("本月无记录可导出", "error"); return; }
    const headers = ["日期","项目","状态","工时","加班小时","工资","备注"]; const rows = [headers.join(",")];
    let totalHours = 0, totalOt = 0, totalWage = 0;
    for (const r of recs) { rows.push([r.work_date, project.name, r.status, Number(r.hours), ((r.overtime_min||0)/60).toFixed(2), Number(r.wage).toFixed(2), (r.note||"").replace(/,/g,"，")].join(",")); totalHours += Number(r.hours); totalOt += (r.overtime_min||0)/60; totalWage += Number(r.wage); }
    rows.push(`,,,,,${totalHours.toFixed(2)},${totalOt.toFixed(2)},${totalWage.toFixed(2)},`);
    const csv = "\uFEFF" + rows.join("\n"); const blob = new Blob([csv], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `${project.name}_${now.getFullYear()}${String(now.getMonth()+1).padStart(2,"0")}.csv`; a.click(); URL.revokeObjectURL(url); App.toast("已导出 Excel (CSV)", "success");
  },
  pdf() {
    const project = DB.getProject(Calendar.projectId); if (!project) { App.toast("请先选择项目", "error"); return; }
    const now = new Date(); const startStr = Calendar._fmtDate(now.getFullYear(), now.getMonth(), 1); const endStr = Calendar._fmtDate(now.getFullYear(), now.getMonth() + 1, 0);
    const recs = DB.getRecords(project.id, startStr, endStr); if (recs.length === 0) { App.toast("本月无记录可导出", "error"); return; }
    const w = window.open("", "_blank"); const totalHours = recs.reduce((s,r) => s + Number(r.hours), 0); const totalOt = recs.reduce((s,r) => s + (r.overtime_min||0)/60, 0); const totalWage = recs.reduce((s,r) => s + Number(r.wage), 0);
    w.document.write(`<html><head><title>工地记工 · ${project.name}</title><style>body{font-family:"Microsoft YaHei",sans-serif;padding:20px}h1{font-size:18px;margin-bottom:12px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left}th{background:#f0fdf4;font-weight:bold}.total{font-weight:bold;margin-top:8px;text-align:right}</style></head><body><h1>工地记工 · ${project.name} · ${now.getFullYear()}年${now.getMonth()+1}月</h1><table><thead><tr><th>日期</th><th>状态</th><th>工时</th><th>加班小时</th><th>工资</th><th>备注</th></tr></thead><tbody>${recs.map(r => `<tr><td>${r.work_date}</td><td>${r.status}</td><td>${Number(r.hours)}</td><td>${((r.overtime_min||0)/60).toFixed(1)}</td><td>¥${Number(r.wage).toFixed(2)}</td><td>${(r.note||"").slice(0,30)}</td></tr>`).join("")}</tbody></table><div class="total">合计：工时 ${totalHours.toFixed(1)} · 加班 ${totalOt.toFixed(1)}h · 工资 ¥${totalWage.toFixed(2)}</div><script>setTimeout(() => window.print(), 500)<\/script></body></html>`);
    w.document.close(); App.toast("已打开 PDF 打印窗口", "success");
  },
  downloadBackup() { const data = DB.exportAll(); const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `考勤备份_${new Date().toISOString().slice(0,10)}.json`; a.click(); URL.revokeObjectURL(url); App.toast("备份文件已下载", "success"); },
  restoreBackup(input) { const file = input.files[0]; if (!file) return; const reader = new FileReader(); reader.onload = (e) => { try { DB.importAll(JSON.parse(e.target.result)); App.toast("备份已恢复", "success"); App.init(); } catch (err) { App.toast("恢复失败：" + err.message, "error"); } }; reader.readAsText(file); },
};

const ImportTSV = {
  parse(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim()); const rows = []; let skipFirst = false; let header = []; let otInHours = false; let noteCol = 5, otCol = 4;
    if (lines.length > 0) { const first = lines[0].split("\t").map(c => c.trim()); if (first[0] && (first[0].includes("日期") || first[0].toLowerCase() === "date")) { skipFirst = true; header = first; otInHours = header.some(c => c.includes("加班小时")); noteCol = header.findIndex(c => c.includes("备注") || c.includes("说明")); if (noteCol < 0) noteCol = 5; otCol = header.findIndex(c => c.includes("加班")); if (otCol < 0) otCol = 4; } }
    for (let i = 0; i < lines.length; i++) { if (skipFirst && i === 0) continue; const cols = lines[i].split("\t").map(c => c.trim()); while (cols.length < Math.max(6, noteCol + 1, otCol + 1)) cols.push(""); const row = { line_no: i + 1, raw: lines[i], work_date: cols[0], project_name: cols[1], status: cols[2], hours: parseFloat(cols[3]) || 0, overtime_min: otInHours ? Math.round((parseFloat(cols[otCol]) || 0) * 60) : Math.round(parseFloat(cols[otCol]) || 0), note: cols[noteCol] || "" }; try { new Date(row.work_date); } catch { row.error = "日期格式错误"; rows.push(row); continue; } if (!ALL_STATUS.includes(row.status)) { row.error = "状态不在枚举"; rows.push(row); continue; } if (row.hours < 0) { row.error = "工时须非负"; rows.push(row); continue; } if (row.overtime_min < 0) { row.error = "加班须非负"; rows.push(row); continue; } rows.push(row); }
    return rows;
  },
};

// ============================================================
// 11. 主题 / PIN
// ============================================================
const Theme = { apply(mode) { if (mode === "system") { const dark = window.matchMedia("(prefers-color-scheme: dark)").matches; document.documentElement.setAttribute("data-theme", dark ? "dark" : "light"); } else { document.documentElement.setAttribute("data-theme", mode); } } };
const PIN = { verify(input) { const pinHash = DB.getSetting("app_pin", ""); if (!pinHash) return true; return btoa(unescape(encodeURIComponent(input))) === pinHash; } };

// ============================================================
// 12. 主应用
// ============================================================
const App = {
  init() {
    if (!DB.getSetting("last_status")) DB.setSetting("last_status", "出勤");
    if (!DB.getSetting("last_hours")) DB.setSetting("last_hours", "8");
    if (!DB.getSetting("theme_mode")) DB.setSetting("theme_mode", "system");
    if (!DB.getSetting("font_mode")) DB.setSetting("font_mode", "off");
    if (!DB.getSetting("calendar_view_mode")) DB.setSetting("calendar_view_mode", "detail");
    Theme.apply(DB.getSetting("theme_mode", "system"));
    if (DB.getSetting("font_mode", "off") === "on") document.body.style.fontSize = "16px";
    const pinHash = DB.getSetting("app_pin", "");
    if (pinHash) { this._showPinLock(); return; }
    this._startApp();
  },
  _showPinLock() {
    document.getElementById("pin-lock").classList.remove("hidden"); document.getElementById("app").classList.remove("active");
    const input = document.getElementById("pin-input"); input.focus();
    document.getElementById("pin-submit").onclick = () => { if (PIN.verify(input.value)) { document.getElementById("pin-lock").classList.add("hidden"); this._startApp(); } else { document.getElementById("pin-error").textContent = "PIN 错误"; input.value = ""; input.focus(); } };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") document.getElementById("pin-submit").click(); });
  },
  _startApp() {
    document.getElementById("pin-lock").classList.add("hidden"); document.getElementById("app").classList.add("active");
    const now = new Date(); Calendar.init(now.getFullYear(), now.getMonth()); this.refreshProjectSelect();
    const projects = DB.getProjects(); if (projects.length > 0) { Calendar.projectId = projects[0].id; this.refreshProjectSelect(); }
    document.querySelectorAll(".nav-item").forEach(item => { item.addEventListener("click", () => Pages.show(item.dataset.page)); });
    const hashPage = () => { const h = location.hash.replace("#", ""); if (h && document.getElementById("page-" + h)) Pages.show(h); };
    window.addEventListener("hashchange", hashPage); hashPage();
    document.getElementById("btn-today-attend").onclick = () => this._todayAttend();
    document.getElementById("btn-goto-today").onclick = () => Calendar.gotoToday();
    document.getElementById("ym-year").onclick = () => this._jumpYear();
    document.getElementById("ym-month").onclick = () => this._jumpMonth();
    document.getElementById("project-select").onchange = (e) => { Calendar.projectId = parseInt(e.target.value); Calendar.render(); Dashboard.render(); if (Pages.current === "stats") Pages.stats(); };
    document.getElementById("btn-add-project").onclick = () => { Pages._selectedProjId = null; Pages.projects(); Pages._renderProjectConfig({ id: null, name: "", start_date: "", end_date: "", wage_type: WAGE_TYPE_DAY, day_wage: 0, hour_wage: 0, am_start: "08:00", am_end: "12:00", pm_start: "13:30", pm_end: "18:00", night_start: "22:00", night_end: "06:00", cross_day_mode: CROSS_DAY_SPLIT, std_hours_per_day: 8, time_segments_enabled: 1, rules: { ...DEFAULT_MULTIPLIERS } }); };
    document.getElementById("btn-set-current").onclick = () => { if (Pages._selectedProjId) this.setCurrentProject(Pages._selectedProjId); };
    document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); this.undo(); } });
    document.addEventListener("click", () => { document.getElementById("ctx-menu").classList.remove("show"); });
    const hash = location.hash.replace("#", "");
    if (hash && document.getElementById("page-" + hash)) Pages.show(hash); else { Pages.show("calendar"); if (projects.length === 0) Pages.show("intro"); }
  },
  refreshProjectSelect() {
    const sel = document.getElementById("project-select"); const projects = DB.getProjects();
    sel.innerHTML = '<option value="">— 选择项目 —</option>' + projects.map(p => `<option value="${p.id}" ${p.id === Calendar.projectId ? "selected" : ""}>${Pages._esc(p.name)}</option>`).join("");
    if (Calendar.projectId != null) { sel.value = Calendar.projectId; if (!sel.value && projects.length > 0) { Calendar.projectId = projects[0].id; sel.value = Calendar.projectId; } } else if (projects.length > 0) { Calendar.projectId = projects[0].id; sel.value = Calendar.projectId; }
  },
  setCurrentProject(id) { Calendar.projectId = id; this.refreshProjectSelect(); Calendar.render(); Dashboard.render(); Pages.projects(); Pages.show("calendar"); App.toast("已切换项目", "success"); },
  deleteSoftProject() { const projects = DB.getProjects(); if (projects.length === 0) { App.toast("没有项目", "error"); return; } const p = prompt("输入要软删除的项目名称："); if (!p) return; const proj = projects.find(x => x.name === p); if (!proj) { App.toast("未找到项目", "error"); return; } DB.softDeleteProject(proj.id); if (Calendar.projectId === proj.id) { const ps = DB.getProjects(); Calendar.projectId = ps.length > 0 ? ps[0].id : null; } this.refreshProjectSelect(); Calendar.render(); Dashboard.render(); Pages.projects(); App.toast("项目已软删除（可 Ctrl+Z 撤销）", "success"); },
  restoreRecord(id) { try { DB.restoreRecord(id); App.toast("记录已恢复", "success"); Calendar.render(); Dashboard.render(); Pages.recycle(); } catch (e) { App.toast("恢复失败：" + e.message, "error"); } },
  purgeRecord(id) { if (!confirm("彻底删除后不可恢复，确认？")) return; DB._write("records", DB._read("records", []).filter(r => r.id !== id)); App.toast("已彻底删除", "success"); Pages.recycle(); },
  purgeAll() { if (!confirm("确认清空回收站？此操作不可撤销。")) return; App.toast(`已清空 ${DB.purgeDeleted()} 条记录`, "success"); Pages.recycle(); },
  undo() { const desc = DB.undo(); if (desc === null) { App.toast("没有可撤销的操作", "error"); return; } App.toast("已撤销：" + desc, "success"); Calendar.render(); Dashboard.render(); if (Pages.current === "stats") Pages.stats(); if (Pages.current === "projects") Pages.projects(); if (Pages.current === "recycle") Pages.recycle(); },
  _todayAttend() { const project = DB.getProject(Calendar.projectId); if (!project) { App.toast("请先选择项目", "error"); return; } const today = new Date().toISOString().slice(0, 10); if (DB.getRecordByDate(project.id, today)) { App.toast("今天已经记过工了", "error"); return; } const status = DB.getSetting("last_status", "出勤"); const hours = DB.getSetting("last_hours", "8"); try { const r = DB.saveDayEntry(project, today, status, parseFloat(hours)); DB.setSetting("last_status", status); DB.setSetting("last_hours", String(hours)); App.toast(`已记今日出勤 · ¥${Calc._fmtWage(r.wage)}`, "success"); Calendar.render(); Dashboard.render(); } catch (e) { App.toast("保存失败：" + e.message, "error"); } },
  _jumpYear() { const y = prompt("跳转到年份", Calendar.year); if (y && !isNaN(parseInt(y))) { Calendar.year = parseInt(y); Calendar.render(); } },
  _jumpMonth() { const m = prompt("跳转到月份 (1-12)", Calendar.month + 1); if (m && !isNaN(parseInt(m))) { const mo = parseInt(m) - 1; if (mo >= 0 && mo <= 11) { if (mo < Calendar.month) Calendar.year++; Calendar.month = mo; Calendar.render(); } } },
  showPage(name) { Pages.show(name); },
  toggleSidebar() { document.getElementById("sidebar").classList.toggle("expanded"); },
  closeDialog(id) { document.getElementById(id).classList.remove("show"); },
  toast(text, type = "success") { const container = document.getElementById("toast-container"); const el = document.createElement("div"); el.className = "toast " + type; el.textContent = text; container.appendChild(el); setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 300); }, 2500); },
};

// 暴露到 window
window.Pages = Pages; window.App = App; window.Dialogs = Dialogs; window.Export = Export;
document.addEventListener("DOMContentLoaded", () => App.init());
