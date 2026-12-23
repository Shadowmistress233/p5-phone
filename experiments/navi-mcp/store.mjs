import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const STAT_IDS = ["study", "engineering", "fitness", "explore", "life"];
const SLOT_IDS = ["morning", "lunch", "afternoon", "evening"];

function loadJsonFile(filePath, fallback) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function createDefaultState(rootDir) {
  const questsJson = loadJsonFile(path.join(rootDir, "data/quests.json"), { quests: [] });
  const locationsJson = loadJsonFile(path.join(rootDir, "data/locations.json"), { locations: [] });
  const scheduleJson = loadJsonFile(path.join(rootDir, "data/schedule.json"), {});

  const locationActivities = {};
  for (const loc of locationsJson.locations || []) {
    locationActivities[loc.id] = structuredClone(loc.activities || []);
  }

  const seed = scheduleJson.countdown;
  const palaces = seed
    ? [{
        id: seed.id || "palace-seed",
        title: seed.title || "目标日",
        targetDate: seed.targetDate || "2027-01-15",
        status: "active",
        clearedAt: null
      }]
    : [];

  return {
    schemaVersion: 4,
    stats: { study: 6, engineering: 8, fitness: 2, explore: 4, life: 4 },
    visits: { dorm: 1, "academic-ab": 1 },
    locations: structuredClone(locationsJson.locations || []),
    locationActivities,
    quests: structuredClone(questsJson.quests || []).map((q) => ({
      ...q,
      kind: q.kind || ((q.id === "campus-run" || q.stat === "fitness" || q.stat === "life") ? "goal" : "course"),
      subtitle: typeof q.subtitle === "string" ? q.subtitle : ""
    })),
    palaces,
    naviMemories: [],
    days: {},
    logs: []
  };
}

export function normalizeAppState(raw, fallback) {
  const base = structuredClone(fallback);
  if (!raw || typeof raw !== "object") return base;
  const out = {
    schemaVersion: 4,
    stats: { ...base.stats },
    visits: { ...base.visits },
    locations: Array.isArray(raw.locations) ? structuredClone(raw.locations) : base.locations,
    locationActivities: raw.locationActivities && typeof raw.locationActivities === "object"
      ? structuredClone(raw.locationActivities)
      : base.locationActivities,
    quests: Array.isArray(raw.quests) ? structuredClone(raw.quests) : base.quests,
    palaces: Array.isArray(raw.palaces) ? structuredClone(raw.palaces) : base.palaces,
    naviMemories: Array.isArray(raw.naviMemories) ? structuredClone(raw.naviMemories).slice(0, 30) : [],
    days: raw.days && typeof raw.days === "object" ? structuredClone(raw.days) : {},
    logs: Array.isArray(raw.logs) ? structuredClone(raw.logs).slice(0, 40) : []
  };
  if (raw.stats && typeof raw.stats === "object") {
    for (const id of STAT_IDS) {
      if (Number.isFinite(Number(raw.stats[id]))) out.stats[id] = Math.max(0, Number(raw.stats[id]));
    }
  }
  if (raw.visits && typeof raw.visits === "object") {
    for (const [k, v] of Object.entries(raw.visits)) {
      if (Number.isFinite(Number(v))) out.visits[k] = Math.max(0, Number(v));
    }
  }
  for (const q of out.quests) {
    if (!q.kind) {
      q.kind = (q.id === "campus-run" || q.stat === "fitness" || q.stat === "life") ? "goal" : "course";
    }
    if (typeof q.subtitle !== "string") q.subtitle = "";
    if (!Array.isArray(q.subtasks)) q.subtasks = [];
  }
  return out;
}

/**
 * Conflict-safe merge when both server (Dots/MCP) and client (iOS/Web) edited while out of sync.
 * Preserves server-side writes while folding in client-side additions & completion ticks.
 */
