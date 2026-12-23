const WEEKDAY_KANJI = ["日", "月", "火", "水", "木", "金", "土"];
const STAT_META = [
  { id: "study", label: "学业" },
  { id: "engineering", label: "工程" },
  { id: "fitness", label: "体能" },
  { id: "explore", label: "探索" },
  { id: "life", label: "生活" }
];
const VALID_SLOTS = new Set(["morning", "lunch", "afternoon", "evening"]);
const VALID_STATS = new Set(["study", "engineering", "fitness", "explore", "life"]);
const MAX_MEMORIES = 30;
const MAX_LOGS = 40;

export function getBeijingNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(now);
  const map = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const timeHHMM = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return { year, month, day, hour, minute, dateKey, timeHHMM };
}

export function parseDateKey(dateKey) {
  const [y, m, d] = String(dateKey || "").split("-").map(Number);
  return { year: y, month: m, day: d, dow: new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() };
}

export function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = String(dateKey || "").split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function computeDaysDiff(fromDateKey, toDateKey) {
  const [fy, fm, fd] = String(fromDateKey || "").split("-").map(Number);
  const [ty, tm, td] = String(toDateKey || "").split("-").map(Number);
  if (!fy || !ty) return 0;
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

export function xpToLevelInfo(totalXp) {
  let lv = 1;
  let remaining = Math.max(0, Math.floor(totalXp || 0));
  let need = 10;
  while (remaining >= need) {
    remaining -= need;
    lv += 1;
    need = 10 + (lv - 1) * 5;
  }
  return { lv, into: remaining, need };
}

export function computeQuestPct(quest) {
  const subs = quest?.subtasks || [];
  if (subs.length === 0) return 0;
  const avg = subs.reduce((sum, s) => {
    const t = Math.max(1, Number(s.target) || 1);
    const c = Math.max(0, Number(s.current) || 0);
    return sum + Math.min(1, c / t);
  }, 0) / subs.length;
  return Math.round(avg * 100);
}

function getSlotIndexByHour(slots, hour) {
  for (let i = 0; i < slots.length; i++) {
    const start = Number(slots[i].startHour ?? 0);
    const end = Number(slots[i].endHour ?? 24);
    if (hour >= start && hour < end) return i;
  }
  return Math.max(0, slots.length - 1);
}

function bucketCalendarEvents(slots, events) {
  const bucketed = {};
  const allDayEvents = [];
  for (const s of slots) bucketed[s.id] = [];
  for (const ev of events || []) {
    if (ev.isAllDay) {
      allDayEvents.push({
        title: ev.title || "全天日程",
        location: ev.location || ev.calendarTitle || ""
      });
      continue;
    }
    const [hStr] = String(ev.startHHMM || "09:00").split(":");
    const startHour = Number(hStr);
    const slotIdx = Number.isNaN(startHour) ? 0 : getSlotIndexByHour(slots, startHour);
    const slotId = slots[slotIdx]?.id || "morning";
    bucketed[slotId].push({
      title: ev.title || "日程",
      time: `${ev.startHHMM || "09:00"}-${ev.endHHMM || ev.startHHMM || "10:00"}`,
      location: ev.location || ev.calendarTitle || ""
    });
  }
  return { bucketed, allDayEvents };
}

function buildDaySchedule(store, appState, template, dateKey) {
  const slots = template.slots || [
    { id: "morning", label: "上午", startHour: 0, endHour: 12 },
    { id: "lunch", label: "午饭", startHour: 12, endHour: 14 },
    { id: "afternoon", label: "下午", startHour: 14, endHour: 18 },
    { id: "evening", label: "晚上", startHour: 18, endHour: 24 }
  ];
  const { dow } = parseDateKey(dateKey);
  const cal = store.getCalendarEvents(dateKey);
  const source = cal ? "apple_calendar" : "weekly_template";
  const calBucket = cal ? bucketCalendarEvents(slots, cal.events) : null;
  const dayTpl = calBucket ? calBucket.bucketed : (template.weeklyTemplate?.[String(dow)] || {});
  const allDayEvents = calBucket ? calBucket.allDayEvents : [];

  const dayCustom = appState.days?.[dateKey] || {};
  const resultSlots = [];
  const textLines = [];

  if (allDayEvents.length > 0) {
    textLines.push(`- 全天: ${allDayEvents.map((e) => `[全天] ${e.title}${e.location ? `(${e.location})` : ""}`).join("；")}`);
  }

  for (const s of slots) {
    const events = Array.isArray(dayTpl[s.id]) ? dayTpl[s.id] : [];
    const tasks = Array.isArray(dayCustom[s.id]?.items) ? dayCustom[s.id].items : [];
    resultSlots.push({
      slotId: s.id,
      label: s.label,
      events,
      tasks: tasks.map((it) => ({
        id: it.id,
        text: it.text,
        done: Boolean(it.done),
        stat: it.stat || "",
        points: Number(it.points || 0),
        locationId: it.locationId || "",
        locationName: it.locationName || ""
      }))
    });
    const parts = [];
    for (const c of events) {
      parts.push(`[课/日程] ${c.time || ""} ${c.title}${c.location ? `(${c.location})` : ""}`);
    }
    for (const it of tasks) {
      parts.push(`[${it.done ? "已完成" : "待做"}] ${it.text}${it.locationName ? `@${it.locationName}` : ""}`);
    }
    textLines.push(`- ${s.label}(${s.id}): ${parts.length ? parts.join("；") : "空闲"}`);
  }

  return {
    date: dateKey,
    weekday: `周${WEEKDAY_KANJI[dow]}`,
    calendarSource: source,
    allDayEvents,
    slots: resultSlots,
    summaryText: textLines.join("\n")
  };
}

export function getSchedule(store, { date, days = 1 } = {}) {
  const bjNow = getBeijingNow();
  const startDate = date || bjNow.dateKey;
  const count = Math.max(1, Math.min(14, Math.floor(Number(days) || 1)));
  const { state, version } = store.getAppState();
  const template = store.getScheduleTemplate();
  const list = [];
  for (let i = 0; i < count; i++) {
    const dk = i === 0 ? startDate : shiftDateKey(startDate, i);
    list.push(buildDaySchedule(store, state, template, dk));
  }
  return {
    beijingNow: `${bjNow.dateKey} ${bjNow.timeHHMM}`,
    version,
    days: list
  };
}

export function getStatsAndLogs(store, { days = 7 } = {}) {
  const bjNow = getBeijingNow();
  const { state, version } = store.getAppState();
  const lookback = Math.max(1, Math.min(30, Math.floor(Number(days) || 7)));
  const cutoff14 = shiftDateKey(bjNow.dateKey, -14);
  const cutoffLogs = shiftDateKey(bjNow.dateKey, -(lookback - 1));

  const recent14 = {};
  for (const s of STAT_META) recent14[s.id] = 0;
  let hasAnyLog = false;
  for (const l of state.logs || []) {
    if (l.date >= cutoff14 && l.stat && recent14[l.stat] !== undefined) {
      recent14[l.stat] += Number(l.points || 1);
      hasAnyLog = true;
    }
  }
  if (!hasAnyLog) {
    for (const s of STAT_META) recent14[s.id] = Number(state.stats?.[s.id] || 0);
  }

  const stats = STAT_META.map((s) => {
    const totalXp = Number(state.stats?.[s.id] || 0);
    const info = xpToLevelInfo(totalXp);
    return {
      id: s.id,
      label: s.label,
      totalXp,
      level: info.lv,
      levelProgress: `${info.into}/${info.need}`,
      recent14DaysXp: recent14[s.id]
    };
  });

  const logs = (state.logs || []).filter((l) => String(l.date || "") >= cutoffLogs);
  return {
    date: bjNow.dateKey,
    version,
    stats,
    recentLogs: logs
  };
}

export function getContextSnapshot(store) {
  const bjNow = getBeijingNow();
  const { state, version } = store.getAppState();
  const template = store.getScheduleTemplate();
  const slots = template.slots || [];
  const currentIdx = getSlotIndexByHour(slots, bjNow.hour);
  const currentSlot = slots[currentIdx] || { id: "evening", label: "晚上" };
  const remainingSlots = slots.slice(currentIdx).map((s) => ({ id: s.id, label: s.label }));

  const todaySchedule = buildDaySchedule(store, state, template, bjNow.dateKey);

  const palaces = (state.palaces || [])
    .map((p) => ({
      ...p,
      daysRemaining: computeDaysDiff(bjNow.dateKey, p.targetDate)
    }))
    .sort((a, b) => String(a.targetDate).localeCompare(String(b.targetDate)));

  const activeQuests = (state.quests || [])
    .filter((q) => q.status !== "archived")
    .map((q) => ({
      id: q.id,
      kind: q.kind || "course",
      title: q.title,
      subtitle: q.subtitle || "",
      stat: q.stat || "study",
      pct: computeQuestPct(q),
      subtasks: (q.subtasks || []).map((s) => ({
        id: s.id,
        label: s.label,
        current: Number(s.current || 0),
        target: Number(s.target || 1),
        unit: s.unit || ""
      }))
    }));

  const statsAndLogs = getStatsAndLogs(store, { days: 7 });
  const reminders = store.listReminders({ includeCompleted: false });
  const locations = (state.locations || [])
    .filter((l) => l.unlocked !== false)
    .map((l) => ({
      id: l.id,
      name: l.name,
      regionId: l.regionId || "campus",
      activities: (state.locationActivities?.[l.id] || l.activities || []).map((a) => ({
        id: a.id,
        name: a.name,
        stat: a.stat || "",
        points: Number(a.points || 0)
      }))
    }));

  return {
    beijingNow: {
      date: bjNow.dateKey,
      weekday: `周${WEEKDAY_KANJI[parseDateKey(bjNow.dateKey).dow]}`,
      timeHHMM: bjNow.timeHHMM,
      currentSlotId: currentSlot.id,
      currentSlotLabel: currentSlot.label,
      remainingSlots
    },
    version,
    dailyMission: getDailyMission(store),
    todaySchedule,
    courses: activeQuests.filter((q) => q.kind === "course"),
    goals: activeQuests.filter((q) => q.kind !== "course"),
    palaces: {
      active: palaces.filter((p) => p.status !== "cleared"),
      clearedCount: palaces.filter((p) => p.status === "cleared").length
    },
    reminders: {
      todayDue: reminders.filter((r) => r.dueDateKey === bjNow.dateKey),
      upcoming: reminders.filter((r) => r.dueDateKey && r.dueDateKey > bjNow.dateKey).slice(0, 10),
      inbox: reminders.filter((r) => !r.dueDateKey).slice(0, 15)
    },
    stats: statsAndLogs.stats,
    recentLogs: statsAndLogs.recentLogs.slice(0, 14),
    naviMemories: state.naviMemories || [],
    locations
  };
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function addSlotTask(store, { date, slotId, title, stat = "", points, locationId = "", locationName = "" }) {
  if (!VALID_SLOTS.has(slotId)) return { error: "Invalid slotId" };
  const bjNow = getBeijingNow();
  const targetDate = date || bjNow.dateKey;
  const cleanTitle = String(title || "").trim().slice(0, 80);
  if (!cleanTitle) return { error: "Title is required" };
  const cleanStat = VALID_STATS.has(stat) ? stat : "";
  const pts = cleanStat ? Math.max(1, Math.min(5, Math.round(Number(points) || 2))) : 0;

  let createdItem = null;
  const res = store.mutateAppState((s) => {
    if (!s.days[targetDate]) s.days[targetDate] = {};
    if (!s.days[targetDate][slotId]) s.days[targetDate][slotId] = { items: [] };
    if (!Array.isArray(s.days[targetDate][slotId].items)) s.days[targetDate][slotId].items = [];

    let resolvedLocName = String(locationName || "").trim();
    if (locationId && !resolvedLocName) {
      const loc = (s.locations || []).find((l) => l.id === locationId);
      if (loc) resolvedLocName = loc.name;
    }

    createdItem = {
      id: makeId("it"),
      text: cleanTitle,
      locationId: String(locationId || "").trim(),
      locationName: resolvedLocName,
      stat: cleanStat,
      points: pts,
      done: false,
      xpGranted: false
    };
    s.days[targetDate][slotId].items.push(createdItem);
    if (createdItem.locationId) {
      s.visits[createdItem.locationId] = (s.visits[createdItem.locationId] || 0) + 1;
    }
  });

  return { ok: true, date: targetDate, slotId, item: createdItem, version: res.version };
}

export function completeSlotTask(store, { date, slotId, itemId, done = true }) {
  const bjNow = getBeijingNow();
  const targetDate = date || bjNow.dateKey;
  let updatedItem = null;
  let xpAwarded = 0;

  const res = store.mutateAppState((s) => {
    const dayObj = s.days?.[targetDate];
    if (!dayObj) return { abort: true, error: `No tasks found on ${targetDate}` };

    const searchSlots = slotId ? [slotId] : ["morning", "lunch", "afternoon", "evening"];
    let foundSlotId = null;
    for (const sid of searchSlots) {
      const list = dayObj[sid]?.items || [];
      const hit = list.find((it) => it.id === itemId);
      if (hit) {
        updatedItem = hit;
        foundSlotId = sid;
        break;
      }
    }
    if (!updatedItem) return { abort: true, error: `Task ${itemId} not found on ${targetDate}` };

    updatedItem.done = Boolean(done);
    if (updatedItem.done && updatedItem.stat && !updatedItem.xpGranted) {
      updatedItem.xpGranted = true;
      xpAwarded = Number(updatedItem.points || 2);
      s.stats[updatedItem.stat] = (s.stats[updatedItem.stat] || 0) + xpAwarded;
      s.logs.unshift({
        date: bjNow.dateKey,
        slotId: foundSlotId,
        locationName: updatedItem.locationName || foundSlotId,
        activityName: updatedItem.text,
        stat: updatedItem.stat,
        points: xpAwarded
      });
      s.logs = s.logs.slice(0, MAX_LOGS);
    }
  });

  if (res.abort) return { error: res.error };
  return { ok: true, date: targetDate, item: updatedItem, xpAwarded, version: res.version };
}

export function updateSlotTask(store, { date, slotId, itemId, newSlotId, title, stat, points, remove = false }) {
  const bjNow = getBeijingNow();
  const targetDate = date || bjNow.dateKey;
  let resultItem = null;

  const res = store.mutateAppState((s) => {
    const dayObj = s.days?.[targetDate];
    if (!dayObj) return { abort: true, error: `No tasks found on ${targetDate}` };
    const searchSlots = slotId ? [slotId] : ["morning", "lunch", "afternoon", "evening"];
    let foundSlotId = null;
    let foundIdx = -1;
    for (const sid of searchSlots) {
      const list = dayObj[sid]?.items || [];
      const idx = list.findIndex((it) => it.id === itemId);
      if (idx !== -1) {
        foundSlotId = sid;
        foundIdx = idx;
        break;
      }
    }
    if (foundIdx === -1) return { abort: true, error: `Task ${itemId} not found on ${targetDate}` };

    const list = dayObj[foundSlotId].items;
    const item = list[foundIdx];
    if (remove) {
      list.splice(foundIdx, 1);
      resultItem = item;
      return;
    }

    if (typeof title === "string" && title.trim()) item.text = title.trim().slice(0, 80);
    if (typeof stat === "string") {
      item.stat = VALID_STATS.has(stat) ? stat : "";
      item.points = item.stat ? Math.max(1, Math.min(5, Math.round(Number(points ?? item.points) || 2))) : 0;
    } else if (points !== undefined && item.stat) {
      item.points = Math.max(1, Math.min(5, Math.round(Number(points) || 2)));
    }
    if (newSlotId && VALID_SLOTS.has(newSlotId) && newSlotId !== foundSlotId) {
      list.splice(foundIdx, 1);
      if (!dayObj[newSlotId]) dayObj[newSlotId] = { items: [] };
      dayObj[newSlotId].items.push(item);
    }
    resultItem = item;
  });

  if (res.abort) return { error: res.error };
  return { ok: true, date: targetDate, removed: Boolean(remove), item: resultItem, version: res.version };
}

export function listQuests(store, { kind = "all", includeArchived = false } = {}) {
  const { state, version } = store.getAppState();
  let list = (state.quests || []).map((q) => ({
    ...q,
    pct: computeQuestPct(q)
  }));
  if (!includeArchived) list = list.filter((q) => q.status !== "archived");
  if (kind === "course" || kind === "goal") list = list.filter((q) => (q.kind || "course") === kind);
  return { version, quests: list };
}

export function stepQuestSubtask(store, { questId, subtaskId, delta = 1 }) {
  const bjNow = getBeijingNow();
  const step = Math.trunc(Number(delta));
  if (!step || Math.abs(step) > 50) return { error: "delta must be a non-zero integer between -50 and 50" };

  let updatedQuest = null;
  let updatedSub = null;
  let xpAwarded = 0;

  const res = store.mutateAppState((s) => {
    const q = (s.quests || []).find((it) => it.id === questId);
    if (!q) return { abort: true, error: `Quest ${questId} not found` };
    const sub = subtaskId
      ? (q.subtasks || []).find((st) => st.id === subtaskId || st.label === subtaskId)
      : (q.subtasks || [])[0];
    if (!sub) return { abort: true, error: `Subtask ${subtaskId || "(default)"} not found in quest ${questId}` };

    const target = Math.max(1, Number(sub.target) || 1);
    const prev = Math.max(0, Number(sub.current) || 0);
    const next = Math.max(0, Math.min(target, prev + step));
    const appliedDelta = next - prev;
    sub.current = next;
    updatedQuest = q;
    updatedSub = sub;

    if (appliedDelta > 0 && q.stat && VALID_STATS.has(q.stat)) {
      const perStep = Math.max(1, Number(q.pointsPerStep) || 2);
      xpAwarded = perStep * appliedDelta;
      s.stats[q.stat] = (s.stats[q.stat] || 0) + xpAwarded;
      s.logs.unshift({
        date: bjNow.dateKey,
        slotId: "",
        locationName: q.title,
        activityName: `${sub.label} +${appliedDelta}${sub.unit || ""}`,
        stat: q.stat,
        points: xpAwarded
      });
      s.logs = s.logs.slice(0, MAX_LOGS);
    }
  });

  if (res.abort) return { error: res.error };
  return {
    ok: true,
    questId: updatedQuest.id,
    questTitle: updatedQuest.title,
    questPct: computeQuestPct(updatedQuest),
    subtask: updatedSub,
    xpAwarded,
    version: res.version
  };
}

export function addQuestSubtask(store, { questId, label, target = 1, unit = "项", current = 0 }) {
  const cleanLabel = String(label || "").trim().slice(0, 40);
  if (!cleanLabel) return { error: "Subtask label is required" };
  let created = null;

  const res = store.mutateAppState((s) => {
    const q = (s.quests || []).find((it) => it.id === questId);
    if (!q) return { abort: true, error: `Quest ${questId} not found` };
    if (!Array.isArray(q.subtasks)) q.subtasks = [];
    const safeTarget = Math.max(1, Math.round(Number(target) || 1));
    created = {
      id: makeId("sub"),
      label: cleanLabel,
      current: Math.max(0, Math.min(safeTarget, Math.round(Number(current) || 0))),
      target: safeTarget,
      unit: String(unit || "项").trim().slice(0, 6)
    };
    q.subtasks.push(created);
  });

  if (res.abort) return { error: res.error };
  return { ok: true, questId, subtask: created, version: res.version };
}

export function upsertQuest(store, { questId, kind, title, subtitle, stat, pointsPerStep, status, subtasks }) {
  let saved = null;
  const bjNow = getBeijingNow();

  const res = store.mutateAppState((s) => {
    const existing = questId ? (s.quests || []).find((q) => q.id === questId) : null;
    if (existing) {
      if (kind === "course" || kind === "goal") existing.kind = kind;
      if (typeof title === "string" && title.trim()) existing.title = title.trim().slice(0, 48);
      if (typeof subtitle === "string") existing.subtitle = subtitle.trim().slice(0, 60);
      if (stat && VALID_STATS.has(stat)) existing.stat = stat;
      if (pointsPerStep !== undefined) existing.pointsPerStep = Math.max(1, Math.min(5, Math.round(Number(pointsPerStep) || 2)));
      if (status === "active" || status === "archived") {
        existing.status = status;
        existing.archivedAt = status === "archived" ? bjNow.dateKey : null;
      }
      if (Array.isArray(subtasks) && subtasks.length > 0) {
        existing.subtasks = subtasks.map((st, idx) => {
          const t = Math.max(1, Math.round(Number(st.target) || 1));
          return {
            id: st.id || makeId(`sub${idx}`),
            label: String(st.label || "进度").trim().slice(0, 40),
            current: Math.max(0, Math.min(t, Math.round(Number(st.current) || 0))),
            target: t,
            unit: String(st.unit || "项").trim().slice(0, 6)
          };
        });
      }
      saved = existing;
      return;
    }

    const cleanTitle = String(title || "").trim().slice(0, 48);
    if (!cleanTitle) return { abort: true, error: "Title is required when creating a quest" };
    const resolvedKind = kind === "goal" ? "goal" : "course";
    const resolvedStat = VALID_STATS.has(stat) ? stat : (resolvedKind === "course" ? "study" : "life");
    const newQuest = {
      id: makeId("q"),
      kind: resolvedKind,
      title: cleanTitle,
      subtitle: String(subtitle || "").trim().slice(0, 60),
      stat: resolvedStat,
      pointsPerStep: Math.max(1, Math.min(5, Math.round(Number(pointsPerStep) || 2))),
      status: status === "archived" ? "archived" : "active",
      archivedAt: status === "archived" ? bjNow.dateKey : null,
      subtasks: Array.isArray(subtasks) && subtasks.length > 0
        ? subtasks.map((st, idx) => {
            const t = Math.max(1, Math.round(Number(st.target) || 1));
            return {
              id: st.id || makeId(`sub${idx}`),
              label: String(st.label || "进度").trim().slice(0, 40),
              current: Math.max(0, Math.min(t, Math.round(Number(st.current) || 0))),
              target: t,
              unit: String(st.unit || "项").trim().slice(0, 6)
            };
          })
        : [{ id: makeId("sub"), label: "进度", current: 0, target: 10, unit: "次" }]
    };
    s.quests.unshift(newQuest);
    saved = newQuest;
  });

  if (res.abort) return { error: res.error };
  return { ok: true, quest: { ...saved, pct: computeQuestPct(saved) }, version: res.version };
}

export function deleteQuest(store, { questId }) {
  let removed = null;
  const res = store.mutateAppState((s) => {
    const idx = (s.quests || []).findIndex((q) => q.id === questId);
    if (idx === -1) return { abort: true, error: `Quest ${questId} not found` };
    [removed] = s.quests.splice(idx, 1);
  });
  if (res.abort) return { error: res.error };
  return { ok: true, deleted: { id: removed.id, title: removed.title }, version: res.version };
}

export function listPalaces(store, { includeCleared = true } = {}) {
  const bjNow = getBeijingNow();
  const { state, version } = store.getAppState();
  let list = (state.palaces || []).map((p) => ({
    ...p,
    daysRemaining: computeDaysDiff(bjNow.dateKey, p.targetDate)
  }));
  if (!includeCleared) list = list.filter((p) => p.status !== "cleared");
  list.sort((a, b) => String(a.targetDate).localeCompare(String(b.targetDate)));
  return { date: bjNow.dateKey, version, palaces: list };
}

export function upsertPalace(store, { id, title, targetDate, subtitle }) {
  const bjNow = getBeijingNow();
  let saved = null;

  const res = store.mutateAppState((s) => {
    if (!Array.isArray(s.palaces)) s.palaces = [];
    const existing = id ? s.palaces.find((p) => p.id === id) : null;
    if (existing) {
      if (typeof title === "string" && title.trim()) existing.title = title.trim().slice(0, 48);
      if (typeof targetDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) existing.targetDate = targetDate;
      if (typeof subtitle === "string") existing.subtitle = subtitle.trim().slice(0, 48);
      saved = existing;
      return;
    }

    const cleanTitle = String(title || "").trim().slice(0, 48);
    if (!cleanTitle) return { abort: true, error: "Title is required when creating a palace/DDL" };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(targetDate || ""))) {
      return { abort: true, error: "targetDate must be YYYY-MM-DD" };
    }
    const created = {
      id: makeId("pal"),
      title: cleanTitle,
      targetDate,
      ...(subtitle ? { subtitle: String(subtitle).trim().slice(0, 48) } : {}),
      status: "active",
      clearedAt: null
    };
    s.palaces.push(created);
    saved = created;
  });

  if (res.abort) return { error: res.error };
  return {
    ok: true,
    palace: { ...saved, daysRemaining: computeDaysDiff(bjNow.dateKey, saved.targetDate) },
    version: res.version
  };
}

