import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { start } from "./server.mjs";

function findBrowser() {
  const candidates = [
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome"
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

test("SQLite MCP full toolset, direct writes, calendar/reminders sync, merge, and web E2E", { timeout: 30000 }, async (t) => {
  const token = randomBytes(32).toString("hex");
  const http = start(token, 0);
  t.after(() => http.close());
  await once(http, "listening");

  const base = "http://127.0.0.1:" + http.address().port;
  const mcpUrl = new URL("/mcp", base);

  assert.equal((await fetch(mcpUrl, { method: "POST" })).status, 401);
  assert.equal((await fetch(base + "/api/sync", { method: "POST" })).status, 401);
  assert.equal((await fetch(base + "/data/schedule.local.json")).status, 404);

  const client = new Client({ name: "smoke", version: "2.0.0" });
  await client.connect(new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: "Bearer " + token } }
  }));
  t.after(() => client.close());

  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    return { isError: Boolean(res.isError), data: JSON.parse(res.content[0].text) };
  };

  const toolNames = (await client.listTools()).tools.map((x) => x.name).sort();
  assert.ok(toolNames.includes("get_navi_context"));
  assert.ok(toolNames.includes("get_daily_mission"));
  assert.ok(toolNames.includes("set_daily_mission"));
  assert.ok(toolNames.includes("upsert_palace"));
  assert.ok(toolNames.includes("create_reminder"));
  assert.ok(toolNames.includes("step_quest_subtask"));
  assert.ok(toolNames.length >= 20);

  // 1. Always readable even with zero browser tabs open (no 15s timeout!)
  const ctx0 = await call("get_navi_context");
  assert.equal(ctx0.isError, false);
  const todayKey = ctx0.data.beijingNow.date;
  assert.match(todayKey, /^\d{4}-\d{2}-\d{2}$/);

  // 2. Direct slot task write + complete (awards XP & logs)
  const added = await call("add_slot_task", {
    slotId: "afternoon",
    title: "完成 Cache 实验",
    stat: "engineering",
    points: 3,
    locationId: "academic-ab"
  });
  assert.equal(added.isError, false);
  assert.equal(added.data.ok, true);
  const itemId = added.data.item.id;

  const doneRes = await call("complete_slot_task", { itemId, slotId: "afternoon" });
  assert.equal(doneRes.isError, false);
  assert.equal(doneRes.data.xpAwarded, 3);

  const renamed = await call("update_slot_task", { itemId, title: "Cache 实验已验收", newSlotId: "evening" });
  assert.equal(renamed.isError, false);
  assert.equal(renamed.data.item.text, "Cache 实验已验收");

  // 3. Direct DDL / Palace write & clear
  const pal = await call("upsert_palace", { title: "计网期末考", targetDate: "2027-01-20" });
  assert.equal(pal.isError, false);
  const palId = pal.data.palace.id;
  const palList = await call("list_palaces");
  assert.ok(palList.data.palaces.some((p) => p.id === palId && p.title === "计网期末考"));
  const cleared = await call("clear_palace", { id: palId, cleared: true });
  assert.equal(cleared.data.palace.status, "cleared");

  // 4. Quests: step + add subtask + create/archive/delete
  const stepped = await call("step_quest_subtask", { questId: "cs61c", subtaskId: "lec", delta: 2 });
  assert.equal(stepped.isError, false);
  assert.equal(stepped.data.subtask.current, 2);
  assert.equal(stepped.data.xpAwarded, 4);

  const subAdded = await call("add_quest_subtask", { questId: "cs61c", label: "Review", target: 5, unit: "章" });
  assert.equal(subAdded.isError, false);

  const newQ = await call("upsert_quest", { kind: "course", title: "CS188", subtitle: "Intro to AI", stat: "study" });
  assert.equal(newQ.isError, false);
  const delQ = await call("delete_quest", { questId: newQ.data.quest.id });
  assert.equal(delQ.data.ok, true);

  // 5. Memories & Locations
  const memAdd = await call("manage_memory", { op: "add", text: "喜欢把实验拆成 30 分钟小步" });
  assert.equal(memAdd.data.ok, true);
  const memList = await call("manage_memory", { op: "list" });
  assert.equal(memList.data.memories.length, 1);

  const locAct = await call("add_location_activity", { locationId: "dorm", name: "读论文 30 分钟", stat: "study", points: 2 });
  assert.equal(locAct.data.ok, true);

  // 5b. Daily ink-brush mission (slow main + fast sub + expiry + sync delivery)
  const mSet = await call("set_daily_mission", {
    main: "阴 4° 厚外套",
    sub: "21:30 交智学中南",
    source: "smoke"
  });
  assert.equal(mSet.isError, false);
  assert.equal(mSet.data.mission.main, "阴 4° 厚外套");
  assert.equal(mSet.data.mission.sub, "21:30 交智学中南");
  assert.equal(mSet.data.mission.subExpired, false);
  const todayCheck = await call("get_today");
  assert.equal(todayCheck.data.dailyMission.main, "阴 4° 厚外套");

  // Past-date sub expires while slow main stays intact
  await call("set_daily_mission", { sub: "昨天旧焦点", dateKey: "2020-01-01" });
  const expiredCheck = await call("get_daily_mission");
  assert.equal(expiredCheck.data.main, "阴 4° 厚外套");
  assert.equal(expiredCheck.data.sub, "");
  assert.equal(expiredCheck.data.subExpired, true);

  // Restore today's sub for E2E verification
  await call("set_daily_mission", { sub: "今晚收尾 Cache 实验", source: "smoke" });

  // 6. iOS Calendar (Google Calendar) + Apple Reminders sync & command queue
  const syncPost = async (body) => {
    const r = await fetch(base + "/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body)
    });
    assert.equal(r.status, 200);
    return r.json();
  };

  await syncPost({
    clientVersion: 1,
    dirty: false,
    scheduleTemplate: {
      isPrivate: true,
      slots: [
        { id: "morning", label: "上午", startHour: 0, endHour: 12 },
        { id: "lunch", label: "午饭", startHour: 12, endHour: 14 },
        { id: "afternoon", label: "下午", startHour: 14, endHour: 18 },
        { id: "evening", label: "晚上", startHour: 18, endHour: 24 }
      ],
      weeklyTemplate: {
        "0": { morning: [{ title: "私有周课", time: "09:00-10:40" }] },
        "1": { morning: [{ title: "私有周课", time: "09:00-10:40" }] },
        "2": { morning: [{ title: "私有周课", time: "09:00-10:40" }] },
        "3": { morning: [{ title: "私有周课", time: "09:00-10:40" }] },
        "4": { morning: [{ title: "私有周课", time: "09:00-10:40" }] },
        "5": { morning: [{ title: "私有周课", time: "09:00-10:40" }] },
        "6": { morning: [{ title: "私有周课", time: "09:00-10:40" }] }
      }
    },
    calendarDays: {
      [todayKey]: [
        { id: "gcal-1", title: "计算机网络", startHHMM: "10:00", endHHMM: "11:40", location: "A座302", calendarTitle: "Google 课表", isAllDay: false },
        { id: "gcal-allday", title: "实验提交截止", startHHMM: "00:00", endHHMM: "23:59", location: "", calendarTitle: "Google 课表", isAllDay: true }
      ]
    },
    reminders: [
      { id: "rem-1", title: "交实验报告", notes: "", listTitle: "提醒事项", priority: 1, dueDateKey: todayKey, dueHHMM: "18:00", isCompleted: false }
    ]
  });

  // Public/non-private template upload must NOT overwrite saved private timetable
  await syncPost({
    clientVersion: 1,
    dirty: false,
    scheduleTemplate: {
      isPrivate: false,
      slots: [{ id: "morning", label: "上午", startHour: 0, endHour: 12 }],
      weeklyTemplate: { "0": {}, "1": {}, "2": {}, "3": {}, "4": {}, "5": {}, "6": {} }
    }
  });

  const sched = await call("get_schedule", { date: todayKey, days: 2 });
  assert.equal(sched.data.days[0].calendarSource, "apple_calendar");
  assert.match(sched.data.days[0].summaryText, /计算机网络/);
  assert.match(sched.data.days[0].summaryText, /\[全天\] 实验提交截止/);
  assert.equal(sched.data.days[0].allDayEvents.length, 1);
  assert.match(sched.data.days[1].summaryText, /私有周课/);

  // Stale client merge must NOT duplicate a task moved from afternoon -> evening by Dots
  const mergeResp = await syncPost({
    clientVersion: 1,
    dirty: true,
    state: {
      days: {
        [todayKey]: {
          afternoon: { items: [{ id: itemId, text: "完成 Cache 实验", done: false, xpGranted: false }] },
          evening: { items: [] }
        }
      }
    }
  });
  assert.equal(mergeResp.mode, "merged");
  const allDayItems = Object.values(mergeResp.state.days[todayKey] || {}).flatMap((s) => s.items || []);
  assert.equal(allDayItems.filter((it) => it.id === itemId).length, 1);

  const rems = await call("list_reminders");
  assert.equal(rems.data.reminders.length, 1);
  assert.equal(rems.data.reminders[0].title, "交实验报告");

  const remCreate = await call("create_reminder", { title: "买电池", dateKey: todayKey, slotId: "evening" });
  assert.equal(remCreate.data.ok, true);
  const remComplete = await call("complete_reminder", { id: "rem-1", completed: true });
  assert.equal(remComplete.data.ok, true);

  // iPhone pulls commands and acks them
  const iosPull = await syncPost({ clientVersion: 1, dirty: false });
  assert.equal(iosPull.reminderCommands.length, 2);
  assert.equal(iosPull.reminderCommands[0].op, "create");
  assert.equal(iosPull.reminderCommands[1].op, "complete");

  const iosAck = await syncPost({
    clientVersion: iosPull.version,
    dirty: false,
    reminderCommandResults: iosPull.reminderCommands.map((c) => ({ id: c.id, ok: true })),
    reminders: [
      { id: "rem-1", title: "交实验报告", notes: "", listTitle: "提醒事项", priority: 1, dueDateKey: todayKey, dueHHMM: "18:00", isCompleted: true },
      { id: "rem-2", title: "买电池", notes: "", listTitle: "提醒事项", priority: 0, dueDateKey: todayKey, dueHHMM: "19:00", isCompleted: false }
    ]
  });
  assert.equal(iosAck.reminderCommands.length, 0);

  const remsAfter = await call("list_reminders");
  assert.equal(remsAfter.data.reminders.length, 1);
  assert.equal(remsAfter.data.reminders[0].title, "买电池");

  // 7. Browser /navi.html E2E sync check
  const browserBin = findBrowser();
  if (browserBin) {
    await call("send_navi_message", { message: "今晚轻松一点，Cache 实验已经收尾了。" });
    const browser = await chromium.launch({ executablePath: browserBin });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.route("**/*", (route) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
    const synced = page.waitForResponse(base + "/api/sync");
    await page.goto(base + "/navi.html#today");
    await synced;
    await page.getByText("Cache 实验已验收").waitFor();
    await page.getByText("阴 4° 厚外套").waitFor();
    await page.getByText("今晚收尾 Cache 实验").waitFor();
    await page.click('.nav-item[data-view="status"]');
    await page.click("#btn-open-settings");
    await page.click("#btn-sns-lab-toggle");
    await page.click('.nav-item[data-view="sns"]');
    await page.getByText(/今晚轻松一点/).waitFor();
    assert.deepEqual(errors, []);
  }
});