export function mergeStates(serverState, clientState) {
  const merged = structuredClone(serverState);

  // Stats & visits: monotonic max so XP/visits never silently drop on concurrent offline edits
  for (const id of STAT_IDS) {
    merged.stats[id] = Math.max(Number(merged.stats?.[id] || 0), Number(clientState.stats?.[id] || 0));
  }
  for (const [locId, cnt] of Object.entries(clientState.visits || {})) {
    merged.visits[locId] = Math.max(Number(merged.visits?.[locId] || 0), Number(cnt || 0));
  }

  // Days & slot items: union by item.id across ALL slots of the day so moved tasks never duplicate
  merged.days = merged.days || {};
  for (const [dateKey, dayObj] of Object.entries(clientState.days || {})) {
    if (!dayObj || typeof dayObj !== "object") continue;
    if (!merged.days[dateKey]) merged.days[dateKey] = {};
    const dayById = new Map();
    for (const sid of SLOT_IDS) {
      if (!merged.days[dateKey][sid]) merged.days[dateKey][sid] = { items: [] };
      for (const sItem of merged.days[dateKey][sid].items) {
        if (sItem?.id) dayById.set(sItem.id, sItem);
      }
    }
    for (const slotId of SLOT_IDS) {
      const cItems = Array.isArray(dayObj[slotId]?.items) ? dayObj[slotId].items : [];
      const sItems = merged.days[dateKey][slotId].items;
      for (const it of cItems) {
        if (!it?.id) continue;
        const existing = dayById.get(it.id);
        if (!existing) {
          const cloned = structuredClone(it);
          sItems.push(cloned);
          dayById.set(cloned.id, cloned);
        } else {
          if (it.done) existing.done = true;
          if (it.xpGranted) existing.xpGranted = true;
        }
      }
    }
  }

  // Quests: union by id; for shared quests merge subtasks by id taking max progress
  const questById = new Map((merged.quests || []).map((q) => [q.id, q]));
  for (const cq of clientState.quests || []) {
    if (!cq?.id) continue;
    const sq = questById.get(cq.id);
    if (!sq) {
      merged.quests.push(structuredClone(cq));
      questById.set(cq.id, merged.quests[merged.quests.length - 1]);
    } else {
      const subById = new Map((sq.subtasks || []).map((s) => [s.id, s]));
      for (const cs of cq.subtasks || []) {
        if (!cs?.id) continue;
        const ss = subById.get(cs.id);
        if (!ss) {
          sq.subtasks.push(structuredClone(cs));
        } else {
          ss.current = Math.max(Number(ss.current || 0), Number(cs.current || 0));
          ss.target = Math.max(1, Number(ss.target || cs.target || 1));
        }
      }
    }
  }

  // Palaces: union by id (server fields win on conflict)
  const palaceById = new Map((merged.palaces || []).map((p) => [p.id, p]));
  for (const cp of clientState.palaces || []) {
    if (!cp?.id) continue;
    if (!palaceById.has(cp.id)) {
      merged.palaces.push(structuredClone(cp));
      palaceById.set(cp.id, merged.palaces[merged.palaces.length - 1]);
    }
  }

  // Navi memories: union by id/text (cap 30)
  const memById = new Set((merged.naviMemories || []).map((m) => m.id));
  const memByText = new Set((merged.naviMemories || []).map((m) => String(m.text || "").toLowerCase()));
  for (const cm of clientState.naviMemories || []) {
    if (!cm?.text) continue;
    const lower = String(cm.text).toLowerCase();
    if (!memById.has(cm.id) && !memByText.has(lower)) {
      merged.naviMemories.push(structuredClone(cm));
      memById.add(cm.id);
      memByText.add(lower);
    }
  }
  merged.naviMemories = merged.naviMemories.slice(0, 30);

  // Locations & locationActivities: union by id
  const locById = new Map((merged.locations || []).map((l) => [l.id, l]));
  for (const cl of clientState.locations || []) {
    if (cl?.id && !locById.has(cl.id)) {
      merged.locations.push(structuredClone(cl));
      locById.set(cl.id, merged.locations[merged.locations.length - 1]);
    }
  }
  merged.locationActivities = merged.locationActivities || {};
  for (const [locId, list] of Object.entries(clientState.locationActivities || {})) {
    if (!Array.isArray(list)) continue;
    if (!Array.isArray(merged.locationActivities[locId])) merged.locationActivities[locId] = [];
    const actIds = new Set(merged.locationActivities[locId].map((a) => a.id));
    for (const act of list) {
      if (act?.id && !actIds.has(act.id)) {
        merged.locationActivities[locId].push(structuredClone(act));
        actIds.add(act.id);
      }
    }
  }

  // Logs: deduplicate & keep newest 40
  const logKey = (l) => `${l.date}|${l.slotId || ""}|${l.activityName}|${l.stat || ""}|${l.points || 0}`;
  const seenLogs = new Set((merged.logs || []).map(logKey));
  for (const cl of clientState.logs || []) {
    const k = logKey(cl);
    if (!seenLogs.has(k)) {
      merged.logs.push(structuredClone(cl));
      seenLogs.add(k);
    }
  }
  merged.logs.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  merged.logs = merged.logs.slice(0, 40);

  return merged;
}