export function clearPalace(store, { id, cleared = true, remove = false }) {
  const bjNow = getBeijingNow();
  let affected = null;

  const res = store.mutateAppState((s) => {
    const idx = (s.palaces || []).findIndex((p) => p.id === id);
    if (idx === -1) return { abort: true, error: `Palace ${id} not found` };
    if (remove) {
      [affected] = s.palaces.splice(idx, 1);
      return;
    }
    const p = s.palaces[idx];
    p.status = cleared ? "cleared" : "active";
    p.clearedAt = cleared ? bjNow.dateKey : null;
    affected = p;
  });

  if (res.abort) return { error: res.error };
  return { ok: true, removed: Boolean(remove), palace: affected, version: res.version };
}

export function manageMemory(store, { op = "list", id = "", text = "" }) {
  const bjNow = getBeijingNow();
  if (op === "list") {
    const { state, version } = store.getAppState();
    return { version, memories: state.naviMemories || [] };
  }

  let affected = null;
  const res = store.mutateAppState((s) => {
    if (!Array.isArray(s.naviMemories)) s.naviMemories = [];
    const cleanText = String(text || "").replace(/\s+/g, " ").trim().slice(0, 120);

    if (op === "remove") {
      const idx = s.naviMemories.findIndex((m) => (id && m.id === id) || (cleanText && m.text === cleanText));
      if (idx === -1) return { abort: true, error: "Memory not found" };
      [affected] = s.naviMemories.splice(idx, 1);
      return;
    }

    if (!cleanText) return { abort: true, error: "Memory text is required" };

    if (op === "update") {
      const target = s.naviMemories.find((m) => m.id === id);
      if (!target) return { abort: true, error: `Memory ${id} not found` };
      target.text = cleanText;
      target.updatedAt = bjNow.dateKey;
      affected = target;
      return;
    }

    // add (deduplicated)
    const dup = s.naviMemories.find((m) => m.text.toLowerCase() === cleanText.toLowerCase());
    if (dup) {
      dup.updatedAt = bjNow.dateKey;
      affected = dup;
      return;
    }
    const created = { id: makeId("m"), text: cleanText, updatedAt: bjNow.dateKey };
    s.naviMemories.unshift(created);
    s.naviMemories = s.naviMemories.slice(0, MAX_MEMORIES);
    affected = created;
  });

  if (res.abort) return { error: res.error };
  return { ok: true, op, memory: affected, version: res.version };
}

export function listLocations(store) {
  const { state, version } = store.getAppState();
  return {
    version,
    locations: (state.locations || []).map((l) => ({
      id: l.id,
      name: l.name,
      regionId: l.regionId || "campus",
      unlocked: l.unlocked !== false,
      visits: Number(state.visits?.[l.id] || 0),
      activities: state.locationActivities?.[l.id] || l.activities || []
    }))
  };
}

export function addLocationActivity(store, { locationId, name, stat = "", points = 0 }) {
  const cleanName = String(name || "").trim().slice(0, 40);
  if (!cleanName) return { error: "Activity name is required" };
  let created = null;

  const res = store.mutateAppState((s) => {
    const loc = (s.locations || []).find((l) => l.id === locationId);
    if (!loc) return { abort: true, error: `Location ${locationId} not found` };
    if (!s.locationActivities) s.locationActivities = {};
    if (!Array.isArray(s.locationActivities[locationId])) {
      s.locationActivities[locationId] = structuredClone(loc.activities || []);
    }
    const cleanStat = VALID_STATS.has(stat) ? stat : "";
    created = {
      id: makeId("act"),
      name: cleanName,
      stat: cleanStat,
      points: cleanStat ? Math.max(1, Math.min(5, Math.round(Number(points) || 2))) : 0
    };
    s.locationActivities[locationId].push(created);
  });

  if (res.abort) return { error: res.error };
  return { ok: true, locationId, activity: created, version: res.version };
}