export function createStore({ dbPath = ":memory:", rootDir, legacyQueueFile } = {}) {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    try { chmodSync(dbPath, 0o600); } catch {}
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA busy_timeout = 5000;");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS kv_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS calendar_days (
      date_key TEXT PRIMARY KEY,
      events_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminders_cache (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      list_title TEXT NOT NULL DEFAULT '',
      priority INTEGER NOT NULL DEFAULT 0,
      due_date_key TEXT NOT NULL DEFAULT '',
      due_hhmm TEXT NOT NULL DEFAULT '',
      is_completed INTEGER NOT NULL DEFAULT 0,
      pending_op TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminder_commands (
      id TEXT PRIMARY KEY,
      op TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inbox_messages (
      id TEXT PRIMARY KEY,
      message TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      slot_id TEXT NOT NULL DEFAULT '',
      date_key TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
  `);

  const defaultState = createDefaultState(rootDir);
  const publicSchedule = loadJsonFile(path.join(rootDir, "data/schedule.json"), { slots: [], weeklyTemplate: {} });

  // Migrate legacy queue.json once if present and inbox is empty
  if (legacyQueueFile && existsSync(legacyQueueFile)) {
    const countRow = db.prepare("SELECT COUNT(*) AS c FROM inbox_messages").get();
    if (Number(countRow?.c || 0) === 0) {
      try {
        const legacy = JSON.parse(readFileSync(legacyQueueFile, "utf8"));
        if (Array.isArray(legacy)) {
          const ins = db.prepare(
            "INSERT OR IGNORE INTO inbox_messages (id, message, title, slot_id, date_key, created_at) VALUES (?, ?, ?, ?, ?, ?)"
          );
          for (const item of legacy) {
            if (item?.id && item?.message) {
              ins.run(String(item.id), String(item.message), String(item.title || ""), String(item.slotId || ""), String(item.date || ""), Date.now());
            }
          }
        }
      } catch {}
    }
  }

  const getKvStmt = db.prepare("SELECT value, version, updated_at FROM kv_state WHERE key = ?");
  const setKvStmt = db.prepare(`
    INSERT INTO kv_state (key, value, version, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      version = excluded.version,
      updated_at = excluded.updated_at
  `);

  function getKv(key) {
    const row = getKvStmt.get(key);
    if (!row) return null;
    try {
      return { value: JSON.parse(row.value), version: Number(row.version), updatedAt: Number(row.updated_at) };
    } catch {
      return null;
    }
  }

  function setKv(key, value, version = 1) {
    setKvStmt.run(key, JSON.stringify(value), version, Date.now());
  }

  function ensureAppStateRow() {
    const existing = getKv("app_state");
    if (existing) {
      return {
        state: normalizeAppState(existing.value, defaultState),
        version: existing.version,
        updatedAt: existing.updatedAt
      };
    }
    // Version 0 means seeded from defaults only (never synced from phone yet)
    setKv("app_state", defaultState, 0);
    return { state: structuredClone(defaultState), version: 0, updatedAt: Date.now() };
  }

  function withTransaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const res = fn();
      db.exec("COMMIT");
      return res;
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  }

  return {
    close() {
      db.close();
    },

    getKv,
    setKv,

    getDailyMission() {
      const row = getKv("daily_mission");
      const val = row?.value && typeof row.value === "object" ? row.value : {};
      return {
        main: typeof val.main === "string" ? val.main : "",
        sub: typeof val.sub === "string" ? val.sub : "",
        dateKey: typeof val.dateKey === "string" ? val.dateKey : "",
        pin: Boolean(val.pin),
        ttlHours: Math.max(1, Math.min(168, Math.round(Number(val.ttlHours) || 48))),
        source: typeof val.source === "string" ? val.source : "",
        updatedAt: Number(val.updatedAt || row?.updatedAt || 0),
        subUpdatedAt: Number(val.subUpdatedAt || 0),
        version: Number(row?.version || 0)
      };
    },

    setDailyMission(patch = {}) {
      return withTransaction(() => {
        const cur = this.getDailyMission();
        const now = Date.now();
        const nextVersion = cur.version + 1;

        if (patch.clear) {
          const cleared = {
            main: "",
            sub: "",
            dateKey: "",
            pin: false,
            ttlHours: 48,
            source: typeof patch.source === "string" ? patch.source.trim().slice(0, 40) : (cur.source || "mcp"),
            updatedAt: now,
            subUpdatedAt: 0
          };
          setKv("daily_mission", cleared, nextVersion);
          return { ...cleared, version: nextVersion };
        }

        const next = {
          main: cur.main,
          sub: cur.sub,
          dateKey: cur.dateKey,
          pin: cur.pin,
          ttlHours: cur.ttlHours,
          source: typeof patch.source === "string" && patch.source.trim()
            ? patch.source.trim().slice(0, 40)
            : (cur.source || "mcp"),
          updatedAt: now,
          subUpdatedAt: cur.subUpdatedAt
        };

        if (patch.clearMain) {
          next.main = "";
        } else if (typeof patch.main === "string") {
          next.main = patch.main.trim().slice(0, 40);
        }

        if (patch.ttlHours !== undefined && patch.ttlHours !== null) {
          next.ttlHours = Math.max(1, Math.min(168, Math.round(Number(patch.ttlHours) || 48)));
        }

        if (patch.clearSub) {
          next.sub = "";
          next.dateKey = "";
          next.pin = false;
          next.subUpdatedAt = 0;
        } else if (typeof patch.sub === "string") {
          const cleanSub = patch.sub.trim().slice(0, 60);
          next.sub = cleanSub;
          if (cleanSub) {
            next.subUpdatedAt = now;
            if (typeof patch.dateKey === "string") {
              next.dateKey = patch.dateKey.trim();
            } else if (patch.dateKey === null) {
              next.dateKey = "";
            }
            next.pin = patch.pin !== undefined ? Boolean(patch.pin) : false;
          } else {
            next.dateKey = "";
            next.pin = false;
            next.subUpdatedAt = 0;
          }
        } else {
          if (typeof patch.dateKey === "string") next.dateKey = patch.dateKey.trim();
          if (patch.pin !== undefined) next.pin = Boolean(patch.pin);
        }

        setKv("daily_mission", next, nextVersion);
        return { ...next, version: nextVersion };
      });
    },

    getAppState() {
      return ensureAppStateRow();
    },

    /**
     * Atomically read -> mutate -> increment version -> persist.
     */
    mutateAppState(mutator) {
      return withTransaction(() => {
        const current = ensureAppStateRow();
        const nextState = structuredClone(current.state);
        const outcome = mutator(nextState);
        if (outcome && outcome.abort) {
          return { ...outcome, version: current.version, state: current.state };
        }
        const nextVersion = current.version + 1;
        const normalized = normalizeAppState(nextState, defaultState);
        setKv("app_state", normalized, nextVersion);
        return { ...(outcome || {}), version: nextVersion, state: normalized };
      });
    },

    getScheduleTemplate() {
      const stored = getKv("schedule_template");
      if (stored?.value && Array.isArray(stored.value.slots) && stored.value.weeklyTemplate) {
        return stored.value;
      }
      return structuredClone(publicSchedule);
    },

    saveScheduleTemplate(tpl) {
      if (!tpl || typeof tpl !== "object" || !Array.isArray(tpl.slots) || !tpl.weeklyTemplate) return;
      const prev = getKv("schedule_template");
      // Never allow a public/sample fallback template to overwrite an already-saved private timetable
      if (prev?.value?.isPrivate && !tpl.isPrivate) return;
      setKv("schedule_template", {
        schemaVersion: Number(tpl.schemaVersion || 2),
        timezone: String(tpl.timezone || "Asia/Shanghai"),
        isPrivate: Boolean(tpl.isPrivate),
        slots: tpl.slots,
        weeklyTemplate: tpl.weeklyTemplate
      }, (prev?.version || 0) + 1);
    },

    upsertCalendarDays(calendarDays) {
      if (!calendarDays || typeof calendarDays !== "object") return;
      const now = Date.now();
      const stmt = db.prepare(`
        INSERT INTO calendar_days (date_key, events_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(date_key) DO UPDATE SET
          events_json = excluded.events_json,
          updated_at = excluded.updated_at
      `);
      withTransaction(() => {
        for (const [dateKey, events] of Object.entries(calendarDays)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(events)) continue;
          stmt.run(dateKey, JSON.stringify(events.slice(0, 60)), now);
        }
        // Prune calendar cache older than 30 days
        const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
        db.prepare("DELETE FROM calendar_days WHERE date_key < ?").run(cutoff);
      });
    },

    getCalendarEvents(dateKey) {
      const row = db.prepare("SELECT events_json, updated_at FROM calendar_days WHERE date_key = ?").get(dateKey);
      if (!row) return null;
      try {
        return { events: JSON.parse(row.events_json), updatedAt: Number(row.updated_at) };
      } catch {
        return null;
      }
    },

    replaceRemindersMirror(items) {
      if (!Array.isArray(items)) return;
      const now = Date.now();
      withTransaction(() => {
        // Keep optimistic locally-queued creates that are still pending on the server
        const pendingCreates = db.prepare(
          "SELECT id, payload_json FROM reminder_commands WHERE status = 'pending' AND op = 'create'"
        ).all();
        const pendingCompletes = new Map();
        for (const row of db.prepare(
          "SELECT payload_json FROM reminder_commands WHERE status = 'pending' AND op = 'complete'"
        ).all()) {
          try {
            const p = JSON.parse(row.payload_json);
            if (p?.id) pendingCompletes.set(String(p.id), Boolean(p.completed));
          } catch {}
        }

        db.prepare("DELETE FROM reminders_cache").run();
        const ins = db.prepare(`
          INSERT OR REPLACE INTO reminders_cache
          (id, title, notes, list_title, priority, due_date_key, due_hhmm, is_completed, pending_op, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of items.slice(0, 300)) {
          if (!r?.id || !r?.title) continue;
          const id = String(r.id);
          const overridden = pendingCompletes.has(id);
          const isCompleted = overridden ? pendingCompletes.get(id) : Boolean(r.isCompleted);
          ins.run(
            id,
            String(r.title).slice(0, 200),
            String(r.notes || "").slice(0, 1000),
            String(r.listTitle || "").slice(0, 80),
            Number(r.priority || 0),
            String(r.dueDateKey || ""),
            String(r.dueHHMM || ""),
            isCompleted ? 1 : 0,
            overridden ? "complete" : "",
            now
          );
        }
        for (const row of pendingCreates) {
          try {
            const p = JSON.parse(row.payload_json);
            ins.run(
              `pending-${row.id}`,
              String(p.title || "").slice(0, 200),
              String(p.notes || "").slice(0, 1000),
              "待同步至 iPhone",
              0,
              String(p.dateKey || ""),
              "",
              0,
              "create",
              now
            );
          } catch {}
        }
      });
    },

    listReminders({ includeCompleted = false } = {}) {
      const sql = includeCompleted
        ? "SELECT * FROM reminders_cache ORDER BY is_completed ASC, CASE WHEN due_date_key = '' THEN 1 ELSE 0 END ASC, due_date_key ASC, due_hhmm ASC"
        : "SELECT * FROM reminders_cache WHERE is_completed = 0 ORDER BY CASE WHEN due_date_key = '' THEN 1 ELSE 0 END ASC, due_date_key ASC, due_hhmm ASC";
      return db.prepare(sql).all().map((r) => ({
        id: r.id,
        title: r.title,
        notes: r.notes,
        listTitle: r.list_title,
        priority: Number(r.priority),
        dueDateKey: r.due_date_key,
        dueHHMM: r.due_hhmm,
        isCompleted: Boolean(r.is_completed),
        pendingSync: Boolean(r.pending_op)
      }));
    },

    enqueueReminderCommand(op, payload) {
      const id = randomUUID();
      const now = Date.now();
      return withTransaction(() => {
        const count = Number(db.prepare("SELECT COUNT(*) AS c FROM reminder_commands WHERE status = 'pending'").get()?.c || 0);
        if (count >= 40) throw new Error("Pending reminder command queue is full");
        db.prepare(
          "INSERT INTO reminder_commands (id, op, payload_json, status, error, created_at, updated_at) VALUES (?, ?, ?, 'pending', '', ?, ?)"
        ).run(id, op, JSON.stringify(payload), now, now);

        if (op === "create") {
          db.prepare(`
            INSERT OR REPLACE INTO reminders_cache
            (id, title, notes, list_title, priority, due_date_key, due_hhmm, is_completed, pending_op, updated_at)
            VALUES (?, ?, ?, '待同步至 iPhone', 0, ?, '', 0, 'create', ?)
          `).run(`pending-${id}`, String(payload.title || ""), String(payload.notes || ""), String(payload.dateKey || ""), now);
        } else if (op === "complete" && payload?.id) {
          db.prepare(
            "UPDATE reminders_cache SET is_completed = ?, pending_op = 'complete', updated_at = ? WHERE id = ?"
          ).run(payload.completed ? 1 : 0, now, String(payload.id));
        }
        return { id, op, status: "pending" };
      });
    },

    getPendingReminderCommands() {
      return db.prepare(
        "SELECT id, op, payload_json, created_at FROM reminder_commands WHERE status = 'pending' ORDER BY created_at ASC LIMIT 20"
      ).all().map((row) => ({
        id: row.id,
        op: row.op,
        payload: JSON.parse(row.payload_json),
        createdAt: Number(row.created_at)
      }));
    },

    ackReminderCommands(results) {
      if (!Array.isArray(results) || results.length === 0) return;
      const now = Date.now();
      const stmt = db.prepare("UPDATE reminder_commands SET status = ?, error = ?, updated_at = ? WHERE id = ?");
      withTransaction(() => {
        for (const r of results) {
          if (!r?.id) continue;
          const status = r.ok ? "done" : "failed";
          stmt.run(status, String(r.error || "").slice(0, 300), now, String(r.id));
        }
        // Prune old completed commands
        db.prepare("DELETE FROM reminder_commands WHERE status != 'pending' AND updated_at < ?").run(now - 7 * 86400000);
      });
    },

    enqueueInboxMessage({ message, title = "", slotId = "", date = "" }) {
      const count = Number(db.prepare("SELECT COUNT(*) AS c FROM inbox_messages").get()?.c || 0);
      if (count >= 30) throw new Error("Inbox full");
      const id = randomUUID();
      db.prepare(
        "INSERT INTO inbox_messages (id, message, title, slot_id, date_key, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      ).run(id, String(message), String(title || ""), String(slotId || ""), String(date || ""), Date.now());
      return { id, status: "queued" };
    },

    listInboxMessages(limit = 20) {
      return db.prepare(
        "SELECT id, message, title, slot_id, date_key, created_at FROM inbox_messages ORDER BY created_at ASC LIMIT ?"
      ).all(limit).map((r) => ({
        id: r.id,
        message: r.message,
        ...(r.title ? { title: r.title } : {}),
        ...(r.slot_id ? { slotId: r.slot_id } : {}),
        ...(r.date_key ? { date: r.date_key } : {}),
        createdAt: Number(r.created_at)
      }));
    },

    ackInboxMessages(ids) {
      if (!Array.isArray(ids) || ids.length === 0) return;
      const stmt = db.prepare("DELETE FROM inbox_messages WHERE id = ?");
      withTransaction(() => {
        for (const id of ids) {
          if (typeof id === "string" && id) stmt.run(id);
        }
      });
    },

    /**
     * Full bidirectional sync transaction for iOS native shell & Web clients.
     */
    syncFromClient({
      clientVersion = 0,
      dirty = false,
      state = null,
      scheduleTemplate = null,
      calendarDays = null,
      reminders = null,
      ackInboxIds = [],
      reminderCommandResults = []
    }) {
      if (ackInboxIds?.length) this.ackInboxMessages(ackInboxIds);
      if (reminderCommandResults?.length) this.ackReminderCommands(reminderCommandResults);
      if (scheduleTemplate) this.saveScheduleTemplate(scheduleTemplate);
      if (calendarDays) this.upsertCalendarDays(calendarDays);
      if (Array.isArray(reminders)) this.replaceRemindersMirror(reminders);

      const stateResult = withTransaction(() => {
        const current = ensureAppStateRow();
        const cVer = Math.max(0, Math.floor(Number(clientVersion) || 0));

        // First-ever phone sync bootstraps uninitialized server state (version 0)
        if (current.version === 0 && state && typeof state === "object") {
          const normalized = normalizeAppState(state, defaultState);
          setKv("app_state", normalized, 1);
          return { state: normalized, version: 1, mode: "bootstrapped" };
        }

        if (dirty && state && typeof state === "object") {
          const normalizedClient = normalizeAppState(state, defaultState);
          if (cVer === current.version) {
            const nextVersion = current.version + 1;
            setKv("app_state", normalizedClient, nextVersion);
            return { state: normalizedClient, version: nextVersion, mode: "pushed" };
          }
          // Client was behind (or from a mismatched version) AND dirty: merge cleanly so neither side loses writes
          const merged = mergeStates(current.state, normalizedClient);
          const nextVersion = current.version + 1;
          setKv("app_state", merged, nextVersion);
          return { state: merged, version: nextVersion, mode: "merged" };
        }

        return { state: current.state, version: current.version, mode: "pulled" };
      });

      return {
        ok: true,
        ...stateResult,
        dailyMission: this.getDailyMission(),
        inbox: this.listInboxMessages(20),
        reminderCommands: this.getPendingReminderCommands()
      };
    }
  };
}