export function getDailyMission(store, now = new Date()) {
  const bjNow = getBeijingNow(now);
  const raw = store.getDailyMission();
  let subActive = false;
  let subExpired = false;

  if (raw.sub) {
    if (raw.pin) {
      subActive = true;
    } else if (raw.dateKey) {
      if (raw.dateKey === bjNow.dateKey) {
        subActive = true;
      } else if (raw.dateKey < bjNow.dateKey) {
        subExpired = true;
      }
    } else if (raw.subUpdatedAt > 0) {
      const ttlMs = (raw.ttlHours || 48) * 3600000;
      if (now.getTime() - raw.subUpdatedAt <= ttlMs) {
        subActive = true;
      } else {
        subExpired = true;
      }
    } else {
      subActive = true;
    }
  }

  return {
    date: bjNow.dateKey,
    main: raw.main || "",
    sub: subActive ? raw.sub : "",
    rawSub: raw.sub || "",
    subExpired,
    dateKey: raw.dateKey || "",
    pin: Boolean(raw.pin),
    ttlHours: raw.ttlHours || 48,
    source: raw.source || "",
    updatedAt: raw.updatedAt || 0,
    subUpdatedAt: raw.subUpdatedAt || 0,
    version: raw.version || 0
  };
}

export function setDailyMission(store, args = {}) {
  const bjNow = getBeijingNow();
  const patch = { ...args };
  if (typeof patch.sub === "string" && patch.sub.trim() && patch.dateKey === undefined && !patch.pin) {
    patch.dateKey = bjNow.dateKey;
  }
  const saved = store.setDailyMission(patch);
  return {
    ok: true,
    mission: getDailyMission(store),
    raw: saved
  };
}
