(() => {
  // ../../t3-hub/js/db.js
  var DB_NAME = "t3hub";
  var DB_VERSION = 5;
  var STORES = ["vehicles", "fuels", "services", "log", "tours", "files", "guides", "wiring", "diagnoses"];
  var dbPromise = null;
  function req(r) {
    return new Promise((resolve2, reject) => {
      r.onsuccess = () => resolve2(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve2, reject) => {
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = (e) => {
        const db = r.result;
        if (e.oldVersion < 1) {
          db.createObjectStore("vehicles", { keyPath: "id" });
          for (const name of ["fuels", "services", "log", "tours"]) {
            const s = db.createObjectStore(name, { keyPath: "id" });
            s.createIndex("vehicleId", "vehicleId");
          }
          db.createObjectStore("meta", { keyPath: "key" });
        }
        if (e.oldVersion < 2) {
          const f = db.createObjectStore("files", { keyPath: "id" });
          f.createIndex("vehicleId", "vehicleId");
          f.createIndex("logId", "logId");
        }
        if (e.oldVersion < 3) {
          db.createObjectStore("guides", { keyPath: "id" }).createIndex("vehicleId", "vehicleId");
        }
        if (e.oldVersion < 4) {
          db.createObjectStore("wiring", { keyPath: "id" }).createIndex("vehicleId", "vehicleId");
        }
        if (e.oldVersion < 5) {
          db.createObjectStore("diagnoses", { keyPath: "id" }).createIndex("vehicleId", "vehicleId");
        }
      };
      r.onsuccess = () => resolve2(r.result);
      r.onerror = () => reject(r.error);
    });
    return dbPromise;
  }
  async function store(name, mode = "readonly") {
    const db = await openDb();
    return db.transaction(name, mode).objectStore(name);
  }
  async function getAll(name) {
    return req((await store(name)).getAll());
  }
  async function getByVehicle(name, vehicleId) {
    return req((await store(name)).index("vehicleId").getAll(vehicleId));
  }
  async function getByIndex(name, index, value) {
    return req((await store(name)).index(index).getAll(value));
  }
  async function put(name, value) {
    await req((await store(name, "readwrite")).put(value));
    return value;
  }
  async function putMany(name, values) {
    const db = await openDb();
    const tx = db.transaction(name, "readwrite");
    const s = tx.objectStore(name);
    values.forEach((v) => s.put(v));
    return new Promise((resolve2, reject) => {
      tx.oncomplete = () => resolve2(values.length);
      tx.onerror = () => reject(tx.error);
    });
  }
  async function remove(name, id) {
    return req((await store(name, "readwrite")).delete(id));
  }
  async function replaceAll(data2) {
    const db = await openDb();
    const tx = db.transaction(STORES, "readwrite");
    for (const name of STORES) {
      const s = tx.objectStore(name);
      s.clear();
      (data2[name] || []).forEach((row2) => s.put(row2));
    }
    return new Promise((resolve2, reject) => {
      tx.oncomplete = () => resolve2();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function getMeta(key) {
    const row2 = await req((await store("meta")).get(key));
    return row2 ? row2.value : void 0;
  }
  async function setMeta(key, value) {
    return req((await store("meta", "readwrite")).put({ key, value }));
  }
  async function requestPersistence() {
    try {
      if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
    } catch {
    }
    return false;
  }
  var newId = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

  // ../../t3-hub/js/logic/services.js
  var SOON_KM = 500;
  var SOON_DAYS = 30;
  var DEFAULT_SERVICES = [
    { key: "hu", name: "Hauptuntersuchung (HU)", intervalKm: null, intervalMonths: 24, hint: "Fälligkeit steht auf der Plakette und im Fahrzeugschein." },
    { key: "oil", name: "Ölwechsel + Ölfilter", intervalKm: 5500, intervalMonths: 12, hint: "4,5 l mit Filter, Öl nach VW 501 01 oder 500 00 – keine Longlife-Öle (503 00/506 00)." },
    { key: "plugs", name: "Zündkerzen", intervalKm: 3e4, intervalMonths: null, hint: "Longlife-Kerzen: wechseln im Rahmen der Wartung, prüfen nur bei Zündungsstörungen. Anzugsmoment 25 Nm." },
    { key: "ignition", name: "Verteilerkappe, Verteilerfinger, Zündkabel", intervalKm: 48e3, intervalMonths: null, hint: "Kabel nur, wenn nötig." },
    { key: "timing", name: "Zündzeitpunkt prüfen", intervalKm: 3e4, intervalMonths: null, hint: "Sollwert für deinen Motor: siehe Anleitung oder Sollwerte unter „Mehr“." },
    { key: "airfilter", name: "Luftfilter wechseln", intervalKm: 3e4, intervalMonths: null, hint: "Alle 15.000 km reinigen." },
    { key: "fuelfilter", name: "Kraftstofffilter", intervalKm: 3e4, intervalMonths: null, hint: "" },
    { key: "brakefluid", name: "Bremsflüssigkeit", intervalKm: null, intervalMonths: 24, hint: "DOT 4, unabhängig von den Kilometern." },
    { key: "coolant", name: "Kühlmittel spülen und erneuern", intervalKm: null, intervalMonths: 24, hint: "G11 (VW TL 774 C) oder G12 (VW TL 774 D) – nie mischen, auf die Norm achten, nicht auf die Farbe. Mit destilliertem Wasser." },
    { key: "gearoil", name: "Getriebeöl", intervalKm: 48e3, intervalMonths: null, hint: "Schaltgetriebe: API GL4, SAE 75W-90." },
    // offen: gilt nur für Schaltgetriebe, noch nicht nach vehicleIdentity().gearbox getrennt
    // Sicherheits-Prüfpunkte (Version 4)
    { key: "brakecheck", name: "Bremsen prüfen (Schläuche, Leitungen, Beläge)", intervalKm: 15e3, intervalMonths: 12, safety: true, hint: "Bremsschläuche: Risse, Scheuerstellen, Aufquellen beim Treten? Dann tauschen. Leitungen auf Rost, Beläge auf Stärke. Die Beläge vorne laut Handbuch schon alle 7.500 km ansehen." },
    { key: "steering", name: "Lenkung und Achsgelenke prüfen", intervalKm: 15e3, intervalMonths: 12, safety: true, hint: "Lenkungsspiel, Spurstangenköpfe, Traggelenke und ihre Manschetten. Spiel oder gerissene Manschette: bald in die Werkstatt – das betrifft die Lenkung." },
    { key: "fuelhoses", name: "Kraftstoffschläuche prüfen", intervalKm: 15e3, intervalMonths: 12, safety: true, hint: "Risse, feuchte Stellen, Benzingeruch? Nicht fahren, erst tauschen. Undichte Kraftstoffschläuche sind beim T3 die häufigste Brandursache." },
    { key: "fuelhoses-new", name: "Kraftstoffschläuche erneuern", intervalKm: null, intervalMonths: 60, safety: true, hint: "Gummi altert auch von innen, man sieht es nicht immer. Kein Werkswert, sondern Empfehlung von T3-Fachleuten. Bei Einspritzern zwischen Pumpe und Einspritzleiste nur druckfesten Einspritzschlauch verwenden." },
    { key: "coolantpipes", name: "Kühlmittelrohre und -schläuche prüfen", intervalKm: 15e3, intervalMonths: 12, safety: true, hint: "Die langen Rohre unter dem Bus nach vorne zum Kühler: Rost, Nässe, lockere Schellen? Typische T3-Schwachstelle – ein Leck kann den Motor überhitzen." }
  ];
  var isSafety = (s) => {
    var _a;
    return !!((_a = DEFAULT_SERVICES.find((d) => d.key === s.key)) == null ? void 0 : _a.safety);
  };
  var PRIORITY = {
    oil: "important",
    brakefluid: "important",
    coolantpipes: "important",
    "timingbelt-check": "important",
    hu: "legal",
    brakecheck: "critical",
    steering: "critical",
    fuelhoses: "critical",
    "fuelhoses-new": "critical",
    timingbelt: "critical"
  };
  var priorityOf = (s) => PRIORITY[s.key] || "normal";
  var CRITICAL_TEXT = {
    brakecheck: "Die Bremsen müssen geprüft werden.",
    steering: "Lenkung und Achsgelenke müssen geprüft werden.",
    fuelhoses: "Die Kraftstoffschläuche müssen geprüft werden.",
    "fuelhoses-new": "Die Kraftstoffschläuche sind zum Erneuern fällig.",
    timingbelt: "Der Zahnriemen ist zum Wechsel fällig."
  };
  var NOT_IN_SERVICE = ["hu", "fuelhoses-new"];
  var OLD_DEFAULTS = {
    oil: [[7500, 12]],
    plugs: [[15e3, 24], [24e3, null]],
    brakefluid: [[null, 24]],
    coolant: [[null, 36]],
    hu: [[null, 24]],
    // Version 2 (GoWesty) → Version 3 (Wartungsplan „Jetzt helfe ich mir selbst“, 26.10.2026)
    fuelfilter: [[2e4, null], [48e3, null]],
    airfilter: [[48e3, null]]
  };
  var OLD_HINTS = {
    oil: ["4,5 l, Norm VW 500 00 / 501 01 / 502 00.", "4,5 l mit Filter, Öl nach VW 501 01 oder 500 00 – keine Longlife-Öle (503 00/506 00). Das Werk nannte 7.500 km (bis 7/85) bzw. 15.000 km (ab 8/85); T3 Hub startet mit der kürzeren Empfehlung der T3-Fachwerkstatt GoWesty. Du kannst das Intervall ändern."],
    coolant: ["Phosphatfreies Kühlmittel mit destilliertem Wasser.", "G11 (grün) oder G12 (rot) – nie mischen – mit destilliertem Wasser."]
  };
  var EXTRA_SERVICES = {
    diesel: [
      { key: "fuelwater", name: "Kraftstofffilter entwässern", intervalKm: 7500, intervalMonths: 6, hint: "Wasser aus dem Diesel-Kraftstofffilter ablassen." },
      { key: "valves", name: "Ventilspiel prüfen", intervalKm: 3e4, intervalMonths: null, hint: "Warm messen (Kühlmittel ab 35 °C). Ventildeckeldichtung erneuern." },
      { key: "timingbelt-check", name: "Zahnriemen prüfen (Zustand und Spannung)", intervalKm: 3e4, intervalMonths: null, hint: "Verölt, rissig, Zähne abgenutzt? Dann sofort ersetzen." },
      { key: "timingbelt", name: "Zahnriemen wechseln", intervalKm: 12e4, intervalMonths: null, hint: "Reißt er, ist der Motor meist kaputt. Danach Förderbeginn einstellen lassen (Werkstatt)." }
    ]
  };
  var ALL_SERVICES = [...DEFAULT_SERVICES, ...Object.values(EXTRA_SERVICES).flat()];
  var NOT_FOR = {
    diesel: ["plugs", "ignition", "timing"],
    // Diesel: keine Zündkerzen, keine Zündanlage
    luft: ["coolant", "coolantpipes"]
    // Luftgekühlt: kein Kühlmittel
  };
  var servicesFor = (family2) => [...DEFAULT_SERVICES, ...EXTRA_SERVICES[family2] || []].filter((d) => !(NOT_FOR[family2] || []).includes(d.key)).map((d) => d.key === "oil" && family2 === "diesel" ? { ...d, intervalKm: 7500, intervalMonths: 6, hint: "4,5 l mit Filter (neuer Peilstab), Öl nach VW 505 00 – Ölfilter bei jedem Wechsel. Keine Longlife-Öle." } : d.key === "oil" && family2 && !["wbx21", "wbx19"].includes(family2) ? { ...d, hint: "Ölmenge und Ölnorm stehen in deinem Handbuch." } : d);
  function upgradeServices(services2, family2) {
    var _a;
    const changed = [];
    for (const def of servicesFor(family2)) {
      const s = services2.find((x) => x.key === def.key);
      if (!s) {
        changed.push({ ...def, lastKm: null, lastDate: null });
        continue;
      }
      const untouched = (OLD_DEFAULTS[def.key] || []).some(([km, mo]) => s.intervalKm === km && s.intervalMonths === mo);
      if (untouched && (s.intervalKm !== def.intervalKm || s.intervalMonths !== def.intervalMonths || s.name !== def.name || s.hint !== def.hint)) {
        changed.push({ ...s, name: def.name, intervalKm: def.intervalKm, intervalMonths: def.intervalMonths, hint: def.hint });
      } else if ((_a = OLD_HINTS[def.key]) == null ? void 0 : _a.includes(s.hint)) {
        changed.push({ ...s, hint: def.hint });
      }
    }
    return changed;
  }
  function intervalText(s) {
    const de2 = (n) => Number(n).toLocaleString("de-DE");
    const p = [];
    if (s.intervalKm) p.push("alle " + de2(s.intervalKm) + " km");
    if (s.intervalMonths) p.push(s.intervalMonths % 12 === 0 ? "alle ".concat(s.intervalMonths / 12 === 1 ? "12 Monate" : s.intervalMonths / 12 + " Jahre") : "alle ".concat(s.intervalMonths, " Monate"));
    return p.join(" oder ") || "ohne Intervall";
  }
  var JH = "Wartungsplan im Handbuch „Jetzt helfe ich mir selbst“.";
  var GW = "Empfehlung der T3-Fachwerkstatt GoWesty.";
  var ORIGIN = {
    hu: { src: "gesetz", basis: "Gesetzlich vorgeschrieben." },
    oil: { src: "empfehlung", basis: "Empfehlung der T3-Fachwerkstatt GoWesty – bewusst kürzer als ab Werk.", werk: "7.500 km (bis 7/85) bzw. 15.000 km oder jährlich (ab 8/85)" },
    plugs: { src: "plan", basis: "Laut Handbuch „So wird’s gemacht“ (Wartungsarbeiten an der Zündanlage)." },
    ignition: { src: "empfehlung", basis: GW, werk: "kein Wechselintervall – die Zündanlage gilt laut Handbuch als wartungsfrei; Verteilerkappe, Läufer und Anschlüsse bei der Wartung prüfen" },
    timing: { src: "plan", basis: JH },
    airfilter: { src: "plan", basis: JH },
    fuelfilter: { src: "plan", basis: JH },
    brakefluid: { src: "plan", basis: JH },
    coolant: { src: "empfehlung", basis: "Empfehlung von T3-Fachleuten wegen Korrosion im Alu-Motor.", werk: "Wechsel nur nach Reparaturen (Handbuch „So wird’s gemacht“)" },
    gearoil: { src: "empfehlung", basis: GW, werk: "nur Ölstand prüfen, alle 15.000 km oder jährlich" },
    brakecheck: { src: "plan", basis: JH },
    steering: { src: "plan", basis: JH },
    fuelhoses: { src: "plan", basis: "Wartungsplan im Handbuch „Jetzt helfe ich mir selbst“ („Undichtigkeiten prüfen“)." },
    coolantpipes: { src: "plan", basis: "Wartungsplan im Handbuch „Jetzt helfe ich mir selbst“ („Undichtigkeiten prüfen“)." },
    "fuelhoses-new": { src: "empfehlung", basis: "Empfehlung von T3-Fachleuten.", werk: "kein Werkswert" },
    fuelwater: { src: "plan", basis: JH },
    valves: { src: "plan", basis: JH },
    "timingbelt-check": { src: "plan", basis: JH },
    timingbelt: { src: "plan", basis: JH }
  };
  var ORIGIN_LABEL = { plan: "Wartungsplan", empfehlung: "Empfehlung", gesetz: "Gesetzlich", eigen: "Eigenes Intervall" };
  function intervalOrigin(s, family2) {
    var _a, _b;
    const def = servicesFor(family2).find((d) => d.key === s.key);
    if (!def) return { kind: "eigen", label: "Eigener Wartungspunkt", basis: "Von dir angelegt." };
    let o = ORIGIN[s.key] || { src: "empfehlung", basis: "", werk: null };
    if (s.key === "oil" && family2 === "diesel") o = { src: "plan", basis: JH };
    const changed = ((_a = s.intervalKm) != null ? _a : null) !== def.intervalKm || ((_b = s.intervalMonths) != null ? _b : null) !== def.intervalMonths;
    if (changed) {
      return { kind: "eigen", label: ORIGIN_LABEL.eigen, basis: "Von dir geändert. Startwert war ".concat(intervalText(def), " (").concat(ORIGIN_LABEL[o.src], ")."), werk: o.werk };
    }
    return { kind: o.src, label: ORIGIN_LABEL[o.src], basis: o.basis, werk: o.werk };
  }
  var serviceOrder = (s) => {
    const i = ALL_SERVICES.findIndex((d) => d.key === s.key);
    return i < 0 ? 100 : i;
  };
  function addMonths(isoDate2, months) {
    const d = /* @__PURE__ */ new Date(isoDate2 + "T00:00:00");
    d.setMonth(d.getMonth() + months);
    return d;
  }
  function serviceStatus(s, currentKm2, today = /* @__PURE__ */ new Date()) {
    const t = new Date(today);
    t.setHours(0, 0, 0, 0);
    if (s.lastKm == null && !s.lastDate) {
      return { state: "unknown", remainingKm: null, remainingDays: null, dueDate: null, dueKm: null, rank: 0.4 };
    }
    const dueKm = s.intervalKm && s.lastKm != null ? s.lastKm + s.intervalKm : null;
    const dueDate = s.intervalMonths && s.lastDate ? addMonths(s.lastDate, s.intervalMonths) : null;
    const remainingKm = dueKm != null ? dueKm - currentKm2 : null;
    const remainingDays = dueDate ? Math.round((dueDate - t) / 864e5) : null;
    let state2 = "ok";
    if (remainingKm != null && remainingKm <= 0 || remainingDays != null && remainingDays <= 0) state2 = "over";
    else if (remainingKm != null && remainingKm < SOON_KM || remainingDays != null && remainingDays < SOON_DAYS) state2 = "soon";
    const rank = Math.min(remainingKm != null ? remainingKm / 15e3 : Infinity, remainingDays != null ? remainingDays / 365 : Infinity);
    return { state: state2, remainingKm, remainingDays, dueDate, dueKm, rank };
  }
  var entryServiceKeys = (entry) => [...new Set([entry == null ? void 0 : entry.serviceKey, ...(entry == null ? void 0 : entry.serviceKeys) || []].filter(Boolean))];
  function withLastDone(s, log) {
    var _a;
    const entries = log.filter((l) => entryServiceKeys(l).includes(s.key) && l.date).sort((a, b) => a.date.localeCompare(b.date) || (a.km || 0) - (b.km || 0));
    const e = entries[entries.length - 1];
    if (e && (!s.lastDate || e.date >= s.lastDate)) return { ...s, lastKm: (_a = e.km) != null ? _a : s.lastKm, lastDate: e.date, lastFromLog: true };
    return { ...s, lastFromLog: false };
  }
  function dueShort(st) {
    const de2 = (n) => Number(n).toLocaleString("de-DE");
    if (st.state === "unknown") return "noch nicht eingetragen";
    if (st.state === "over") return "überfällig";
    const byKm = st.remainingKm != null ? st.remainingKm / 15e3 : Infinity;
    const byDays = st.remainingDays != null ? st.remainingDays / 365 : Infinity;
    if (byKm <= byDays) return "in ".concat(de2(st.remainingKm), " km");
    if (st.remainingDays < 60) return "in ".concat(st.remainingDays, " ").concat(st.remainingDays === 1 ? "Tag" : "Tagen");
    const d = st.dueDate;
    return "bis ".concat(String(d.getMonth() + 1).padStart(2, "0"), ".").concat(d.getFullYear());
  }
  function planGroups(services2, km, today = /* @__PURE__ */ new Date()) {
    const all = services2.map((s) => ({ s, st: serviceStatus(s, km, today) }));
    const known = all.filter((x) => x.st.state !== "unknown").sort((a, b) => a.st.rank - b.st.rank);
    return {
      next: known[0] || null,
      then: known.slice(1, 4),
      unknown: all.filter((x) => x.st.state === "unknown"),
      urgent: known.filter((x) => x.st.state === "over" || x.st.state === "soon"),
      total: all.length
    };
  }
  function homeDue(services2, km, today = /* @__PURE__ */ new Date()) {
    const g = planGroups(services2, km, today);
    return {
      due: g.urgent.slice(0, 3),
      moreDue: Math.max(0, g.urgent.length - 3),
      next: g.urgent.length ? null : g.next,
      unknown: g.unknown.length
    };
  }
  function vehicleStatus(services2, km, today = /* @__PURE__ */ new Date()) {
    const t = new Date(today);
    t.setHours(0, 0, 0, 0);
    const over = services2.map((s) => ({ s, st: serviceStatus(s, km, today) })).filter((x) => x.st.state === "over");
    const huLate = ({ st }) => {
      if (!st.dueDate) return false;
      const limit = new Date(st.dueDate);
      limit.setMonth(limit.getMonth() + 1);
      return t > limit;
    };
    const isRed = (x) => {
      const p = priorityOf(x.s);
      return p === "critical" || p === "legal" && huLate(x);
    };
    const red = over.filter(isRed);
    const yellow = over.filter((x) => !isRed(x));
    const list2 = (n) => "".concat(n, " Wartungspunkte sind");
    if (red.length) {
      const only = red.length === 1 ? red[0] : null;
      const critical = red.some((x) => priorityOf(x.s) === "critical");
      return {
        level: "red",
        title: "Handlungsbedarf",
        red,
        yellow,
        text: only ? priorityOf(only.s) === "legal" ? "Hauptuntersuchung seit mehr als einem Monat überfällig." : CRITICAL_TEXT[only.s.key] || "".concat(only.s.name, " ist überfällig.") : "".concat(red.length, " wichtige Punkte sind überfällig."),
        note: critical ? "Das heißt nicht, dass etwas kaputt ist. Die Prüfung ist nur fällig." : "Das ist ein Termin und sagt nichts über den Zustand des Busses."
      };
    }
    if (yellow.length) {
      return {
        level: "yellow",
        title: "Wartung erforderlich",
        red,
        yellow,
        note: "",
        text: yellow.length === 1 ? "".concat(yellow[0].s.name, " ist fällig.") : "".concat(list2(yellow.length), " fällig.")
      };
    }
    const next = planGroups(services2, km, today).next;
    return { level: "green", title: "Alles im grünen Bereich", red, yellow, note: "", text: next ? "".concat(next.s.name, " ").concat(dueShort(next.st), ".") : "" };
  }
  function nextDueText(service, entry) {
    if (!service || !entry) return "";
    const de2 = (n) => Number(n).toLocaleString("de-DE");
    const p = [];
    if (service.intervalKm && entry.km != null) p.push("bei ".concat(de2(entry.km + service.intervalKm), " km"));
    if (service.intervalMonths && entry.date) {
      const d = addMonths(entry.date, service.intervalMonths);
      p.push("bis ".concat(String(d.getMonth() + 1).padStart(2, "0"), ".").concat(d.getFullYear()));
    }
    return p.join(" oder ");
  }

  // ../../t3-hub/js/logic/backup.js
  var BACKUP_FORMAT = "t3hub-backup";
  var BACKUP_VERSION = 1;
  var STORE_NAMES = ["vehicles", "fuels", "services", "log", "tours", "files", "guides", "wiring", "diagnoses"];
  var OPTIONAL = ["files", "guides", "wiring", "diagnoses"];
  function buildBackup(data2, now = /* @__PURE__ */ new Date()) {
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: now.toISOString(),
      ...Object.fromEntries(STORE_NAMES.map((n) => [n, data2[n] || []]))
    };
  }
  function checkBackup(obj) {
    if (!obj || typeof obj !== "object" || obj.format !== BACKUP_FORMAT) {
      return { ok: false, error: "Das ist keine T3-Hub-Backup-Datei." };
    }
    if (typeof obj.version !== "number" || obj.version > BACKUP_VERSION) {
      return { ok: false, error: "Diese Backup-Datei stammt aus einer neueren Version der App. Bitte die App aktualisieren." };
    }
    for (const n of STORE_NAMES) {
      if (OPTIONAL.includes(n) && obj[n] === void 0) continue;
      if (!Array.isArray(obj[n])) return { ok: false, error: "Die Backup-Datei ist unvollständig (".concat(n, " fehlt).") };
      if (obj[n].some((x) => !x || typeof x.id !== "string")) return { ok: false, error: "Die Backup-Datei ist beschädigt." };
    }
    if (!obj.vehicles.length) return { ok: false, error: "In der Backup-Datei ist kein Fahrzeug enthalten." };
    return { ok: true, counts: Object.fromEntries(STORE_NAMES.map((n) => [n, (obj[n] || []).length])) };
  }
  function daysSince(iso2, now = /* @__PURE__ */ new Date()) {
    if (!iso2) return null;
    return Math.floor((now - new Date(iso2)) / 864e5);
  }
  var backupFileName = (vehicleName, now = /* @__PURE__ */ new Date()) => "T3-Hub-Backup_".concat((vehicleName || "T3").replace(/[^\p{L}\p{N}-]+/gu, "-"), "_").concat(now.toISOString().slice(0, 10), ".json");

  // ../../t3-hub/js/logic/roadtrip.js
  function parseCsv(text, sep = ";") {
    const rows = [];
    let row2 = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else quoted = false;
        } else field += c;
      } else if (c === '"') quoted = true;
      else if (c === sep) {
        row2.push(field);
        field = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row2.push(field);
        rows.push(row2);
        row2 = [];
        field = "";
      } else field += c;
    }
    if (field || row2.length) {
      row2.push(field);
      rows.push(row2);
    }
    return rows;
  }
  var SECTIONS = ["Kraftstoff", "Wartung", "Touren", "Automobil", "Reifen", "VALUATIONS", "Fuel", "Maintenance", "Trips"];
  function sections(text) {
    const rows = parseCsv(text.replace(/^﻿/, ""));
    const out = {};
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.length === 1 && SECTIONS.includes(r[0].trim())) {
        const name = r[0].trim();
        const header = rows[i + 1] || [];
        const data2 = [];
        let j = i + 2;
        for (; j < rows.length; j++) {
          const d = rows[j];
          if (d.length === 1 && d[0].trim() === "") break;
          data2.push(Object.fromEntries(header.map((h, k) => {
            var _a;
            return [h.trim(), ((_a = d[k]) != null ? _a : "").trim()];
          })));
        }
        out[name] = data2;
        i = j;
      }
    }
    return out;
  }
  var num = (s) => s && s.trim() ? Number(s.replace(/\./g, "").replace(",", ".")) : NaN;
  var dec = (s) => s && s.trim() ? Number(s.replace(",", ".")) : NaN;
  function isoDate(s) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec((s || "").trim());
    return m ? "".concat(m[1], "-").concat(m[2].padStart(2, "0"), "-").concat(m[3].padStart(2, "0")) : null;
  }
  function fromRoadTrip(text) {
    const s = sections(text);
    if (!s.Kraftstoff && !s.Fuel) throw new Error("Das sieht nicht nach einem Road-Trip-Export aus (Abschnitt „Kraftstoff“ fehlt).");
    const skipped = [];
    const fuels = [];
    for (const r of s.Kraftstoff || []) {
      const date = isoDate(r["Datum"]);
      let km = num(r["Tachostand (km)"]);
      const liters = dec(r["Getankt Betrag"]);
      let price = dec(r["Preis pro Einheit"]);
      const total = dec(r["Total Preis"]);
      if (!(price > 0) && liters > 0 && total > 0) price = Math.round(total / liters * 1e3) / 1e3;
      if (Number.isNaN(km) && fuels.length === 0) km = 0;
      if (!date || Number.isNaN(km) || !(liters > 0) || !(price > 0)) {
        skipped.push(r["Datum"] || "?");
        continue;
      }
      const note = [r["Notiz"], r["Ort"], r["Verkehrsbedingungen"]].filter(Boolean).join(", ");
      fuels.push({ date, km, liters, pricePerLiter: price, full: (r["Vollgetankt"] || "").toLowerCase() !== "partial", tourId: null, note });
    }
    const tours = [];
    for (const r of s.Touren || []) {
      const from = isoDate(r["Start Datum"]);
      const endKm = num(r["Ende Tachostand"]);
      if (!from || Number.isNaN(endKm)) {
        skipped.push("Tour " + (r["Name"] || "?"));
        continue;
      }
      const startKm = Number.isNaN(num(r["Start Tachostand (km)"])) ? 0 : num(r["Start Tachostand (km)"]);
      tours.push({ ref: r["ID"] || r["Name"], name: r["Name"] || "Tour", from, to: isoDate(r["Ende Datum"]), startKm, endKm, otherCost: 0, note: r["Notiz"] || "" });
    }
    const log = [];
    for (const r of s.Wartung || []) {
      const date = isoDate(r["Datum"]);
      if (!date) continue;
      const km = num(r["Tachostand (km)"]);
      log.push({ date, km: Number.isNaN(km) ? null : km, title: r["Beschreibung"] || "Service (aus Road Trip)", category: "Wartung", cost: dec(r["Kosten"]) || 0, note: r["Notiz"] || "" });
    }
    const vehicleName = s.Automobil && s.Automobil[0] && s.Automobil[0]["Name"] || "";
    return { vehicleName, fuels, tours, log, skipped };
  }
  function matchTours(fuels, tours) {
    return fuels.map((f) => {
      let best2 = -1;
      tours.forEach((t, i) => {
        const ok = f.date >= t.from && (!t.to || f.date <= t.to) && f.km >= t.startKm && f.km <= t.endKm;
        if (ok && (best2 < 0 || t.endKm - t.startKm < tours[best2].endKm - tours[best2].startKm)) best2 = i;
      });
      return best2;
    });
  }
  var fuelKey = (f) => "".concat(f.date, "|").concat(f.km, "|").concat(Math.round(f.liters * 100));

  // ../../t3-hub/js/logic/demo.js
  var iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  var daysAgo = (today, n) => {
    const d = /* @__PURE__ */ new Date(today + "T12:00:00");
    d.setDate(d.getDate() - n);
    return iso(d);
  };
  function demoData(today = iso(/* @__PURE__ */ new Date())) {
    const km = 142380;
    const fills = [
      [150, 396, 52.1, 1.739],
      [128, 371, 50.4, 1.759],
      [104, 402, 55.8, 1.799],
      [83, 388, 51.2, 1.829],
      [60, 412, 57.9, 1.779],
      [38, 365, 47.6, 1.849],
      [19, 381, 50.9, 1.819],
      [4, 357, 49.3, 1.789]
    ];
    let k = km - fills.reduce((s, f) => s + f[1], 0);
    const fuels = fills.map(([ago, dist, liters, price]) => {
      k += dist;
      return { date: daysAgo(today, ago), km: k, liters, pricePerLiter: price, full: true, note: "" };
    });
    fuels.unshift({ date: daysAgo(today, 172), km: km - fills.reduce((s, f) => s + f[1], 0), liters: 44, pricePerLiter: 1.719, full: true, note: "" });
    const tourFrom = daysAgo(today, 41), tourTo = daysAgo(today, 36);
    const startKm = fuels[6].km - 330;
    return {
      vehicle: {
        name: "Beispiel-Bulli",
        model: "VW T3 · Baujahr 1986",
        year: 1986,
        plate: "",
        engine: "Wasserboxer 2,1 l · MV",
        engineFamily: "wbx21",
        engineCode: "MV",
        gearbox: "manual",
        photo: null,
        facts: [{ k: "Farbe", v: "Marsalarot" }, { k: "Reifen", v: "185 R 14 C" }],
        mods: [{ name: "Dachträger", kind: "Anbau", status: "frei", date: "", note: "mit Alu-Kiste" }],
        demo: true
      },
      fuels,
      log: [
        {
          date: daysAgo(today, 62),
          km: km - 2150,
          title: "Ölwechsel + Ölfilter",
          category: "Wartung",
          serviceKey: "oil",
          cost: 58.4,
          note: "Selbst gemacht",
          parts: [
            { name: "Motoröl 10W-40, VW 501 01", maker: "", oe: "", shop: "", sku: "", qty: 5, price: 8.9, url: "", note: "" },
            { name: "Ölfilter", maker: "Mahle", oe: "070115561", shop: "", sku: "OC 47", qty: 1, price: 11.9, url: "", note: "" },
            { name: "Dichtring Ölablassschraube", maker: "", oe: "", shop: "", sku: "", qty: 1, price: 2, url: "", note: "" }
          ]
        },
        { date: daysAgo(today, 240), km: km - 6900, title: "Wasserpumpe getauscht", category: "Reparatur", cost: 189, note: "Pumpe hat getropft" },
        { date: daysAgo(today, 410), km: km - 9800, title: "Bremsflüssigkeit", category: "Wartung", serviceKey: "brakefluid", cost: 45, note: "Werkstatt" },
        { date: daysAgo(today, 300), km: km - 8100, title: "Hauptuntersuchung (HU)", category: "Wartung", serviceKey: "hu", cost: 139, note: "Ohne Mängel" },
        { date: daysAgo(today, 300), km: km - 8100, title: "Bremsen prüfen (Schläuche, Leitungen, Beläge)", category: "Wartung", serviceKey: "brakecheck", cost: null, note: "Bei der HU mit angesehen" },
        { date: daysAgo(today, 300), km: km - 8100, title: "Lenkung und Achsgelenke prüfen", category: "Wartung", serviceKey: "steering", cost: null, note: "Bei der HU mit angesehen" },
        { date: daysAgo(today, 120), km: km - 3900, title: "Kraftstoffschläuche prüfen", category: "Wartung", serviceKey: "fuelhoses", cost: null, note: "Trocken, keine Risse" }
      ],
      tours: [{
        name: "Herbst an der Ostsee",
        from: tourFrom,
        to: tourTo,
        startKm,
        endKm: startKm + 700,
        otherCost: 0,
        note: "",
        expenses: [
          { date: tourFrom, category: "Camping / Stellplatz", amount: 24, note: "Stellplatz am Deich" },
          { date: daysAgo(today, 39), category: "Camping / Stellplatz", amount: 18, note: "" },
          { date: daysAgo(today, 38), category: "Essen", amount: 36.5, note: "Fischbrötchen für alle" }
        ],
        journal: [{ date: daysAgo(today, 39), place: "Fehmarn", text: "Wind, Sonne, Kaffee aus der Schiebetür. Der Bus lief wie ein Uhrwerk." }],
        stops: []
      }],
      serviceLast: {
        plugs: { km: km - 14e3, date: daysAgo(today, 700) },
        ignition: { km: km - 14e3, date: daysAgo(today, 700) },
        airfilter: { km: km - 21e3, date: daysAgo(today, 900) },
        fuelfilter: { km: km - 21e3, date: daysAgo(today, 900) },
        gearoil: { km: km - 3e4, date: daysAgo(today, 1300) },
        coolant: { km: km - 9e3, date: daysAgo(today, 710) }
        // bald fällig
      }
    };
  }

  // ../../t3-hub/js/format.js
  var de = (n, digits = 0) => n == null || Number.isNaN(n) ? "–" : n.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  var eur = (n) => de(n, 0) + " €";
  var eurExact = (n) => n == null || Number.isNaN(n) ? "–" : de(n, Math.round(n * 100) % 100 === 0 ? 0 : 2) + " €";
  var esc = (s) => String(s != null ? s : "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  var fmtDate = (iso2) => iso2 ? (/* @__PURE__ */ new Date(iso2 + "T00:00:00")).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }) : "–";
  var fmtMonthYear = (d) => d.toLocaleDateString("de-DE", { month: "2-digit", year: "numeric" });
  var todayIso = () => {
    const d = /* @__PURE__ */ new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  };
  var plural = (n, one, many) => "".concat(Number(n).toLocaleString("de-DE"), " ").concat(Number(n) === 1 ? one : many);

  // ../../t3-hub/js/data/engines.js
  var ENGINE_FAMILIES = [
    { id: "wbx21", label: "Wasserboxer 2,1 l", fuel: "Benzin", codes: ["MV", "SS", "SR", "DJ"], hint: "ab 1985" },
    { id: "wbx19", label: "Wasserboxer 1,9 l", fuel: "Benzin", codes: ["DF", "DG", "DH", "GW", "EY", "SP"], hint: "ab 1982" },
    { id: "luft", label: "Luftgekühlter Boxer 1,6 / 2,0 l", fuel: "Benzin", codes: ["CT", "CU", "CV", "CZ"], hint: "frühe T3 bis 1983" },
    { id: "diesel", label: "Diesel / Turbodiesel 1,6 / 1,7 l", fuel: "Diesel", codes: ["CS", "KY", "JX"], hint: "Saug- und Turbodiesel" }
  ];
  var GEARBOXES = [
    { id: "manual", label: "Schaltgetriebe" },
    { id: "auto", label: "Automatik" }
  ];
  var GEARBOX_UNKNOWN = "Nicht eingetragen";
  var gearboxById = (id) => GEARBOXES.find((g) => g.id === id) || null;
  var familyById = (id) => ENGINE_FAMILIES.find((f) => f.id === id) || null;
  function familyForCode(code = "") {
    var _a;
    const c = String(code).trim().toUpperCase();
    return ((_a = ENGINE_FAMILIES.find((f) => f.codes.includes(c))) == null ? void 0 : _a.id) || null;
  }
  function engineText(familyId, code = "") {
    const f = familyById(familyId);
    const c = String(code).trim().toUpperCase();
    return [f ? f.label : "", c].filter(Boolean).join(" · ");
  }
  function engineLabel(v = {}) {
    const fam = v.engineFamily || familyForCode(v.engineCode);
    return engineText(fam, v.engineCode || "") || String(v.engine || "").trim();
  }

  // ../../t3-hub/js/logic/vehicle.js
  var MODEL = "VW T3";
  var YEAR_MIN = 1979;
  var YEAR_MAX = 1992;
  var engineFamilyOf = (v = {}) => familyById(v.engineFamily) ? v.engineFamily : familyForCode(v.engineCode);
  function vehicleIdentity(v = {}) {
    const familyId = engineFamilyOf(v);
    const family2 = familyById(familyId);
    const gearbox = gearboxById(v.gearbox);
    return {
      model: MODEL,
      year: Number.isInteger(v.year) ? v.year : null,
      familyId,
      family: family2,
      code: String(v.engineCode || "").trim().toUpperCase(),
      fuel: family2 ? family2.fuel : "",
      gearbox: gearbox ? gearbox.id : null,
      gearboxLabel: gearbox ? gearbox.label : ""
    };
  }
  var modelText = (year) => year ? "".concat(MODEL, " · Baujahr ").concat(year) : MODEL;
  function yearFromModelText(text) {
    const m = /(?:^|\D)(19\d\d)(?!\d)/.exec(String(text || ""));
    const y = m ? parseInt(m[1], 10) : null;
    return y >= YEAR_MIN && y <= YEAR_MAX ? y : null;
  }
  function parseYear(text) {
    const t = String(text != null ? text : "").trim();
    if (!t) return { year: null };
    const year = /^\d{4}$/.test(t) ? parseInt(t, 10) : NaN;
    if (!(year >= YEAR_MIN && year <= YEAR_MAX)) {
      return { error: "Der T3 wurde von 1979 bis 1992 gebaut (Syncro und Südafrika auch länger). Bitte das Baujahr prüfen oder leer lassen." };
    }
    return { year };
  }

  // ../../t3-hub/js/store.js
  var state = {
    vehicle: null,
    lastBackup: null,
    fuels: [],
    services: [],
    log: [],
    needsSetup: false,
    tours: [],
    guides: [],
    // eigene Anleitungen
    wiring: null,
    // eigene Plandaten (Elektrik), nur auf diesem Gerät
    diagnoses: []
    // Diagnoseprotokolle (geführte Diagnose)
  };
  var listeners = /* @__PURE__ */ new Set();
  var onChange = (fn) => listeners.add(fn);
  var emit = () => listeners.forEach((fn) => fn(state));
  async function firstVehicle() {
    const vehicles = await getAll("vehicles");
    return vehicles.length ? vehicles.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] : null;
  }
  async function createVehicle(setup) {
    const today = todayIso();
    const vehicle = {
      id: newId(),
      name: setup.name,
      model: modelText(setup.year),
      year: setup.year || null,
      plate: "",
      engine: setup.engine || "",
      engineFamily: setup.family || null,
      engineCode: setup.code || "",
      gearbox: setup.gearbox || null,
      photo: setup.photo || null,
      experience: setup.experience === "erfahren" ? "erfahren" : "neu",
      facts: [],
      kmStart: setup.km != null ? { km: setup.km, date: today } : null,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    await put("vehicles", vehicle);
    await putMany("services", servicesFor(vehicle.engineFamily).map((s) => {
      var _a;
      const row2 = { ...s, id: newId(), vehicleId: vehicle.id, lastKm: null, lastDate: null };
      if (s.key === "oil" && (setup.oilKm != null || setup.oilDate)) {
        row2.lastKm = (_a = setup.oilKm) != null ? _a : null;
        row2.lastDate = setup.oilDate || null;
      }
      return row2;
    }));
    await load();
    return vehicle;
  }
  async function createDemo() {
    const d = demoData();
    const id = newId();
    const withIds = (list2) => list2.map((x) => ({ ...x, id: newId(), vehicleId: id }));
    const tours = withIds(d.tours);
    const fuels = withIds(d.fuels).map((f) => {
      var _a, _b;
      return { ...f, tourId: (_b = (_a = tours.find((t) => f.date >= t.from && f.date <= t.to)) == null ? void 0 : _a.id) != null ? _b : null };
    });
    const vehicle = { ...d.vehicle, id, mods: d.vehicle.mods.map((m) => ({ ...m, id: newId() })), kmStart: null, createdAt: (/* @__PURE__ */ new Date()).toISOString() };
    await put("vehicles", vehicle);
    await putMany("services", servicesFor(vehicle.engineFamily).map((s) => {
      var _a, _b, _c, _d;
      return { ...s, id: newId(), vehicleId: id, lastKm: (_b = (_a = d.serviceLast[s.key]) == null ? void 0 : _a.km) != null ? _b : null, lastDate: (_d = (_c = d.serviceLast[s.key]) == null ? void 0 : _c.date) != null ? _d : null };
    }));
    await putMany("fuels", fuels);
    await putMany("log", withIds(d.log));
    await putMany("tours", tours.map((t) => ({ ...t, expenses: t.expenses.map((e) => ({ ...e, id: newId() })), journal: t.journal.map((j) => ({ ...j, id: newId() })) })));
    await load();
  }
  async function resetAll() {
    await replaceAll({});
    await setMeta("lastBackup", null);
    await load();
  }
  async function load() {
    state.vehicle = await firstVehicle();
    state.needsSetup = !state.vehicle;
    if (!state.vehicle) {
      emit();
      return;
    }
    const id = state.vehicle.id;
    let wiring;
    [state.fuels, state.services, state.log, state.tours, state.guides, wiring, state.diagnoses] = await Promise.all(
      ["fuels", "services", "log", "tours", "guides", "wiring", "diagnoses"].map((n) => getByVehicle(n, id))
    );
    state.wiring = wiring[0] || null;
    state.lastBackup = await getMeta("lastBackup") || null;
    const upgrades = upgradeServices(state.services, engineFamilyOf(state.vehicle)).map((x) => ({ ...x, id: x.id || newId(), vehicleId: id }));
    if (upgrades.length) {
      await putMany("services", upgrades);
      state.services = await getByVehicle("services", id);
    }
    emit();
  }
  function services() {
    return state.services.map((s) => withLastDone(s, state.log)).sort((a, b) => serviceOrder(a) - serviceOrder(b) || a.name.localeCompare(b.name));
  }
  async function setKmNow(km, date) {
    await saveVehicle({ ...state.vehicle, kmNow: { km, date } });
  }
  async function saveVehicle(vehicle) {
    await put("vehicles", vehicle);
    state.vehicle = vehicle;
    emit();
  }
  async function saveItem(name, item) {
    const row2 = { ...item, id: item.id || newId(), vehicleId: state.vehicle.id };
    await put(name, row2);
    const list2 = state[name];
    const i = list2.findIndex((x) => x.id === row2.id);
    if (i >= 0) list2[i] = row2;
    else list2.push(row2);
    emit();
    return row2;
  }
  async function saveMany(name, items) {
    const rows = items.map((item) => ({ ...item, id: item.id || newId(), vehicleId: state.vehicle.id }));
    await putMany(name, rows);
    for (const row2 of rows) {
      const i = state[name].findIndex((x) => x.id === row2.id);
      if (i >= 0) state[name][i] = row2;
      else state[name].push(row2);
    }
    emit();
  }
  async function deleteItem(name, id) {
    await remove(name, id);
    state[name] = state[name].filter((x) => x.id !== id);
    emit();
  }
  async function saveWiring(obj) {
    var _a;
    const { format, version, title, source, createdAt, wires: wires2, fuses, map } = obj;
    const row2 = { id: ((_a = state.wiring) == null ? void 0 : _a.id) || newId(), vehicleId: state.vehicle.id, format, version, title: title || "", source: source || "", createdAt: createdAt || null, importedAt: (/* @__PURE__ */ new Date()).toISOString(), wires: wires2, fuses: fuses || [], map: map || null };
    await put("wiring", row2);
    state.wiring = row2;
    emit();
  }
  async function removeWiring() {
    if (state.wiring) await remove("wiring", state.wiring.id);
    state.wiring = null;
    emit();
  }
  var filesForLog = (logId) => getByIndex("files", "logId", logId);
  async function syncFiles(logId, keep, added) {
    const old = await filesForLog(logId);
    const keepIds = new Set(keep.map((f) => f.id));
    for (const f of old) if (!keepIds.has(f.id)) await remove("files", f.id);
    const rows = added.map((f) => ({ ...f, id: f.id || newId(), logId, vehicleId: state.vehicle.id, createdAt: (/* @__PURE__ */ new Date()).toISOString() }));
    if (rows.length) await putMany("files", rows);
    return [...keep, ...rows].map(({ id, kind, name, mime }) => ({ id, kind, name, mime }));
  }
  async function deleteLog(id) {
    for (const f of await filesForLog(id)) await remove("files", f.id);
    await deleteItem("log", id);
  }
  function currentKm() {
    var _a, _b, _c, _d;
    return Math.max(
      0,
      ((_b = (_a = state.vehicle) == null ? void 0 : _a.kmStart) == null ? void 0 : _b.km) || 0,
      ((_d = (_c = state.vehicle) == null ? void 0 : _c.kmNow) == null ? void 0 : _d.km) || 0,
      ...state.fuels.map((f) => f.km),
      ...state.log.map((l) => l.km || 0),
      ...state.tours.map((t) => t.endKm || t.startKm || 0)
    );
  }
  async function exportAll() {
    const entries = await Promise.all(STORE_NAMES.map(async (n) => [n, await getAll(n)]));
    return Object.fromEntries(entries);
  }
  async function markBackup(iso2 = (/* @__PURE__ */ new Date()).toISOString()) {
    await setMeta("lastBackup", iso2);
    state.lastBackup = iso2;
    emit();
  }
  async function restoreAll(data2) {
    await replaceAll(data2);
    await load();
  }
  async function importRoadTrip(parsed, tourRefs) {
    const vid = state.vehicle.id;
    const tours = parsed.tours.filter((t) => tourRefs.includes(t.ref)).map(({ ref, ...t }) => ({ ...t, id: newId(), vehicleId: vid }));
    const existing = new Set(state.fuels.map(fuelKey));
    const fresh = parsed.fuels.filter((f) => !existing.has(fuelKey(f)));
    const idx = matchTours(fresh, tours);
    const fuels = fresh.map((f, i) => ({ ...f, id: newId(), vehicleId: vid, tourId: idx[i] >= 0 ? tours[idx[i]].id : null }));
    const logKeys = new Set(state.log.map((l) => "".concat(l.date, "|").concat(l.title)));
    const log = parsed.log.filter((l) => !logKeys.has("".concat(l.date, "|").concat(l.title))).map((l) => ({ ...l, id: newId(), vehicleId: vid }));
    if (tours.length) await putMany("tours", tours);
    if (fuels.length) await putMany("fuels", fuels);
    if (log.length) await putMany("log", log);
    await load();
    return { fuels: fuels.length, duplicates: parsed.fuels.length - fresh.length, tours: tours.length, log: log.length };
  }

  // ../../t3-hub/js/logic/fuel.js
  function sortFuels(fuels) {
    return [...fuels].sort((a, b) => a.km - b.km || a.date.localeCompare(b.date));
  }
  function withConsumption(fuels) {
    const out = [];
    let lastFull = null;
    let acc = 0;
    for (const f of sortFuels(fuels)) {
      const row2 = { ...f, cons: null, segLiters: null, segKm: null };
      if (!lastFull) {
        if (f.full) {
          lastFull = f;
          acc = 0;
        }
        out.push(row2);
        continue;
      }
      acc += f.liters;
      if (f.full) {
        const dist = f.km - lastFull.km;
        if (dist > 0) {
          row2.cons = acc / dist * 100;
          row2.segLiters = acc;
          row2.segKm = dist;
        }
        lastFull = f;
        acc = 0;
      }
      out.push(row2);
    }
    return out;
  }
  function fuelStats(fuels) {
    const rows = withConsumption(fuels);
    const series = rows.filter((r) => r.cons != null);
    const sumL = series.reduce((a, r) => a + r.segLiters, 0);
    const sumKm = series.reduce((a, r) => a + r.segKm, 0);
    const totalLiters = rows.reduce((a, r) => a + r.liters, 0);
    const totalCost = rows.reduce((a, r) => a + cost(r), 0);
    const km = rows.length ? rows[rows.length - 1].km - rows[0].km : 0;
    const costAfterFirst = rows.slice(1).reduce((a, r) => a + cost(r), 0);
    const pick = (list2, fn, better) => list2.reduce((best2, r) => !best2 || better(fn(r), fn(best2)) ? r : best2, null);
    return {
      rows,
      series,
      count: rows.length,
      km,
      totalLiters,
      totalCost,
      avgConsumption: sumKm > 0 ? sumL / sumKm * 100 : null,
      lastConsumption: series.length ? series[series.length - 1].cons : null,
      avgPrice: totalLiters > 0 ? totalCost / totalLiters : null,
      costPer100: km > 0 ? costAfterFirst / km * 100 : null,
      best: pick(series, (r) => r.cons, (a, b) => a < b),
      worst: pick(series, (r) => r.cons, (a, b) => a > b),
      cheapest: pick(rows, (r) => r.pricePerLiter, (a, b) => a < b),
      priciest: pick(rows, (r) => r.pricePerLiter, (a, b) => a > b),
      since: rows.length ? rows[0].date : null
    };
  }
  function consumptionByMonth(fuels) {
    const map = /* @__PURE__ */ new Map();
    for (const r of withConsumption(fuels)) {
      if (r.cons == null) continue;
      const key = r.date.slice(0, 7);
      const m = map.get(key) || { liters: 0, km: 0 };
      m.liters += r.segLiters;
      m.km += r.segKm;
      map.set(key, m);
    }
    return [...map.keys()].sort().map((key) => {
      const m = map.get(key);
      return { month: key, consumption: m.liters / m.km * 100, km: m.km };
    });
  }
  function cost(f) {
    return f.liters * f.pricePerLiter;
  }
  function completeFill({ liters, pricePerLiter, total }) {
    const ok = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
    if (ok(liters) && ok(pricePerLiter)) return { liters, pricePerLiter, total: round(liters * pricePerLiter, 2) };
    if (ok(liters) && ok(total)) return { liters, pricePerLiter: round(total / liters, 3), total };
    if (ok(pricePerLiter) && ok(total)) return { liters: round(total / pricePerLiter, 2), pricePerLiter, total };
    return null;
  }
  var round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
  function parseNumber(text, kind = "decimal") {
    const s = String(text != null ? text : "").trim().replace(/\s/g, "");
    if (!s) return NaN;
    if (kind === "km") return Number(s.replace(/\./g, "").replace(",", "."));
    return Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
  }
  var HIGH_CONSUMPTION = 0.15;
  function consumptionCheck(fuels) {
    const series = withConsumption(fuels).filter((r) => r.cons != null);
    if (series.length < 4) return { state: "none", last: null, base: null, diff: null };
    const last = series[series.length - 1];
    const before = series.slice(0, -1);
    const base = before.reduce((a, r) => a + r.segLiters, 0) / before.reduce((a, r) => a + r.segKm, 0) * 100;
    const diff = (last.cons / base - 1) * 100;
    return { state: diff > HIGH_CONSUMPTION * 100 ? "high" : "ok", last: last.cons, base, diff };
  }
  function distanceSince(fuels, km, excludeId) {
    if (!(km > 0)) return null;
    const before = sortFuels(fuels.filter((f) => f.id !== excludeId && f.km < km));
    if (!before.length) return null;
    const last = before[before.length - 1];
    const lastFull = [...before].reverse().find((f) => f.full) || null;
    return { last, sinceLast: km - last.km, lastFull, sinceFull: lastFull ? km - lastFull.km : null };
  }

  // ../../t3-hub/js/logic/diagnose.js
  var NOT_POSSIBLE = "nichtmoeglich";
  var NOT_POSSIBLE_REASONS = [
    { id: "tool", label: "Werkzeug fehlt" },
    { id: "person", label: "Zweite Person fehlt" },
    { id: "access", label: "Ich komme nicht an die Stelle" },
    { id: "unsure", label: "Das traue ich mir nicht zu" },
    { id: "unclear", label: "Ergebnis unklar" }
  ];
  var reasonLabel = (id) => {
    var _a;
    return ((_a = NOT_POSSIBLE_REASONS.find((r) => r.id === id)) == null ? void 0 : _a.label) || "";
  };
  function parseValue(text) {
    const t = String(text != null ? text : "").trim().replace(",", ".");
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  function appliesTo(tree, identity) {
    const s = tree.scope;
    if (!identity || identity.model !== s.model) return { ok: false, why: "other" };
    if (!identity.code) return { ok: false, why: "nocode" };
    if (identity.familyId === s.familyId && identity.code === s.code) return { ok: true, why: "" };
    return { ok: false, why: "other" };
  }
  var lastEntry = (session, id) => {
    for (let i = session.history.length - 1; i >= 0; i--) if (session.history[i].node === id) return session.history[i];
    return null;
  };
  function flagsOf(tree, session) {
    var _a, _b;
    const flags = /* @__PURE__ */ new Set();
    for (const e of session.history) {
      const a = (_b = (_a = tree.nodes[e.node]) == null ? void 0 : _a.answers) == null ? void 0 : _b.find((x) => x.id === e.answer);
      ((a == null ? void 0 : a.flags) || []).forEach((f) => flags.add(f));
    }
    return flags;
  }
  function check(cond, tree, session, flags = flagsOf(tree, session)) {
    if (!cond) return true;
    if (cond.all) return cond.all.every((c) => check(c, tree, session, flags));
    if (cond.any) return cond.any.some((c) => check(c, tree, session, flags));
    if (cond.not) return !check(cond.not, tree, session, flags);
    if (cond.flag) return flags.has(cond.flag);
    if (cond.visited) return !!lastEntry(session, cond.visited);
    if (cond.answered) {
      const e = lastEntry(session, cond.answered);
      return !!e && e.answer !== NOT_POSSIBLE;
    }
    if (cond.node) {
      const e = lastEntry(session, cond.node);
      if (!e) return false;
      return [].concat(cond.is).includes(e.answer);
    }
    return false;
  }
  function resolve(spec, tree, session) {
    if (typeof spec === "string") return spec;
    if (Array.isArray(spec)) {
      const flags = flagsOf(tree, session);
      const rule = spec.find((r) => check(r.when, tree, session, flags));
      return rule ? rule.to : null;
    }
    return null;
  }
  function startSession(tree, identity, { id, vehicleId, today, now = (/* @__PURE__ */ new Date()).toISOString() }) {
    return {
      id,
      vehicleId,
      caseId: tree.id,
      treeVersion: tree.version,
      identity: {
        model: identity.model,
        year: identity.year,
        familyId: identity.familyId,
        family: identity.family ? identity.family.label : "",
        code: identity.code,
        fuel: identity.fuel,
        gearbox: identity.gearboxLabel || ""
      },
      date: today,
      startedAt: now,
      updatedAt: now,
      status: "running",
      current: tree.start,
      history: [],
      result: null
    };
  }
  function arrive(tree, session, nodeId, now) {
    let id = nodeId;
    let node = tree.nodes[id];
    if (!node) throw new Error("Unbekannter Knoten: " + id);
    if (node.end && node.requires && !node.requires.every((c) => check(c, tree, session))) {
      id = node.elseEnd || "END_OPEN";
      node = tree.nodes[id];
    }
    return { ...session, current: id, status: node.end ? "finished" : "running", result: node.end ? id : null, updatedAt: now };
  }
  var currentNode = (tree, session) => tree.nodes[session.current];
  function answerNode(tree, session, answerId, values = {}, now = (/* @__PURE__ */ new Date()).toISOString()) {
    var _a;
    const node = currentNode(tree, session);
    const ans = (_a = node == null ? void 0 : node.answers) == null ? void 0 : _a.find((a) => a.id === answerId);
    if (!ans || node.end) throw new Error("Antwort passt nicht zum Knoten");
    const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== void 0 && v !== ""));
    const entry = { node: node.id, answer: answerId, ...Object.keys(clean).length ? { values: clean } : {}, at: now };
    const next = { ...session, history: [...session.history, entry] };
    return arrive(tree, next, resolve(ans.next, tree, next), now);
  }
  function markNotPossible(tree, session, reason, now = (/* @__PURE__ */ new Date()).toISOString()) {
    const node = currentNode(tree, session);
    if (!node || node.end) throw new Error("Hier gibt es keine Prüfung");
    const entry = { node: node.id, answer: NOT_POSSIBLE, reason, at: now };
    const next = { ...session, history: [...session.history, entry] };
    return arrive(tree, next, resolve(node.fallback, tree, next) || "END_OPEN", now);
  }
  function goBack(tree, session, now = (/* @__PURE__ */ new Date()).toISOString()) {
    if (!session.history.length) return session;
    const history2 = session.history.slice(0, -1);
    const prev = session.history[session.history.length - 1];
    return { ...session, history: history2, current: prev.node, status: "running", result: null, updatedAt: now };
  }
  var abandon = (session, now = (/* @__PURE__ */ new Date()).toISOString()) => session.status === "running" ? { ...session, status: "abandoned", updatedAt: now } : session;
  function suggestAnswer(node, values) {
    const s = node.suggest;
    if (!s || node.source !== "A") return null;
    const v = parseValue(values == null ? void 0 : values[s.input]);
    if (v === null) return null;
    return v >= s.gte ? s.yes : s.no;
  }
  var checksDone = (tree, session) => session.history.filter((e) => {
    var _a;
    return e.answer !== NOT_POSSIBLE && ((_a = tree.nodes[e.node]) == null ? void 0 : _a.kind) !== "action";
  }).length;
  var fmt = (n) => String(n).replace(".", ",");
  var isOpen = (session, id) => {
    var _a;
    return ((_a = lastEntry(session, id)) == null ? void 0 : _a.answer) === NOT_POSSIBLE;
  };
  function summary(tree, session) {
    var _a;
    const identity = session.identity;
    const checked = [];
    const actions = [];
    const measurements = [];
    const used = /* @__PURE__ */ new Set();
    for (const e of session.history) {
      const node = tree.nodes[e.node];
      if (!node) continue;
      const ans = (_a = node.answers) == null ? void 0 : _a.find((a) => a.id === e.answer);
      if (e.answer !== NOT_POSSIBLE) {
        used.add(node.id);
        (node.kind === "action" ? actions : checked).push({ node: node.id, text: (ans == null ? void 0 : ans.log) || node.short, tone: (ans == null ? void 0 : ans.tone) || "neutral" });
      }
      for (const input of node.inputs || []) {
        if (e.values && e.values[input.id] !== void 0) {
          measurements.push({ node: node.id, label: input.logLabel || input.label, value: "".concat(fmt(e.values[input.id])).concat(input.unit ? " " + input.unit : ""), source: input.source || node.source });
        }
      }
    }
    const open = [];
    for (const e of session.history) {
      const node = tree.nodes[e.node];
      if (e.answer === NOT_POSSIBLE && isOpen(session, e.node) && !open.some((o) => o.node === e.node)) {
        open.push({ node: e.node, text: node.short, reason: reasonLabel(e.reason) });
      }
    }
    const end = session.status === "finished" ? tree.nodes[session.current] : null;
    const next = [];
    if (end == null ? void 0 : end.next) next.push(...end.next);
    if (session.status === "running") next.push("Als Nächstes: ".concat(tree.nodes[session.current].short));
    const likely = ((end == null ? void 0 : end.likely) || []).map((id) => {
      var _a2;
      return (_a2 = tree.suspects.find((s) => s.id === id)) == null ? void 0 : _a2.label;
    }).filter(Boolean);
    const notProven = tree.suspects.filter((s) => !((end == null ? void 0 : end.likely) || []).includes(s.id)).map((s) => s.label);
    const flags = [...flagsOf(tree, session)].map((f) => {
      var _a2;
      return (_a2 = tree.flags) == null ? void 0 : _a2[f];
    }).filter(Boolean);
    const provisional = [...used].some((id) => ["B", "C"].includes(tree.nodes[id].source)) || end && ["B", "C"].includes(end.source);
    return {
      title: tree.title,
      date: session.date,
      status: session.status,
      identity,
      checked,
      actions,
      measurements,
      open,
      next,
      result: end ? { id: end.id, kind: end.kind, title: end.title, text: end.text, notThis: end.notThis || [], provisional: !!end.provisional } : null,
      likely,
      notProven,
      notes: flags,
      provisionalNote: provisional ? "Einige Prüfungen und Werte sind noch nicht am VW-Originalleitfaden bestätigt und gelten vorläufig." : ""
    };
  }
  function identityText(identity) {
    return [identity.model, identity.year ? "Baujahr ".concat(identity.year) : "", identity.family, identity.code ? "Kennbuchstabe ".concat(identity.code) : "", identity.fuel, identity.gearbox].filter(Boolean).join(" · ");
  }
  function summaryText(sm, formatDate = (d) => d) {
    const L = [];
    const list2 = (head, items) => {
      if (items.length) {
        L.push("", head, ...items.map((x) => "- " + x));
      }
    };
    L.push("T3 Hub – Diagnoseprotokoll", sm.title, "Datum: ".concat(formatDate(sm.date)), "Fahrzeug: ".concat(identityText(sm.identity)));
    if (sm.result) L.push("", "Ergebnis: ".concat(sm.result.title), sm.result.text, ...sm.result.notThis.length ? sm.result.notThis.map((t) => "Nicht tun: " + t) : []);
    else L.push("", sm.status === "abandoned" ? "Diagnose vorzeitig beendet, ohne Ergebnis." : "Diagnose läuft noch.");
    list2("Geprüft", sm.checked.map((c) => c.text));
    list2("Maßnahmen", sm.actions.map((c) => c.text));
    list2("Messwerte", sm.measurements.map((m) => "".concat(m.label, ": ").concat(m.value)));
    list2("Noch offen", [...sm.open.map((o) => "".concat(o.text).concat(o.reason ? " (" + o.reason + ")" : "")), ...sm.next]);
    if (sm.likely.length) list2("Wahrscheinlich, aber nicht bewiesen", sm.likely);
    list2("Noch nicht nachgewiesen", sm.notProven);
    list2("Hinweise", [...sm.notes, ...sm.provisionalNote ? [sm.provisionalNote] : []]);
    return L.join("\n");
  }

  // ../../t3-hub/js/data/diagnosen/mv-no-start.js
  var is = (node, answer) => ({ node, is: answer });
  var ANY_FINGER = { any: [is("Z3a", "dreht"), is("Z6c", "dreht")] };
  var MV_NO_START = {
    id: "mv-no-start",
    version: 1,
    title: "Motor dreht, springt nicht an",
    intro: "Wir grenzen jetzt Schritt für Schritt ein, warum dein T3 nicht startet. Du siehst immer nur eine Prüfung. Die nächste ergibt sich aus deiner Antwort.",
    scope: { model: "VW T3", familyId: "wbx21", code: "MV" },
    scopeText: "VW T3 · 2,1 l Wasserboxer · Kennbuchstabe MV · Digifant",
    start: "G1",
    rule: "T3 Hub rät kein Bauteil zum Tauschen. Erst wenn die Prüfungen ein Bauteil eingrenzen, wird es genannt – und auch dann nur als wahrscheinlich.",
    areas: {
      G: { label: "Grundcheck" },
      Z: {
        label: "Zündanlage",
        safety: [
          "Die Zündanlage erzeugt Hochspannung. Prüfgeräte nur bei Zündung AUS anschließen.",
          "Beim Anlassen keine Hochspannungsteile berühren. Keine Zündkerze in der Hand gegen Masse halten.",
          "Kein Funke in der Nähe von Kraftstoff oder Kraftstoffdampf.",
          "Abstand zu Riemen, Riemenscheiben und Lüfter. Anlassen durch eine zweite Person, immer nur wenige Sekunden."
        ]
      },
      K: {
        label: "Kraftstoff",
        safety: [
          "Kraftstoff ist hochentzündlich und steht unter Druck. Nicht rauchen, keine Funken, keine offene Flamme, Feuerlöscher bereit.",
          "Keine Leitung am heißen Motor öffnen. Austretenden Kraftstoff auffangen.",
          "Unter dem Fahrzeug nur arbeiten, wenn es auf Rädern, Rampen oder Unterstellböcken steht – nie nur auf dem Wagenheber.",
          "Bei sichtbarem Leck: STOPP, nicht weiter starten."
        ]
      },
      E: { label: "Einspritzung" },
      M: { label: "Mechanik" }
    },
    flags: {
      startRpmUnclear: "Die Startdrehzahl war unklar. Zu langsames Durchdrehen kann Zünd- und Einspritzbefunde verfälschen, die Befunde gelten unter Vorbehalt.",
      tankWasEmpty: "Der Tank war leer oder fast leer (wichtig für Pumpe, Filter und Verschmutzung).",
      tankUnknown: "Die Kraftstoffmenge ist unbekannt geblieben.",
      recentWork: "Vor dem Fehler wurde am Fahrzeug gearbeitet. Der bearbeitete Bereich ist Priorität, aber noch kein Beweis."
    },
    // Bauteile, die der Baum nie ohne Prüfkette als Ursache nennt. „Noch nicht nachgewiesen“ im Protokoll.
    suspects: [
      { id: "hallgeber", label: "Hallgeber defekt" },
      { id: "zuendspule", label: "Zündspule defekt" },
      { id: "steuergeraet", label: "Steuergerät defekt" },
      { id: "pumpe", label: "Kraftstoffpumpe defekt" },
      { id: "ventile", label: "Einspritzventile defekt" },
      { id: "regler", label: "Kraftstoffdruckregler defekt" }
    ],
    nodes: {
      // ---------- 1. Grundcheck ----------
      G1: {
        id: "G1",
        area: "G",
        source: "Q",
        title: "Dreht der Motor normal durch?",
        short: "Motor dreht normal durch",
        where: "Fahrersitz, beim Startversuch (Geräusch von hinten)",
        tools: [],
        how: ["Mache einen Startversuch von höchstens einigen Sekunden.", "Klingt das Durchdrehen zügig und gleichmäßig wie bei einem normalen Start?"],
        help: "Normal ist zügig und gleichmäßig. Langsam, nur Klicken oder gar nichts ist nicht normal.",
        answers: [
          { id: "normal", label: "Dreht normal durch", meaning: "Der Anlasser arbeitet. Weiter mit der Suche.", next: "G2", tone: "ok", log: "Motor dreht normal durch" },
          { id: "schwach", label: "Dreht langsam, nur Klicken oder gar nicht", meaning: "Dann passt dieser Diagnoseweg nicht.", next: "END_G1_STARTER", tone: "issue", log: "Motor dreht nicht normal durch" },
          { id: "unsicher", label: "Bin unsicher", meaning: "Wir machen weiter, merken uns aber, dass die Startdrehzahl unklar war.", next: "G2", flags: ["startRpmUnclear"], tone: "neutral", log: "Startdrehzahl unklar" }
        ],
        fallback: [{ to: "G2" }]
      },
      G2: {
        id: "G2",
        area: "G",
        source: "Q",
        title: "Ist genug Kraftstoff im Tank?",
        short: "Kraftstoffmenge im Tank",
        where: "Tankanzeige und deine eigenen Tankdaten",
        tools: [],
        how: ["Lies die Anzeige ab und vergleiche sie mit der letzten bekannten Tankmenge.", "Verlasse dich nicht blind auf die Tankanzeige allein."],
        answers: [
          { id: "genug", label: "Sicher genug", meaning: "Der Tank ist kein Grund.", next: "G3", tone: "ok", log: "Genug Kraftstoff im Tank" },
          { id: "leer", label: "Fast leer oder Anzeige unzuverlässig", meaning: "Erst nachfüllen, dann noch einmal starten.", next: "F_G2", tone: "issue", log: "Tank fast leer oder Anzeige unzuverlässig" },
          { id: "unbekannt", label: "Weiß ich nicht", meaning: "Die Kraftstoffmenge bleibt offen und wird später noch einmal gefragt.", next: "G3", flags: ["tankUnknown"], tone: "neutral", log: "Kraftstoffmenge unbekannt" }
        ],
        fallback: [{ to: "G3" }]
      },
      F_G2: {
        id: "F_G2",
        area: "G",
        kind: "action",
        source: "Q",
        title: "Kraftstoff nachfüllen und starten",
        short: "Nachgefüllt und neu gestartet",
        where: "Tankstelle oder Kanister",
        tools: ["Kraftstoff"],
        safety: ["Nicht rauchen, keine Funken, keine offene Flamme."],
        how: ["Fülle Kraftstoff nach.", "Mache einen neuen Startversuch."],
        answers: [
          { id: "laeuft", label: "Motor springt an", meaning: "Dann fehlte Kraftstoff.", next: "END_G2_RUNS", tone: "ok", log: "Nachgefüllt, Motor sprang an" },
          { id: "nicht", label: "Motor springt nicht an", meaning: "Wir suchen weiter. Wir merken uns, dass der Tank leer war.", next: "G3", flags: ["tankWasEmpty"], tone: "neutral", log: "Nachgefüllt, Motor sprang nicht an" }
        ],
        fallback: [{ to: "G3" }]
      },
      G3: {
        id: "G3",
        area: "G",
        source: "Q",
        title: "Batteriespannung notieren",
        short: "Batteriespannung",
        where: "Batteriepole",
        tools: ["Multimeter"],
        how: ["Zündung AUS.", "Multimeter auf Gleichspannung (V DC, bei Handwahl 20-V-Bereich).", "Schwarz an den Minuspol, Rot an den Pluspol. Wert ablesen."],
        target: "Kein Grenzwert. Der Wert ist nur ein Vergleichswert für spätere Messungen.",
        help: "Multimeter einstellen und die Pole erkennen.",
        inputs: [{ id: "v", label: "Batteriespannung", logLabel: "Batterie (Ruhe)", unit: "V", kind: "number" }],
        answers: [
          { id: "notiert", label: "Wert eingetragen", meaning: "Der Wert dient später als Vergleich.", next: "G4", tone: "neutral", log: "Batteriespannung notiert" },
          { id: "nicht", label: "Nicht gemessen", meaning: "Kein Problem, es fehlt nur der Vergleichswert.", next: "G4", tone: "neutral", log: "Batteriespannung nicht gemessen" }
        ],
        fallback: [{ to: "G4" }]
      },
      G4: {
        id: "G4",
        area: "G",
        source: "Q",
        title: "Sichtprüfung und letzte Arbeiten",
        short: "Sichtprüfung Motorraum",
        where: "Motorraum",
        tools: ["Taschenlampe"],
        safety: ["Zündung AUS, Motor kalt oder abgekühlt.", "Bei Kraftstoffgeruch kein Licht mit offener Flamme, keine Funken."],
        how: [
          "Nur schauen und vorsichtig am Stecker rütteln, nichts abziehen.",
          "Stecker am Verteiler (Hallgeber), an der Zündspule, an den Einspritzventilen, am Luftmengenmesser und am Kühlmittel-Temperaturgeber.",
          "Masseleitungen am Motor: fest, nicht abgerissen, nicht stark korrodiert.",
          "Zündkabel fest auf Kappe und Kerzen.",
          "Kraftstoffleitungen: Geruch, feuchte Stellen, Tropfen.",
          "Biss- oder Scheuerspuren an Kabeln.",
          "Wurde vor dem Fehler am Fahrzeug gearbeitet? Wenn ja: wo?"
        ],
        help: "Wo sitzen diese Stecker am Wasserboxer? Eine Bilderhilfe folgt.",
        inputs: [{ id: "arbeit", label: "Falls gearbeitet wurde: wo?", logLabel: "Zuletzt gearbeitet an", kind: "text" }],
        answers: [
          { id: "ok", label: "Alles unauffällig", meaning: "Weiter mit der Zündung.", next: "Z1", tone: "ok", log: "Sichtprüfung unauffällig" },
          { id: "lose", label: "Loser Stecker, lose Masse oder loses Kabel gefunden", meaning: "Sachgerecht befestigen und neu starten.", next: "F_G4", tone: "issue", log: "Loser Stecker, Masse oder Kabel gefunden" },
          { id: "leck", label: "Kraftstoff-Leck", meaning: "STOPP. Nicht weiter starten.", next: "END_G4_LEAK", tone: "issue", log: "Kraftstoff-Leck gesehen" },
          { id: "arbeiten", label: "Kürzlich wurde am Fahrzeug gearbeitet", meaning: "Der bearbeitete Bereich bekommt Vorrang. Das ist eine Priorität, kein Beweis.", next: "Z1", flags: ["recentWork"], tone: "neutral", log: "Kürzlich Arbeiten am Fahrzeug" }
        ],
        fallback: [{ to: "Z1" }]
      },
      F_G4: {
        id: "F_G4",
        area: "G",
        kind: "action",
        source: "Q",
        title: "Befestigen und neu starten",
        short: "Befestigt und neu gestartet",
        where: "Stelle, an der du etwas Loses gefunden hast",
        tools: [],
        safety: ["Zündung AUS beim Befestigen."],
        how: ["Befestige den gefundenen Stecker, die Masse oder das Kabel sachgerecht.", "Mache einen Startversuch."],
        answers: [
          { id: "laeuft", label: "Motor springt an", meaning: "Der Befund wird im Protokoll festgehalten.", next: "END_G4_FIXED", tone: "ok", log: "Befestigt, Motor sprang an" },
          { id: "nicht", label: "Motor springt nicht an", meaning: "Wir suchen weiter mit der Zündung.", next: "Z1", tone: "neutral", log: "Befestigt, Motor sprang nicht an" }
        ],
        fallback: [{ to: "Z1" }]
      },
      // ---------- 2. Zündanlage ----------
      Z1: {
        id: "Z1",
        area: "Z",
        source: "Q",
        level: "basic",
        title: "Zündfunken prüfen",
        short: "Zündfunke an einer Kerze",
        where: "Motorraum → ein Zündkabel am Zündkerzenstecker",
        tools: ["Kfz-Zündfunkenprüfer (mit Massekabel)", "zweite Person zum Anlassen"],
        safety: ["Nur einen Zündfunkenprüfer verwenden. Keine improvisierte offene Funkenstrecke, keine Kerze in der Hand gegen Masse halten."],
        how: [
          "Zündung AUS.",
          "Einen Kerzenstecker abziehen (am Stecker, nicht am Kabel). Prüfer laut Herstelleranleitung zwischen Stecker und Kerze bzw. mit Massekabel an Motormasse anschließen.",
          "Prüfer so ablegen, dass er nicht an bewegliche Teile kommt.",
          "Zweite Person startet wenige Sekunden.",
          "Prüferlampe bzw. Funkenstrecke beobachten. Zündung AUS."
        ],
        target: "Regelmäßiger Funke im Takt.",
        help: "Zündfunkenprüfer anschließen und Kerzenstecker richtig abziehen.",
        answers: [
          { id: "funke", label: "Funke regelmäßig", meaning: "Hochspannung erreicht diesen Zylinder. Nicht belegt: Zündzeitpunkt, Funkenstärke unter Kompression, andere Zylinder.", next: "K1", tone: "ok", log: "Zündfunke an einer Kerze vorhanden" },
          { id: "schwach", label: "Funke schwach oder unregelmäßig", meaning: "Wir vergleichen direkt an der Zündspule.", next: "Z2", tone: "issue", log: "Zündfunke schwach oder unregelmäßig" },
          { id: "keiner", label: "Kein Funke", meaning: "Wir vergleichen direkt an der Zündspule.", next: "Z2", tone: "issue", log: "Kein Zündfunke festgestellt" }
        ],
        fallback: [{ to: "K1" }]
      },
      Z2: {
        id: "Z2",
        area: "Z",
        source: "Q",
        level: "basic",
        title: "Kommt Hochspannung direkt aus der Zündspule?",
        short: "Funke am Mittelkabel (Zündspule)",
        where: "Mittleres Zündkabel (Klemme 4, von der Spule zur Verteilerkappe)",
        tools: ["Kfz-Zündfunkenprüfer mit Massekabel", "zweite Person"],
        safety: ["Nur Zündfunkenprüfer, keine offene Funkenstrecke."],
        how: [
          "Zündung AUS.",
          "Mittleres Kabel aus der Verteilerkappe ziehen. Die Spulenseite bleibt stecken.",
          "Kabelende in den Prüfer, Prüfer an Motormasse.",
          "Kurz anlassen lassen und beobachten."
        ],
        target: "Funke vorhanden ja oder nein. „Kein Funke“ schließt das Kabel Klemme 4 mit ein: Spule, Ansteuerung, Versorgung oder dieses Kabel.",
        help: "Welches ist das mittlere Kabel? Eine Bilderhilfe folgt.",
        answers: [
          { id: "funke", label: "Funke vorhanden", meaning: "Der Fehler liegt hinter der Spule, in der Hochspannungsverteilung.", next: "Z3a", tone: "ok", log: "Funke direkt an der Zündspule vorhanden" },
          { id: "keiner", label: "Kein Funke", meaning: "Der Fehler liegt bei der Hochspannungserzeugung oder davor.", next: "Z4", tone: "issue", log: "Kein Funke direkt an der Zündspule" }
        ],
        fallback: [{ to: "Z4" }]
      },
      Z3a: {
        id: "Z3a",
        area: "Z",
        source: "Q",
        title: "Dreht der Verteilerfinger beim Anlassen?",
        short: "Verteilerfinger dreht",
        where: "Verteiler",
        tools: ["Taschenlampe", "Zündfunkenprüfer", "zweite Person"],
        safety: ["Motor abgekühlt.", "Beim Anlassen mit abgenommener Kappe steckt das Mittelkabel im geerdeten Funkenprüfer, nie lose."],
        how: ["Verteilerkappe abnehmen.", "Kurz anlassen lassen und den Finger beobachten."],
        help: "Verteilerkappe abnehmen und Kriechspuren erkennen.",
        answers: [
          { id: "dreht", label: "Finger dreht sich", meaning: "Der Verteilerantrieb ist in Ordnung. Weiter mit Kappe und Finger.", next: "Z3b", tone: "ok", log: "Verteilerfinger dreht beim Anlassen" },
          { id: "nicht", label: "Finger dreht sich nicht", meaning: "Dann dreht auch der Hallgeber nicht. Hallgeber und Steuergerät sind dann nicht verdächtig.", next: "END_M3", tone: "issue", log: "Verteilerfinger dreht nicht" }
        ],
        fallback: [{ to: "END_OPEN" }]
      },
      Z3b: {
        id: "Z3b",
        area: "Z",
        source: "Q",
        title: "Verteilerkappe und Finger ansehen",
        short: "Verteilerkappe und Finger",
        where: "Verteilerkappe und Verteilerfinger, von innen",
        tools: ["Taschenlampe"],
        how: ["Innen auf Risse, Brandspuren, Kriechspuren, Feuchtigkeit und Korrosion schauen."],
        answers: [
          { id: "ok", label: "Nichts Auffälliges", meaning: "Weiter mit den Zündkabeln.", next: "Z3c", tone: "ok", log: "Verteilerkappe und Finger unauffällig" },
          { id: "schaden", label: "Sichtbarer Schaden", meaning: "Der Schaden ist der Nachweis. Das Teil wird erneuert.", next: "F_Z3_PART", tone: "issue", log: "Schaden an Verteilerkappe oder Finger" }
        ],
        fallback: [{ to: "END_OPEN" }]
      },
      Z3c: {
        id: "Z3c",
        area: "Z",
        source: "Q",
        title: "Zündkabel ansehen",
        short: "Zündkabel",
        where: "Zündkabel zwischen Verteilerkappe und Kerzen",
        tools: ["Taschenlampe"],
        how: ["Sitz an Kappe und Kerzen, Risse, Feuchtigkeit, Marderschaden.", "Reihenfolge der Kabel: nicht vertauscht? Zündfolge 1-4-3-2."],
        target: "Zündfolge 1-4-3-2 (vorläufig, noch nicht am Original geprüft). Widerstandswerte der Kabel sind ungeklärt, deshalb keine Messung als Grenze.",
        answers: [
          { id: "ok", label: "Nichts Auffälliges", meaning: "Weiter mit den Zündkerzen.", next: "Z3d", tone: "ok", log: "Zündkabel unauffällig" },
          { id: "schaden", label: "Sichtbarer Schaden", meaning: "Der Schaden ist der Nachweis. Das Kabel wird erneuert.", next: "F_Z3_PART", tone: "issue", log: "Schaden an einem Zündkabel" },
          { id: "vertauscht", label: "Kabel vertauscht", meaning: "Zuordnung nach Leitfaden prüfen, nicht blind umstecken.", next: "F_Z3_CABLE", tone: "issue", log: "Zündkabel vertauscht" }
        ],
        fallback: [{ to: "END_OPEN" }]
      },
      Z3d: {
        id: "Z3d",
        area: "Z",
        source: "Q",
        title: "Zündkerzen ansehen",
        short: "Zündkerzen",
        where: "Zündkerzen an den Zylinderköpfen",
        tools: ["Zündkerzenschlüssel", "Taschenlampe"],
        safety: ["Motor kalt. Kerzen einzeln herausnehmen, Kabel markieren."],
        how: ["Zustand ansehen: verrußt, nass, beschädigt, Elektroden in Ordnung?"],
        target: "Elektrodenabstand ca. 0,7 mm (vorläufig, noch nicht am Original geprüft).",
        help: "Zündkerzen am Wasserboxer aus- und einbauen und das Kerzenbild deuten.",
        answers: [
          { id: "ok", label: "Nichts Auffälliges", meaning: "Im Verteilerweg ist nichts sichtbar.", next: "END_Z3_NOTHING", tone: "ok", log: "Zündkerzen unauffällig" },
          { id: "schaden", label: "Kerze beschädigt", meaning: "Der Schaden ist der Nachweis. Die Kerze wird erneuert.", next: "F_Z3_KERZE", tone: "issue", log: "Beschädigte Zündkerze" }
        ],
        fallback: [{ to: "END_OPEN" }]
      },
      F_Z3_PART: {
        id: "F_Z3_PART",
        area: "Z",
        kind: "action",
        source: "Q",
        title: "Beschädigtes Teil erneuern",
        short: "Beschädigtes Teil erneuert",
        where: "Verteilerkappe, Finger oder Zündkabel",
        tools: [],
        safety: ["Zündung AUS."],
        how: ["Erneuere das Teil mit sichtbarem Schaden.", "Danach prüfen wir den Zündfunken noch einmal."],
        answers: [{ id: "erneuert", label: "Erneuert – Zündfunke noch einmal prüfen", meaning: "Wir beginnen die Zündfunkenprüfung neu.", next: "Z1", tone: "neutral", log: "Beschädigtes Teil erneuert" }],
        fallback: [{ to: "Z1" }]
      },
      F_Z3_CABLE: {
        id: "F_Z3_CABLE",
        area: "Z",
        kind: "action",
        source: "Q",
        title: "Kabelzuordnung prüfen",
        short: "Kabelzuordnung geprüft",
        where: "Verteilerkappe und Kerzen",
        tools: [],
        safety: ["Zündung AUS."],
        how: ["Prüfe die Zuordnung der Kabel nach dem Reparaturleitfaden. Nicht blind umstecken.", "Danach prüfen wir den Zündfunken noch einmal."],
        answers: [{ id: "geprueft", label: "Geprüft – Zündfunke noch einmal prüfen", meaning: "Wir beginnen die Zündfunkenprüfung neu.", next: "Z1", tone: "neutral", log: "Kabelzuordnung geprüft" }],
        fallback: [{ to: "Z1" }]
      },
      F_Z3_KERZE: {
        id: "F_Z3_KERZE",
        area: "Z",
        kind: "action",
        source: "Q",
        title: "Beschädigte Zündkerze erneuern",
        short: "Zündkerze erneuert",
        where: "Zündkerzen an den Zylinderköpfen",
        tools: ["Zündkerzenschlüssel"],
        safety: ["Motor kalt, Zündung AUS."],
        how: ["Erneuere die beschädigte Kerze. In der App gibt es dafür eine Anleitung.", "Danach prüfen wir den Zündfunken noch einmal."],
        guide: "zuendkerzen",
        logTitle: "Zündkerze erneuert",
        answers: [{ id: "erneuert", label: "Erneuert – Zündfunke noch einmal prüfen", meaning: "Wir beginnen die Zündfunkenprüfung neu.", next: "Z1", tone: "neutral", log: "Beschädigte Zündkerze erneuert" }],
        fallback: [{ to: "Z1" }]
      },
      Z4: {
        id: "Z4",
        area: "Z",
        source: "B",
        level: "basic",
        title: "Versorgung der Zündspule prüfen (Klemme 15)",
        short: "Versorgung Zündspule (Klemme 15)",
        where: "Zündspule, Anschluss mit der Bezeichnung „15“. Der Stecker bleibt aufgesteckt.",
        tools: ["Multimeter", "dünne Messspitze", "zweite Person (optional)"],
        safety: ["Messspitze so anlegen, dass kein Kurzschluss entsteht."],
        how: [
          "Multimeter auf V DC (20-V-Bereich).",
          "Schwarz an blanke Motormasse oder Batterie-Minus, Rot an Klemme 15 der Spule.",
          "Zündung EIN, Motor nicht starten. Wert ablesen.",
          "Optional mit zweiter Person: während des Anlassens ablesen. Bleibt die Spannung da oder fällt sie auf null?"
        ],
        target: "Etwa Batteriespannung bei Zündung EIN (vorläufig). Es gibt keinen belegten Grenzwert für die zulässige Abweichung. Die App zeigt deinen Batteriewert daneben.",
        help: "Klemme 15 an der Spule finden und die Messspitze ohne Kurzschluss anlegen.",
        inputs: [{ id: "v", label: "Klemme 15, Zündung EIN", logLabel: "Zündspule Klemme 15", unit: "V", kind: "number", compare: { node: "G3", input: "v", label: "Batterie bei der Grundprüfung" } }],
        answers: [
          { id: "ok", label: "Etwa Batteriespannung, beim Anlassen bleibt sie", meaning: "Die Versorgung ist da. Weiter mit dem Hallgeber.", next: "Z5", tone: "ok", log: "Versorgung Zündspule vorhanden, auch beim Anlassen" },
          { id: "ok-ein", label: "Etwa Batteriespannung bei Zündung EIN, beim Anlassen nicht gemessen", meaning: "Die Versorgung ist bei Zündung EIN da. Beim Anlassen bleibt sie offen.", next: "Z5", tone: "ok", log: "Versorgung Zündspule bei Zündung EIN vorhanden, beim Anlassen nicht geprüft" },
          { id: "fehlt", label: "0 V oder deutlich unter dem Batteriewert", meaning: "Die Versorgung der Zündspule fehlt.", next: "END_Z4", tone: "issue", log: "Versorgung Zündspule fehlt oder zu niedrig" },
          { id: "faellt", label: "Spannung fällt nur beim Anlassen weg", meaning: "Die Versorgung bricht beim Startvorgang weg.", next: "END_Z4_START", tone: "issue", log: "Spannung Zündspule fällt beim Anlassen weg" }
        ],
        fallback: [{ to: "Z5" }]
      },
      Z5: {
        id: "Z5",
        area: "Z",
        source: "A",
        level: "basic",
        title: "Spannungsversorgung des Hallgebers messen",
        short: "Hallgeber-Versorgung",
        where: "Dreipoliger Stecker am Hallgeber (seitlich am Verteiler), kabelbaumseitig",
        tools: ["Multimeter", "dünne Messspitzen"],
        safety: ["Zündung AUS beim Abziehen und Aufstecken. Stecker am Stecker abziehen, nicht am Kabel."],
        how: [
          "Zündung AUS. Stecker vom Hallgeber abziehen.",
          "Multimeter auf V DC.",
          "Messspitzen an die beiden äußeren Kontakte des kabelbaumseitigen Steckers. Der mittlere Kontakt bleibt frei.",
          "Zündung EIN, Motor nicht starten. Wert ablesen. Bei einem Minuszeichen zählt der Betrag.",
          "Zündung AUS, Stecker wieder fest aufstecken."
        ],
        target: "Mindestens 10 V zwischen den äußeren Kontakten, Zündung EIN, Stecker abgezogen.",
        help: "Hallgeberstecker finden, Kontakte nicht aufbiegen.",
        suggest: { input: "v", gte: 10, yes: "ok", no: "low" },
        inputs: [{ id: "v", label: "Spannung zwischen den äußeren Kontakten", logLabel: "Hallgeber-Versorgung", unit: "V", kind: "number" }],
        answers: [
          { id: "ok", label: "10 V oder mehr", meaning: "Die Versorgung erfüllt den VW-Sollwert. Belegt nicht, dass der Hallgeber ein Signal liefert.", next: "Z6", tone: "ok", log: "Hallgeber-Versorgung in Ordnung (mindestens 10 V)" },
          { id: "low", label: "Weniger als 10 V", meaning: "Die Versorgung ist zu niedrig. Sie kommt vom Steuergerät.", next: "END_Z5_LOW", tone: "issue", log: "Hallgeber-Versorgung zu niedrig (unter 10 V)" }
        ],
        fallback: [{ to: "Z6" }]
      },
      Z6: {
        id: "Z6",
        area: "Z",
        source: "B",
        level: "basic",
        title: "Hallgeber-Signal beim Anlassen prüfen",
        short: "Hallgeber-Signal",
        where: "Hallgeberstecker, aufgesteckt, Gummitülle zurückgeschoben, von hinten kontaktiert",
        tools: ["LED-Diodenprüflampe für Kfz-Elektronik (oder Prüf-LED mit Vorwiderstand)", "Rückseiten-Prüfnadeln", "Zündfunkenprüfer", "zweite Person"],
        safety: [
          "Keine normale Glühlampen-Prüflampe: Sie zieht zu viel Strom für empfindliche Signalleitungen.",
          "Das Mittelkabel (Klemme 4) in den geerdeten Zündfunkenprüfer stecken, damit die Spule nicht offen feuert."
        ],
        how: [
          "Zündung AUS.",
          "Mittelkabel (Klemme 4) aus der Verteilerkappe ziehen und in den geerdeten Funkenprüfer stecken.",
          "LED-Prüflampe zwischen den mittleren Kontakt (Signal) und einen äußeren Kontakt anschließen.",
          "Zweite Person startet wenige Sekunden. LED beobachten."
        ],
        target: "Die LED flackert oder blinkt während des Anlassens. Welcher äußere Kontakt und welche LED-Polarität laut VW gelten, ist noch nicht eindeutig geklärt.",
        help: "Rückseitig kontaktieren. LED-Prüflampe und Glühlampe unterscheiden.",
        answers: [
          { id: "led", label: "LED flackert", meaning: "Der Hallgeber liefert bei dieser Prüfung ein Schaltsignal.", next: "Z7", tone: "ok", log: "Hallgeber liefert ein Signal (LED flackert)" },
          {
            id: "kein",
            label: "LED dauerhaft an oder aus",
            meaning: "Erst klären, ob der Verteilerfinger sich dreht, dann den Stecker prüfen.",
            next: [{ when: is("Z3a", "nicht"), to: "END_M3" }, { when: { answered: "Z3a" }, to: "F_Z6_PLUG" }, { to: "Z6c" }],
            tone: "issue",
            log: "Kein Hallgeber-Signal (LED dauerhaft an oder aus)"
          }
        ],
        fallback: [{ to: "E1" }]
      },
      Z6c: {
        id: "Z6c",
        area: "Z",
        source: "Q",
        title: "Dreht der Verteilerfinger beim Anlassen?",
        short: "Verteilerfinger dreht (bei Hallgeber-Prüfung)",
        where: "Verteiler",
        tools: ["Zündfunkenprüfer", "zweite Person"],
        safety: ["Motor abgekühlt.", "Beim Anlassen mit abgenommener Kappe steckt das Mittelkabel im geerdeten Funkenprüfer, nie lose."],
        how: ["Verteilerkappe abnehmen.", "Kurz anlassen lassen und den Finger beobachten."],
        answers: [
          { id: "dreht", label: "Finger dreht sich", meaning: "Dann prüfen wir den Stecker und wiederholen die Signalprüfung.", next: "F_Z6_PLUG", tone: "ok", log: "Verteilerfinger dreht beim Anlassen" },
          { id: "nicht", label: "Finger dreht sich nicht", meaning: "Dann dreht auch der Hallgeber nicht.", next: "END_M3", tone: "issue", log: "Verteilerfinger dreht nicht" }
        ],
        fallback: [{ to: "END_Z6_OPEN" }]
      },
      F_Z6_PLUG: {
        id: "F_Z6_PLUG",
        area: "Z",
        kind: "action",
        source: "B",
        title: "Stecker prüfen und Signalprüfung wiederholen",
        short: "Hallgeber-Stecker geprüft, Signal erneut geprüft",
        where: "Hallgeberstecker",
        tools: ["LED-Diodenprüflampe", "Rückseiten-Prüfnadeln", "zweite Person"],
        safety: ["Keine Glühlampen-Prüflampe. Mittelkabel weiter im geerdeten Funkenprüfer."],
        how: ["Prüfe, ob der Stecker fest und sauber sitzt.", "Wiederhole die Signalprüfung mit der LED-Prüflampe wie zuvor."],
        answers: [
          { id: "led", label: "LED flackert jetzt", meaning: "Der Hallgeber liefert ein Schaltsignal.", next: "Z7", tone: "ok", log: "Nach Steckerprüfung: Hallgeber-Signal vorhanden" },
          { id: "kein", label: "Weiter kein Signal", meaning: "Kein Signal trotz Versorgung, drehendem Verteiler und geprüftem Stecker.", next: "END_Z6_HALL", tone: "issue", log: "Nach Steckerprüfung weiter kein Hallgeber-Signal" }
        ],
        fallback: [{ to: "END_Z6_OPEN" }]
      },
      Z7: {
        id: "Z7",
        area: "Z",
        source: "B",
        level: "basic",
        title: "Wird die Zündspule angesteuert? (Klemme 1)",
        short: "Ansteuerung Zündspule (Klemme 1)",
        where: "Zündspule, Klemme 15 und Klemme 1, Stecker aufgesteckt",
        tools: ["LED-Diodenprüflampe", "Rückseiten-Prüfnadeln", "zweite Person"],
        safety: ["Keine Glühlampen-Prüflampe. Das Mittelkabel bleibt im geerdeten Funkenprüfer."],
        how: [
          "Zündung AUS. Mittelkabel weiter im geerdeten Funkenprüfer.",
          "LED-Prüflampe zwischen Klemme 15 und Klemme 1 der Spule.",
          "Zweite Person startet kurz. LED beobachten."
        ],
        target: "Die LED flackert beim Anlassen. Ob dieses Verfahren dem VW-Verfahren für den MV entspricht, ist noch nicht bestätigt.",
        help: "Rückseitig kontaktieren. LED-Prüflampe statt Glühlampe.",
        answers: [
          { id: "led", label: "LED flackert", meaning: "Das Steuergerät schaltet die Spule.", next: "Z8", tone: "ok", log: "Zündspule wird angesteuert (LED flackert)" },
          { id: "kein", label: "LED flackert nicht", meaning: "Hallsignal vorhanden, aber keine Ansteuerung der Spule.", next: "END_Z7", tone: "issue", log: "Zündspule wird nicht angesteuert" }
        ],
        fallback: [{ when: { visited: "E1" }, to: "END_OPEN" }, { to: "E1" }]
      },
      Z8: {
        id: "Z8",
        area: "Z",
        source: "B",
        level: "basic",
        title: "Zündspule als Ursache bestätigen",
        short: "Zündspule gegengeprüft",
        where: "Mittleres Zündkabel (Klemme 4) und Zündspule mit Stecker",
        tools: ["bekannt gutes Zündkabel", "Zündfunkenprüfer", "zweite Person"],
        safety: ["Nur Zündfunkenprüfer, keine offene Funkenstrecke."],
        how: [
          "Zuerst das Mittelkabel ausschließen: Sichtprüfung und die Funkenprüfung wie zuvor, aber mit einem bekannt guten Kabel oder direkt am Spulendom.",
          "Danach Spulenstecker und Klemmen auf Korrosion ansehen."
        ],
        target: "Kein Widerstandswert als Grenze: Die Widerstände der Spule sind nur durch ein Forumszitat belegt und werden nicht verwendet.",
        answers: [
          { id: "kabel", label: "Mit gutem Kabel kommt ein Funke", meaning: "Das Mittelkabel war die Ursache.", next: "F_Z8_CABLE", tone: "issue", log: "Mit bekannt gutem Kabel Funke vorhanden" },
          { id: "keiner", label: "Weiter kein Funke", meaning: "Alle Vorprüfungen sind bestanden. Die Spule ist wahrscheinlich die Ursache.", next: "END_Z8_COIL", tone: "issue", log: "Weiter kein Funke trotz Versorgung, Signal und Ansteuerung" }
        ],
        fallback: [{ to: "END_OPEN" }]
      },
      F_Z8_CABLE: {
        id: "F_Z8_CABLE",
        area: "Z",
        kind: "action",
        source: "B",
        title: "Mittelkabel erneuern",
        short: "Mittelkabel erneuert",
        where: "Mittleres Zündkabel (Klemme 4)",
        tools: [],
        safety: ["Zündung AUS."],
        how: ["Erneuere das Mittelkabel.", "Danach prüfen wir den Zündfunken noch einmal."],
        answers: [{ id: "erneuert", label: "Erneuert – Zündfunke noch einmal prüfen", meaning: "Wir beginnen die Zündfunkenprüfung neu.", next: "Z1", tone: "neutral", log: "Mittelkabel erneuert" }],
        fallback: [{ to: "Z1" }]
      },
      // ---------- 3. Kraftstoffversorgung ----------
      K1: {
        id: "K1",
        area: "K",
        source: "Q",
        level: "basic",
        title: "Läuft die Kraftstoffpumpe?",
        short: "Kraftstoffpumpe läuft",
        where: "Im Bereich der Pumpe unter dem Fahrzeug, nahe dem Tank",
        tools: ["zweite Person"],
        safety: ["Nicht unter das Fahrzeug legen, solange es nur auf dem Wagenheber steht. Rampen oder Unterstellböcke verwenden."],
        how: ["Eine Person schaltet die Zündung EIN und startet danach kurz, die andere hört an der Pumpe.", "Frage nur: Ist ein Laufgeräusch zu hören?"],
        target: "Am Pumpenrelais liegt bei Zündung EIN nur etwa 5 Sekunden Spannung an (vorläufig). Deshalb auch beim Anlassen hinhören.",
        help: "Wo sitzt die Pumpe, und wie klingt sie? Sicher unter dem Fahrzeug arbeiten.",
        answers: [
          { id: "laeuft", label: "Pumpe läuft", meaning: "Nicht belegt sind Druck und Fördermenge.", next: "K2", tone: "ok", log: "Kraftstoffpumpe läuft (Geräusch)" },
          { id: "still", label: "Pumpe nicht hörbar", meaning: "Wir prüfen, ob Spannung an der Pumpe ankommt.", next: "K1a", tone: "issue", log: "Kraftstoffpumpe nicht hörbar" }
        ],
        fallback: [{ to: "K2" }]
      },
      K1a: {
        id: "K1a",
        area: "K",
        source: "B",
        level: "basic",
        title: "Kommt Spannung an der Pumpe an?",
        short: "Spannung an der Kraftstoffpumpe",
        where: "Elektrischer Anschluss an der Kraftstoffpumpe",
        tools: ["Multimeter", "Rückseiten-Prüfnadeln", "zweite Person"],
        safety: [
          "Unter dem Fahrzeug nur auf Rädern, Rampen oder Unterstellböcken – nie nur auf dem Wagenheber.",
          "Kabel so führen, dass sie nicht an Rad oder Antrieb kommen.",
          "Nicht unter dem Fahrzeug liegen, während gestartet wird: Messgerät ablegen und nach dem Startversuch ablesen oder eine Messleitungsverlängerung nutzen.",
          "Keine Relaisüberbrückung als Standardschritt."
        ],
        how: ["Multimeter auf V DC an die beiden Anschlüsse der Pumpe (Plus und Minus), Stecker aufgesteckt.", "Zündung EIN bzw. kurz anlassen, Anzeige beobachten."],
        target: "Batteriespannung, solange das Relais die Pumpe einschaltet (vorläufig). Kein belegter Grenzwert.",
        inputs: [{ id: "v", label: "Spannung an der Pumpe", logLabel: "Spannung an der Kraftstoffpumpe", unit: "V", kind: "number" }],
        answers: [
          { id: "da", label: "Spannung da, Pumpe läuft trotzdem nicht", meaning: "Pumpe oder ihre Masse sind wahrscheinlich die Ursache.", next: "END_K1A_PUMP", tone: "issue", log: "Spannung an der Pumpe vorhanden, Pumpe läuft nicht" },
          { id: "keine", label: "Keine Spannung", meaning: "Der Fehler liegt im Weg zur Pumpe, nicht in der Pumpe.", next: "END_K1A_RELAY", tone: "issue", log: "Keine Spannung an der Pumpe" }
        ],
        fallback: [{ to: "END_OPEN" }]
      },
      K2: {
        id: "K2",
        area: "K",
        source: "Q",
        level: "basic",
        title: "Zündkerzenbild nach Startversuchen",
        short: "Zündkerzenbild (nass oder trocken)",
        where: "Zündkerzen an den Zylinderköpfen",
        tools: ["Zündkerzenschlüssel", "Taschenlampe"],
        safety: ["Motor kalt, Zündung AUS.", "Kerzen nur einzeln herausnehmen, Kabel markieren.", "Kraftstoffdampf: keine Funkenquelle in der Nähe."],
        how: ["Nach mehreren normalen Startversuchen eine oder zwei Kerzen herausdrehen und ansehen."],
        target: "„Nass“ beweist weder richtigen Druck noch richtige Menge. Auch ein überfetteter Motor startet nicht.",
        help: "Kerzen am Wasserboxer erreichen und trocken von nass unterscheiden.",
        answers: [
          { id: "nass", label: "Kerze feucht oder nass, riecht nach Kraftstoff", meaning: "Kraftstoff erreicht den Zylinder. Wir suchen einen Hinweis auf Überfettung.", next: "K4", tone: "issue", log: "Zündkerzen nass (Kraftstoffgeruch)" },
          { id: "trocken", label: "Kerze trocken", meaning: "Zu wenig oder keine Einspritzung wird wahrscheinlicher.", next: "K3", tone: "issue", log: "Zündkerzen trocken" },
          { id: "unklar", label: "Nicht eindeutig", meaning: "Wir prüfen die Einspritzung.", next: "E1", tone: "neutral", log: "Kerzenbild nicht eindeutig" }
        ],
        fallback: [{ to: "K3" }]
      },
      K3: {
        id: "K3",
        area: "K",
        source: "B",
        level: "advanced",
        title: "Baut sich Kraftstoffdruck auf?",
        short: "Kraftstoffdruck",
        where: "Kraftstoffzulauf zum Verteilerrohr der Einspritzventile (T-Stück oder Prüfanschluss)",
        tools: ["Kraftstoffdruck-Manometer mit passendem Adapter", "Lappen", "Auffangbehälter", "Schutzbrille", "kraftstoffbeständige Handschuhe"],
        safety: [
          "Höchste Sicherheitsstufe. Das System steht auch bei stehendem Motor unter Restdruck.",
          "Nur am kalten Motor anschließen. Nach dem Test auf Dichtheit prüfen.",
          "Anfänger: Werkstatt empfohlen."
        ],
        how: ["Manometer einbauen.", "Zündung EIN bzw. anlassen.", "Ablesen: Steigt der Druck an und hält er sich?"],
        target: "Es gibt keinen festen Sollwert, weil die Quellen sich widersprechen. Die App wertet nur: baut sich Druck auf – ja oder nein. Dein Messwert wird im Protokoll gespeichert, aber nicht bewertet.",
        help: "Kraftstoffdruck messen. Mit Werkstatthinweis.",
        inputs: [{ id: "p", label: "Gemessener Druck (wird nur gespeichert)", logLabel: "Kraftstoffdruck", unit: "bar", kind: "number", source: "C" }],
        answers: [
          { id: "druck", label: "Druck baut sich auf", meaning: "Der Kraftstoff wird gefördert. Weiter mit der Einspritzung.", next: "E1", tone: "ok", log: "Kraftstoffdruck baut sich auf" },
          { id: "kein", label: "Kein oder kaum Druck", meaning: "Kraftstoff wird nicht ausreichend gefördert.", next: [{ when: is("K1", "laeuft"), to: "END_K3_LOW" }, { to: "END_K3_LOW_PUMP" }], tone: "issue", log: "Kein oder kaum Kraftstoffdruck" }
        ],
        fallback: [{ to: "E1" }]
      },
      K4: {
        id: "K4",
        area: "K",
        source: "Q",
        level: "basic",
        title: "Hinweis auf Überfettung: Unterdruckschlauch am Druckregler",
        short: "Unterdruckschlauch am Druckregler",
        where: "Unterdruckschlauch am Kraftstoffdruckregler (laut T3-Fachwiki im Rücklauf am Ansaugrohr; die Lage ist für die Hilfe noch per Bild zu bestätigen)",
        tools: [],
        safety: ["Motor kalt, Zündung AUS."],
        how: ["Ziehe den Unterdruckschlauch vom Regler ab.", "Sieh nach, ob Kraftstoff im Schlauch ist."],
        target: "Der Schlauch ist trocken.",
        help: "Wo sitzt der Druckregler? Eine Bilderhilfe folgt.",
        answers: [
          { id: "kraftstoff", label: "Kraftstoff im Schlauch", meaning: "Die Membran des Druckreglers ist wahrscheinlich undicht.", next: "END_K4", tone: "issue", log: "Kraftstoff im Unterdruckschlauch des Druckreglers" },
          { id: "trocken", label: "Schlauch trocken", meaning: "Weiter mit der Kompression. Hinweis: Ein Temperatursignal kann die Gemischbildung beim Start beeinflussen (siehe Sensor-Sichtprüfung).", next: "M1", tone: "ok", log: "Unterdruckschlauch am Druckregler trocken" }
        ],
        fallback: [{ to: "M1" }]
      },
      // ---------- 4. Einspritzung ----------
      E1: {
        id: "E1",
        area: "E",
        source: "B",
        level: "basic",
        title: "Werden die Einspritzventile angesteuert?",
        short: "Ansteuerung der Einspritzventile",
        where: "Stecker eines Einspritzventils: Ventilseite abgezogen, Kabelbaumseite geprüft",
        tools: ["LED-Diodenprüflampe", "zweite Person"],
        safety: [
          "Keine Glühlampen-Prüflampe.",
          "Zündung AUS beim Anschließen. Bei abgezogenem Stecker spritzt dieses Ventil nicht. Trotzdem keine Funkenquelle an Kraftstoffteilen.",
          "Abstand zu beweglichen Teilen."
        ],
        how: [
          "Zündung AUS. Stecker von einem Einspritzventil abziehen.",
          "LED-Prüflampe in die beiden Kontakte des Kabelbaumsteckers stecken.",
          "Zweite Person startet kurz. LED beobachten.",
          "Flackert nichts: Prüflampe umpolen und wiederholen. Dann die anderen Ventilstecker ebenso.",
          "Stecker wieder fest aufstecken."
        ],
        target: "Die LED flackert beim Anlassen.",
        help: "Ventilstecker lösen, ohne die alte Verriegelung zu brechen.",
        answers: [
          { id: "led", label: "LED flackert", meaning: "Die Ansteuerung ist da. Das Steuergerät bekommt beim Anlassen auch ein verwertbares Drehzahlsignal. Über die Zündung sagt das nichts aus.", next: "E2", tone: "ok", log: "Einspritzventile werden angesteuert (LED flackert)" },
          { id: "keine", label: "Flackert an keinem Ventil", meaning: "Keine Ansteuerung. Wir suchen den Grund.", next: "E1a1", tone: "issue", log: "Keine Ansteuerung der Einspritzventile" },
          { id: "einzelne", label: "Flackert nur an einzelnen Ventilen", meaning: "Der Fehler liegt an den betroffenen Ventilen.", next: "END_E1_SINGLE", tone: "issue", log: "Ansteuerung nur an einzelnen Einspritzventilen" }
        ],
        fallback: [{ to: "E2" }]
      },
      E1a1: {
        id: "E1a1",
        area: "E",
        source: "B",
        level: "basic",
        title: "Versorgung der Einspritzventile messen",
        short: "Versorgung der Einspritzventile",
        where: "Kabelbaumstecker eines Einspritzventils",
        tools: ["Multimeter", "zweite Person (optional)"],
        safety: ["Messspitzen ohne Kurzschluss anlegen. Keine Funkenquelle an Kraftstoffteilen."],
        how: ["Zündung EIN. Multimeter auf V DC, am Kabelbaumstecker eines Ventils gegen Masse messen."],
        target: "Spannung liegt an, solange das Versorgungsrelais geschaltet ist (vorläufig, Pin- und Relaisangaben noch nicht am Stromlaufplan bestätigt).",
        help: "Multimeter einstellen, Messspitze sicher anlegen.",
        inputs: [{ id: "v", label: "Spannung am Ventilstecker", logLabel: "Versorgung Einspritzventile", unit: "V", kind: "number" }],
        answers: [
          { id: "da", label: "Spannung liegt an", meaning: "Die Versorgung der Ventile ist da.", next: [{ when: { any: [{ visited: "Z6" }, is("Z1", "funke")] }, to: "END_E1A_CTRL" }, { to: "Z6" }], tone: "ok", log: "Versorgung der Einspritzventile vorhanden" },
          { id: "keine", label: "Keine Spannung", meaning: "Die Versorgung der Ventile fehlt.", next: "END_E1A_SUPPLY", tone: "issue", log: "Keine Versorgung an den Einspritzventilen" }
        ],
        fallback: [{ to: "END_OPEN" }]
      },
      E2: {
        id: "E2",
        area: "E",
        source: "B",
        level: "basic",
        title: "Einspritzventile messen",
        short: "Widerstand der Einspritzventile",
        where: "Einspritzventile, Stecker abgezogen",
        tools: ["Multimeter (Ohm)"],
        safety: ["Zündung AUS. Widerstand nie an Spannung messen."],
        how: ["Multimeter auf Ω (200-Ω-Bereich).", "Messspitzen an die beiden Kontakte am Ventil.", "Jedes Ventil messen und die Werte eintragen."],
        target: "Ca. 15–20 Ω je Ventil (vorläufig, die Quellen weichen leicht ab). Die App wertet nur deutliche Ausreißer: Unterbrechung („OL“) oder Kurzschluss nahe 0 Ω.",
        help: "Widerstand messen (Ω-Bereich).",
        inputs: [1, 2, 3, 4].map((n) => ({ id: "v" + n, label: "Ventil ".concat(n), logLabel: "Einspritzventil ".concat(n), unit: "Ω", kind: "number" })),
        answers: [
          {
            id: "ok",
            label: "Alle im üblichen Bereich",
            meaning: "Elektrisch unauffällig. Nicht belegt: Öffnen, Spritzbild, Menge.",
            next: [{ when: { all: [is("K2", "trocken"), is("K3", "druck")] }, to: "END_E2_VALVES" }, { when: { all: [is("K2", "trocken"), { not: { answered: "K3" } }] }, to: "END_E2_PRESSOPEN" }, { to: "E3" }],
            tone: "ok",
            log: "Einspritzventile elektrisch unauffällig"
          },
          { id: "eins", label: "Ein Ventil mit Unterbrechung oder Kurzschluss", meaning: "Dieses Ventil ist auffällig und wird erneuert. Ob es allein den Nichtstart erklärt, ist damit nicht belegt.", next: "E3", tone: "issue", log: "Ein Einspritzventil mit Unterbrechung oder Kurzschluss" },
          { id: "alle", label: "Alle zeigen Unterbrechung", meaning: "Eher ein Leitungs- oder Messfehler. Messung wiederholen, Stecker prüfen.", next: "E2", tone: "neutral", log: "Alle Ventile zeigten Unterbrechung, Messung wird wiederholt" }
        ],
        fallback: [{ to: "E3" }]
      },
      E3: {
        id: "E3",
        area: "E",
        source: "B",
        level: "basic",
        title: "Sensoren ansehen (Anfängerstufe)",
        short: "Sichtprüfung Sensoren und Ansaugschlauch",
        where: "Luftmengenmesser (Stauklappe), Kühlmittel-Temperaturgeber, Ansaugschlauch",
        tools: ["Taschenlampe"],
        safety: ["Zündung AUS. Keine Einstellschrauben am Luftmengenmesser verdrehen."],
        how: [
          "Ansaugschlauch zwischen Luftmengenmesser und Drosselklappe auf Risse und abgerutschte Schellen prüfen.",
          "Stauklappe von Hand vorsichtig bewegen: frei beweglich, kein Haken.",
          "Stecker an Luftmengenmesser und Temperaturgeber fest?"
        ],
        target: "Messungen am Steuergerätestecker gehören zur fortgeschrittenen Stufe und sind noch nicht freigegeben. Sie sind in dieser Version nicht enthalten.",
        help: "Sichtprüfung. Nichts verstellen.",
        answers: [
          { id: "befund", label: "Mechanischer Befund (Riss, Klappe klemmt, Stecker lose)", meaning: "Beheben und neu starten.", next: "F_E3", tone: "issue", log: "Mechanischer Befund an Sensor oder Ansaugschlauch" },
          { id: "ok", label: "Unauffällig", meaning: "Weiter mit der Kompression.", next: "M1", tone: "ok", log: "Sensoren und Ansaugschlauch unauffällig" }
        ],
        fallback: [{ to: "M1" }]
      },
      F_E3: {
        id: "F_E3",
        area: "E",
        kind: "action",
        source: "B",
        title: "Befund beheben und neu starten",
        short: "Befund an Sensor oder Ansaugschlauch behoben",
        where: "Stelle mit dem mechanischen Befund",
        tools: [],
        safety: ["Zündung AUS beim Beheben."],
        how: ["Behebe den Befund (Schlauch, Schelle, Klappe, Stecker).", "Mache einen Startversuch."],
        answers: [
          { id: "laeuft", label: "Motor springt an", meaning: "Der Befund wird im Protokoll festgehalten.", next: "END_E3_FIXED", tone: "ok", log: "Befund behoben, Motor sprang an" },
          { id: "nicht", label: "Motor springt nicht an", meaning: "Weiter mit der Kompression.", next: "M1", tone: "neutral", log: "Befund behoben, Motor sprang nicht an" }
        ],
        fallback: [{ to: "M1" }]
      },
      // ---------- 5. Mechanik ----------
      M1: {
        id: "M1",
        area: "M",
        source: "B",
        level: "advanced",
        title: "Kompression messen",
        short: "Kompression",
        where: "Alle vier Zylinder, Zündkerzenbohrungen",
        tools: ["Kompressionsprüfer für Benziner (Adapter passend zum Kerzengewinde)", "Zündkerzenschlüssel", "Zündfunkenprüfer", "zweite Person"],
        safety: [
          "Zündung und Einspritzung deaktivieren, damit kein Funke und kein Kraftstoff austritt: Mittelkabel (Klemme 4) in den geerdeten Funkenprüfer, Einspritzventilstecker abziehen.",
          "Abstand zu beweglichen Teilen."
        ],
        how: [
          "Alle Kerzen heraus. Prüfer in einen Zylinder.",
          "Gaspedal ganz durchtreten (Drosselklappe offen). Anlassen, bis der Zeiger nicht mehr steigt. Wert notieren.",
          "Alle Zylinder gleich messen."
        ],
        target: "Ca. 10–13 bar (vorläufig). Die zulässige Differenz zwischen den Zylindern ist ungeklärt. Bei einem Nichtstarter ist nur eine Kaltmessung möglich, das Ergebnis gilt mit Vorbehalt.",
        help: "Kompression messen.",
        inputs: [1, 2, 3, 4].map((n) => ({ id: "z" + n, label: "Zylinder ".concat(n), logLabel: "Kompression Zylinder ".concat(n), unit: "bar", kind: "number" })),
        answers: [
          { id: "ok", label: "Alle Zylinder im Bereich", meaning: "Die Mechanik ist unauffällig.", next: [{ when: { flag: "recentWork" }, to: "END_M2" }, { to: "END_ALL_CLEAR" }], tone: "ok", log: "Kompression aller Zylinder im Bereich" },
          { id: "niedrig", label: "Mehrere oder alle Zylinder sehr niedrig", meaning: "Mechanischer Befund.", next: "END_M1_LOW", tone: "issue", log: "Kompression mehrerer Zylinder sehr niedrig" },
          { id: "einer", label: "Ein Zylinder auffällig", meaning: "Befund notieren. Das erklärt den Nichtstart nicht zwingend.", next: [{ when: { flag: "recentWork" }, to: "END_M2" }, { to: "END_ALL_CLEAR" }], tone: "issue", log: "Kompression eines Zylinders auffällig" }
        ],
        fallback: [{ when: { flag: "recentWork" }, to: "END_M2" }, { to: "END_OPEN" }]
      },
      // ---------- Endknoten ----------
      END_G1_STARTER: {
        id: "END_G1_STARTER",
        end: true,
        kind: "redirect",
        source: "Q",
        title: "Dieser Diagnoseweg passt nicht",
        text: "Der Motor dreht nicht normal durch. Hier geht es um „Motor dreht, springt nicht an“. Ein Weg für „Motor dreht nicht / Anlasserproblem“ ist noch nicht in der App. Bitte keine Zünd- oder Einspritzprüfung machen."
      },
      END_G2_RUNS: {
        id: "END_G2_RUNS",
        end: true,
        kind: "done",
        source: "Q",
        title: "Motor läuft wieder",
        text: "Der Motor ist nach dem Nachfüllen angesprungen. Beobachte künftig Kraftstoffmenge und Anzeige."
      },
      END_G4_LEAK: {
        id: "END_G4_LEAK",
        end: true,
        kind: "stop",
        source: "Q",
        title: "Stopp: Kraftstoff-Leck",
        text: "Nicht weiter starten. Erst das Leck beheben, dann kann die Suche weitergehen."
      },
      END_G4_FIXED: {
        id: "END_G4_FIXED",
        end: true,
        kind: "done",
        source: "Q",
        title: "Motor läuft wieder",
        text: "Der Motor ist nach dem Befestigen des losen Teils angesprungen. Der Befund steht im Protokoll."
      },
      END_Z3_NOTHING: {
        id: "END_Z3_NOTHING",
        end: true,
        kind: "result",
        source: "Q",
        title: "Hochspannung erreicht die Kerze nicht, Ursache nicht sichtbar",
        text: "Die Hochspannung kommt an der Zündspule an, erreicht aber die Kerze nicht. Im Verteilerweg ist nichts Sichtbares zu finden.",
        next: ["Widerstandsprüfung nach Leitfaden (Sollwerte sind noch offen) oder Werkstatt"]
      },
      END_M3: {
        id: "END_M3",
        end: true,
        kind: "result",
        source: "Q",
        title: "Verteilerantrieb prüfen",
        text: "Der Verteilerfinger dreht sich nicht. Dann fehlen Zündfunke und Drehzahlsignal zusammen. Hallgeber und Steuergerät sind dann nicht verdächtig.",
        next: ["Verteilerantrieb prüfen (sitzt der Verteiler fest im Motor? Antrieb beschädigt?). Werkstatt empfohlen."]
      },
      END_Z4: {
        id: "END_Z4",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Versorgung der Zündspule fehlt",
        text: "Der Fehler liegt im Versorgungsweg: Steckverbindung an der Spule, Leitung, Sicherung oder Relais, Zündanlassschalter.",
        notThis: ["Zündspule nicht tauschen."],
        next: ["Versorgungsweg prüfen. Das braucht den Stromlaufplan Nr. 79 und ist in der App noch nicht ausgearbeitet."]
      },
      END_Z4_START: {
        id: "END_Z4_START",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Versorgung der Zündspule bricht beim Anlassen weg",
        text: "Bei Zündung EIN ist Spannung da, beim Anlassen fällt sie weg. Der Fehler liegt in der Versorgung während des Startvorgangs: Steckverbindung, Leitung, Sicherung oder Relais, Zündanlassschalter.",
        notThis: ["Zündspule nicht tauschen."],
        next: ["Versorgungsweg prüfen. Das braucht den Stromlaufplan Nr. 79 und ist in der App noch nicht ausgearbeitet."]
      },
      END_Z5_LOW: {
        id: "END_Z5_LOW",
        end: true,
        kind: "result",
        provisional: true,
        source: "A",
        title: "Hallgeber-Versorgung zu niedrig",
        text: "Die Versorgung des Hallgebers liegt unter 10 V. Sie kommt vom Steuergerät.",
        notThis: ["Hallgeber nicht tauschen."],
        next: ["Leitungen zwischen Hallgeber und Steuergerät prüfen", "Versorgung des Steuergeräts prüfen (Pin 13/14, noch nicht freigegeben)"]
      },
      END_Z6_HALL: {
        id: "END_Z6_HALL",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Hallgeber als Ursache wahrscheinlich",
        text: "Es kommt kein Signal vom Hallgeber, obwohl seine Versorgung stimmt, der Verteiler sich dreht und der Stecker geprüft ist. Der Hallgeber ist wahrscheinlich die Ursache. Ein Austausch ist durch diese Prüfkette begründet, bewiesen ist der Defekt noch nicht.",
        likely: ["hallgeber"],
        requires: [is("Z5", "ok"), ANY_FINGER],
        elseEnd: "END_Z6_OPEN"
      },
      END_Z6_OPEN: {
        id: "END_Z6_OPEN",
        end: true,
        kind: "open",
        source: "B",
        title: "Hallgeber nicht beurteilbar",
        text: "Es gibt keine Aussage über den Hallgeber, weil die Voraussetzungen nicht geprüft sind: Versorgung des Hallgebers (mindestens 10 V) und drehender Verteilerfinger.",
        next: ["Fehlende Prüfungen nachholen oder in der Werkstatt durchführen lassen"]
      },
      END_Z7: {
        id: "END_Z7",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Hallsignal da, Zündspule wird nicht angesteuert",
        text: "Der Hallgeber liefert ein Signal, aber die Spule wird nicht angesteuert. Als Gegencheck hilft die Einspritzansteuerung: Flackern dort die Impulse, verarbeitet das Steuergerät das Drehzahlsignal, und die Zündendstufe oder ihre Leitung wird wahrscheinlicher.",
        notThis: ["Zündspule nicht tauschen.", "Steuergerät erst nach den folgenden Prüfungen verdächtigen."],
        next: ["Leitung Klemme 1 ↔ Steuergeräte-Pin 25 prüfen (Durchgang, Zündung AUS, Steuergerätestecker ab)", "Steuergeräteversorgung Pin 13/14 prüfen", "Pin-Angaben sind noch nicht am Stromlaufplan bestätigt"]
      },
      END_Z8_COIL: {
        id: "END_Z8_COIL",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Zündspule als Ursache wahrscheinlich",
        text: "Versorgung, Hallsignal und Ansteuerung sind in Ordnung, und trotzdem entsteht keine Hochspannung. Die Zündspule ist wahrscheinlich die Ursache. Ein Austausch ist durch die Prüfkette begründet, bewiesen ist der Defekt noch nicht.",
        likely: ["zuendspule"],
        requires: [is("Z2", "keiner"), { any: [is("Z4", "ok"), is("Z4", "ok-ein")] }, is("Z5", "ok"), { any: [is("Z6", "led"), is("F_Z6_PLUG", "led")] }, is("Z7", "led")],
        elseEnd: "END_OPEN"
      },
      END_K1A_PUMP: {
        id: "END_K1A_PUMP",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Pumpe oder ihre Masse wahrscheinlich",
        text: "Die Pumpe bekommt Spannung und läuft trotzdem nicht. Pumpe oder ihre Masse sind wahrscheinlich die Ursache.",
        next: ["Vor einem Tausch Masseanschluss und Stecker der Pumpe prüfen"],
        likely: ["pumpe"],
        requires: [is("K1a", "da")],
        elseEnd: "END_OPEN"
      },
      END_K1A_RELAY: {
        id: "END_K1A_RELAY",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Fehler im Weg zur Pumpe",
        text: "An der Pumpe kommt keine Spannung an. Der Fehler liegt im Ansteuerweg: Kraftstoffpumpenrelais, Ansteuerung durch das Steuergerät, Sicherung oder Leitung.",
        notThis: ["Pumpe nicht tauschen.", "Keine Relaisüberbrückung als Standardschritt."],
        next: ["Relais und Ansteuerweg prüfen. Das muss für den Euro-MV am Stromlaufplan Nr. 79 bestätigt werden und ist in der App noch nicht ausgearbeitet."]
      },
      END_K3_LOW: {
        id: "END_K3_LOW",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Kraftstoff wird nicht ausreichend gefördert",
        text: "Trotz laufender Pumpe baut sich kaum Druck auf.",
        notThis: ["Keine Teile auf Verdacht tauschen."],
        next: ["Prüfbereiche: Filter, Leitungen, Fördermenge der Pumpe, Druckregler, Tankversorgung (nach leerem Tank: Verschmutzung)"]
      },
      END_K3_LOW_PUMP: {
        id: "END_K3_LOW_PUMP",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Kaum Kraftstoffdruck, Pumpe nicht bestätigt",
        text: "Es baut sich kaum Druck auf. Weil das Laufen der Pumpe nicht bestätigt ist, bleibt offen, ob die Förderung oder die Pumpe ausfällt.",
        notThis: ["Keine Teile auf Verdacht tauschen."],
        next: ["Pumpenlauf klären (Geräusch, Spannung an der Pumpe)", "Prüfbereiche: Filter, Leitungen, Fördermenge, Druckregler, Tankversorgung"]
      },
      END_K4: {
        id: "END_K4",
        end: true,
        kind: "result",
        provisional: false,
        source: "Q",
        title: "Druckregler-Membran wahrscheinlich undicht",
        text: "Im Unterdruckschlauch des Druckreglers ist Kraftstoff. Die Membran des Reglers ist wahrscheinlich undicht.",
        next: ["Bestätigung durch eine Druckprüfung empfohlen"]
      },
      END_E1_SINGLE: {
        id: "END_E1_SINGLE",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Einzelne Ventile werden nicht angesteuert",
        text: "Nicht alle Einspritzventile bekommen Ansteuerung.",
        next: ["Leitung und Stecker der betroffenen Ventile prüfen"]
      },
      END_E1A_SUPPLY: {
        id: "END_E1A_SUPPLY",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Versorgung der Einspritzventile fehlt",
        text: "An den Ventilsteckern liegt keine Spannung an. Der Fehler liegt in der Versorgung: Relais, Leitung oder Sicherung.",
        notThis: ["Ventile nicht tauschen."],
        next: ["Versorgungsweg prüfen. Das braucht den Stromlaufplan Nr. 79 und ist in der App noch nicht ausgearbeitet."]
      },
      END_E1A_CTRL: {
        id: "END_E1A_CTRL",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Versorgung da, aber keine Ansteuerung der Ventile",
        text: "Die Ventile haben Spannung, werden aber nicht angesteuert.",
        notThis: ["Steuergerät erst nach den folgenden Prüfungen verdächtigen.", "Ventile nicht tauschen."],
        next: ["Gesamtwiderstand Ventile und Leitung prüfen (Steuergeräte-Pin 12 ↔ Relais 87)", "Steuergeräteversorgung Pin 13/14 prüfen", "Pin-Angaben sind noch nicht am Stromlaufplan bestätigt"]
      },
      END_E2_VALVES: {
        id: "END_E2_VALVES",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Ventile mechanisch verdächtig",
        text: "Die Ventile sind elektrisch in Ordnung, die Kerzen waren trocken, und der Kraftstoffdruck baut sich auf. Mechanisch sind die Ventile verdächtig (verklebt).",
        next: ["Spritzbild und Menge prüfen lassen: Werkstatt oder Fachbetrieb für Ventilreinigung"],
        likely: ["ventile"],
        requires: [is("K2", "trocken"), is("K3", "druck")],
        elseEnd: "END_OPEN"
      },
      END_E2_PRESSOPEN: {
        id: "END_E2_PRESSOPEN",
        end: true,
        kind: "open",
        source: "B",
        title: "Diagnose offen: Kraftstoffdruck fehlt noch",
        text: "Die Kerzen waren trocken, aber der Kraftstoffdruck ist nicht geprüft. Ohne ihn lässt sich nicht weitersuchen.",
        next: ["Kraftstoffdruck prüfen lassen, bevor weiter gesucht wird"]
      },
      END_E3_FIXED: {
        id: "END_E3_FIXED",
        end: true,
        kind: "done",
        source: "B",
        title: "Motor läuft wieder",
        text: "Der Motor ist nach dem Beheben des Befundes an Sensor oder Ansaugschlauch angesprungen. Der Befund steht im Protokoll."
      },
      END_M1_LOW: {
        id: "END_M1_LOW",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Mechanischer Befund: Kompression niedrig",
        text: "Mehrere oder alle Zylinder haben sehr niedrige Kompression. Bei einem Nichtstarter ist nur eine Kaltmessung möglich, das Ergebnis gilt mit Vorbehalt.",
        next: ["Weitere Eingrenzung (Druckverlusttest, Ventiltrieb) in der Werkstatt"]
      },
      END_M2: {
        id: "END_M2",
        end: true,
        kind: "result",
        provisional: true,
        source: "B",
        title: "Verdacht auf falsche Verteilerstellung nach Arbeiten",
        text: "Es wurde vor dem Fehler am Fahrzeug gearbeitet, und sonst ist nichts aufgefallen. Ein Verdacht auf falsche Verteilerstellung bleibt. Das ist ein Verdacht und kein Beweis.",
        notThis: ["Den Verteiler nicht ohne belegtes Verfahren verdrehen."],
        next: ["Grundeinstellung nach Leitfaden prüfen lassen"]
      },
      END_ALL_CLEAR: {
        id: "END_ALL_CLEAR",
        end: true,
        kind: "open",
        source: "Q",
        title: "Keine Ursache eingegrenzt",
        text: "Mit den Prüfungen dieser App ist keine Ursache eingegrenzt. Die App erfindet keine. Weitere Diagnose in der Werkstatt. Das Protokoll mit allen Messwerten und offenen Punkten kannst du mitnehmen.",
        next: ["Weitere Diagnose in der Werkstatt"]
      },
      END_OPEN: {
        id: "END_OPEN",
        end: true,
        kind: "open",
        source: "Q",
        title: "Diagnose offen",
        text: "Es konnten nicht alle nötigen Prüfungen gemacht werden. Deshalb ist keine Ursache eingegrenzt. Im Protokoll siehst du, was geprüft ist und was noch offen ist.",
        next: ["Die offenen Prüfungen in einer Werkstatt durchführen lassen oder mit passendem Werkzeug nachholen"]
      }
    }
  };

  // ../../t3-hub/js/views/sheet.js
  var toastTimer;
  var toastCount = 0;
  function toast(msg, kind = "ok") {
    let el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      document.body.appendChild(el);
    }
    toastCount += 1;
    el.className = "toast toast-" + kind;
    el.setAttribute("role", kind === "err" ? "alert" : "status");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.hidden = true, Math.min(6e3, 2600 + msg.length * 40));
  }
  function closeSheet() {
    var _a;
    (_a = document.getElementById("sheet-root")) == null ? void 0 : _a.remove();
    document.body.style.overflow = "";
  }
  function openSheet({ title, body, submitLabel = "Speichern", onSubmit, onReady, sticky = false }) {
    closeSheet();
    const root2 = document.createElement("div");
    root2.id = "sheet-root";
    root2.innerHTML = '<div class="scrim" id="scrim"><form class="sheet" id="sheet" novalidate>\n      <h3>'.concat(esc(title), "</h3>").concat(body, '\n      <div class="err" id="sheet-err" role="alert"></div>\n      <div class="actions"><button type="button" class="btn ghost" id="sheet-cancel">Abbrechen</button><button class="btn" type="submit">').concat(esc(submitLabel), "</button></div>\n    </form></div>");
    document.body.appendChild(root2);
    document.body.style.overflow = "hidden";
    const form = root2.querySelector("#sheet");
    const errEl = root2.querySelector("#sheet-err");
    const submitBtn = form.querySelector("button[type=submit]");
    let confirmed = false;
    const resetConfirm = () => {
      if (!confirmed) return;
      confirmed = false;
      submitBtn.textContent = submitLabel;
      errEl.innerHTML = "";
      errEl.className = "err";
    };
    form.addEventListener("input", resetConfirm);
    form.addEventListener("click", (e) => {
      if (e.target.closest("[aria-pressed]")) resetConfirm();
    });
    root2.querySelector("#sheet-cancel").onclick = closeSheet;
    if (!sticky) root2.querySelector("#scrim").addEventListener("click", (e) => {
      if (e.target.id === "scrim") closeSheet();
    });
    let busy = false;
    let warnedAt = 0;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (busy) return;
      if (confirmed && Date.now() - warnedAt < 700) return;
      busy = true;
      submitBtn.disabled = true;
      const label = submitBtn.textContent;
      const slow = setTimeout(() => {
        submitBtn.textContent = "Bitte warten …";
      }, 400);
      const toastsBefore = toastCount;
      let res;
      try {
        res = await onSubmit(form, { confirmed });
      } catch (err) {
        console.error(err);
        res = "Das hat nicht geklappt. Bitte nochmal versuchen.";
      } finally {
        clearTimeout(slow);
        submitBtn.textContent = label;
        busy = false;
        submitBtn.disabled = false;
      }
      if (res && Array.isArray(res.warnings) && res.warnings.length) {
        confirmed = true;
        warnedAt = Date.now();
        errEl.className = "err warn";
        errEl.innerHTML = "<b>Bitte kurz prüfen:</b><ul>".concat(res.warnings.map((w) => "<li>".concat(esc(w), "</li>")).join(""), "</ul>Passt alles? Dann nochmal tippen.");
        submitBtn.textContent = "Trotzdem speichern";
        errEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
        return;
      }
      if (res) {
        errEl.className = "err";
        errEl.textContent = res;
        return;
      }
      closeSheet();
      if (toastCount === toastsBefore && (submitLabel === "Speichern" || submitLabel === "Eintragen")) toast("Gespeichert");
    });
    if (onReady) onReady(form);
    return form;
  }

  // ../../t3-hub/js/views/diagnose.js
  var KIND = {
    result: ["Ergebnis", "Eingegrenzt – kein Teil ist damit bewiesen defekt."],
    open: ["Diagnose offen", ""],
    stop: ["Stopp", ""],
    info: ["Hinweis", ""],
    done: ["Geschafft", ""],
    redirect: ["Anderer Weg nötig", ""]
  };
  var list = (items, cls = "g-list") => '<ul class="'.concat(cls, '">').concat(items.map((x) => "<li>".concat(esc(x), "</li>")).join(""), "</ul>");
  function diagnoseCard(tree, identity, sessions) {
    const ok = appliesTo(tree, identity).ok;
    const running = sessions.some((s) => s.status === "running");
    return '<section class="sec"><button type="button" class="card link-card" data-action="open-diagnose"><span><b>Diagnose: '.concat(esc(tree.title), '</b><br><span class="faint">').concat(ok ? running ? "Eine Diagnose läuft – hier weitermachen" : "Schritt für Schritt zur Ursache" : "Für dein Fahrzeug noch nicht verfügbar", '</span></span><span aria-hidden="true">›</span></button></section>');
  }
  function diagnoseRunningCard(tree, sessions) {
    const s = sessions.find((x) => x.status === "running" && x.caseId === tree.id);
    if (!s) return "";
    return '<section class="sec"><button type="button" class="card link-card" data-action="open-diagnose" data-resume="1"><span><b>Diagnose läuft</b><br><span class="faint">'.concat(esc(tree.title), " · seit ").concat(esc(fmtDate(s.date)), ' · hier weitermachen</span></span><span aria-hidden="true">›</span></button></section>');
  }
  function protocolHtml(sm) {
    const sec = (head, body) => body ? '<div class="g-box dx-sum"><h3>'.concat(head, "</h3>").concat(body, "</div>") : "";
    const tone = { ok: "✓ ", issue: "! ", neutral: "" };
    return '<div class="dx-proto">\n    <p class="g-meta">'.concat(esc(fmtDate(sm.date)), " · ").concat(esc(identityText(sm.identity)), "</p>\n    ").concat(sm.result ? sec("Ergebnis", "<p><b>".concat(esc(sm.result.title), "</b></p><p>").concat(esc(sm.result.text), "</p>").concat(sm.result.notThis.length ? list(sm.result.notThis.map((t) => "Nicht tun: " + t)) : "")) : sec("Stand", "<p>".concat(sm.status === "abandoned" ? "Diese Diagnose wurde vorzeitig beendet, ohne Ergebnis." : "Diese Diagnose läuft noch.", "</p>")), "\n    ").concat(sec("Geprüft", sm.checked.length ? list(sm.checked.map((c) => tone[c.tone] + c.text)) : ""), "\n    ").concat(sec("Maßnahmen", sm.actions.length ? list(sm.actions.map((c) => c.text)) : ""), "\n    ").concat(sec("Messwerte", sm.measurements.length ? list(sm.measurements.map((m) => "".concat(m.label, ": ").concat(m.value).concat(m.source === "C" ? " (nur gespeichert, nicht bewertet)" : ""))) : ""), "\n    ").concat(sec("Noch offen", sm.open.length || sm.next.length ? list([...sm.open.map((o) => "".concat(o.text).concat(o.reason ? " (" + o.reason + ")" : "")), ...sm.next]) : ""), "\n    ").concat(sec("Wahrscheinlich, aber nicht bewiesen", sm.likely.length ? list(sm.likely) : ""), "\n    ").concat(sec("Noch nicht nachgewiesen", sm.notProven.length ? list(sm.notProven) : ""), "\n    ").concat(sec("Hinweise", sm.notes.length || sm.provisionalNote ? list([...sm.notes, ...sm.provisionalNote ? [sm.provisionalNote] : []]) : ""), "\n  </div>");
  }
  var root = null;
  function openDiagnose(ctx, { resume = false } = {}) {
    closeDiagnose();
    const { tree, identity } = ctx;
    const fit = appliesTo(tree, identity);
    const mine = () => ctx.sessions().filter((s) => s.caseId === tree.id).sort((a, b) => (b.startedAt || "").localeCompare(a.startedAt || ""));
    let session = null;
    let view = "start";
    let viewing = null;
    let reasonUnclear = false;
    root = document.createElement("div");
    root.id = "dx-root";
    root.className = "guide-full";
    document.body.appendChild(root);
    document.body.style.overflow = "hidden";
    const persist = async (next) => {
      session = await ctx.save(next) || next;
    };
    const body = (html, { back = false } = {}) => {
      root.innerHTML = '<div class="map-bar guide-bar"><button type="button" class="btn ghost" id="dx-close">Schließen</button>'.concat(back ? '<button type="button" class="btn ghost" id="dx-back">‹ Zurück</button>' : "", '</div>\n      <div class="guide-body" id="dx-body">').concat(html, "</div>");
      root.querySelector("#dx-close").onclick = closeDiagnose;
      root.querySelector("#dx-body").scrollTop = 0;
    };
    const start = () => {
      var _a;
      const running2 = mine().find((s) => s.status === "running");
      const past = mine().filter((s) => s.status !== "running");
      let main;
      if (!fit.ok) {
        main = '<div class="g-box"><h3>Noch nicht verfügbar</h3>\n        <p>Dieser Diagnoseablauf gilt nur für '.concat(esc(tree.scopeText), ". Er darf nicht auf andere Motoren übertragen werden, weil dort andere Werte und Prüfungen gelten.</p>\n        <p>").concat(fit.why === "nocode" ? "Für dein Fahrzeug ist kein Motorkennbuchstabe eingetragen. Trag ihn in der Fahrzeugakte ein (Mehr → Fahrzeugakte → Bearbeiten), dann prüft die App, ob der Ablauf passt." : "Für den eingetragenen Motor ist dieser Ablauf noch nicht verfügbar.", '</p>\n        <p class="hint">Eingetragen: ').concat(esc(identityText({ model: identity.model, year: identity.year, family: ((_a = identity.family) == null ? void 0 : _a.label) || "", code: identity.code, fuel: identity.fuel, gearbox: identity.gearboxLabel }) || "noch nichts"), "</p></div>");
      } else {
        main = '<p class="dx-intro">'.concat(esc(tree.intro), '</p>\n        <div class="g-box g-danger"><h3>Sicherheit zuerst</h3>').concat(list(["Arbeite nur, wenn du dir den Handgriff zutraust. Bei Unsicherheit: Werkstatt.", "Kraftstoff ist hochentzündlich, die Zündanlage führt Hochspannung. Jede Prüfung nennt ihre eigenen Hinweise.", "Unter dem Fahrzeug nie nur mit dem Wagenheber arbeiten."]), '</div>\n        <div class="g-box"><h3>So arbeitet die Diagnose</h3><p>').concat(esc(tree.rule), ' Wenn eine Prüfung nicht möglich ist, bleibt sie offen und wird im Protokoll gezeigt.</p></div>\n        <div class="dx-actions">\n          ').concat(running2 ? '<button type="button" class="btn" id="dx-resume">Diagnose fortsetzen</button><button type="button" class="btn ghost" id="dx-new">Neu beginnen</button><button type="button" class="btn ghost" id="dx-stop">Diagnose beenden</button>' : '<button type="button" class="btn" id="dx-new">Diagnose starten</button>', "\n        </div>");
      }
      const pastHtml = past.length ? '<div class="g-box"><h3>Frühere Protokolle</h3><div class="list">'.concat(past.map((s) => {
        var _a2;
        return '<button type="button" class="row row-btn" data-dx-open="'.concat(esc(s.id), '"><div class="t">').concat(esc(fmtDate(s.date)), '</div><div class="s">').concat(esc(s.result ? ((_a2 = tree.nodes[s.result]) == null ? void 0 : _a2.title) || "" : s.status === "abandoned" ? "vorzeitig beendet" : ""), "</div></button>");
      }).join(""), "</div></div>") : "";
      body('<div class="eyebrow">Diagnose</div><h2 class="g-title">'.concat(esc(tree.title), "</h2>").concat(main).concat(pastHtml));
      const nw = root.querySelector("#dx-new");
      if (nw) nw.onclick = async () => {
        if (running2) {
          if (!nw.dataset.armed) {
            nw.dataset.armed = "1";
            nw.textContent = "Wirklich neu beginnen? Die alte Diagnose bleibt als Protokoll.";
            return;
          }
          await persist(abandon(running2));
        }
        await persist(startSession(tree, identity, { id: newId(), vehicleId: ctx.vehicleId, today: ctx.today() }));
        show2();
      };
      wireEnd(root.querySelector("#dx-stop"), () => running2);
      const rs = root.querySelector("#dx-resume");
      if (rs) rs.onclick = () => {
        session = running2;
        show2();
      };
      root.querySelectorAll("[data-dx-open]").forEach((b) => {
        b.onclick = () => {
          viewing = mine().find((s) => s.id === b.dataset.dxOpen);
          view = "protocol";
          show2();
        };
      });
    };
    const wireEnd = (btn, target) => {
      if (!btn) return;
      btn.onclick = async () => {
        if (!btn.dataset.armed) {
          btn.dataset.armed = "1";
          btn.textContent = "Wirklich beenden? Das Protokoll bleibt erhalten.";
          return;
        }
        const done3 = abandon(target());
        await persist(done3);
        viewing = session;
        view = "protocol";
        show2();
      };
    };
    const goBackOne = async () => {
      await persist(goBack(tree, session));
      reasonUnclear = false;
      show2();
    };
    const showProtocol = (s, back) => {
      const sm = summary(tree, s);
      body('<div class="eyebrow">Protokoll</div><h2 class="g-title">'.concat(esc(tree.title), "</h2>").concat(protocolHtml(sm), '\n      <div class="dx-actions"><button type="button" class="btn" id="dx-share">Protokoll teilen oder kopieren</button>').concat(s.status === "running" ? "" : '<button type="button" class="btn ghost" id="dx-del">Protokoll löschen</button>', "</div>"), { back });
      root.querySelector("#dx-share").onclick = () => share(summaryText(sm, fmtDate));
      const del = root.querySelector("#dx-del");
      if (del) del.onclick = async () => {
        if (!del.dataset.armed) {
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Das lässt sich nicht rückgängig machen.";
          return;
        }
        await ctx.remove(s.id);
        session = null;
        viewing = null;
        view = "start";
        toast("Protokoll gelöscht");
        show2();
      };
      if (back) root.querySelector("#dx-back").onclick = () => {
        viewing = null;
        view = "start";
        show2();
      };
    };
    const share = async (text) => {
      try {
        if (navigator.share) {
          await navigator.share({ title: "T3 Hub – Diagnoseprotokoll", text });
          return;
        }
        await navigator.clipboard.writeText(text);
        toast("Protokoll kopiert");
      } catch (e) {
        if ((e == null ? void 0 : e.name) !== "AbortError") toast("Das Protokoll ließ sich nicht teilen. Bitte nochmal versuchen.", "err");
      }
    };
    const nodeScreen = () => {
      var _a, _b, _c;
      const node = tree.nodes[session.current];
      const area3 = tree.areas[node.area] || {};
      const safety = [...area3.safety || [], ...node.safety || []];
      const values = (id) => {
        var _a2;
        return ((_a2 = session.history.filter((e) => e.node === id && e.values).pop()) == null ? void 0 : _a2.values) || {};
      };
      const inputs = (node.inputs || []).map((inp) => {
        const cmp = inp.compare ? values(inp.compare.node)[inp.compare.input] : void 0;
        return '<div class="field"><label for="dx-in-'.concat(inp.id, '">').concat(esc(inp.label)).concat(inp.unit ? " (" + esc(inp.unit) + ")" : "", '</label>\n        <input id="dx-in-').concat(inp.id, '" data-dx-in="').concat(inp.id, '" data-kind="').concat(inp.kind, '" ').concat(inp.kind === "number" ? 'inputmode="decimal"' : "", ' autocomplete="off" placeholder="optional">\n        ').concat(cmp !== void 0 ? '<p class="hint" style="margin:0">'.concat(esc(inp.compare.label), ": ").concat(String(cmp).replace(".", ","), " ").concat(esc(inp.unit || ""), "</p>") : "", "</div>");
      }).join("");
      const guideBtns = node.guide ? '<div class="dx-actions"><button type="button" class="btn ghost" data-dx-guide="'.concat(esc(node.guide), '">Passende Anleitung öffnen</button><button type="button" class="btn ghost" data-dx-log="').concat(esc(node.logTitle || node.short), '">Ins Serviceheft eintragen</button></div>') : "";
      const answers = node.answers.map((a) => '<button type="button" class="btn dx-ans" data-dx-ans="'.concat(a.id, '">').concat(esc(a.label), "</button>").concat(a.meaning ? '<p class="dx-mean">'.concat(esc(a.meaning), "</p>") : "")).join("");
      body(
        '\n      <div class="eyebrow">'.concat(esc(area3.label || "")).concat(node.kind === "action" ? " · Maßnahme" : " · ".concat(checksDone(tree, session), " Prüfungen bisher"), '</div>\n      <h2 class="g-title">').concat(esc(node.title), "</h2>\n      ").concat(node.level === "advanced" ? '<div class="g-box g-danger"><h3>Fortgeschrittene Prüfung</h3><p>Wenn du unsicher bist, lass diese Prüfung in einer Werkstatt machen.</p></div>' : "", "\n      ").concat(["B", "C"].includes(node.source) ? '<p class="hint dx-prov">Vorläufig: Dieses Verfahren oder dieser Wert ist noch nicht am VW-Originalleitfaden bestätigt.</p>' : "", "\n      ").concat(node.where ? '<div class="dx-block"><h3>Wo?</h3><p>'.concat(esc(node.where), "</p></div>") : "", '\n      <div class="dx-block"><h3>Du brauchst</h3>').concat(((_a = node.tools) == null ? void 0 : _a.length) ? list(node.tools) : "<p>Nichts Besonderes.</p>", "</div>\n      ").concat(safety.length ? '<div class="g-box g-danger"><h3>Sicherheit</h3>'.concat(list(safety), "</div>") : "", '\n      <div class="dx-block"><h3>So geht\'s</h3><ol class="dx-steps">').concat(node.how.map((h) => "<li>".concat(esc(h), "</li>")).join(""), "</ol></div>\n      ").concat(node.target ? '<div class="dx-block"><h3>Sollwert</h3><p>'.concat(esc(node.target), "</p></div>") : "", "\n      ").concat(guideBtns, "\n      ").concat(inputs ? '<div class="dx-block"><h3>Messwerte (freiwillig)</h3>'.concat(inputs, '<p class="hint" id="dx-suggest" style="margin:0"></p></div>') : "", '\n      <div class="dx-block"><h3>Was ist dabei herausgekommen?</h3>').concat(answers, '<p class="err" id="dx-err" role="alert"></p>\n        <button type="button" class="btn ghost dx-ans" id="dx-np">Prüfung nicht möglich</button></div>\n      <details class="g-box"><summary><h3>Ich weiß nicht, wie das geht</h3></summary><p>').concat(node.help ? esc(node.help) + " Eine ausführliche Hilfeseite folgt in einer späteren Version." : "Dazu gibt es noch keine Hilfe.", ' Wenn du dir den Handgriff nicht zutraust, wähle „Prüfung nicht möglich“.</p></details>\n      <button type="button" class="btn ghost dx-ans" id="dx-stop">Diagnose beenden</button>\n      <details class="g-box dx-tech"><summary><h3>Technische Angaben</h3></summary><p>Knoten ').concat(esc(node.id), " · Quellenstatus ").concat(esc(node.source)).concat(node.source === "A" ? " (für die Entscheidungsgrenze freigegeben)" : node.source === "B" ? " (dokumentiert, noch nicht am Original geprüft)" : node.source === "C" ? " (nie als Entscheidungsgrenze verwenden)" : " (qualitative Prüfung)", "</p></details>"),
        { back: session.history.length > 0 }
      );
      const read2 = () => {
        const out = {};
        let bad = "";
        root.querySelectorAll("[data-dx-in]").forEach((el) => {
          const t = el.value.trim();
          if (!t) return;
          if (el.dataset.kind === "number") {
            const n = parseValue(t);
            if (n === null) bad = "Bitte nur Zahlen eintragen, zum Beispiel 12,5.";
            else out[el.dataset.dxIn] = n;
          } else out[el.dataset.dxIn] = t;
        });
        return { out, bad };
      };
      const sug = root.querySelector("#dx-suggest");
      root.querySelectorAll("[data-dx-in]").forEach((el) => el.addEventListener("input", () => {
        const a = suggestAnswer(node, read2().out);
        if (sug) sug.textContent = a ? "Dein Wert passt zu: „".concat(node.answers.find((x) => x.id === a).label, "“. Tippe diese Antwort, wenn du dich sicher bist.") : "";
      }));
      root.querySelectorAll("[data-dx-ans]").forEach((b) => {
        b.onclick = async () => {
          const { out, bad } = read2();
          if (bad) {
            root.querySelector("#dx-err").textContent = bad;
            return;
          }
          await persist(answerNode(tree, session, b.dataset.dxAns, out));
          show2();
        };
      });
      root.querySelector("#dx-np").onclick = () => {
        view = "reason";
        reasonUnclear = false;
        show2();
      };
      wireEnd(root.querySelector("#dx-stop"), () => session);
      (_b = root.querySelector("[data-dx-guide]")) == null ? void 0 : _b.addEventListener("click", (e) => ctx.openGuide(e.currentTarget.dataset.dxGuide));
      (_c = root.querySelector("[data-dx-log]")) == null ? void 0 : _c.addEventListener("click", (e) => ctx.openLog({ title: e.currentTarget.dataset.dxLog, category: "Wartung" }));
      const back = root.querySelector("#dx-back");
      if (back) back.onclick = goBackOne;
    };
    const reasonScreen = () => {
      var _a, _b;
      const node = tree.nodes[session.current];
      body('<div class="eyebrow">'.concat(esc(((_a = tree.areas[node.area]) == null ? void 0 : _a.label) || ""), '</div><h2 class="g-title">Prüfung nicht möglich</h2>\n      <p>').concat(esc(node.title), " bleibt dann offen. Sie wird im Protokoll als offen aufgeführt und nicht als bestanden oder durchgefallen gewertet.</p>\n      ").concat(reasonUnclear ? '<div class="g-box"><h3>Noch einmal versuchen?</h3><p>'.concat(node.help ? esc(node.help) + " Eine ausführliche Hilfeseite folgt in einer späteren Version." : "Lies die Schritte noch einmal in Ruhe durch.", '</p></div>\n        <div class="dx-actions"><button type="button" class="btn" id="dx-retry">Prüfung wiederholen</button><button type="button" class="btn ghost" id="dx-open">Offen lassen und weiter</button></div>') : '<div class="dx-block"><h3>Was ist der Grund?</h3>'.concat(NOT_POSSIBLE_REASONS.map((r) => '<button type="button" class="btn ghost dx-ans" data-dx-reason="'.concat(r.id, '">').concat(esc(r.label), "</button>")).join(""), '</div>\n        <div class="dx-actions"><button type="button" class="btn ghost" id="dx-retry">Doch versuchen</button></div>'), '\n      <button type="button" class="btn ghost dx-ans" id="dx-stop">Diagnose beenden</button>'));
      wireEnd(root.querySelector("#dx-stop"), () => session);
      const retry = root.querySelector("#dx-retry");
      if (retry) retry.onclick = () => {
        view = "node";
        reasonUnclear = false;
        show2();
      };
      const leave = async (reason) => {
        await persist(markNotPossible(tree, session, reason));
        view = "node";
        reasonUnclear = false;
        show2();
      };
      (_b = root.querySelector("#dx-open")) == null ? void 0 : _b.addEventListener("click", () => leave("unclear"));
      root.querySelectorAll("[data-dx-reason]").forEach((b) => {
        b.onclick = () => {
          if (b.dataset.dxReason === "unclear") {
            reasonUnclear = true;
            show2();
          } else leave(b.dataset.dxReason);
        };
      });
    };
    const endScreen = () => {
      var _a, _b, _c;
      const node = tree.nodes[session.current];
      const sm = summary(tree, session);
      const [label, note] = KIND[node.kind] || ["Ergebnis", ""];
      body(
        '<div class="eyebrow">'.concat(esc(label)).concat(node.provisional ? " · vorläufig" : "", '</div><h2 class="g-title">').concat(esc(node.title), "</h2>\n      <p>").concat(esc(node.text), "</p>").concat(note ? '<p class="hint">'.concat(esc(note), "</p>") : "", "\n      ").concat(((_a = node.notThis) == null ? void 0 : _a.length) ? '<div class="g-box g-danger"><h3>Nicht auf Verdacht tauschen</h3>'.concat(list(node.notThis), "</div>") : "", "\n      ").concat(((_b = node.next) == null ? void 0 : _b.length) ? '<div class="g-box"><h3>Nächster Schritt</h3>'.concat(list(node.next), "</div>") : "", "\n      ").concat(((_c = node.likely) == null ? void 0 : _c.length) ? '<p class="hint">Wahrscheinlich heißt: Die Prüfungen deuten darauf hin. Bewiesen ist es erst, wenn das Bauteil selbst geprüft oder getauscht und der Fehler weg ist.</p>' : "", '\n      <h3 class="dx-h">Protokoll</h3>').concat(protocolHtml(sm), '\n      <div class="dx-actions"><button type="button" class="btn" id="dx-share">Protokoll teilen oder kopieren</button><button type="button" class="btn ghost" id="dx-fin">Fertig</button></div>'),
        { back: session.history.length > 0 }
      );
      root.querySelector("#dx-share").onclick = () => share(summaryText(sm, fmtDate));
      root.querySelector("#dx-fin").onclick = closeDiagnose;
      root.querySelector("#dx-back").onclick = goBackOne;
    };
    function show2() {
      if (view === "protocol" && viewing) {
        showProtocol(viewing, true);
        return;
      }
      if ((session == null ? void 0 : session.status) === "abandoned") session = null;
      if (!session) {
        start();
        return;
      }
      if (session.status === "finished") {
        endScreen();
        return;
      }
      if (view === "reason") {
        reasonScreen();
        return;
      }
      nodeScreen();
    }
    root.ctx = ctx;
    const running = mine().find((s) => s.status === "running");
    if (resume && fit.ok && running) {
      session = running;
      view = "node";
    }
    show2();
  }
  function closeDiagnose() {
    var _a;
    if (!root) return;
    const cb = (_a = root.ctx) == null ? void 0 : _a.onClose;
    root.remove();
    root = null;
    document.body.style.overflow = "";
    if (cb) cb();
  }

  // ../../t3-hub/js/data/specs.js
  var WBX_COMMON = [
    ["Ölmenge", "4,5 l mit Filter, 4,0 l ohne", "SWG, JH"],
    ["Öldruck (80 °C Öl, 2000/min)", "mindestens 2,0 bar", "JH"],
    ["Ölverbrauch", "höchstens 1,5 l je 1000 km", "JH"],
    ["Kühlmittel", "17,5 l (−25 °C: 7,0 l Konzentrat + 10,5 l Wasser)", "SWG"],
    ["Thermostat", "öffnet ca. 85 °C, ganz offen ca. 105 °C, Hub mind. 8 mm", "JH"],
    ["Kühlerlüfter", "Stufe 1 ein 93–98 °C / aus 88–93 °C · Stufe 2 ein 100–105 °C / aus 95–100 °C (Stufe 2 nicht beim 44-kW-Motor)", "JH"],
    ["Zündkerzen", "25 Nm", "SWG"]
  ];
  var DIESEL_COMMON = [
    ["Ölmenge", "neuer Peilstab (ab 2/84): 4,5 l mit Filter, 4,0 l ohne · alter: 4,0 / 3,5 l", "JH"],
    ["Ölverbrauch", "höchstens 1,5 l je 1000 km", "JH"],
    ["Kompression", "34 bar · mindestens 28 bar · Unterschied zwischen Zylindern höchstens 5 bar", "JH"],
    ["Ventilspiel (warm)", "Einlass 0,20–0,30 mm · Auslass 0,40–0,50 mm", "JH"],
    ["Förderbeginn", "0,83–0,97 mm Hub, einstellen auf 0,90 ±0,02 mm", "JH"],
    ["Leerlauf", "820 ±50 U/min", "JH"],
    ["Thermostat", "öffnet ca. 85 °C, ganz offen ca. 105 °C, Hub mind. 7 mm", "JH"],
    ["Kühlerlüfter", "Stufe 1 ein 93–98 °C / aus 88–93 °C · Stufe 2 ein 100–105 °C / aus 95–100 °C", "JH"],
    ["Cetanzahl", "mindestens 45", "JH"]
  ];
  var PETROL_COMPRESSION = ["Kompression", "10–13 bar · mindestens 8 bar · Unterschied höchstens 3 bar", "JH"];
  var INJECTION_PRESSURE = ["Kraftstoffdruck", "ca. 2,0 bar (Unterdruckschlauch am Regler drauf), ca. 2,5 bar (abgezogen)", "JH"];
  var SPECS = {
    DF: { title: "1,9 l Vergaser", power: "44 kW / 60 PS", rows: [
      ["Leerlauf", "750 ±50 U/min ohne Leerlaufstabilisierung, 800 ±50 mit", "JH"],
      ["Zündzeitpunkt", "5° ±1° NACH OT bei 750 ±50 U/min", "SWG"],
      PETROL_COMPRESSION,
      ["Kraftstoff", "ROZ 91 (Normal)", "JH"],
      ["Vergaser", "Solex 34 PICT-5 · CO 1,5 ±0,5 %", "JH"]
    ] },
    DG: { title: "1,9 l Registervergaser", power: "57 kW / 78 PS", rows: [
      ["Leerlauf", "Vergaser 2E3: 900 ±50 U/min · 2E4: 850–950 U/min", "JH"],
      ["Zündzeitpunkt", "5° ±1° vor OT bei 900 ±50 U/min", "SWG"],
      PETROL_COMPRESSION,
      ["Kraftstoff", "ROZ 91 (Normal)", "JH"],
      ["Vergaser", "Pierburg 2E3 oder 2E4 · CO 1,5 ±0,5 %", "JH"]
    ] },
    SP: { title: "1,9 l Registervergaser (Schweiz)", power: "54 kW / 73 PS", rows: [
      ["Leerlauf", "Vergaser 2E3: 900 ±50 U/min · 2E4: 850–950 U/min", "JH"],
      ["Zündzeitpunkt", "5° vor OT", "TP"],
      PETROL_COMPRESSION,
      ["Kraftstoff", "ROZ 91 (Normal)", "JH"]
    ] },
    EY: { title: "1,9 l Vergaser (schwacher Sprit)", power: "41 kW / 56 PS", rows: [
      ["Zündzeitpunkt", "5° ±1° vor OT bei 850 ±50 U/min", "SWG"],
      ["Kraftstoff", "ROZ 83", "TP"]
    ] },
    GW: { title: "1,9 l Einspritzer (Digijet)", power: "66 kW / 90 PS", rows: [
      ["Leerlauf", "880 ±50 U/min", "SWG"],
      ["Zündzeitpunkt", "10° ±1° vor OT bei 880 ±50 U/min (bleifrei ROZ 95: 5°)", "SWG"],
      PETROL_COMPRESSION,
      ["Kraftstoff", "ROZ 98 (Super Plus)", "JH"],
      INJECTION_PRESSURE
    ] },
    DH: { title: "1,9 l Einspritzer mit Kat (USA/Kanada)", power: "61 kW / 83 PS", rows: [
      PETROL_COMPRESSION,
      INJECTION_PRESSURE
    ] },
    MV: { title: "2,1 l Einspritzer mit Kat (Digifant)", power: "70 kW / 95 PS", rows: [
      ["Leerlauf", "880 ±50 U/min", "SWG"],
      ["Zündzeitpunkt", "5° ±1° vor OT bei 2250 ±250 U/min", "SWG"],
      PETROL_COMPRESSION,
      ["Kraftstoff", "ROZ 91 (Normal)", "JH"],
      INJECTION_PRESSURE
    ] },
    SS: { title: "2,1 l Einspritzer mit Kat (Digifant)", power: "68 kW / 92 PS", rows: [
      ["Leerlauf", "880 ±50 U/min", "SWG"],
      ["Zündzeitpunkt", "5° ±1° vor OT bei 2250 ±250 U/min", "SWG"],
      PETROL_COMPRESSION,
      ["Kraftstoff", "ROZ 91 (Normal)", "JH"],
      INJECTION_PRESSURE
    ] },
    SR: { title: "2,1 l Einspritzer mit Kat (Schweiz)", power: "64 kW / 87 PS", rows: [
      ["Zündzeitpunkt", "5° vor OT", "TP"],
      PETROL_COMPRESSION,
      ["Kraftstoff", "ROZ 91 (Normal)", "JH"],
      INJECTION_PRESSURE
    ] },
    DJ: { title: "2,1 l Einspritzer (Digijet)", power: "82 kW / 112 PS", rows: [
      ["Leerlauf", "800 ±50 U/min", "SWG"],
      ["Zündzeitpunkt", "10° ±1° vor OT bei 800 ±50 U/min (bleifrei ROZ 95: 5°)", "SWG"],
      ["Kompression", "11–14 bar · mindestens 8 bar · Unterschied höchstens 3 bar", "JH"],
      ["Kraftstoff", "ROZ 98 (Super Plus)", "JH"],
      INJECTION_PRESSURE
    ] },
    CS: { title: "1,6 l Diesel", power: "37 kW / 50 PS", rows: [
      ["Öldruck (80 °C Öl, 2000/min)", "mindestens 2,0 bar", "JH"],
      ["Höchstdrehzahl", "4800 ±50 U/min", "JH"],
      ["Abspritzdruck Düsen", "neu 130–138 bar · Verschleißgrenze 120 bar", "JH"]
    ] },
    KY: { title: "1,7 l Diesel", power: "42 kW / 57 PS", rows: [
      ["Öldruck (80 °C Öl, 2000/min)", "mindestens 1,1 bar", "JH"],
      ["Höchstdrehzahl", "4800 ±50 U/min", "JH"],
      ["Abspritzdruck Düsen", "neu 130–138 bar · Verschleißgrenze 120 bar", "JH"]
    ] },
    JX: { title: "1,6 l Turbodiesel", power: "51 kW / 70 PS", rows: [
      ["Öldruck (80 °C Öl, 2000/min)", "mindestens 1,1 bar", "JH"],
      ["Höchstdrehzahl", "5100 ±50 U/min", "JH"],
      ["Abspritzdruck Düsen", "neu 155–163 bar · Verschleißgrenze 140 bar", "JH"]
    ] }
  };
  var SOURCE_NAMES = {
    JH: "„Jetzt helfe ich mir selbst“",
    SWG: "„So wird’s gemacht“",
    TP: "T3-Pedia"
  };
  function specsFor(code = "", family2 = "") {
    const c = String(code).trim().toUpperCase();
    const s = SPECS[c];
    const common = family2 === "diesel" || ["CS", "KY", "JX"].includes(c) ? DIESEL_COMMON : (family2 == null ? void 0 : family2.startsWith("wbx")) || s && !["CS", "KY", "JX"].includes(c) ? WBX_COMMON : null;
    if (!s && !common) return null;
    return { code: s ? c : "", title: (s == null ? void 0 : s.title) || "", power: (s == null ? void 0 : s.power) || "", rows: [...(s == null ? void 0 : s.rows) || [], ...common || []] };
  }

  // ../../t3-hub/js/views/vehicle.js
  var FACT_SUGGESTIONS = [
    "Erstzulassung",
    "FIN",
    "Farbe",
    "Aufbau",
    "Hubraum",
    "Leistung",
    "Höchstgeschwindigkeit",
    "Leergewicht",
    "Zul. Gesamtgewicht",
    "Anhängelast",
    "Reifen",
    "Maße (L × B × H)",
    "Bemerkungen"
  ];
  function vehicleCard(v) {
    const id = vehicleIdentity(v);
    const oldEngine = id.family || id.code ? "" : String(v.engine || "").trim();
    const base = [
      ["Name", v.name],
      ["Modell", id.model],
      ["Baujahr", id.year || "Nicht eingetragen"],
      ["Kennzeichen", v.plate],
      ["Motor", id.family ? id.family.label : oldEngine],
      ["Motorkennbuchstabe", id.code],
      ["Kraftstoff", id.fuel],
      ["Getriebe", id.gearboxLabel || GEARBOX_UNKNOWN]
    ].filter(([, val]) => val);
    const rows = [...base, ...v.facts.filter((f) => f.k || f.v).map((f) => [f.k, f.v])];
    return '<section class="sec"><div class="sec-head"><h2>Fahrzeugakte</h2><button type="button" class="add" data-action="edit-vehicle">Bearbeiten</button></div>\n    <div class="card"><dl class="facts">'.concat(rows.map(([k, val]) => "<dt>".concat(esc(k), "</dt><dd>").concat(esc(val), "</dd>")).join(""), "</dl>\n    ").concat(v.facts.length ? "" : '<p class="hint" style="padding:0 14px 14px;margin:0">Tipp: Unter „Bearbeiten“ kannst du alle Daten aus dem Fahrzeugschein ergänzen.</p>', "</div></section>");
  }
  function factRow(k = "", v = "", i = 0) {
    return '<div class="fact-row" data-fact>\n    <input aria-label="Bezeichnung" name="fk" value="'.concat(esc(k), '" placeholder="z. B. ').concat(esc(FACT_SUGGESTIONS[i % FACT_SUGGESTIONS.length]), '" list="fact-suggestions">\n    <input aria-label="Wert" name="fv" value="').concat(esc(v), '" placeholder="Wert">\n    <button type="button" class="icon-btn" data-remove-fact aria-label="Feld entfernen">×</button>\n  </div>');
  }
  function editVehicleSheet(vehicle, save) {
    var _a, _b;
    const v = vehicle;
    const id = vehicleIdentity(v);
    const suggested = id.year ? null : yearFromModelText(v.model);
    const yearValue = (_a = id.year) != null ? _a : suggested;
    const yearSuggested = !id.year && !!suggested;
    const facts = v.facts.length ? v.facts : FACT_SUGGESTIONS.slice(0, 6).map((k) => ({ k, v: "" }));
    openSheet({
      title: "Fahrzeugakte bearbeiten",
      body: '\n      <div class="field"><label for="v-name">Name</label><input id="v-name" name="name" value="'.concat(esc(v.name), '" placeholder="z. B. Peanut" autocomplete="off"></div>\n      <div class="field"><label for="v-year">Baujahr (optional)</label><input id="v-year" name="year" inputmode="numeric" value="').concat(yearValue != null ? yearValue : "", '" placeholder="z. B. 1985" maxlength="4" autocomplete="off">\n        ').concat(yearSuggested ? '<p class="hint" style="margin:0">Aus dem bisherigen Text übernommen. Gespeichert wird es erst mit „Speichern“.</p>' : "", '</div>\n      <div class="field"><label for="v-plate">Kennzeichen</label><input id="v-plate" name="plate" value="').concat(esc(v.plate), '" placeholder="B AB 1234 H" autocapitalize="characters" autocomplete="off"></div>\n      <p class="hint" style="margin:0">Kennzeichen mit Leerzeichen eingeben, so wie es auf dem Schild steht. Ein H für Oldtimer einfach ans Ende.</p>\n      <div class="two">\n        <div class="field"><label for="v-fam">Motor-Bauart</label><select id="v-fam" name="engineFamily"><option value="">weiß ich nicht</option>').concat(ENGINE_FAMILIES.map((f) => '<option value="'.concat(f.id, '" ').concat(f.id === id.familyId ? "selected" : "", ">").concat(esc(f.label), "</option>")).join(""), '</select></div>\n        <div class="field"><label for="v-code">Kennbuchstaben</label><input id="v-code" name="engineCode" value="').concat(esc(v.engineCode || ""), '" placeholder="z. B. MV" autocapitalize="characters" autocomplete="off" maxlength="3"></div>\n      </div>\n      <div class="field"><label for="v-gear">Getriebe</label><select id="v-gear" name="gearbox"><option value="">weiß ich nicht</option>').concat(GEARBOXES.map((g) => '<option value="'.concat(g.id, '" ').concat(g.id === id.gearbox ? "selected" : "", ">").concat(esc(g.label), "</option>")).join(""), '</select></div>\n      <div class="field"><label for="v-tank">Tankinhalt in Litern</label><input id="v-tank" name="tankLiters" inputmode="numeric" value="').concat((_b = v.tankLiters) != null ? _b : 60, '" placeholder="60"></div>\n      <div class="field"><label>Weitere Daten</label><div id="facts" class="facts-edit">').concat(facts.map((f, i) => factRow(f.k, f.v, i)).join(""), '</div>\n        <button type="button" class="add" id="add-fact" style="justify-self:start">+ Feld hinzufügen</button></div>\n      <datalist id="fact-suggestions">').concat(FACT_SUGGESTIONS.map((s) => '<option value="'.concat(esc(s), '">')).join(""), "</datalist>"),
      onReady(form) {
        const list2 = form.querySelector("#facts");
        form.querySelector("#add-fact").onclick = () => {
          list2.insertAdjacentHTML("beforeend", factRow("", "", list2.children.length));
          list2.lastElementChild.querySelector("input").focus();
        };
        list2.addEventListener("click", (e) => {
          if (e.target.closest("[data-remove-fact]")) e.target.closest("[data-fact]").remove();
        });
      },
      async onSubmit(form) {
        const name = form.elements["name"].value.trim();
        if (!name) return "Bitte gib deinem Fahrzeug einen Namen.";
        const facts2 = [...form.querySelectorAll("[data-fact]")].map((row2) => ({ k: row2.querySelector("[name=fk]").value.trim(), v: row2.querySelector("[name=fv]").value.trim() })).filter((f) => f.k && f.v);
        const py = parseYear(form.elements["year"].value);
        if (py.error) return py.error;
        await save({
          ...v,
          name,
          year: py.year,
          model: modelText(py.year),
          gearbox: form.elements["gearbox"].value || null,
          plate: form.elements["plate"].value.trim().toUpperCase().replace(/\s+/g, " "),
          engineFamily: form.elements["engineFamily"].value || null,
          engineCode: form.elements["engineCode"].value.trim().toUpperCase(),
          // Motor-Text wird nicht mehr frei eingegeben, sondern aus Bauart und Kennbuchstaben gebildet.
          engine: engineText(form.elements["engineFamily"].value, form.elements["engineCode"].value),
          tankLiters: Math.max(20, Math.min(200, parseInt(form.elements["tankLiters"].value, 10) || 60)),
          facts: facts2
        });
        toast("Fahrzeugakte gespeichert");
      }
    });
  }
  function photoFrameSheet(vehicle, save) {
    const pos = { x: 50, y: 50, zoom: 100, ...vehicle.photoPos || {} };
    openSheet({
      title: "Foto-Ausschnitt",
      body: '\n      <div class="frame-preview"><img id="fp-img" src="'.concat(vehicle.photo, '" alt="Vorschau"></div>\n      <div class="field"><label for="fp-x">Links ↔ Rechts</label><input id="fp-x" name="x" type="range" min="0" max="100" value="').concat(pos.x, '"></div>\n      <div class="field"><label for="fp-y">Oben ↕ Unten</label><input id="fp-y" name="y" type="range" min="0" max="100" value="').concat(pos.y, '"></div>\n      <div class="field"><label for="fp-z">Zoom</label><input id="fp-z" name="zoom" type="range" min="100" max="250" step="5" value="').concat(pos.zoom, '"></div>\n      <button type="button" class="add" id="fp-reset" style="justify-self:start">Zurücksetzen</button>'),
      onReady(form) {
        const img = form.querySelector("#fp-img");
        const apply = () => Object.assign(img.style, photoStyle({ x: +form.elements.x.value, y: +form.elements.y.value, zoom: +form.elements.zoom.value }));
        form.addEventListener("input", apply);
        form.querySelector("#fp-reset").onclick = () => {
          form.elements.x.value = 50;
          form.elements.y.value = 50;
          form.elements.zoom.value = 100;
          apply();
        };
        apply();
      },
      async onSubmit(form) {
        await save({ ...vehicle, photoPos: { x: +form.elements.x.value, y: +form.elements.y.value, zoom: +form.elements.zoom.value } });
        toast("Ausschnitt gespeichert");
      }
    });
  }
  function photoStyle(p = {}) {
    var _a, _b, _c;
    const x = (_a = p.x) != null ? _a : 50, y = (_b = p.y) != null ? _b : 50, z = ((_c = p.zoom) != null ? _c : 100) / 100;
    return { objectPosition: "".concat(x, "% ").concat(y, "%"), transformOrigin: "".concat(x, "% ").concat(y, "%"), transform: z > 1 ? "scale(".concat(z, ")") : "" };
  }
  var photoStyleAttr = (p) => {
    const s = photoStyle(p);
    return "object-position:".concat(s.objectPosition, ";transform-origin:").concat(s.transformOrigin, ";").concat(s.transform ? "transform:".concat(s.transform, ";") : "");
  };
  var MOD_KINDS = ["Anbau", "Umbau", "Ausstattung"];
  var MOD_STATUS = [
    ["eingetragen", "Eingetragen"],
    ["frei", "Nicht nötig"],
    ["offen", "Eintragung offen"],
    ["unklar", "Unklar"]
  ];
  var MOD_PILL = { eingetragen: "ok", offen: "soon" };
  var statusLabel = (k) => (MOD_STATUS.find(([key]) => key === k) || MOD_STATUS[3])[1];
  function modsCard(v) {
    const mods = v.mods || [];
    const open = mods.filter((m) => m.status === "offen").length;
    return '<section class="sec"><div class="sec-head"><h2>Anbauten &amp; Eintragungen</h2><button type="button" class="add" data-action="add-mod">+ Anbau</button></div>\n    '.concat(mods.length ? '<div class="card list">'.concat(mods.map((m) => '<button type="button" class="row row-btn" data-edit-mod="'.concat(m.id, '">\n          <div class="t">').concat(esc(m.name), '<span class="tag">').concat(esc(m.kind), '</span></div>\n          <div class="s">').concat([m.date ? fmtDate(m.date) : "", m.note ? esc(m.note) : ""].filter(Boolean).join(" · ") || "&nbsp;", '</div>\n          <div class="r"><span class="pill ').concat(MOD_PILL[m.status] || "unk", '">').concat(statusLabel(m.status), "</span></div></button>")).join(""), "</div>\n        ").concat(open ? '<p class="hint">'.concat(open === 1 ? "Eine Eintragung ist" : open + " Eintragungen sind", " noch offen – an den nächsten TÜV-Termin denken.</p>") : "") : '<div class="card soon-card"><h3>Noch keine Anbauten</h3><p>Lichtleiste, Dachträger, Markise, Fahrwerk, Standheizung … Hier hältst du fest, was an deinem Bus verändert wurde und ob es eingetragen ist.</p></div>', "\n  </section>");
  }
  function modSheet(vehicle, mod, save) {
    const edit = !!mod;
    const m = mod || { name: "", kind: "Anbau", status: "unklar", date: "", note: "" };
    openSheet({
      title: edit ? "Anbau bearbeiten" : "Neuer Anbau",
      body: '\n      <div class="field"><label for="m-name">Was?</label><input id="m-name" name="name" value="'.concat(esc(m.name), '" placeholder="z. B. LED-Lichtleiste auf dem Dach" autocomplete="off"></div>\n      <div class="two">\n        <div class="field"><label for="m-kind">Art</label><select id="m-kind" name="kind">').concat(MOD_KINDS.map((k) => "<option ".concat(k === m.kind ? "selected" : "", ">").concat(k, "</option>")).join(""), '</select></div>\n        <div class="field"><label for="m-date">Seit (optional)</label><input id="m-date" name="date" type="date" value="').concat(esc(m.date), '" max="').concat(todayIso(), '"></div>\n      </div>\n      <div class="field"><label for="m-status">Eintragung</label><select id="m-status" name="status">').concat(MOD_STATUS.map(([k, l]) => '<option value="'.concat(k, '" ').concat(k === m.status ? "selected" : "", ">").concat(l, "</option>")).join(""), '</select></div>\n      <div class="field"><label for="m-note">Notiz (optional)</label><textarea id="m-note" name="note" rows="3" placeholder="z. B. Hersteller, ABE/Teilegutachten, Prüfer, Kosten">').concat(esc(m.note), "</textarea></div>\n      ").concat(edit ? '<button type="button" class="danger-link" id="m-del">Anbau löschen</button>' : ""),
      onReady(form) {
        const del = form.querySelector("#m-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await save({ ...vehicle, mods: (vehicle.mods || []).filter((x) => x.id !== m.id) });
            closeSheet();
            toast("Anbau gelöscht");
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen";
        };
      },
      async onSubmit(form) {
        const el = form.elements;
        const name = el.name.value.trim();
        if (!name) return "Bitte trag ein, was angebaut oder umgebaut wurde.";
        const item = { id: m.id || newId(), name, kind: el.kind.value, status: el.status.value, date: el.date.value, note: el.note.value.trim() };
        const list2 = vehicle.mods || [];
        const mods = edit ? list2.map((x) => x.id === item.id ? item : x) : [...list2, item];
        await save({ ...vehicle, mods });
        toast(edit ? "Anbau gespeichert" : "Anbau hinzugefügt");
      }
    });
  }
  function specsCard(v) {
    const sp = specsFor(v.engineCode, v.engineFamily);
    if (!sp) {
      return '<section class="sec"><div class="sec-head"><h2>Sollwerte</h2></div>\n      <div class="card soon-card"><p>Trag in der Fahrzeugakte Motor-Bauart und Kennbuchstaben ein – dann stehen hier Leerlauf, Kompression, Öldruck und weitere Sollwerte für deinen Motor.</p></div></section>';
    }
    const used = [...new Set(sp.rows.map((r) => r[2]))].map((k) => SOURCE_NAMES[k] || k);
    return '<section class="sec"><div class="sec-head"><h2>Sollwerte'.concat(sp.code ? ' <span class="faint">'.concat(esc(sp.code), "</span>") : "", '</h2></div>\n    <div class="card">').concat(sp.title ? '<p class="hint" style="padding:12px 14px 0;margin:0">'.concat(esc(sp.title), " · ").concat(esc(sp.power), "</p>") : '<p class="hint" style="padding:12px 14px 0;margin:0">Allgemeine Werte für die Bauart. Mit Kennbuchstaben kommen Leerlauf, Zündzeitpunkt und Kompression dazu.</p>', '\n      <dl class="facts">').concat(sp.rows.map(([k, val, src]) => "<dt>".concat(esc(k), "</dt><dd>").concat(esc(val)).concat(src === "TP" ? ' <span class="faint">(T3-Pedia)</span>' : "", "</dd>")).join(""), '</dl>\n      <p class="hint" style="padding:0 14px 14px;margin:0">Quellen: ').concat(used.map(esc).join(", "), ". Nur Zahlen übernommen.</p></div></section>");
  }

  // ../../t3-hub/js/views/cockpit.js
  var swept = false;
  function dial(val, avg) {
    const W2 = 200, cx = 100, cy = 100, r = 84, max = 25, a0 = -225, span = 270;
    const ang = (v) => (a0 + Math.max(0, Math.min(max, v)) / max * span) * Math.PI / 180;
    const pt = (v, rr) => [cx + Math.cos(ang(v)) * rr, cy + Math.sin(ang(v)) * rr];
    const f = (n) => n.toFixed(1);
    let ticks = "";
    for (let v = 0; v <= max; v++) {
      const major = v % 5 === 0;
      const [x1, y1] = pt(v, r), [x2, y2] = pt(v, r - (major ? 12 : 6));
      ticks += '<line x1="'.concat(f(x1), '" y1="').concat(f(y1), '" x2="').concat(f(x2), '" y2="').concat(f(y2), '" stroke="').concat(major ? "var(--inst-fg)" : "var(--inst-tick)", '" stroke-width="').concat(major ? 2.2 : 1.2, '"/>');
      if (major) {
        const [tx, ty] = pt(v, r - 24);
        ticks += '<text x="'.concat(f(tx), '" y="').concat(f(ty + 5), '" font-size="15" fill="var(--inst-fg)" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="600">').concat(v, "</text>");
      }
    }
    const arc = (v1, v2, rr) => {
      const [x1, y1] = pt(v1, rr), [x2, y2] = pt(v2, rr);
      return "M".concat(f(x1), ",").concat(f(y1), "A").concat(rr, ",").concat(rr, " 0 0 1 ").concat(f(x2), ",").concat(f(y2));
    };
    let needle = "";
    if (val != null) {
      const [n0x, n0y] = pt(0, r - 16), t0x = 2 * cx - pt(0, 14)[0], t0y = 2 * cy - pt(0, 14)[1];
      const rot = (Math.max(0, Math.min(max, val)) / max * span).toFixed(1);
      const still = swept || typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
      swept = true;
      const sweep = still ? "" : '<animateTransform attributeName="transform" type="rotate" from="0 '.concat(cx, " ").concat(cy, '" to="').concat(rot, " ").concat(cx, " ").concat(cy, '" dur="1.1s" begin="0.15s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.2 0.7 0.2 1"/>');
      needle = '<g class="needle" transform="rotate('.concat(still ? rot : 0, " ").concat(cx, " ").concat(cy, ')">').concat(sweep, '<line x1="').concat(f(t0x), '" y1="').concat(f(t0y), '" x2="').concat(f(n0x), '" y2="').concat(f(n0y), '" stroke="var(--needle)" stroke-width="3.5" stroke-linecap="round"/></g>');
    }
    let avgMark = "";
    if (avg != null) {
      const [ax1, ay1] = pt(avg, r + 1), [ax2, ay2] = pt(avg, r - 14);
      avgMark = '<line x1="'.concat(f(ax1), '" y1="').concat(f(ay1), '" x2="').concat(f(ax2), '" y2="').concat(f(ay2), '" stroke="var(--amber)" stroke-width="4" stroke-linecap="round"/>');
    }
    return '<svg viewBox="0 0 '.concat(W2, " ").concat(W2, '" role="img" aria-label="Letzter Verbrauch ').concat(val != null ? de(val, 1) : "unbekannt", ' Liter pro 100 Kilometer">\n    <defs>\n      <radialGradient id="face" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#22231f"/><stop offset="1" stop-color="#0f100e"/></radialGradient>\n      <linearGradient id="bezel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a4b45"/><stop offset=".5" stop-color="#1c1d1a"/><stop offset="1" stop-color="#3a3b36"/></linearGradient>\n      <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".09"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>\n    </defs>\n    <circle cx="').concat(cx, '" cy="').concat(cy, '" r="').concat(r + 11, '" fill="url(#bezel)"/><circle cx="').concat(cx, '" cy="').concat(cy, '" r="').concat(r + 7, '" fill="url(#face)"/>\n    <path d="').concat(arc(15, 25, r - 3), '" fill="none" stroke="var(--needle)" stroke-width="4" opacity=".55"/>\n    ').concat(ticks).concat(avgMark, '\n    <text x="').concat(cx, '" y="').concat(cy + 30, '" font-size="11" fill="var(--inst-tick)" text-anchor="middle" letter-spacing="1.5">L/100 KM</text>\n    <text x="').concat(cx, '" y="').concat(cy + 52, '" font-size="24" fill="var(--inst-fg)" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700">').concat(val != null ? de(val, 1) : "–", "</text>\n    ").concat(needle, '\n    <circle cx="').concat(cx, '" cy="').concat(cy, '" r="10" fill="#2a2b27" stroke="#4a4b45"/><circle cx="').concat(cx, '" cy="').concat(cy, '" r="').concat(r + 7, '" fill="url(#glass)" pointer-events="none"/>\n  </svg>');
  }
  function plateTag(plate) {
    return '<span class="plate" aria-label="Kennzeichen '.concat(esc(plate), '">').concat(esc(plate.trim().replace(/\s+/g, " ")), "</span>");
  }
  var WRENCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z"/></svg>';
  var maint = (due, soon, unknown, level = "green") => {
    const color = { green: "var(--ok)", yellow: "var(--warn)", red: "var(--bad)" }[level];
    const [n, word, label] = due ? [due, "fällig", "".concat(due, " überfällig")] : soon ? [soon, "bald", "".concat(soon, " bald fällig")] : [0, "fällig", "nichts fällig"];
    return '<span class="lamp" style="background:'.concat(color, '" role="img" aria-label="').concat(label, '"></span>').concat(n, " <small>").concat(word, "</small> · ").concat(unknown, " <small>offen</small>");
  };
  function cockpit({ vehicle, km, avg, last, due, soon = 0, unknown, level = "green", check: check2 = { state: "none" } }) {
    const lamp = {
      ok: ["var(--ok)", "Letzte Tankung im üblichen Bereich (".concat(check2.diff != null ? (check2.diff > 0 ? "+" : "−") + de(Math.abs(check2.diff), 0) : "", " % zum bisherigen Schnitt)")],
      high: ["var(--warn)", "Letzte Tankung ".concat(check2.diff != null ? de(check2.diff, 0) : "", " % über dem bisherigen Schnitt")],
      none: ["var(--muted)", "Noch zu wenige Volltankungen für eine Bewertung"]
    }[check2.state];
    const v = vehicle;
    const meta = '<div class="meta">'.concat(v.plate ? plateTag(v.plate) : "").concat(engineLabel(v) ? "<span>".concat(esc(engineLabel(v)), "</span>") : "", "</div>");
    const file = '<input type="file" id="photo-in" accept="image/*">';
    const hero = v.photo ? '<div class="hero"><img src="'.concat(v.photo, '" alt="Foto von ').concat(esc(v.name), '" style="').concat(photoStyleAttr(v.photoPos), '"><details class="photo-menu"><summary aria-label="Foto einstellen">').concat(WRENCH, '</summary><div class="pm-list"><button type="button" data-action="photo-frame">Ausschnitt anpassen</button><label>Foto ändern').concat(file, '</label></div></details><div class="cap"><div class="eyebrow">').concat(esc(v.model), "</div><h1>").concat(esc(v.name), "</h1>").concat(meta, "</div></div>") : '<div class="hero empty"><div><div class="eyebrow" style="color:var(--muted)">'.concat(esc(v.model), "</div><h1>").concat(esc(v.name), "</h1>").concat(meta, '<label class="photo-btn">Foto von ').concat(esc(v.name), " hinzufügen").concat(file, "</label></div></div>");
    const digits = String(Math.round(km)).padStart(6, "0").split("").map((x) => "<span>".concat(x, "</span>")).join("");
    return "".concat(hero, '\n    <div class="cluster">\n      <div class="dial">').concat(dial(last, avg), '</div>\n      <div class="readouts">\n        <button type="button" class="ro odo-btn" data-action="set-km" aria-label="Tachostand ').concat(de(km), ' km – antippen zum Eintragen"><div class="k">Tachostand <span class="odo-edit" aria-hidden="true">✎</span></div><div class="odo">').concat(digits, '</div></button>\n        <div class="ro"><div class="k">Ø Verbrauch</div><div class="v"><span class="lamp" style="background:').concat(lamp[0], '" title="').concat(esc(lamp[1]), '" role="img" aria-label="').concat(esc(lamp[1]), '"></span>').concat(avg != null ? de(avg, 1) : "–", ' <small>l/100 km</small></div></div>\n        <div class="ro"><div class="k">Wartung</div><div class="v">').concat(maint(due, soon, unknown, level), "</div></div>\n      </div>\n    </div>");
  }

  // ../../t3-hub/js/views/charts.js
  var MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
  var toDate = (s) => /* @__PURE__ */ new Date(s + "T00:00:00");
  var monthLabel = (s) => {
    const d = toDate(s);
    return MONTHS[d.getMonth()] + " " + String(d.getFullYear()).slice(2);
  };
  var points = {};
  function niceRange(vals, step4) {
    const mn = Math.floor(Math.min(...vals) / step4) * step4;
    const mx = Math.ceil(Math.max(...vals) / step4) * step4;
    return [mn, mx === mn ? mn + step4 : mx];
  }
  function lineChart(id, pts, { label, step: step4, dec: dec2, avg, avgDec }) {
    if (pts.length < 2) return '<div class="empty">Ab zwei Werten erscheint hier ein Diagramm.</div>';
    const W2 = 340, H2 = 180, L = 34, R = 10, T = 14, B = 24;
    const xs = pts.map((p) => toDate(p.date).getTime()), x0 = Math.min(...xs), x1 = Math.max(...xs);
    const [mn, mx] = niceRange(pts.map((p) => p.y), step4);
    const X = (t) => L + (t - x0) / (x1 - x0 || 1) * (W2 - L - R);
    const Y = (v) => T + (mx - v) / (mx - mn) * (H2 - T - B);
    const ticks = [0, 1, 2, 3].map((i) => mn + (mx - mn) * i / 3);
    const marks = (pts.length >= 5 ? [[pts[0], "start"], [pts[Math.floor(pts.length / 2)], "middle"], [pts[pts.length - 1], "end"]] : [[pts[0], "start"], [pts[pts.length - 1], "end"]]).filter(([p], i, arr) => i === 0 || monthLabel(p.date) !== monthLabel(arr[i - 1][0].date));
    const xl = marks.map(([p, anchor]) => '<text x="'.concat(X(toDate(p.date).getTime()), '" y="').concat(H2 - 6, '" font-size="10" fill="var(--muted)" text-anchor="').concat(anchor, '">').concat(monthLabel(p.date), "</text>")).join("");
    const line = pts.map((p) => "".concat(X(toDate(p.date).getTime()).toFixed(1), ",").concat(Y(p.y).toFixed(1))).join(" ");
    points[id] = pts.map((p) => ({ px: X(toDate(p.date).getTime()), py: Y(p.y), html: p.tip }));
    const last = pts[pts.length - 1];
    return '<div class="chart" data-chart="'.concat(id, '"><svg viewBox="0 0 ').concat(W2, " ").concat(H2, '" role="img" aria-label="').concat(esc(label), '">\n    ').concat(ticks.map((v) => '<line x1="'.concat(L, '" x2="').concat(W2 - R, '" y1="').concat(Y(v), '" y2="').concat(Y(v), '" stroke="var(--line)"/><text x="').concat(L - 6, '" y="').concat(Y(v) + 3.5, '" font-size="10" fill="var(--muted)" text-anchor="end">').concat(de(v, dec2), "</text>")).join(""), "\n    ").concat(avg != null ? '<line x1="'.concat(L, '" x2="').concat(W2 - R, '" y1="').concat(Y(avg), '" y2="').concat(Y(avg), '" stroke="var(--sand)" stroke-width="1.5" stroke-dasharray="4 4"/><text x="').concat(W2 - R, '" y="').concat(Y(avg) - 5, '" font-size="10" fill="var(--fg)" text-anchor="end" font-weight="600">Ø ').concat(de(avg, avgDec), "</text>") : "", '\n    <polyline points="').concat(line, '" fill="none" stroke="var(--amber)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>\n    <circle cx="').concat(X(toDate(last.date).getTime()), '" cy="').concat(Y(last.y), '" r="4" fill="var(--amber)" stroke="var(--panel)" stroke-width="2"/>\n    <line class="xh" x1="0" x2="0" y1="').concat(T, '" y2="').concat(H2 - B, '" stroke="var(--muted)" visibility="hidden"/>\n    <circle class="xd" r="5" fill="var(--amber)" stroke="var(--panel)" stroke-width="2" visibility="hidden"/>\n    ').concat(xl, '</svg><div class="tip" hidden></div></div>');
  }
  function barChart(id, rows, { label, step: step4, dec: dec2 }) {
    if (!rows.length) return '<div class="empty">Noch keine Daten.</div>';
    const W2 = 340, H2 = 170, L = 34, R = 6, T = 16, B = 24, gap = 2;
    const [, mx] = niceRange(rows.map((r) => r.y), step4);
    const bw = (W2 - L - R) / rows.length, Y = (v) => T + (mx - v) / mx * (H2 - T - B);
    const hi = rows.reduce((a, r) => r.y > a.y ? r : a), lo = rows.reduce((a, r) => r.y < a.y ? r : a);
    points[id] = rows.map((r, i) => ({ px: L + i * bw + bw / 2, py: Y(r.y), html: r.tip, bar: true }));
    return '<div class="chart" data-chart="'.concat(id, '"><svg viewBox="0 0 ').concat(W2, " ").concat(H2, '" role="img" aria-label="').concat(esc(label), '">\n    ').concat([0, mx / 2, mx].map((v) => '<line x1="'.concat(L, '" x2="').concat(W2 - R, '" y1="').concat(Y(v), '" y2="').concat(Y(v), '" stroke="var(--line)"/><text x="').concat(L - 6, '" y="').concat(Y(v) + 3.5, '" font-size="10" fill="var(--muted)" text-anchor="end">').concat(de(v, 0), "</text>")).join(""), "\n    ").concat(rows.map((r, i) => {
      const x = L + i * bw + gap / 2, w = bw - gap, y = Y(r.y), h = H2 - B - y, rr = Math.min(4, w / 2, h);
      const strong = r === hi || r === lo;
      return '<path d="M'.concat(x, ",").concat(H2 - B, "V").concat(y + rr, "Q").concat(x, ",").concat(y, " ").concat(x + rr, ",").concat(y, "H").concat(x + w - rr, "Q").concat(x + w, ",").concat(y, " ").concat(x + w, ",").concat(y + rr, "V").concat(H2 - B, 'Z" fill="').concat(strong ? "var(--amber)" : "var(--sand)", '" opacity="').concat(strong ? 1 : 0.55, '"/>\n        ').concat(strong ? '<text x="'.concat(x + w / 2, '" y="').concat(y - 4, '" font-size="10" fill="var(--fg)" text-anchor="middle" font-weight="600">').concat(de(r.y, dec2), "</text>") : "", "\n        ").concat(i % 2 === 0 || rows.length < 8 ? '<text x="'.concat(x + w / 2, '" y="').concat(H2 - 8, '" font-size="9.5" fill="var(--muted)" text-anchor="middle">').concat(r.short, "</text>") : "");
    }).join(""), '\n    <line class="xh" x1="0" x2="0" y1="').concat(T, '" y2="').concat(H2 - B, '" stroke="var(--muted)" visibility="hidden"/>\n    </svg><div class="tip" hidden></div></div>');
  }
  function hover(e) {
    const c = e.target.closest && e.target.closest(".chart");
    if (!c) return;
    const pts = points[c.dataset.chart];
    if (!pts) return;
    const svg = c.querySelector("svg"), r = svg.getBoundingClientRect(), k = r.width / 340;
    const mx = (e.clientX - r.left) / k;
    const best2 = pts.reduce((a, p) => Math.abs(p.px - mx) < Math.abs(a.px - mx) ? p : a);
    const xh = svg.querySelector(".xh"), xd = svg.querySelector(".xd"), tip = c.querySelector(".tip");
    xh.setAttribute("x1", best2.px);
    xh.setAttribute("x2", best2.px);
    xh.setAttribute("visibility", "visible");
    if (xd) {
      xd.setAttribute("cx", best2.px);
      xd.setAttribute("cy", best2.py);
      xd.setAttribute("visibility", "visible");
    }
    tip.innerHTML = best2.html;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(r.width - tw, best2.px * k - tw / 2)) + "px";
    tip.style.top = Math.max(0, best2.py * k - tip.offsetHeight - 12) + "px";
  }
  document.addEventListener("pointermove", hover);
  document.addEventListener("pointerdown", hover);
  document.addEventListener("pointerout", (e) => {
    const c = e.target.closest && e.target.closest(".chart");
    if (c && !c.contains(e.relatedTarget) && e.pointerType === "mouse") {
      c.querySelector(".tip").hidden = true;
      c.querySelectorAll(".xh,.xd").forEach((x) => x.setAttribute("visibility", "hidden"));
    }
  });

  // ../../t3-hub/js/views/home.js
  var PILL = { ok: "OK", soon: "Bald", over: "Fällig", unknown: "Offen" };
  var CLS = { ok: "ok", soon: "soon", over: "over", unknown: "unk" };
  function statusText(st) {
    if (st.state === "unknown") return "Noch nicht eingetragen. Einmal eintragen, wann es zuletzt gemacht wurde, dann rechnet die App.";
    if (st.state === "over") {
      const p2 = [];
      if (st.remainingKm != null && st.remainingKm <= 0) p2.push(de(-st.remainingKm) + " km");
      if (st.remainingDays != null && st.remainingDays <= 0) p2.push(-st.remainingDays + " Tagen");
      return "Überfällig seit " + p2.join(" / ");
    }
    const p = [];
    if (st.remainingKm != null) p.push("in " + de(st.remainingKm) + " km");
    if (st.remainingDays != null) p.push(st.remainingDays > 60 ? "bis " + fmtMonthYear(st.dueDate) : "in " + st.remainingDays + " Tagen");
    return "Fällig " + p.join(" oder ");
  }
  var pill = (state2) => '<span class="pill '.concat(CLS[state2], '">').concat(PILL[state2], "</span>");
  var dueText = (st) => st.state === "over" ? statusText(st) : "Fällig " + dueShort(st);
  var dueRow = ({ s, st }) => '<button type="button" class="row row-btn" data-edit-service="'.concat(s.id, '"><div class="t">').concat(esc(s.name), '</div><div class="s">').concat(esc(dueText(st)), '</div><div class="r">').concat(pill(st.state), "</div></button>");
  var STATUS_ICON = { green: "ok", yellow: "soon", red: "over" };
  function statusCard(services2, km) {
    const v = vehicleStatus(services2, km);
    const lamp = { green: "Grün", yellow: "Gelb", red: "Rot" }[v.level];
    return '<section class="sec"><div class="card vstatus '.concat(STATUS_ICON[v.level], '" role="status"><span class="lamp" aria-hidden="true"></span>\n    <div><h3><span class="sr">').concat(lamp, ": </span>").concat(esc(v.title), "</h3>").concat(v.text ? "<p>".concat(esc(v.text), "</p>") : "").concat(v.note ? '<p class="vs-note">'.concat(esc(v.note), "</p>") : "", "</div></div></section>");
  }
  function homeView({ services: services2, fuels, km }) {
    const h = homeDue(services2, km);
    const rows = h.due.map(dueRow).join("") + (h.next ? dueRow(h.next) : "");
    const extra = [
      h.moreDue ? '<button type="button" class="link-row" data-tab="wartung"><span>'.concat(h.moreDue === 1 ? "Noch 1 Punkt ist" : "Noch " + h.moreDue + " Punkte sind", ' dran</span><span aria-hidden="true">›</span></button>') : "",
      h.unknown ? '<button type="button" class="link-row quiet" data-action="bulk-done"><span>'.concat(h.unknown === 1 ? "1 Punkt hat" : h.unknown + " Punkte haben", ' noch kein Datum</span><span class="go">Eintragen ›</span></button>') : ""
    ].join("");
    const s = fuelStats(fuels);
    const last = s.rows[s.rows.length - 1];
    const recent = s.series.slice(-20).map((r) => ({ date: r.date, y: r.cons, tip: "<b>".concat(de(r.cons, 1), " l/100 km</b><br>").concat(fmtDate(r.date)) }));
    return "\n  ".concat(statusCard(services2, km), '\n  <section class="sec"><div class="sec-head"><h2>').concat(h.due.length ? "Als Nächstes fällig" : "Als Nächstes", '</h2><button type="button" class="add" data-tab="wartung">Alle</button></div>\n    ').concat(rows ? '<div class="card list">'.concat(rows, "</div>") : "").concat(extra ? '<div class="links">'.concat(extra, "</div>") : "", '</section>\n  <section class="sec"><div class="sec-head"><h2>Tanken</h2><button type="button" class="add" data-action="add-fuel">+ Tankung</button></div>\n    ').concat(last ? '<div class="card list"><button type="button" class="row row-btn" data-tab="tanken"><div class="t">Letzte Tankung</div><div class="s">'.concat(fmtDate(last.date), " · ").concat(de(last.liters, 1), " l · ").concat(de(last.pricePerLiter, 3), ' €/l</div><div class="r"><span class="num big">').concat(de(last.liters * last.pricePerLiter, 0), " €</span></div></button></div>\n         ").concat(recent.length >= 2 ? '<div class="card pad">'.concat(lineChart("home-cons", recent, { label: "Verbrauch der letzten Volltankungen", step: 2, dec: 0, avg: s.avgConsumption, avgDec: 1 }), '<p class="hint">Verbrauch der letzten ').concat(recent.length, " Volltankungen in l/100 km</p></div>") : "") : '<div class="card soon-card"><h3>Noch keine Tankungen</h3><p>Trag deine erste Tankung ein. Hast du bisher die App Road Trip benutzt? Unter Mehr → Daten übernimmst du deine alten Tankungen.</p></div>', "\n  </section>");
  }

  // ../../t3-hub/js/nav.js
  var LAYERS = [
    ["#sheet-root", (el, closeSheet2) => closeSheet2()],
    ["#guide-root", (el) => {
      var _a;
      return (_a = el.querySelector("#g-close")) == null ? void 0 : _a.click();
    }],
    ["#dx-root", (el) => {
      var _a;
      return (_a = el.querySelector("#dx-back") || el.querySelector("#dx-close")) == null ? void 0 : _a.click();
    }],
    ["#el-root", (el) => {
      var _a;
      return (_a = el.querySelector("#el-back")) == null ? void 0 : _a.click();
    }],
    ["#map-full", (el) => {
      var _a;
      return (_a = el.querySelector("#map-close")) == null ? void 0 : _a.click();
    }],
    ["#sk-root", (el) => {
      var _a;
      return (_a = el.querySelector("#sk-close")) == null ? void 0 : _a.click();
    }],
    ["#game-root", (el) => {
      var _a;
      return (_a = el.querySelector("#game-x")) == null ? void 0 : _a.click();
    }],
    [".att-viewer", (el) => el.click()]
  ];
  var layers = [];
  var ignored = 0;
  var handled = false;
  var matcher = (el) => el.nodeType === 1 ? LAYERS.find(([sel]) => el.matches(sel)) : null;
  function popHandled() {
    const h = handled;
    handled = false;
    return h;
  }
  function push(el, entry) {
    layers.push({ el, entry });
    history.pushState({ ...history.state || {}, layer: layers.length }, "", location.href);
  }
  function drop() {
    ignored += 1;
    history.back();
  }
  function initLayers(closeSheet2) {
    const observer = new MutationObserver((records) => {
      const removed = [];
      const added = [];
      for (const r of records) {
        r.removedNodes.forEach((n) => {
          const i = layers.findIndex((l) => l.el === n);
          if (i >= 0) removed.push(layers.splice(i, 1)[0]);
        });
        r.addedNodes.forEach((n) => {
          const m = matcher(n);
          if (m) added.push([n, m]);
        });
      }
      while (removed.length && added.length) {
        removed.shift();
        const [el, m] = added.shift();
        layers.push({ el, entry: m });
      }
      removed.forEach(() => drop());
      added.forEach(([el, m]) => push(el, m));
    });
    observer.observe(document.body, { childList: true });
    window.addEventListener("popstate", () => {
      if (ignored > 0) {
        ignored -= 1;
        handled = true;
        return;
      }
      const top = layers.pop();
      if (!top) return;
      handled = true;
      top.entry[1](top.el, closeSheet2);
      if (top.el.isConnected) push(top.el, top.entry);
    });
  }

  // ../../t3-hub/js/logic/nav.js
  var WSUBS = ["intervalle", "alle", "eintraege", "anleitungen"];
  var MSUBS = ["", "elektrik"];
  function normalizeNav(raw, tabs) {
    const s = raw && typeof raw === "object" ? raw : {};
    const tab2 = tabs.includes(s.tab) ? s.tab : "home";
    return {
      tab: tab2,
      wsub: WSUBS.includes(s.wsub) ? s.wsub : "intervalle",
      msub: MSUBS.includes(s.msub) ? s.msub : "",
      tour: tab2 === "touren" && typeof s.tour === "string" && s.tour ? s.tour : null
    };
  }
  function sameNav(a, b, tabs) {
    const x = normalizeNav(a, tabs);
    const y = normalizeNav(b, tabs);
    return x.tab === y.tab && x.wsub === y.wsub && x.msub === y.msub && x.tour === y.tour;
  }
  var navFromHash = (hash, tabs) => normalizeNav({ tab: String(hash || "").replace(/^#/, "") }, tabs);

  // ../../t3-hub/js/photo.js
  async function readPhoto(file, maxSide = 1600, quality = 0.82) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve2, reject) => {
        const i = new Image();
        i.onload = () => resolve2(i);
        i.onerror = () => reject(new Error("Bild konnte nicht gelesen werden"));
        i.src = url;
      });
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      return canvas.toDataURL("image/jpeg", quality);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // ../../t3-hub/js/logic/costs.js
  var COST_CATEGORIES = ["Kraftstoff", "Wartung", "Reparatur", "Ausbau", "Reise", "Sonstiges"];
  var TRIP_CATEGORIES = ["Camping / Stellplatz", "Fähre", "Maut / Vignette", "Essen", "Einkauf", "Ausflüge / Eintritt", "Parken", "Sonstiges"];
  var LUMP_SUM = "Pauschal";
  function tripOtherCost(tour) {
    return (tour.otherCost || 0) + (tour.expenses || []).reduce((a, e) => a + (e.amount || 0), 0);
  }
  function tripCostsByCategory(tour, fuelCost) {
    const m = /* @__PURE__ */ new Map();
    if (fuelCost > 0) m.set("Kraftstoff", fuelCost);
    if (tour.otherCost) m.set(LUMP_SUM, tour.otherCost);
    for (const e of tour.expenses || []) m.set(e.category, (m.get(e.category) || 0) + (e.amount || 0));
    return [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  }
  function tourStats(tour, fuels, currentKm2, today = /* @__PURE__ */ new Date()) {
    var _a;
    const fs = fuels.filter((f) => f.tourId === tour.id);
    const fuelCost = fs.reduce((a, f) => a + cost(f), 0);
    const liters = fs.reduce((a, f) => a + f.liters, 0);
    const endKm = (_a = tour.endKm) != null ? _a : currentKm2;
    const km = Math.max(0, (endKm != null ? endKm : tour.startKm) - tour.startKm);
    const from = /* @__PURE__ */ new Date(tour.from + "T00:00:00");
    const t = new Date(today);
    t.setHours(0, 0, 0, 0);
    const to = tour.to ? /* @__PURE__ */ new Date(tour.to + "T00:00:00") : !tour.endKm ? t : null;
    const days = to && to >= from ? Math.round((to - from) / 864e5) + 1 : null;
    const otherCost = tripOtherCost(tour);
    const total = fuelCost + otherCost;
    return {
      fuels: fs,
      fuelCost,
      liters,
      km,
      days,
      otherCost,
      total,
      per100: km > 0 ? total / km * 100 : null,
      perDay: days ? total / days : null,
      kmPerDay: days ? km / days : null,
      running: !tour.endKm,
      byCategory: tripCostsByCategory(tour, fuelCost)
    };
  }
  function fuelsInTour(tour, fuels) {
    return fuels.filter((f) => {
      if (f.date < tour.from) return false;
      if (tour.to && f.date > tour.to) return false;
      if (tour.startKm != null && f.km < tour.startKm) return false;
      if (tour.endKm != null && f.km > tour.endKm) return false;
      return true;
    });
  }
  function runningTour(tours, todayIso2) {
    return tours.filter((t) => !t.endKm && t.from <= todayIso2).sort((a, b) => b.from.localeCompare(a.from))[0] || null;
  }
  function costYears({ fuels, log, tours }) {
    const ys = new Set([...fuels, ...log].map((x) => x.date.slice(0, 4)));
    tours.forEach((t) => ys.add(t.from.slice(0, 4)));
    return [...ys].sort().reverse();
  }
  function costsByCategory({ fuels, log, tours }, year = null) {
    const inYear = (d) => !year || d.startsWith(year);
    const c = Object.fromEntries(COST_CATEGORIES.map((k) => [k, 0]));
    fuels.filter((f) => inYear(f.date)).forEach((f) => c.Kraftstoff += cost(f));
    log.filter((l) => inYear(l.date)).forEach((l) => {
      const k = COST_CATEGORIES.includes(l.category) ? l.category : "Sonstiges";
      c[k] += l.cost || 0;
    });
    tours.filter((t) => inYear(t.from)).forEach((t) => c.Reise += tripOtherCost(t));
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    return { byCategory: c, total };
  }
  function compareTours(tours, fuels, currentKm2) {
    return tours.filter((t) => t.endKm && t.to).map((t) => ({ tour: t, ...tourStats(t, fuels, currentKm2) })).sort((a, b) => b.tour.from.localeCompare(a.tour.from));
  }

  // ../../t3-hub/js/logic/checks.js
  var DEFAULT_TANK_LITERS = 60;
  var MAX_KM_BETWEEN = 900;
  var PRICE_DEVIATION = 0.2;
  var CONS_MIN = 6;
  var CONS_MAX = 30;
  var TANK_STRONG = 1.1;
  var byDateKm = (a, b) => a.date.localeCompare(b.date) || a.km - b.km;
  function fuelWarnings(entry, fuels, { tankLiters = DEFAULT_TANK_LITERS, today = /* @__PURE__ */ new Date() } = {}) {
    const out = [];
    const add = (code, text) => out.push({ code, text });
    const others = fuels.filter((f) => f.id !== entry.id).sort(byDateKm);
    const todayIso2 = new Date(today.getTime() - today.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    if (entry.date > todayIso2) add("future", "Das Datum liegt in der Zukunft.");
    const before = others.filter((f) => byDateKm(f, entry) <= 0 || f.date <= entry.date);
    const prev = before[before.length - 1];
    const next = others.find((f) => f.date > entry.date);
    if (prev && entry.km < prev.km) {
      add("km-lower", "Der Kilometerstand ist niedriger als bei der Tankung am ".concat(fmtDate(prev.date), " (").concat(de(prev.km), " km)."));
    }
    if (next && entry.km > next.km) {
      add("km-higher", "Der Kilometerstand ist höher als bei der späteren Tankung am ".concat(fmtDate(next.date), " (").concat(de(next.km), " km)."));
    }
    if (prev && entry.km - prev.km > MAX_KM_BETWEEN) {
      add("km-gap", "Seit der letzten Tankung sind es ".concat(de(entry.km - prev.km), " km – mehr als eine Tankfüllung. Fehlt eine Tankung?"));
    }
    if (entry.liters > tankLiters * TANK_STRONG) {
      add("liters", "".concat(de(entry.liters, 1), " Liter sind deutlich mehr, als in deinen Tank passen (").concat(de(tankLiters), " l laut Fahrzeugakte). Tippfehler?"));
    } else if (entry.liters > tankLiters) {
      add("liters-over", "Du hast ".concat(de(entry.liters, 1), " l eingetragen, dein Tank fasst laut Fahrzeugakte ").concat(de(tankLiters), " l. Bitte kurz prüfen."));
    }
    const recent = before.slice(-5);
    if (recent.length >= 3) {
      const avg = recent.reduce((a, f) => a + f.pricePerLiter, 0) / recent.length;
      if (Math.abs(entry.pricePerLiter - avg) / avg > PRICE_DEVIATION) {
        add("price", "Der Literpreis weicht stark von deinen letzten Tankungen ab (Schnitt ".concat(de(avg, 3), " €/l). Tippfehler?"));
      }
    }
    if (entry.full) {
      const probe = { ...entry, id: entry.id || "__neu__" };
      const row2 = withConsumption([...others, probe]).find((r) => r.id === probe.id);
      if (row2 && row2.cons != null && (row2.cons < CONS_MIN || row2.cons > CONS_MAX)) {
        add("cons", "Das ergibt ".concat(de(row2.cons, 1), " l/100 km. War die vorige Volltankung wirklich voll, oder fehlt eine Tankung?"));
      }
    }
    return out;
  }

  // ../../t3-hub/js/views/tanken.js
  var sub = "auswertung";
  var setSub = (s) => {
    sub = s;
  };
  function tankenView(state2) {
    const tabs = '<div class="tank-head"><div class="seg sub" role="tablist">\n    <button type="button" data-sub="auswertung" aria-pressed="'.concat(sub === "auswertung", '">Auswertung</button>\n    <button type="button" data-sub="tankbuch" aria-pressed="').concat(sub === "tankbuch", '">Tankbuch</button></div>\n    <button type="button" class="btn add-main" data-action="add-fuel" aria-label="Tankung eintragen">+ Tankung</button></div>');
    if (!state2.fuels.length) {
      return '<section class="sec"><div class="card soon-card"><h3>Noch keine Tankungen</h3>\n      <p>Trag deine erste Tankung ein. Hast du bisher die App Road Trip benutzt? Unter Mehr → Daten übernimmst du deine alten Tankungen.</p>\n      <button type="button" class="btn" data-action="add-fuel" style="justify-self:start;margin-top:6px">+ Tankung eintragen</button></div></section>';
    }
    return tabs + (sub === "auswertung" ? auswertung(state2) : tankbuch(state2));
  }
  function auswertung(state2) {
    const s = fuelStats(state2.fuels);
    const stat = (l, v, u, small) => '<div class="stat"><div class="label">'.concat(l, '</div><div class="v num">').concat(v, '<span class="u"> ').concat(u, "</span></div>").concat(small ? '<div class="s">'.concat(small, "</div>") : "", "</div>");
    const consPts = s.series.map((r) => ({ date: r.date, y: r.cons, tip: "<b>".concat(de(r.cons, 1), " l/100 km</b><br>").concat(fmtDate(r.date), " · ").concat(de(r.segKm), " km") }));
    const pricePts = s.rows.map((r) => ({ date: r.date, y: r.pricePerLiter, tip: "<b>".concat(de(r.pricePerLiter, 3), " €/l</b><br>").concat(fmtDate(r.date), " · ").concat(de(r.liters, 1), " l") })).sort((a, b) => a.date.localeCompare(b.date));
    const months = consumptionByMonth(state2.fuels).map((m) => {
      const [y, mo] = m.month.split("-");
      return { y: m.consumption, short: MONTHS[+mo - 1], tip: "<b>".concat(de(m.consumption, 1), " l/100 km</b><br>").concat(MONTHS[+mo - 1], " ").concat(y, " · ").concat(de(m.km), " km") };
    });
    const minmax = (a, al, b, bl) => '<div class="mm"><div><span class="label">'.concat(al, "</span>").concat(a, '</div><div><span class="label">').concat(bl, "</span>").concat(b, "</div></div>");
    const val = (v, unit, date) => '<b class="num">'.concat(v, " ").concat(unit, "</b><span>").concat(fmtDate(date), "</span>");
    return '\n  <section class="sec"><div class="sec-head"><h2>Seit Beginn</h2><span class="label">ab '.concat(fmtDate(s.since), '</span></div>\n    <div class="card stats">\n      ').concat(stat("Gefahren", de(s.km), "km"), "\n      ").concat(stat("Getankt", de(s.totalLiters, 0), "l", plural(s.count, "Tankung", "Tankungen")), "\n      ").concat(stat("Spritkosten", de(s.totalCost, 0), "€"), "\n      ").concat(stat("Ø Verbrauch", de(s.avgConsumption, 1), "l/100 km"), "\n      ").concat(stat("Ø Preis", de(s.avgPrice, 3), "€/l", "nach Litern gewichtet"), "\n      ").concat(stat("Sprit je 100 km", de(s.costPer100, 2), "€"), '\n    </div></section>\n  <section class="sec"><div class="sec-head"><h2>Verbrauch</h2><span class="label">l/100 km je Volltankung</span></div>\n    <div class="card pad">').concat(lineChart("cons", consPts, { label: "Verbrauch je Volltankung", step: 2, dec: 0, avg: s.avgConsumption, avgDec: 1 }), "\n    ").concat(s.best ? minmax(val(de(s.best.cons, 1), "l", s.best.date), "Bester Wert", val(de(s.worst.cons, 1), "l", s.worst.date), "Höchster Wert") : "", "\n    ").concat(checkLine(consumptionCheck(state2.fuels)), '</div></section>\n  <section class="sec"><div class="sec-head"><h2>Verbrauch je Monat</h2><span class="label">l/100 km</span></div>\n    <div class="card pad">').concat(barChart("mon", months, { label: "Verbrauch je Monat", step: 5, dec: 1 }), '\n    <p class="hint">Jede Volltankung zählt zu dem Monat, in dem sie war. Monate ohne Volltankung fehlen.</p></div></section>\n  <section class="sec"><div class="sec-head"><h2>Spritpreise</h2><span class="label">€/l je Tankung</span></div>\n    <div class="card pad">').concat(lineChart("price", pricePts, { label: "Spritpreis je Tankung", step: 0.2, dec: 2, avg: s.avgPrice, avgDec: 3 }), "\n    ").concat(minmax(val(de(s.cheapest.pricePerLiter, 3), "€", s.cheapest.date), "Günstigste", val(de(s.priciest.pricePerLiter, 3), "€", s.priciest.date), "Teuerste"), '</div></section>\n  <p class="hint">Tippe auf ein Diagramm, um einzelne Werte zu sehen.</p>');
  }
  function tankbuch(state2) {
    const tourName = (id) => (state2.tours.find((t) => t.id === id) || {}).name;
    const asc = withConsumption(state2.fuels);
    const rows = asc.map((f, i) => ({ ...f, dist: i > 0 ? f.km - asc[i - 1].km : null })).reverse();
    return '<section class="sec"><div class="sec-head"><h2>Tankbuch</h2><span class="label">'.concat(plural(state2.fuels.length, "Eintrag", "Einträge"), '</span></div>\n    <div class="card list">').concat(rows.map((f) => '<button type="button" class="row row-btn" data-edit-fuel="'.concat(f.id, '">\n      <div class="t num" style="font-size:18px">').concat(de(f.km), " km").concat(f.dist != null ? '<span class="dist">+'.concat(de(f.dist), " km</span>") : "", '<span class="tag">').concat(f.full ? "Voll" : "Teil", "</span>").concat(f.tourId && tourName(f.tourId) ? '<span class="tag">'.concat(esc(tourName(f.tourId)), "</span>") : "", '</div>\n      <div class="s">').concat(fmtDate(f.date), " · ").concat(de(f.liters, 2), " l · ").concat(de(f.pricePerLiter, 3), " €/l · ").concat(eurExact(f.liters * f.pricePerLiter)).concat(f.note ? " · " + esc(f.note) : "", '</div>\n      <div class="r">').concat(f.cons != null ? '<span class="num big">'.concat(de(f.cons, 1), '</span><div class="label">l/100 km</div>') : '<span class="hint">'.concat(f.full ? "Startwert" : "zählt zur nächsten<br>Volltankung", "</span>"), "</div>\n    </button>")).join(""), '</div>\n    <p class="hint">Antippen zum Bearbeiten oder Löschen. „+ km“ ist die Strecke seit der Tankung davor. Verbrauch wird zwischen zwei Volltankungen berechnet, Teiltankungen dazwischen zählen mit.</p></section>');
  }
  function fuelSheet(state2, fuel, { save, remove: remove2, currentKm: currentKm2 }) {
    const edit = !!fuel;
    const running = runningTour(state2.tours, todayIso());
    const f = fuel || { date: todayIso(), km: "", liters: "", pricePerLiter: "", full: true, tourId: running ? running.id : null, note: "" };
    const num2 = (n, d) => n === "" || n == null ? "" : n.toLocaleString("de-DE", { maximumFractionDigits: d, useGrouping: false });
    const tours = [...state2.tours].sort((a, b) => b.from.localeCompare(a.from));
    const tourSelect = state2.tours.length ? '<div class="field"><label for="f-tour">Zu Tour</label><select id="f-tour" name="tour"><option value="">Keine Tour</option>'.concat(tours.map((t) => '<option value="'.concat(t.id, '" ').concat(t.id === f.tourId ? "selected" : "", ">").concat(esc(t.name), "</option>")).join(""), "</select></div>") : "";
    let full = f.full;
    openSheet({
      title: edit ? "Tankung bearbeiten" : "Tankung eintragen",
      body: '\n      <div class="seg" role="group" aria-label="Tankart"><button type="button" id="f-full" aria-pressed="'.concat(full, '">Volltankung</button><button type="button" id="f-part" aria-pressed="').concat(!full, '">Teiltankung</button></div>\n      <div class="two"><div class="field"><label for="f-date">Datum</label><input id="f-date" name="date" type="date" value="').concat(esc(f.date), '"></div>\n      <div class="field"><label for="f-km">Kilometerstand</label><input id="f-km" name="km" inputmode="numeric" value="').concat(num2(f.km, 0), '" placeholder="').concat(currentKm2 ? de(currentKm2 + 300) : "z. B. 14.600", '"></div></div>\n      <p class="hint" id="f-dist" style="margin:0" aria-live="polite"></p>\n      <div class="three">\n        <div class="field"><label for="f-l">Liter</label><input id="f-l" name="liters" inputmode="decimal" value="').concat(num2(f.liters, 2), '" placeholder="48,50"></div>\n        <div class="field"><label for="f-p">€ pro Liter</label><input id="f-p" name="price" inputmode="decimal" value="').concat(num2(f.pricePerLiter, 3), '" placeholder="1,729"></div>\n        <div class="field"><label for="f-t">Betrag €</label><input id="f-t" name="total" inputmode="decimal" value="').concat(edit ? num2(Math.round(f.liters * f.pricePerLiter * 100) / 100, 2) : "", '" placeholder="83,86"></div>\n      </div>\n      <p class="hint" id="f-calc" style="margin:0">Zwei der drei Werte reichen, den dritten rechnet die App aus.</p>\n      ').concat(tourSelect, '\n      <div class="field"><label for="f-note">Notiz</label><input id="f-note" name="note" value="').concat(esc(f.note || ""), '" placeholder="Ort, Autobahn, Anhänger …"></div>\n      ').concat(edit ? '<button type="button" class="danger-link" id="f-del">Tankung löschen</button>' : ""),
      onReady(form) {
        const set = (v) => {
          full = v;
          form.querySelector("#f-full").setAttribute("aria-pressed", v);
          form.querySelector("#f-part").setAttribute("aria-pressed", !v);
        };
        form.querySelector("#f-full").onclick = () => set(true);
        form.querySelector("#f-part").onclick = () => set(false);
        const calc = form.querySelector("#f-calc");
        const fields = ["liters", "price", "total"].map((n) => form.elements[n]);
        const fmt2 = [(r) => de(r.liters, 2), (r) => de(r.pricePerLiter, 3), (r) => de(r.total, 2)];
        let auto = edit ? 2 : -1;
        const markAuto = () => fields.forEach((x, i) => x.classList.toggle("auto", i === auto));
        const update = (changed) => {
          if (changed === auto) auto = -1;
          const own = fields.map((x, i) => i !== auto && x.value.trim() !== "");
          const ownCount = own.filter(Boolean).length;
          if (ownCount === 2) {
            const target = own.indexOf(false);
            const v = fields.map((x, i) => own[i] ? parseNumber(x.value) : NaN);
            const r = completeFill({ liters: v[0], pricePerLiter: v[1], total: v[2] });
            if (r) {
              fields[target].value = fmt2[target](r).replace(/\./g, "");
              auto = target;
              calc.textContent = "".concat(["Liter", "Preis pro Liter", "Betrag"][target], " ausgerechnet. Du kannst den Wert überschreiben.");
            } else {
              calc.textContent = "Die Werte ergeben keine sinnvolle Rechnung – bitte prüfen.";
            }
          } else {
            if (auto >= 0 && ownCount < 2) {
              fields[auto].value = "";
              auto = -1;
            }
            calc.textContent = ownCount === 3 ? "Alle drei Werte selbst eingetragen. Gespeichert werden Liter und Preis pro Liter." : "Zwei der drei Werte reichen, den dritten trägt die App ein.";
          }
          markAuto();
        };
        fields.forEach((x, i) => x.addEventListener("input", () => update(i)));
        update();
        const dist = form.querySelector("#f-dist");
        const kmField = form.elements.km;
        const shortDate = (iso2) => fmtDate(iso2).slice(0, 6);
        const showDist = () => {
          const km = parseNumber(kmField.value, "km");
          const d = kmField.value.trim() ? distanceSince(state2.fuels, km, fuel ? fuel.id : void 0) : null;
          if (!d) {
            dist.textContent = "";
            dist.hidden = true;
            return;
          }
          dist.hidden = false;
          dist.innerHTML = '<b class="amber">'.concat(de(d.sinceLast), " km</b> seit der letzten Tankung (").concat(shortDate(d.last.date), ")") + (d.lastFull && d.lastFull !== d.last ? " · ".concat(de(d.sinceFull), " km seit der letzten Volltankung") : "");
        };
        kmField.addEventListener("input", showDist);
        showDist();
        const del = form.querySelector("#f-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await remove2(fuel.id);
            closeSheet();
            toast("Tankung gelöscht");
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen";
        };
      },
      async onSubmit(form, { confirmed }) {
        const km = parseNumber(form.elements.km.value, "km");
        if (!(km >= 0) || form.elements.km.value.trim() === "") return "Bitte den Kilometerstand eintragen.";
        const r = completeFill({
          liters: parseNumber(form.elements.liters.value),
          pricePerLiter: parseNumber(form.elements.price.value),
          total: parseNumber(form.elements.total.value)
        });
        if (!r) return "Bitte mindestens zwei der drei Werte eintragen: Liter, Preis pro Liter oder Betrag.";
        if (r.liters > 120) return "Mehr als 120 Liter? Bitte die Menge prüfen.";
        if (r.pricePerLiter > 5 || r.pricePerLiter < 0.5) return "Der Preis pro Liter wirkt ungewöhnlich. Bitte prüfen, z. B. 1,729.";
        const date = form.elements.date.value || todayIso();
        if (!confirmed) {
          const probe = { id: fuel ? fuel.id : void 0, date, km: Math.round(km), liters: r.liters, pricePerLiter: r.pricePerLiter, full };
          const warnings = fuelWarnings(probe, state2.fuels, { tankLiters: state2.vehicle.tankLiters || DEFAULT_TANK_LITERS });
          if (warnings.length) return { warnings: warnings.map((w) => w.text) };
        }
        await save({
          ...fuel || {},
          date,
          km: Math.round(km),
          liters: r.liters,
          pricePerLiter: r.pricePerLiter,
          full,
          tourId: form.elements.tour ? form.elements.tour.value || null : fuel ? fuel.tourId || null : null,
          note: form.elements.note.value.trim()
        });
        toast(edit ? "Tankung geändert" : "Tankung gespeichert");
      }
    });
  }
  function checkLine(c) {
    if (c.state === "none") return '<p class="hint cons-check"><span class="lamp" style="background:var(--muted)"></span>Ab vier Volltankungen bewertet die App die letzte Tankung gegen den Schnitt deines Busses.</p>';
    const d = "".concat(c.diff > 0 ? "+" : "−").concat(de(Math.abs(c.diff), 0), " %");
    return c.state === "high" ? '<p class="hint cons-check"><span class="lamp" style="background:var(--warn)"></span>Letzte Tankung '.concat(de(c.last, 1), " l/100 km – deutlich über deinem bisherigen Schnitt von ").concat(de(c.base, 1), " (").concat(d, "). Einmal ist kein Grund zur Sorge (Dachlast, Autobahn, Stau). Bleibt es mehrmals so, lohnt ein Blick auf Reifendruck, Luftfilter und Lambdasonde.</p>") : '<p class="hint cons-check"><span class="lamp" style="background:var(--ok)"></span>Letzte Tankung '.concat(de(c.last, 1), " l/100 km – im üblichen Bereich deines Busses (Schnitt bisher ").concat(de(c.base, 1), ", ").concat(d, "). Die Lampe im Cockpit wird orange, wenn eine Tankung mehr als 15 % darüber liegt.</p>");
  }

  // ../../t3-hub/js/logic/km.js
  var BIG_JUMP_KM = 2e4;
  function checkKm(value, current3 = 0) {
    const km = typeof value === "number" ? value : Number(String(value != null ? value : "").replace(/\./g, "").replace(",", ".").trim());
    if (!Number.isFinite(km) || km <= 0) return { error: "Bitte einen Kilometerstand eintragen." };
    if (km > 2e6) return { error: "Das ist mehr, als ein Tacho anzeigen kann. Tippfehler?" };
    if (km < current3) return { error: "Der Stand ist niedriger als der bisher höchste (".concat(current3.toLocaleString("de-DE"), " km). Tippfehler? Einen Tachotausch kann die App noch nicht eintragen.") };
    if (km - current3 > BIG_JUMP_KM && current3 > 0) return { km, warnings: ["Das sind ".concat((km - current3).toLocaleString("de-DE"), " km mehr als bisher. Stimmt das?")] };
    return { km };
  }
  var daysBetween = (date, today) => Math.round((Date.UTC(...today.split("-").map((n, i) => i === 1 ? n - 1 : +n)) - Date.UTC(...date.split("-").map((n, i) => i === 1 ? n - 1 : +n))) / 864e5);
  var RECENT_DAYS = 7;
  function checkEntryKm(value, { current: current3 = 0, date = "", today = "", edit = false } = {}) {
    const raw = String(value != null ? value : "").trim();
    if (!raw) return {};
    const km = typeof value === "number" ? value : Number(raw.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(km) || km < 0) return {};
    if (km > 2e6) return { error: "Das ist mehr, als ein Tacho anzeigen kann. Tippfehler?" };
    const de2 = (n) => n.toLocaleString("de-DE");
    const warnings = [];
    if (current3 > 0 && km - current3 > BIG_JUMP_KM) warnings.push("Das sind ".concat(de2(km - current3), " km mehr als bisher (").concat(de2(current3), " km). Stimmt das?"));
    if (!edit && current3 > 0 && km < current3 && date && today && daysBetween(date, today) <= RECENT_DAYS) {
      warnings.push("Der Stand ist niedriger als der bisher höchste (".concat(de2(current3), " km), das Datum ist aber (fast) heute. Tippfehler?"));
    }
    return warnings.length ? { warnings } : {};
  }

  // ../../t3-hub/js/data/guides.js
  var GUIDE_GROUPS = ["Check", "Motor", "Zündung", "Kühlung", "Kraftstoff", "Getriebe", "Bremsen", "Fahrwerk", "Elektrik", "Karosserie"];
  var GUIDES = [
    {
      id: "oelwechsel",
      families: ["wbx21", "wbx19", "diesel"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Ölwechsel mit Ölfilter",
      group: "Motor",
      engine: "Wasserboxer und Diesel",
      level: 1,
      minutes: 45,
      serviceKey: "oil",
      tools: [
        "Passende Nuss oder Ringschlüssel für die Ölablassschraube",
        "Ölfilterschlüssel (Spannband- oder Kappenschlüssel)",
        "Auffangwanne, mindestens 6 Liter",
        "Trichter, Lappen, Handschuhe",
        "Drehmomentschlüssel",
        "Bei Bedarf Auffahrrampen oder Unterstellböcke"
      ],
      material: [
        "Motoröl in der passenden Menge und Freigabe (siehe Werte) – keine Longlife-Öle",
        "Ölfilter – für den 2,1 l (MV): VW 070 115 561, Nachbau z. B. Mahle/Knecht OC 47. Bei anderen Motoren die Nummer am alten Filter oder im Teilekatalog prüfen",
        "Benziner: neuer Dichtring für die Ölablassschraube (Metall, nicht Kunststoff)"
      ],
      values: [
        { k: "Ölmenge Wasserboxer", v: "4,5 l mit Filterwechsel, 4,0 l ohne – maßgeblich ist der Peilstab", check: true, codes: ["MV", "SS", "SR", "DJ", "DF", "DG", "GW", "EY", "SP", "DH"] },
        { k: "Ölmenge Diesel", v: "neuer Peilstab (ab 2/84): 4,5 l mit Filter, 4,0 l ohne · alter Peilstab (bis 2/84): 4,0 l mit Filter, 3,5 l ohne", check: true, codes: ["CS", "KY", "JX"] },
        { k: "Neuer oder alter Peilstab?", v: "neu: roter Plastikgriff (Peilstab im Einfüllrohr) bzw. Blech-Halteklammer unter der Grifföse (getrenntes Führungsrohr) · alt: grauer Griff bzw. keine Klammer", check: true, codes: ["CS", "KY", "JX"] },
        { k: "Min. bis Max. am Peilstab", v: "1 Liter", check: true },
        { k: "Ölablassschraube Benziner", v: "25 Nm, immer mit neuem Dichtring", check: true, codes: ["MV", "SS", "SR", "DJ", "DF", "DG", "GW", "EY", "SP", "DH"] },
        { k: "Ölablassschraube Diesel", v: "20 Nm – keinesfalls fester, sonst wird die Ölwanne beschädigt", check: true, codes: ["CS", "KY", "JX"] },
        { k: "Ölfilter", v: "Dichtring einölen, nur von Hand festdrehen (entspricht etwa 25 Nm) – Hinweise auf dem Filter beachten", check: true },
        { k: "Ölsorte Benziner", v: "Freigabe VW 501 01 oder VW 500 00 · API SF/SG nur zum Nachfüllen im Notfall", check: true, codes: ["MV", "SS", "SR", "DJ", "DF", "DG", "GW", "EY", "SP", "DH"] },
        { k: "Ölsorte Saugdiesel (CS, KY)", v: "VW 505 00, 500 00 oder 501 00 bzw. API CD (Stand 1996)", check: true, codes: ["CS", "KY"] },
        { k: "Ölsorte Turbodiesel (JX)", v: "VW 505 00 · Leichtlauföl nur, wenn auf der Dose VW 500 00 und VW 505 00 stehen", check: true, codes: ["JX"] },
        { k: "Kein Longlife-Öl", v: "VW 503 00 und 506 00 dürfen im VW Bus nicht verwendet werden", check: true },
        { k: "Wechselintervall Benziner", v: "bis Baujahr 7/85: alle 7.500 km, Filter bei jedem 2. Wechsel · ab 8/85: alle 15.000 km (oder jährlich), Filter jedes Mal. T3 Hub schlägt kürzer vor: 5.500 km oder 12 Monate, nach der T3-Fachwerkstatt GoWesty", check: true, codes: ["MV", "SS", "SR", "DJ", "DF", "DG", "GW", "EY", "SP", "DH"] },
        { k: "Wechselintervall Diesel", v: "alle 7.500 km, Ölfilter bei jedem Wechsel", check: true, codes: ["CS", "KY", "JX"] },
        { k: "Ölverbrauch", v: "normal: Benziner 0,1–0,5 l, Diesel 0,5–1,0 l je 1000 km · Grenze laut Werk 1,5 l je 1000 km (ein anderes Handbuch nennt für den Benziner 1,0 l)", check: true }
      ],
      warnings: [
        "Keine Longlife-Öle (VW 503 00 oder 506 00) einfüllen – laut Handbuch drohen schwere Motorschäden.",
        "Öl warm ablassen (ca. 60 °C Öltemperatur), nicht heiß – Verbrühungsgefahr.",
        "Nie unter dem Bus arbeiten, wenn er nur auf dem Wagenheber steht.",
        "Wasserboxer: Öl- und Kühlmitteleinfüllung nicht verwechseln – beide sitzen hinter der Wartungsklappe. Vor dem Einfüllen zweimal hinsehen.",
        "Altöl gehört nicht in den Ausguss. Händler, die Motoröl verkaufen, nehmen Altöl zurück – Kassenbon aufheben."
      ],
      steps: [
        { t: "Motor warmfahren", d: "Ein paar Kilometer fahren. Warmes Öl fließt besser ab und nimmt mehr Schmutz mit." },
        { t: "Bus sicher abstellen", d: "Eben abstellen, Handbremse ziehen, Gang einlegen. Wenn du mehr Platz brauchst: Auffahrrampen oder Unterstellböcke." },
        { t: "Öleinfülldeckel öffnen", d: "Er sitzt hinter der Serviceklappe unter dem hinteren Kennzeichen. So kann Luft nachströmen und das Öl läuft schneller ab." },
        { t: "Öl ablassen", d: "Auffangwanne unter die Ablassschraube stellen. Schraube lösen, die letzten Gänge von Hand – das Öl schießt seitlich heraus. Beim Diesel reichen etwa 3 Umdrehungen zum Auslaufen." },
        { t: "Ablaufen lassen", d: "Etwa 10–15 Minuten. Beim Benziner in der Zeit den alten Dichtring von der Schraube nehmen und die Schraube säubern." },
        { t: "Ölfilter abschrauben", d: "Mit dem Filterschlüssel lösen, Restöl auffangen. Beim Diesel liegt der Filter flach auf dem Motorblock und läuft beim Lösen über – vorher Lappen unterlegen. Dichtfläche sauber wischen und prüfen, dass der alte Gummiring nicht am Motor kleben geblieben ist." },
        { t: "Neuen Ölfilter einsetzen", d: "Gummiring dünn mit frischem Öl oder Fett einreiben. Filter nur von Hand festdrehen – ohne Werkzeug, sonst bekommt man ihn kaum wieder los." },
        { t: "Ablassschraube einsetzen", d: "Benziner mit neuem Dichtring. Mit dem Drehmomentschlüssel auf den Wert für deinen Motor festziehen (siehe Werte: Benziner 25 Nm, Diesel nur 20 Nm). Nicht „nach Gefühl“." },
        { t: "Frisches Öl einfüllen", d: "Zuerst etwa einen halben Liter weniger einfüllen als die Füllmenge in den Werten, kurz warten, Peilstab prüfen. Dann in kleinen Schritten bis knapp unter Max auffüllen." },
        { t: "Probelauf", d: "Motor starten. Die Öldruck-Kontrolllampe muss nach wenigen Sekunden ausgehen. Etwa 1 Minute laufen lassen und Filter und Ablassschraube auf Dichtheit prüfen. Nach den ersten Kilometern noch einmal nachsehen." },
        { t: "Ölstand nachmessen", d: "Motor aus, 5 Minuten warten, Peilstab prüfen und bei Bedarf nachfüllen." },
        { t: "Aufräumen", d: "Altöl und alten Filter zurückgeben (Händler oder Wertstoffhof). Teile und Öl gleich im Serviceheft eintragen. Tipp: Ölmarke und Viskosität notieren und beim nächsten Mal dasselbe Öl nehmen." }
      ],
      hint: "Ölstand alle 500–700 km prüfen, bei älteren Motoren besonders. Der Wasserboxer hat Hydrostößel – ein Ventilspiel-Einstellen wie beim luftgekühlten Motor entfällt.",
      source: "Eigene Zusammenstellung (T3 Hub). Werte gegen die Reparaturhandbücher „So wird’s gemacht“ (Etzold) und „Jetzt helfe ich mir selbst“ (Benziner ab 10/82, Diesel, Turbodiesel) geprüft (26.10.2026); Anzugsmoment auch in T3-Pedia (t3-pedia.de, CC BY-SA 3.0).",
      verified: false
    },
    {
      id: "zuendkerzen",
      families: ["wbx21", "wbx19"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Zündkerzen wechseln",
      group: "Zündung",
      engine: "Wasserboxer 1,9 l und 2,1 l",
      level: 1,
      minutes: 40,
      serviceKey: "plugs",
      tools: [
        "Zündkerzennuss in passender Größe, mit Gummieinsatz",
        "Verlängerung und Ratsche",
        "Drehmomentschlüssel",
        "Fühlerlehre für den Elektrodenabstand",
        "Pinsel oder Druckluft",
        "Kurzes Stück Schlauch (zum Eindrehen von Hand)"
      ],
      material: ["4 Zündkerzen – der Typ hängt vom Motor ab (siehe Werte)"],
      values: [
        { k: "Kerze MV, SS, GW", v: "Bosch W 7 CCO / Beru 14-7CU / Champion N288 (VW 101 000 009 AA) · Abstand 0,6–0,8 mm", check: true, codes: ["MV", "SS", "GW"] },
        { k: "Kerze DF, DG – grüne Zündspule (bis 7/87)", v: "Bosch W 7 DTC / Beru 14-7DTU / Champion N7 BYC · Abstand 0,7–0,9 mm", check: true, codes: ["DF", "DG"] },
        { k: "Kerze DF, DG – graue Zündspule (ab 8/87)", v: "Bosch W 7 DCO / Beru 14-7DUO / Champion N7 YCX · Abstand 0,7–0,8 mm", check: true, codes: ["DF", "DG"] },
        { k: "Kerze DJ – grüne Zündspule (bis 7/87)", v: "Bosch W 7 DTC / Beru 14-7DTU / Champion N7 BYC · Abstand 0,7–0,9 mm", check: true, codes: ["DJ"] },
        { k: "Kerze DJ – graue Zündspule (ab 8/87)", v: "Bosch W 5 DCO / Beru 14-5DUO / Champion N6 YCX · Abstand 0,7–0,8 mm", check: true, codes: ["DJ"] },
        { k: "Zündspule unklar?", v: "Farbe des Aufklebers an der Zündspule ansehen; im Zweifel Fachwerkstatt fragen", check: true, codes: ["DF", "DG", "DJ"] },
        { k: "Anzugsmoment", v: "25 Nm für alle Zündkerzen (T3-Pedia nennt 20 Nm)", check: true },
        { k: "Wechselintervall", v: "alle 30.000 km im Rahmen der Wartung (Longlife-Kerzen); prüfen nur bei Zündungsstörungen", check: true },
        { k: "Zündfolge Wasserboxer", v: "1–4–3–2 – Stecker in dieser Reihenfolge aufstecken", check: true },
        { k: "Ohne Drehmomentschlüssel", v: "neue Kerze nach Anlage +90°, gebrauchte +30°", check: false, src: "T3-Pedia (VW-Leitfaden)" }
      ],
      warnings: [
        "Nur bei kaltem Motor wechseln. Die Zylinderköpfe sind aus Aluminium, das Gewinde leidet bei warmem Motor.",
        "Zündung aus. Immer nur eine Kerze nach der anderen, damit die Zündkabel nicht vertauscht werden."
      ],
      steps: [
        { t: "Motor abkühlen lassen", d: "Mindestens ein paar Stunden nach der letzten Fahrt. Zündung aus, Schlüssel abziehen." },
        { t: "Kerzen finden", d: "Je zwei Kerzen sitzen links und rechts an den Zylinderköpfen. Die Lage zeigt dein Handbuch." },
        { t: "Erste Kerze: Stecker abziehen", d: "Am Stecker ziehen, nicht am Kabel. Gerade abziehen, nicht verdrehen." },
        { t: "Umgebung säubern", d: "Mit Pinsel oder Druckluft, damit beim Herausdrehen kein Schmutz in den Zylinder fällt." },
        { t: "Alte Kerze herausdrehen", d: "Kerzenbild ansehen: rehbraun = gut, schwarz verrußt = Gemisch zu fett, sehr hell/weiß = zu mager. Auffälligkeiten im Serviceheft notieren." },
        { t: "Elektrodenabstand prüfen", d: "Bei der neuen Kerze mit der Fühlerlehre messen und mit dem Abstand für deinen Motor oben bei den Werten vergleichen." },
        { t: "Neue Kerze von Hand eindrehen", d: "Mit dem Schlauchstück oder der Nuss ohne Ratsche eindrehen. So merkst du sofort, wenn sie schief ansetzt – im Alu-Gewinde besonders wichtig." },
        { t: "Festziehen", d: "Mit dem Drehmomentschlüssel auf 25 Nm (siehe Werte oben)." },
        { t: "Stecker aufsetzen", d: "Fest aufdrücken, bis er spürbar einrastet. Dann die nächste Kerze – Schritte 3 bis 9 wiederholen." },
        { t: "Probelauf", d: "Motor starten. Er muss sauber und rund laufen. Ruckelt er, sitzt meist ein Stecker nicht richtig." }
      ],
      hint: "Laut Handbuch nicht ohne Grund vom vorgeschriebenen Kerzentyp abweichen. Im Zweifel aktuelle Kerzenwerte bei einer Fachwerkstatt erfragen.",
      source: "Eigene Zusammenstellung (T3 Hub). Werte gegen das Reparaturhandbuch „So wird’s gemacht“ (Etzold) geprüft (26.10.2026); Winkelmethode aus T3-Pedia (t3-pedia.de, CC BY-SA 3.0).",
      verified: false
    },
    {
      id: "kuehlsystem",
      families: ["wbx21", "wbx19"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Kühlmittel einfüllen und entlüften",
      group: "Kühlung",
      engine: "2,1 l Wasserboxer",
      level: 2,
      minutes: 60,
      serviceKey: "coolant",
      tools: [
        "Schlüssel SW 13 für die Entlüftungsschraube am Kühler",
        "Wagenheber mit Unterstellböcken oder Auffahrrampen (vorne anheben)",
        "Eimer zum Vormischen, Trichter, Lappen",
        "Schutzbrille und Handschuhe",
        "Eine zweite Person (hält die Drehzahl)"
      ],
      material: [
        "Kühlkonzentrat, 7 l – G11 (VW TL 774 C) oder G12 (VW TL 774 D), niemals mischen; Norm auf dem Kanister prüfen",
        "Destilliertes Wasser, ca. 10,5 l"
      ],
      values: [
        { k: "Füllmenge", v: "17,5 l (mit Zusatzheizer hinten mehr)", check: true },
        { k: "Mischung bis −25 °C", v: "7,0 l Konzentrat + 10,5 l Wasser", check: true },
        { k: "Mischung bis −35 °C", v: "8,75 l Konzentrat + 8,75 l Wasser", check: true },
        { k: "Sorte", v: "G11 nach VW TL 774 C oder G12 nach VW TL 774 D – nie mischen. Maßgeblich ist die Norm auf dem Kanister, nicht die Farbe (G11 meist grün, G12 meist rot). Braunes Kühlmittel (gemischt) sofort wechseln. Umstellen von G11 auf G12 nur nach vollständigem Spülen.", check: true },
        { k: "Wasser", v: "destilliert (laut „Jetzt helfe ich mir selbst“)", check: true },
        { k: "Entlüftungsschraube", v: "rechts oben am Kühler, SW 13, ca. 2 Umdrehungen öffnen", check: false, src: "T3-Pedia" },
        { k: "Drehzahl beim Entlüften", v: "ca. 2500 U/min halten", check: false, src: "T3-Pedia" },
        { k: "Wechsel laut Handbuch", v: "nur nach Reparaturen am Kühlsystem; nach neuem Zylinderkopf, Kühler, Wärmetauscher oder Motor immer neues Kühlmittel", check: true },
        { k: "Wechselintervall laut Fachleuten", v: "spätestens alle 4 Jahre – T3 Hub erinnert nach deinem Intervall", check: false, src: "T3-Pedia, GoWesty" }
      ],
      warnings: [
        "Nur bei kaltem Motor beginnen. Heißes Kühlmittel steht unter Druck – den blauen Deckel warm nur langsam und mit Lappen öffnen, Gesicht weg.",
        "Kühlmittel ist giftig: auffangen, nicht in den Gully, Kinder und Hund fernhalten. Abgelassenes Kühlmittel nicht wiederverwenden.",
        "Bus vorne nur auf Unterstellböcken oder Rampen anheben, nie nur auf dem Wagenheber."
      ],
      steps: [
        { t: "Heizung voll auf", d: "Motor kalt. Heizung und eine eventuelle Zusatzheizung auf maximal warm stellen, damit auch deren Kreislauf gefüllt wird." },
        { t: "Bus vorne anheben", d: "Beim Benziner nötig, damit die Luft nach vorne zum Kühler steigt und dort entweichen kann." },
        { t: "Kühlmittel vormischen", d: "Frostschutz und Wasser im Eimer mischen (Mengen siehe oben)." },
        { t: "Einfüllen", d: "Über den Ausgleichsbehälter einfüllen, bis er voll ist." },
        { t: "Motor warmlaufen lassen", d: "Starten und dabei ständig nachfüllen. Der Ausgleichsbehälter muss immer voll bleiben, sonst zieht das System wieder Luft." },
        { t: "Warten, bis das Thermostat offen ist", d: "Etwa 10–15 Minuten. Erkennbar daran, dass Zulauf, Rücklauf und Kühler warm werden." },
        { t: "Am Kühler entlüften", d: "Entlüftungsschraube rechts oben am Kühler etwa 2 Umdrehungen öffnen. Helfer hält ca. 2500 U/min. Nachfüllen, bis Kühlmittel ohne Blasen austritt." },
        { t: "Schraube schließen", d: "Entlüftungsschraube zudrehen, Drehzahl noch halten." },
        { t: "Druck prüfen", d: "Blauen Deckel vorsichtig öffnen (Lappen, Abstand): Bei warmem Motor muss Kühlmittel nachdrücken – das zeigt, dass das System voll und unter Druck ist. Deckel wieder zu." },
        { t: "Nachfüllbehälter einstellen", d: "Den Nachfüllbehälter hinter der Wartungsklappe etwa bis zur Mitte füllen und den Schlauch zum Ausgleichsbehälter wieder anschließen." },
        { t: "Probefahrt beobachten", d: "Auf den nächsten 50–100 km Temperaturanzeige und Füllstände im Blick behalten. Ausgleichsbehälter immer randvoll; im Nachfüllbehälter steht der Stand warm höher als kalt." }
      ],
      hint: "Das Ablassen des alten Kühlmittels beschreibt diese Anleitung nicht – Ablassstellen und Reihenfolge stehen im Handbuch. Der Wechsel ist beim Wasserboxer wichtig, weil altes Kühlmittel die Zuganker der Zylinderköpfe angreift.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Fakten aus T3-Pedia (t3-pedia.de, CC BY-SA 3.0). Mengen und Sorte gegen das Reparaturhandbuch „So wird’s gemacht“ (Etzold) geprüft (26.10.2026), destilliertes Wasser laut „Jetzt helfe ich mir selbst“; Entlüften nur T3-Pedia.",
      verified: false
    },
    {
      id: "zahnriemen-diesel",
      families: ["diesel"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Zahnriemen prüfen (Diesel)",
      group: "Motor",
      engine: "Diesel und Turbodiesel (CS, KY, JX)",
      level: 2,
      minutes: 45,
      serviceKey: "timingbelt-check",
      tools: ["Werkzeug für die Zahnriemenabdeckung", "Nuss und Ratsche für die Kurbelwellen-Riemenscheibe (zum Durchdrehen)", "Gummihammer", "Taschenlampe", "Werkstatt: Spannungsmessgerät VW 210"],
      material: [],
      values: [
        { k: "Warum wichtig", v: "Der Zahnriemen treibt Nockenwelle, Einspritzpumpe, Zwischenwelle und die Unterdruckpumpe für den Bremskraftverstärker. Reißt er oder springt er einen Zahn weiter, ist der Motor meist kaputt.", check: true },
        { k: "Zustand", v: "nicht verölt, nicht rissig, Zahnflanken ohne Abnutzung – sonst unbedingt ersetzen", check: true },
        { k: "Spannung mit VW 210", v: "Skalenwert 12–13, gemessen zwischen Nockenwellen- und Einspritzpumpenrad", check: true },
        { k: "Spannung behelfsmäßig", v: "an derselben Stelle mit dem Daumen etwa 10 mm durchdrückbar", check: true },
        { k: "Nockenwellen-Zahnriemenrad", v: "45 Nm", check: true },
        { k: "Förderbeginn (Werkstatt)", v: "zulässig 0,83–0,97 mm Hub, einstellen auf 0,90 ±0,02 mm – mit Adapter VW 2066 und Messuhr 0–3 mm · Verschlussschraube mit neuem Dichtring 15 Nm (undicht: 25 Nm)", check: true },
        { k: "Intervall", v: "Zustand und Spannung alle 30.000 km prüfen · Riemen alle 120.000 km wechseln", check: true }
      ],
      warnings: [
        "Motor nur an der Kurbelwellen-Riemenscheibe durchdrehen, nie an der Nockenwelle oder der Einspritzpumpe.",
        "Spannen oder Wechseln verstellt die Steuerzeiten: Danach muss der Förderbeginn der Einspritzpumpe mit Messuhr und Spezialadapter geprüft werden. Das ist Werkstattarbeit."
      ],
      steps: [
        { t: "Abdeckung abnehmen", d: "Die Zahnriemenabdeckung abbauen." },
        { t: "Riemen ansehen", d: "Ist er verölt oder rissig? Sind die Zähne an den Flanken abgenutzt? Mit der Lampe genau hinsehen." },
        { t: "Ganz durchdrehen", d: "Den Motor an der Kurbelwellen-Riemenscheibe (in Laufrichtung) weiterdrehen und den Riemen auf seiner ganzen Länge begutachten." },
        { t: "Spannung fühlen", d: "Mit dem Gummihammer kurz zwischen Nockenwellen- und Einspritzpumpenrad auf den Riemen klopfen. Dann an derselben Stelle mit dem Daumen drücken: etwa 10 mm Durchhang sind richtig." },
        { t: "Wiederholen", d: "Kurbelwelle ein Stück weiterdrehen und noch einmal prüfen. Im Zweifel in der Werkstatt mit VW 210 messen lassen (Soll 12–13)." },
        { t: "Ergebnis", d: "Riemen schadhaft oder Spannung falsch: nicht weiterfahren, sondern in die Werkstatt – Wechsel und Spannen brauchen Spezialwerkzeug und danach eine Prüfung des Förderbeginns." },
        { t: "Abdeckung montieren", d: "Abdeckung wieder anbauen und das Ergebnis im Serviceheft notieren." }
      ],
      hint: "Das Handbuch beschreibt auch Wechsel und Spannen selbst, mit nachgebauten Werkzeugen (Einstelllineal VW 2065, Absteckdorn 2064 mit genau 15,45 mm). Den Förderbeginn muss aber eine Werkstatt mit Messuhr einstellen.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Werten aus dem Reparaturhandbuch „Jetzt helfe ich mir selbst“ (Korp) (geprüft 26.10.2026).",
      verified: false
    },
    {
      id: "ventilspiel-diesel",
      families: ["diesel"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Ventilspiel prüfen und einstellen (Diesel)",
      group: "Motor",
      engine: "Diesel und Turbodiesel (CS, KY, JX)",
      level: 3,
      minutes: 90,
      serviceKey: "valves",
      tools: ["Fühlerlehre (Blätter in 0,05-mm-Schritten)", "Nuss und Ratsche für die Kurbelwellen-Riemenscheibe", "Zum Einstellen: Spezialzange VW 10-208 und Niederhalter VW 546 (Motor bis 7/82) bzw. VW 2078 (ab 8/82)", "Zettel und Stift für die Messwerte"],
      material: ["Neue Ventildeckeldichtung", "Bei Bedarf Einstellplättchen (aus dem VW-Teilelager)"],
      values: [
        { k: "Ventilspiel Einlass", v: "0,20–0,30 mm (warm)", check: true },
        { k: "Ventilspiel Auslass", v: "0,40–0,50 mm (warm)", check: true },
        { k: "Messbedingung", v: "Motor warm: Kühlmittel mindestens 35 °C (handwarm)", check: true },
        { k: "Einstellen auf", v: "Einlass 0,25 mm (Mitte), Auslass 0,50 mm (oberer Wert)", check: true },
        { k: "Neues Plättchen", v: "alte Dicke + (Messwert − Einstellwert). Beispiel Auslass: 0,35 gemessen, Plättchen 3,85 → 3,70 mm", check: true },
        { k: "Einstellplättchen", v: "3,00–4,25 mm in 0,05-mm-Schritten (VW 056 109 555 bis 580), Dicke unten eingeätzt", check: true },
        { k: "Reihenfolge der Ventile", v: "A–E–A–E–E–A–E–A (Auslass außen)", check: true },
        { k: "Zündfolge", v: "1–3–4–2", check: true },
        { k: "Prüfintervall", v: "alle 30.000 km, dabei Ventildeckeldichtung erneuern", check: true }
      ],
      warnings: [
        "Bevor ein Tassenstößel heruntergedrückt wird, die Kurbelwelle etwa ¼ Umdrehung weiterdrehen: Steht der Kolben im OT, stoßen die Ventile an den Kolben.",
        "Motor nur an der Kurbelwellen-Riemenscheibe drehen.",
        "Plättchen immer mit der Beschriftung nach unten einlegen – falsch herum reibt sich die Zahl ab."
      ],
      steps: [
        { t: "Motor handwarm", d: "Kurz fahren oder laufen lassen, bis das Kühlmittel mindestens 35 °C hat. Dann Motor aus." },
        { t: "Ventildeckel abbauen", d: "Ventildeckel abnehmen, Unterlegbleche unter den Muttern zur Seite legen." },
        { t: "Zylinder 1 einstellen", d: "Motor an der Kurbelwelle drehen, bis beide Nocken von Zylinder 1 gleichmäßig nach oben zeigen." },
        { t: "Messen", d: "Fühlerlehre zwischen Nocken und Tassenstößel schieben. Mit dem oberen Grenzwert anfangen und in 0,05-mm-Schritten dünner werden. Das Blatt für den unteren Wert muss mit leichtem Widerstand durchgehen, sonst ist das Spiel zu klein. Wert notieren, Einlass und Auslass getrennt." },
        { t: "Übrige Zylinder", d: "In der Zündfolge 1–3–4–2 weiter: jeweils eine halbe Kurbelwellen-Umdrehung drehen, bis beide Nocken des nächsten Zylinders oben stehen, und messen." },
        { t: "Auswerten", d: "Liegen alle Werte im Bereich, ist nichts zu tun – weiter beim Ventildeckel. Sonst für jedes Ventil das passende Plättchen ausrechnen (Formel bei den Werten)." },
        { t: "Plättchen wechseln", d: "Tassenstößel so drehen, dass die Kerben links und rechts zugänglich sind. Kurbelwelle ¼ Umdrehung weiterdrehen. Niederhalter zwischen die Nocken setzen, Stößel herunterdrücken, mit der Zange das Plättchen herausheben. Neues Plättchen mit der Zahl nach unten einlegen." },
        { t: "Nachmessen", d: "Motor zurück in die Messstellung drehen und das Spiel noch einmal prüfen." },
        { t: "Ventildeckel montieren", d: "Neue Dichtung sorgfältig auflegen, Deckel gerade aufsetzen, Unterlegbleche nicht vergessen. Sonst drückt Öl heraus." }
      ],
      hint: "Nur messen geht mit Fühlerlehre und Geduld. Zum Wechseln der Plättchen braucht man Spezialwerkzeug – vielleicht kann man es sich mit anderen T3-Fahrern teilen oder leihen.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Werten aus dem Reparaturhandbuch „Jetzt helfe ich mir selbst“ (Korp) (geprüft 26.10.2026).",
      verified: false
    },
    {
      id: "einspritzduesen-diesel",
      families: ["diesel"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Defekte Einspritzdüse finden und tauschen (Diesel)",
      group: "Kraftstoff",
      engine: "Diesel und Turbodiesel (CS, KY, JX)",
      level: 2,
      minutes: 60,
      serviceKey: null,
      tools: ["Gabelschlüssel für die Überwurfmuttern der Einspritzleitungen", "Steckschlüssel SW 27 (Düse)", "Drehmomentschlüssel", "Kunststoff-Kugelschreiber oder Drahthäkchen", "Lappen"],
      material: ["Je Düse eine neue Wärmeschutzdichtung", "Bei Bedarf neue Einspritzdüse"],
      values: [
        { k: "Anzeichen", v: "ständig defekte Glühkerzen, starker schwarzer Rauch, hoher Verbrauch, Überhitzung, starkes Klopfen, Leistungsabfall", check: true },
        { k: "Einspritzdüse", v: "70 Nm (SW 27)", check: true },
        { k: "Einspritzleitungen", v: "25 Nm", check: true },
        { k: "Wärmeschutzdichtung", v: "bei jedem Ausbau neu · Einbaulage: Pfeil zeigt zum Zylinderkopf", check: true }
      ],
      warnings: [
        "Beim Lösen der Leitungen spritzt Diesel unter Druck heraus – Schutzbrille, Lappen drumlegen, Hände weg vom Strahl.",
        "Nur kurz lösen und gleich wieder festziehen; nicht rauchen, kein offenes Feuer."
      ],
      steps: [
        { t: "Motor im Leerlauf", d: "Motor starten und im Leerlauf laufen lassen." },
        { t: "Düsen der Reihe nach prüfen", d: "An der ersten Düse die Überwurfmutter der Einspritzleitung kurz lockern und wieder festziehen. Die Drehzahl muss dabei abfallen. Dann die nächste Düse." },
        { t: "Übeltäter erkennen", d: "Bleibt die Drehzahl trotz gelöster Leitung gleich, ist diese Düse defekt. Motor abstellen." },
        { t: "Leitungen abbauen", d: "Einspritzleitungen komplett abbauen und Rücklaufleitungen abziehen. Offene Anschlüsse sauber halten." },
        { t: "Düse ausbauen", d: "Düse mit dem Steckschlüssel SW 27 herausdrehen. Die alte Wärmeschutzdichtung sitzt oft noch im Loch – mit Kunststoff-Kuli oder Drahthäkchen herausfischen." },
        { t: "Neue Dichtung einlegen", d: "Neue Wärmeschutzdichtung einlegen, der Pfeil zeigt zum Zylinderkopf." },
        { t: "Düse einbauen", d: "Düse mit 70 Nm festziehen, Einspritzleitungen mit 25 Nm anschrauben, Rücklaufleitungen aufstecken." },
        { t: "Probelauf", d: "Motor starten, alle Anschlüsse auf Dichtheit prüfen. Arbeit im Serviceheft notieren." }
      ],
      hint: "Zerlegen lohnt sich laut Handbuch nur bei Verschmutzung – meist ist eine neue Düse sinnvoller, denn genau prüfen kann man sie nur in der Werkstatt. Wer zerlegt: sofort wieder einbauen, sonst rosten die Teile fest (Ober- an Unterteil 70 Nm).",
      source: "Eigene Zusammenstellung (T3 Hub) nach Werten aus dem Reparaturhandbuch „Jetzt helfe ich mir selbst“ (Korp) (geprüft 26.10.2026).",
      verified: false
    },
    {
      id: "gluehkerzen-diesel",
      families: ["diesel"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Glühkerzen prüfen und wechseln (Diesel)",
      group: "Elektrik",
      engine: "Diesel und Turbodiesel (CS, KY, JX)",
      level: 2,
      minutes: 45,
      serviceKey: null,
      tools: ["Prüflampe (12 V)", "Gabel- oder flacher Ringschlüssel SW 12", "Drehmomentschlüssel", "Schraubendreher bzw. Nuss für die Stromschienen"],
      material: ["Glühkerzen bei Bedarf: Beru 601 MJ, Bosch 0 250 201 021 oder VW N 019 100 5 (nur Schnellstart-Glühkerzen)"],
      values: [
        { k: "Glühkerzen", v: "Schnellstart-Glühkerzen: Beru 601 MJ · Bosch 0 250 201 021 · VW N 019 100 5", check: true },
        { k: "Anzugsmoment", v: "30 Nm (SW 12)", check: true },
        { k: "Lebensdauer", v: "ausgelegt auf etwa 15.000 Starts, oft weniger", check: true },
        { k: "Anzeichen", v: "kalter Motor läuft anfangs nicht rund, ein Zylinder setzt später ein, blaue Wolken", check: true },
        { k: "Verbrannte Spitzen", v: "meist Folge defekter Einspritzdüsen (oder verstelltem Förderbeginn) – Düsen prüfen", check: true },
        { k: "Keine Spannung?", v: "50-A-Streifensicherung, Vorglührelais, Zündschloss oder Zuleitung prüfen", check: true }
      ],
      warnings: [
        "Beim Prüfen der Stromzufuhr den Zündschlüssel höchstens 15 Sekunden auf „Vorglühen“ halten.",
        "Hinter der Einspritzpumpe ist es sehr eng – Kerzen und Gewinde nicht verkanten."
      ],
      steps: [
        { t: "Kerzen freilegen", d: "An der in Fahrtrichtung vorderen Kerze das Zuleitungskabel abschrauben, an allen Kerzen die Stromschienen abschrauben." },
        { t: "Kerzen einzeln prüfen", d: "Prüflampe mit ihrem Kabel an den Pluspol der Batterie klemmen. Mit der Spitze nacheinander die Anschlussgewinde der Kerzen berühren. Wo die Lampe nicht leuchtet, ist die Kerze defekt." },
        { t: "Stromzufuhr prüfen", d: "Schienen und Kabel wieder anbauen. Prüflampe zwischen Masse und den Anschluss des Zuleitungskabels an der vorderen Kerze. Kabel am Temperaturgeber der Vorglühanlage abziehen (Diesel: Schlauchstutzen rechts am Motor; Turbodiesel: vorn neben dem Geber der Temperaturanzeige) und frei hängen lassen. Zündschlüssel kurz auf „Vorglühen“ – die Lampe muss leuchten." },
        { t: "Defekte Kerze ausbauen", d: "Stromschienen bzw. Kabel abschrauben, Kerze mit SW 12 herausdrehen. Spitze ansehen: Ist sie angefressen, die Einspritzdüse dieses Zylinders prüfen lassen." },
        { t: "Neue Kerze einbauen", d: "Von Hand eindrehen und mit 30 Nm festziehen. Stromschienen und Zuleitung wieder anschrauben, Kabel am Temperaturgeber aufstecken." },
        { t: "Probestart", d: "Kalten Motor starten: Er sollte gleich auf allen Zylindern laufen. Im Serviceheft notieren, welche Kerze getauscht wurde." }
      ],
      hint: "Nicht verwechseln: Der Temperaturgeber für die Vorglühanlage ist ein anderer als der für die Temperaturanzeige im Cockpit.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Werten aus dem Reparaturhandbuch „Jetzt helfe ich mir selbst“ (Korp) (geprüft 26.10.2026).",
      verified: false
    },
    {
      id: "blauer-deckel",
      families: ["wbx21", "wbx19"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Blauen Deckel (Druckventil) prüfen",
      group: "Kühlung",
      engine: "Wasserboxer",
      level: 1,
      minutes: 15,
      serviceKey: null,
      tools: ["Lappen", "Taschenlampe"],
      material: ["Bei Bedarf neuer blauer Deckel (VW 025 121 321 B)"],
      values: [
        { k: "Öffnungsdruck", v: "„So wird’s gemacht“: 1,4–1,6 bar · „Jetzt helfe ich mir selbst“: 0,9–1,15 bar · T3-Pedia: ca. 1–1,5 bar", check: false, src: "Handbücher widersprechen sich" },
        { k: "Siedepunkt unter Druck", v: "ca. 120 °C", check: true },
        { k: "Rücksaugen beim Abkühlen", v: "ca. 1 l aus dem Nachfüllbehälter", check: false, src: "T3-Pedia" }
      ],
      warnings: ["Nur bei kaltem Motor öffnen."],
      steps: [
        { t: "Dichtheit", d: "Ausgleichsbehälter randvoll füllen und Deckel sowie Behälter auf Feuchtigkeit oder Haarrisse ansehen." },
        { t: "Rücklauf", d: "Deckel abnehmen: Von der Schlauchseite muss er frei durchlässig sein." },
        { t: "Überdruck", d: "Von der Behälterseite kräftig hineinblasen bzw. mit dem Öffnungsdruck aus den Werten oben Druck geben – das Ventil muss hörbar zischen und öffnen. (Werkstatt: Prüfgerät VW 1274 mit Adapter.)" },
        { t: "Probe im Betrieb", d: "Nachfüllbehälter auf MIN bringen. Warm (Lüfter läuft) muss der Stand steigen, nach dem Abkühlen wieder auf MIN fallen." },
        { t: "Ergebnis", d: "Fällt ein Punkt durch: Deckel tauschen. Auch den Schlauch zum Nachfüllbehälter ansehen – ist er porös, bleibt dauerhaft Luft im System." }
      ],
      hint: "Ein müder blauer Deckel ist eine häufige Ursache für Kühlmittelverlust und Luft im System – billig zu tauschen.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Fakten aus T3-Pedia (t3-pedia.de, CC BY-SA 3.0). Öffnungsdruck gegen das Reparaturhandbuch „So wird’s gemacht“ (Etzold) geprüft (26.10.2026).",
      verified: false
    },
    {
      id: "radwechsel",
      title: "Rad wechseln",
      group: "Fahrwerk",
      engine: "T3 2WD",
      level: 1,
      minutes: 25,
      serviceKey: null,
      tools: ["Wagenheber (Bordwagenheber oder Rangierwagenheber)", "Radkreuz oder Nuss für die Radschrauben", "Drehmomentschlüssel", "Unterlegkeil", "Warnweste und Warndreieck (an der Straße)"],
      material: ["Ersatzrad mit richtigem Luftdruck"],
      values: [
        { k: "Radschrauben", v: "180 Nm (alle Schrauben bzw. Muttern)", check: true },
        { k: "Gewinde und Lochkreis", v: "5 × M14×1,5, Lochkreis 112", check: false, src: "T3-Pedia" },
        { k: "Schraubenart", v: "Stahlfelge: Kugelbund (M14×1,5×19) · Alufelge: Kegelbund (M14×1,5×32) – nicht vertauschen", check: false, src: "T3-Pedia" },
        { k: "Reifendruck 185 R 14 C 6PR", v: "vorne 2,7 bar · hinten 3,3 bar · Reserverad 3,3 bar (kalt messen)", check: true },
        { k: "Andere Größen", v: "205/70 R 14: 2,1 / 2,5 bar · 185 R 14 C: 2,6 / 3,8 bar · 185 SR 14 reinforced: 2,3 / 2,9 bar (vorne/hinten)", check: true },
        { k: "Winter und lange Autobahnfahrt", v: "+0,2 bar vorne und hinten", check: true },
        { k: "Profil", v: "tauschen, wenn die Verschleißanzeiger (1,6 mm) fast erreicht sind", check: true }
      ],
      warnings: ["Nie unter den Bus legen, wenn er nur auf dem Wagenheber steht.", "Nach 50 km die Radschrauben mit dem Drehmomentschlüssel nachziehen."],
      steps: [
        { t: "Sicher abstellen", d: "Fester, ebener Boden. Handbremse, Gang einlegen, Unterlegkeil diagonal gegenüber. An der Straße Warnblinker, Weste, Warndreieck." },
        { t: "Schrauben anlösen", d: "Solange das Rad noch auf dem Boden steht, alle Schrauben eine halbe Umdrehung lösen." },
        { t: "Anheben", d: "Wagenheber an der vorgesehenen Aufnahme ansetzen und anheben, bis das Rad frei ist." },
        { t: "Rad abnehmen", d: "Schrauben ganz herausdrehen, Rad abnehmen. Hinten sitzt die Trommel zusätzlich mit 2 kleinen Schrauben fest – die bleiben drin." },
        { t: "Neues Rad ansetzen", d: "Anlagefläche sauber wischen, Rad aufsetzen, Schrauben von Hand eindrehen (passende Schrauben zur Felge!)." },
        { t: "Über Kreuz vorziehen", d: "Schrauben über Kreuz leicht anziehen, dann ablassen." },
        { t: "Festziehen", d: "Auf dem Boden mit dem Drehmomentschlüssel über Kreuz auf 180 Nm." },
        { t: "Luftdruck prüfen", d: "Am nächsten Kompressor auf den Sollwert bringen. Nach 50 km nachziehen." }
      ],
      hint: "Welche Reifendruck-Tabelle für deinen Bus gilt, hängt vom Modelljahr und der Reifengröße ab – maßgeblich ist, was im Fahrzeugschein und auf dem Reifen steht.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Fakten aus T3-Pedia (t3-pedia.de, CC BY-SA 3.0). Anzugsmoment und Reifendrücke gegen das Reparaturhandbuch „So wird’s gemacht“ (Etzold) geprüft (26.10.2026).",
      verified: false
    },
    {
      id: "bremsen-pruefen",
      title: "Bremsen auf Verschleiß prüfen",
      group: "Bremsen",
      engine: "T3 2WD",
      level: 2,
      minutes: 60,
      serviceKey: "brakecheck",
      tools: ["Wagenheber und Unterstellböcke", "Drehmomentschlüssel", "Messschieber", "Taschenlampe"],
      material: [],
      values: [
        { k: "Bremsbelag vorne", v: "Verschleißgrenze 2 mm (Belag ohne Rückenplatte)", check: true },
        { k: "Bremsscheibe Festsattel (Teves/Girling)", v: "neu 13 mm · abdrehen höchstens 0,5 mm je Seite, danach mindestens 12 mm · Verschleißgrenze 11 mm", check: true },
        { k: "Durchmesser Festsattel-Scheibe", v: "Ø 278 mm", check: false, src: "T3-Pedia" },
        { k: "Bremsscheibe Faustsattel (1 Kolben, schwimmend)", v: "Ø 258 mm, neu 16 mm, Verschleißgrenze 13 mm", check: false, src: "T3-Pedia" },
        { k: "Bremstrommel hinten", v: "Ø 252 mm, höchstens 253,5 mm", check: false, src: "T3-Pedia" },
        { k: "Faustregel Belag", v: "1 mm Belag reicht mindestens ca. 1000 km (ungünstige Bedingungen) – 5 mm also noch mindestens ca. 3000 km", check: true },
        { k: "Radschrauben", v: "180 Nm", check: true }
      ],
      warnings: ["Bremsen sind sicherheitsrelevant. Arbeiten nur sehr sauber und genau – fehlt die Erfahrung, in die Werkstatt.", "Nie unter dem Bus arbeiten, wenn er nur auf dem Wagenheber steht.", "Scheiben immer auf beiden Seiten gleich behandeln (beide abdrehen oder beide erneuern), mit neuen Scheiben immer auch neue Beläge."],
      steps: [
        { t: "Vorderrad abnehmen", d: "Bus sicher aufbocken und ein Vorderrad abnehmen (siehe Anleitung „Rad wechseln“)." },
        { t: "Sattel-Bauart bestimmen", d: "Festsattel (Hersteller Teves oder Girling): sitzt fest, Kolben auf beiden Seiten, Beläge mit Haltestiften und Kreuzfeder. Faustsattel: ein Kolben innen, Sattel verschiebt sich. Davon hängt die Verschleißgrenze der Scheibe ab." },
        { t: "Scheibe messen", d: "Am Rand bildet sich durch Abnutzung ein Grat – deshalb nicht direkt messen. Trick: auf beide Seiten je eine 3 mm dicke Unterlage legen, mit dem Messschieber messen und 6 mm abziehen. An mehreren Stellen messen. Unter der Grenze: Scheiben und Beläge tauschen." },
        { t: "Scheibe ansehen", d: "Tiefe Riefen, Risse oder blaue Hitzeflecken sind ein Tauschgrund." },
        { t: "Beläge prüfen", d: "Mit der Lampe in den Sattel leuchten. Bei 2 mm Restbelag ist die Grenze erreicht; im Zweifel Beläge ausbauen und genau messen. Beide Seiten vergleichen – ungleich abgenutzt deutet auf einen festgehenden Kolben oder Sattel." },
        { t: "Schläuche und Leitungen", d: "Bremsschlauch auf Risse, Beulen und feuchte Stellen prüfen, Lenkung dabei ganz einschlagen." },
        { t: "Hinten prüfen", d: "Trommel außen auf Feuchtigkeit (Radbremszylinder undicht?) ansehen. Zum Messen der Trommel muss sie runter – Ablauf siehe Handbuch." },
        { t: "Zusammenbauen", d: "Rad montieren, 180 Nm über Kreuz. Andere Seite genauso." },
        { t: "Pedal treten und Flüssigkeit prüfen", d: "Falls Beläge ausgebaut waren: im Stand das Bremspedal mehrmals kräftig treten, bis es fest ist – erst dann liegen die Beläge an. Bremsflüssigkeit im Behälter (unter der Instrumentenabdeckung) prüfen, bei Bedarf bis Max auffüllen. Ergebnis im Serviceheft notieren." }
      ],
      hint: "Bei Regen ab und zu leicht bremsen – das hält die Scheiben sauber. Peanut hat ab Werk Modelljahr 1985 (Festsattel), wurde aber teilweise modernisiert – deshalb die Bauart einmal selbst ansehen und merken.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Fakten aus T3-Pedia (t3-pedia.de, CC BY-SA 3.0). Belag- und Scheibenwerte gegen das Reparaturhandbuch „So wird’s gemacht“ (Etzold) geprüft (26.10.2026); Faustsattel- und Trommelwerte nur T3-Pedia.",
      verified: false
    },
    {
      id: "zuendzeitpunkt",
      families: ["wbx21", "wbx19"],
      // passende Motor-Bauarten (fehlt = alle)
      title: "Zündzeitpunkt prüfen und einstellen",
      group: "Zündung",
      engine: "Wasserboxer 1,9 l und 2,1 l",
      level: 3,
      minutes: 30,
      serviceKey: "timing",
      tools: ["Stroboskop-Zündlichtpistole mit Drehzahlanzeige", "Schlüssel für die Klemmung am Zündverteiler", "Kreide oder weißer Lackstift"],
      material: [],
      values: [
        { k: "MV, SS: Sollwert", v: "5° ±1° vor OT bei 2250 ±250 U/min (also 2000–2500)", check: true, codes: ["MV", "SS"] },
        { k: "MV, SS: Vorbereitung", v: "Unterdruckschlauch bleibt drauf · Stecker vom Temperaturgeber am Thermostatgehäuse abziehen (meist blau)", check: true, codes: ["MV", "SS"] },
        { k: "MV, SS: Leerlauf", v: "880 ±50 U/min", check: true, codes: ["MV", "SS"] },
        { k: "SR (Schweiz)", v: "5° ±1° vor OT wie MV", check: false, src: "T3-Pedia", codes: ["SR"] },
        { k: "DJ: Sollwert", v: "10° ±1° vor OT bei 800 ±50 U/min · mit bleifreiem Super (ROZ 95) 5° vor OT", check: true, codes: ["DJ"] },
        { k: "DJ: Vorbereitung", v: "Handbuch-Tabelle: Unterdruckschlauch aufgesteckt. T3-Pedia dagegen: Schlauch der Spätverstellung abziehen, Stecker am Leerlaufsteuergerät abziehen und überbrücken – im Zweifel Werkstatt fragen", check: false, src: "Handbuch und T3-Pedia widersprechen sich", codes: ["DJ"] },
        { k: "GW: Sollwert", v: "10° ±1° vor OT bei 880 ±50 U/min · mit bleifreiem Super (ROZ 95) 5° vor OT", check: true, codes: ["GW"] },
        { k: "GW: Vorbereitung", v: "Bei Doppel-Unterdruckdose den Schlauch „spät“ am Verteiler abziehen und verschließen. Ab Baujahr 7/84 außerdem die Stecker am Leerlaufstabilisierungs-Schaltgerät abziehen und miteinander verbinden", check: true, codes: ["GW"] },
        { k: "DF: Sollwert", v: "5° ±1° NACH OT bei 750 ±50 U/min", check: true, codes: ["DF"] },
        { k: "DF: Vorbereitung", v: "Unterdruckschlauch bleibt drauf · Stecker am Leerlaufstabilisierungs-Schaltgerät abziehen und miteinander verbinden", check: true, codes: ["DF"] },
        { k: "DG: Sollwert", v: "5° ±1° vor OT bei 900 ±50 U/min", check: true, codes: ["DG"] },
        { k: "DG: Vorbereitung", v: "Unterdruckschlauch abziehen · wenn die Drehzahl abfällt, mit etwas Gas auf den Sollwert bringen", check: true, codes: ["DG"] },
        { k: "EY: Sollwert", v: "5° ±1° vor OT bei 850 ±50 U/min · Unterdruckschlauch abziehen, Drehzahlabfall mit Gas ausgleichen", check: true, codes: ["EY"] },
        { k: "Öltemperatur", v: "mindestens 80 °C", check: false, src: "T3-Pedia" },
        { k: "Lage der Zündmarke (Einspritzer)", v: "Kerbe am Rand der Kurbelwellen-Riemenscheibe, abgelesen an der Trennfuge des Motorgehäuses", check: true, codes: ["MV", "SS", "SR", "DJ", "GW"] },
        { k: "Lage der Zündmarke (Vergaser)", v: "andere Markierung als bei den Einspritzern – Abbildung im Handbuch ansehen", check: true, codes: ["DF", "DG", "EY"] },
        { k: "Form der Marken (2,1 l)", v: "U-förmige Mulde = OT, V-Kerbe = 5° vor OT", check: false, src: "Foren (TheSamba, Club 80-90)", codes: ["MV", "SS", "SR"] }
      ],
      warnings: ["Bei laufendem Motor: Finger, Haare und Kabel weg von Keilriemen und Lüfter.", "Zündanlage nicht anfassen, wenn der Motor läuft – Hochspannung."],
      steps: [
        { t: "Motor warmfahren", d: "Bis das Öl mindestens 80 °C hat – eine richtige Runde fahren, nicht nur im Stand laufen lassen." },
        { t: "Zündmarke sichtbar machen", d: "Die Marke für deinen Sollwert (siehe Werte oben) mit Kreide nachziehen, damit man sie im Blitzlicht gut sieht." },
        { t: "Zündlichtpistole anschließen", d: "Nach Anleitung des Geräts, Zange an das Zündkabel von Zylinder 1." },
        { t: "Vorbereiten", d: "Stecker und Unterdruckschlauch so vorbereiten, wie es oben bei „Vorbereitung“ für deinen Motor steht." },
        { t: "Drehzahl halten", d: "Motor auf die Prüfdrehzahl aus den Werten oben bringen und halten." },
        { t: "Ablesen", d: "Mit der Pistole auf die Marke leuchten und den Wert ablesen. Mit dem Sollwert für deinen Motor vergleichen." },
        { t: "Bei Bedarf einstellen", d: "Klemmung am Verteiler leicht lösen, Verteiler vorsichtig drehen, bis der Wert stimmt, Klemmung wieder fest." },
        { t: "Abschließen", d: "Stecker und Schläuche wieder wie vorher anschließen, Leerlauf kontrollieren. Wert im Serviceheft notieren." }
      ],
      hint: "Ohne Zündlichtpistole lohnt sich das nicht – dann besser bei der nächsten AU in der Werkstatt mitprüfen lassen.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Fakten aus T3-Pedia (t3-pedia.de, CC BY-SA 3.0). Sollwerte gegen das Reparaturhandbuch „So wird’s gemacht“ (Etzold) geprüft (26.10.2026).",
      verified: false
    },
    {
      id: "fruehjahrscheck",
      title: "Frühjahrscheck und Unterboden",
      group: "Check",
      engine: "T3 allgemein",
      level: 1,
      minutes: 60,
      serviceKey: null,
      tools: ["Taschenlampe", "Auffahrrampen oder Wagenheber mit Unterstellböcken", "Spiegel mit Stiel (hilfreich)", "Notizzettel oder Handy für Fotos"],
      material: [],
      values: [
        { k: "Kühlmittelstand", v: "kalt im Ausgleichsbehälter notieren – über Wochen vergleichen", check: false, src: "Foren" },
        { k: "Kraftstoffschläuche", v: "tauschen spätestens alle 5 Jahre oder sofort bei Rissen/Schwitzen", check: false, src: "Foren (vanagon.org)" },
        { k: "Nach Zeit fällig (alle 2 Jahre)", v: "Kühlmittel, Bremsflüssigkeit, Kupplungsflüssigkeit", check: false, src: "GoWesty" }
      ],
      warnings: ["Nie unter dem Bus liegen, wenn er nur auf dem Wagenheber steht.", "Riechst du Benzin oder siehst nasse Kraftstoffschläuche: nicht fahren, erst reparieren – Brandgefahr."],
      steps: [
        { t: "Kraftstoffschläuche", d: "Im Motorraum und an der Durchführung zur Spritzwand: Risse, feuchte Stellen, Benzingeruch? Das ist beim T3 die häufigste Brandursache." },
        { t: "Tank und Einfüllstutzen", d: "Nach dem nächsten Volltanken unter den Bus schauen: Benzinspuren deuten auf ausgetrocknete Tüllen oder Entlüftungsschläuche." },
        { t: "Kühlmittelrohre unter dem Bus", d: "Die langen Rohre nach vorne zum Kühler: Rost, Nässe, lockere Schellen? Auch Schläuche und Verteilerstücke ansehen." },
        { t: "Ausgleichsbehälter", d: "Kunststoff gelb, spröde oder mit Haarrissen? Kühlmittelstand kalt notieren. Steht er unter dem Geber, zeigt die Anzeige „heiß“, obwohl der Motor es nicht ist." },
        { t: "Zylinderköpfe von unten", d: "Mit der Lampe die Kopf-Unterseiten neben den Zündkerzen ansehen: Weiße Kalk- oder Kühlmittelspuren sind ein Frühzeichen für undichte Wassermanteldichtungen." },
        { t: "Wasserpumpe und Keilriemen", d: "Feuchtigkeit oder Krusten an der Pumpe? Riemen rissig oder glänzend? Durchbiegung grob ca. 10–15 mm bei Daumendruck." },
        { t: "Massebänder", d: "Motor–Karosserie, Getriebe–Karosserie und an der Batterie: fest, blank, ohne grüne/weiße Oxidschicht? Schlechte Masse macht beim Digifant komische Fehler." },
        { t: "Antriebswellen hinten", d: "Manschetten auf Risse und herausgeschleudertes Fett prüfen. Sitzen die Gelenkschrauben fest?" },
        { t: "Vorderachse und Lenkung", d: "Manschetten an Achs- und Lenkgelenken intakt? Rad oben und unten anfassen und rütteln: Spiel?" },
        { t: "Schaltgestänge", d: "Faltenbalg am Getriebe ganz? Spiel an Kugel und Pfanne? Gänge schwammig = meist verschlissene Buchsen." },
        { t: "Rost-Rundgang", d: "Schweller, Wagenheberaufnahmen, Radläufe, Hinterachsschwingen, Schiebetürkante, Frontscheibenrahmen (nasser Fußraum?). Auffälliges fotografieren, dann siehst du nächstes Jahr, ob es wächst." },
        { t: "Bremsen kurz ansehen", d: "Schläuche auf Risse, Trommeln innen auf Feuchtigkeit. Für die gründliche Prüfung gibt es die Anleitung „Bremsen auf Verschleiß prüfen“." },
        { t: "Feuerlöscher", d: "Ist einer an Bord, ist er erreichbar und noch im Prüfzeitraum?" },
        { t: "Ergebnis festhalten", d: "Was du gefunden hast, im Serviceheft notieren – auch „alles ok“. Offene Punkte als eigene Aufgabe merken." }
      ],
      hint: "Einmal im Jahr vor der Saison und vor jeder großen Reise. Die Punkte stammen aus dem, was T3-Fahrer in Foren am häufigsten als Schwachstelle nennen.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Erfahrungen aus TheSamba, Club 80-90, GoWesty, Van Café und Fachartikeln.",
      verified: false
    },
    {
      id: "antriebswellen",
      title: "Antriebswellen hinten prüfen und nachziehen",
      group: "Getriebe",
      engine: "T3 2WD",
      level: 2,
      minutes: 45,
      serviceKey: null,
      tools: ["Vielzahn-Bit 8 mm (12-Kant) mit Ratsche", "Drehmomentschlüssel", "Bremsenreiniger und Lappen (Schraubenköpfe säubern)", "Auffahrrampen oder Unterstellböcke", "Taschenlampe"],
      material: ["Bei Bedarf neue Gelenkschrauben und Sicherungsplatten", "Bei gerissener Manschette: Manschettensatz mit Fett"],
      values: [
        { k: "Gelenkschrauben (Vielzahn)", v: "45 Nm", check: false, src: "Club 80-90 Wiki" },
        { k: "Fett je Gelenk (beim Neufetten)", v: '90 g bei 14"-Rädern, 120 g bei 16"', check: false, src: "Club 80-90 Wiki (ETKA-Satz)" }
      ],
      warnings: ["Lockere Gelenkschrauben können zum Verlust des Antriebs führen – das ist sicherheitsrelevant.", "Keine Edelstahlschrauben verwenden."],
      steps: [
        { t: "Bus sicher abstellen", d: "Gang raus, Handbremse an, hinten so anheben bzw. auffahren, dass du gut an die Wellen kommst. Unterlegkeile vorne." },
        { t: "Manschetten ansehen", d: "Beide Seiten, an Getriebe- und Radseite: Risse, Fett rundherum verteilt? Eine gerissene Manschette lässt Dreck ins Gelenk – bald tauschen." },
        { t: "Spiel fühlen", d: "Welle mit der Hand drehen und hin- und herbewegen. Deutliches Klacken oder Spiel spricht für ein verschlissenes Gelenk." },
        { t: "Schraubenköpfe säubern", d: "Vielzahn-Köpfe mit Bremsenreiniger und Haken komplett sauber machen. Sonst rutscht das Bit und der Kopf dreht rund." },
        { t: "Nachziehen", d: "Jede Schraube mit dem Drehmomentschlüssel auf 45 Nm prüfen. Rad dafür von Hand weiterdrehen (Gang raus)." },
        { t: "Nach 80 km noch einmal", d: "Wenn Schrauben gelöst oder getauscht wurden: nach ca. 80 km erneut nachziehen." }
      ],
      hint: "Gelenke reinigen und neu fetten ist ein größerer Job (Gelenk ab, Sicherungsring, waschen, fetten). Für den Anfang reicht die regelmäßige Sichtprüfung und das Nachziehen.",
      source: "Eigene Zusammenstellung (T3 Hub) nach Fakten aus dem Club-80-90-Wiki und Forenerfahrungen. Werte noch nicht gegen das Reparaturhandbuch geprüft.",
      verified: false
    }
  ];

  // ../../t3-hub/js/logic/guides.js
  var norm = (s) => String(s || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  function searchGuides(guides, query2 = "", group = "") {
    const words = norm(query2).split(/\s+/).filter(Boolean);
    return guides.filter((g) => {
      if (group && g.group !== group) return false;
      if (!words.length) return true;
      const hay2 = norm([g.title, g.group, ...g.tools || [], ...g.material || [], ...(g.steps || []).flatMap((s) => [s.t, s.d])].join(" "));
      return words.every((w) => hay2.includes(w));
    });
  }
  var guideForService = (guides, serviceKey) => guides.find((g) => g.serviceKey && g.serviceKey === serviceKey) || null;
  function progress(guide, done3 = []) {
    const total = guide.steps.length;
    const n = done3.filter((i) => i >= 0 && i < total).length;
    return { done: n, total, complete: total > 0 && n === total };
  }
  var levelText = (l) => ["", "Einfach", "Mittel", "Anspruchsvoll"][l] || "";
  var usedGroups = (guides, order) => order.filter((g) => guides.some((x) => x.group === g));
  function nextStep(guide, done3 = []) {
    for (let i = 0; i < guide.steps.length; i++) if (!done3.includes(i)) return i;
    return -1;
  }
  function mergeGuides(builtIn, own = []) {
    const mine = own.map((g) => ({ ...g, own: true }));
    const copies = new Map(mine.filter((g) => g.basedOn).map((g) => [g.basedOn, g]));
    const fresh = mine.filter((g) => !g.basedOn || !builtIn.some((b) => b.id === g.basedOn));
    fresh.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    return [...fresh, ...builtIn.map((b) => copies.get(b.id) || b)];
  }
  function copyGuide(g) {
    const { id, own, verified, ...rest } = structuredClone(g);
    return { ...rest, basedOn: id, source: "Eigene Fassung von „".concat(g.title, "“ (Vorlage: T3 Hub). ").concat(g.source || "").trim() };
  }
  var lines = (text = "") => String(text).split("\n").map((x) => x.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);
  function checkGuide(g) {
    var _a, _b;
    if (!((_a = g.title) == null ? void 0 : _a.trim())) return "Bitte einen Titel eintragen.";
    if (!((_b = g.steps) == null ? void 0 : _b.length)) return "Bitte mindestens einen Schritt eintragen.";
    if (g.steps.some((s) => {
      var _a2;
      return !((_a2 = s.t) == null ? void 0 : _a2.trim());
    })) return "Jeder Schritt braucht eine kurze Überschrift.";
    if (!(g.minutes > 0)) return "Bitte die ungefähre Dauer in Minuten eintragen.";
    return "";
  }
  var fitsEngine = (guide, family2) => {
    var _a;
    return !family2 || !((_a = guide.families) == null ? void 0 : _a.length) || guide.families.includes(family2);
  };
  var sortForEngine = (guides, family2) => [...guides.filter((g) => fitsEngine(g, family2)), ...guides.filter((g) => !fitsEngine(g, family2))];
  function valuesFor(guide, { code = "", familyCodes = null } = {}) {
    const all = guide.values || [];
    const c = String(code).trim().toUpperCase();
    const coded = all.filter((v) => {
      var _a;
      return (_a = v.codes) == null ? void 0 : _a.length;
    });
    let list2;
    if (c) list2 = all.filter((v) => {
      var _a;
      return !((_a = v.codes) == null ? void 0 : _a.length) || v.codes.includes(c);
    });
    else if (familyCodes == null ? void 0 : familyCodes.length) list2 = all.filter((v) => {
      var _a;
      return !((_a = v.codes) == null ? void 0 : _a.length) || v.codes.some((x) => familyCodes.includes(x));
    });
    else list2 = all;
    const missing = !!c && coded.length > 0 && !coded.some((v) => v.codes.includes(c));
    return { list: list2, missing };
  }
  var fuelOfFamily = (family2) => {
    var _a;
    return ((_a = ENGINE_FAMILIES.find((f) => f.id === family2)) == null ? void 0 : _a.fuel) || "";
  };
  var matchesFuel = (guide, fuel) => {
    var _a;
    return !fuel || !((_a = guide.families) == null ? void 0 : _a.length) || guide.families.some((f) => fuelOfFamily(f) === fuel);
  };

  // ../../t3-hub/js/views/parts.js
  var FIELDS = [
    ["name", "Teil", "z. B. Faltenbalg Schaltstange hinten", "full"],
    ["maker", "Hersteller", "z. B. JP Group", ""],
    ["oe", "Vergleichs-Nr. (VW)", "z. B. 251711167F", ""],
    ["shop", "Shop", "z. B. TK-Carparts", ""],
    ["sku", "Artikel-Nr. im Shop", "z. B. 21792.2024", ""],
    ["qty", "Menge", "1", "num"],
    ["price", "Preis je Stück €", "0,00", "num"],
    ["url", "Link (optional)", "https://…", "full"],
    ["note", "Hinweis (optional)", "z. B. Nachbau, Gummi etwas weicher", "full"]
  ];
  function partBlock(p = {}) {
    return '<div class="part-edit" data-part>\n    <div class="part-grid">'.concat(FIELDS.map(([k, label, ph, cls]) => {
      var _a;
      const val = k === "price" && p.price != null ? String(p.price).replace(".", ",") : (_a = p[k]) != null ? _a : "";
      const mode = k === "qty" ? "numeric" : k === "price" ? "decimal" : k === "url" ? "url" : "text";
      return '<label class="pf '.concat(cls, '"><span>').concat(label, '</span><input name="p-').concat(k, '" value="').concat(esc(val), '" placeholder="').concat(esc(ph), '" inputmode="').concat(mode, '" autocomplete="off"').concat(k === "oe" || k === "sku" ? ' autocapitalize="characters"' : "", "></label>");
    }).join(""), '</div>\n    <button type="button" class="danger-link" data-remove-part>Teil entfernen</button>\n  </div>');
  }
  function partsEditor(parts = [], lastParts = []) {
    return '<div class="field"><label>Verbaute Teile</label>\n    <div id="parts">'.concat(parts.map(partBlock).join(""), '</div>\n    <div class="part-actions">\n      <button type="button" class="add" id="add-part">+ Teil</button>\n      ').concat(lastParts.length && !parts.length ? '<button type="button" class="add" id="copy-parts">Teile vom letzten Mal ('.concat(lastParts.length, ")</button>") : "", "\n    </div></div>");
  }
  function wireParts(form, lastParts = []) {
    const list2 = form.querySelector("#parts");
    form.querySelector("#add-part").onclick = () => {
      list2.insertAdjacentHTML("beforeend", partBlock());
      list2.lastElementChild.querySelector("input").focus();
    };
    const copy = form.querySelector("#copy-parts");
    if (copy) copy.onclick = () => {
      list2.insertAdjacentHTML("beforeend", lastParts.map(partBlock).join(""));
      copy.remove();
    };
    list2.addEventListener("click", (e) => {
      if (e.target.closest("[data-remove-part]")) e.target.closest("[data-part]").remove();
    });
    return () => [...list2.querySelectorAll("[data-part]")].map((row2) => {
      const v = (k) => row2.querySelector("[name=p-".concat(k, "]")).value.trim();
      const qty = v("qty") ? parseNumber(v("qty")) : 1;
      const price = v("price") ? parseNumber(v("price")) : null;
      return {
        name: v("name"),
        maker: v("maker"),
        oe: v("oe").toUpperCase(),
        shop: v("shop"),
        sku: v("sku"),
        qty: qty > 0 ? qty : 1,
        price: price >= 0 ? price : null,
        url: v("url"),
        note: v("note")
      };
    }).filter((p) => p.name || p.oe || p.sku);
  }
  var partsTotal = (parts = []) => parts.reduce((a, p) => a + (p.price != null ? p.price * (p.qty || 1) : 0), 0);
  function partsList(parts = []) {
    if (!parts.length) return "";
    return '<ul class="parts">'.concat(parts.map((p) => {
      const nums = [p.oe ? "VW ".concat(esc(p.oe)) : "", p.sku ? "".concat(esc(p.shop || "Shop"), " ").concat(esc(p.sku)) : ""].filter(Boolean).join(" · ");
      const link = /^https?:\/\//.test(p.url || "") ? ' <a href="'.concat(esc(p.url), '" target="_blank" rel="noopener">Shop öffnen</a>') : "";
      return "<li><b>".concat(p.qty && p.qty !== 1 ? p.qty + " × " : "").concat(esc(p.name || p.oe || p.sku), "</b>").concat(p.maker ? ' <span class="faint">('.concat(esc(p.maker), ")</span>") : "").concat(p.price != null ? " · ".concat(eurExact(p.price * (p.qty || 1))) : "", "\n      ").concat(nums ? '<br><span class="faint">'.concat(nums, "</span>") : "").concat(p.note ? '<br><span class="faint">'.concat(esc(p.note), "</span>") : "").concat(link, "</li>");
    }).join(""), "</ul>");
  }

  // ../../t3-hub/js/logic/attachments.js
  var MAX_PDF_BYTES = 8 * 1024 * 1024;
  function attachmentSummary(list2 = []) {
    const photos = list2.filter((a) => a.kind !== "receipt").length;
    const receipts = list2.filter((a) => a.kind === "receipt").length;
    const parts = [];
    if (photos) parts.push(photos === 1 ? "1 Foto" : "".concat(photos, " Fotos"));
    if (receipts) parts.push(receipts === 1 ? "1 Rechnung" : "".concat(receipts, " Rechnungen"));
    return parts.join(" · ");
  }

  // ../../t3-hub/js/views/attachments.js
  function attachEditor() {
    return '<div class="field"><label>Fotos und Rechnungen</label>\n    <div class="att-grid" id="att-grid"></div>\n    <div class="part-actions">\n      <label class="add att-add">+ Foto<input type="file" accept="image/*" multiple data-att-kind="photo"></label>\n      <label class="add att-add">+ Rechnung<input type="file" accept="image/*,application/pdf" multiple data-att-kind="receipt"></label>\n    </div>\n    <p class="hint" style="margin:0">Fotos werden verkleinert gespeichert. Rechnungen gehen als Foto oder PDF (bis 8 MB).</p></div>';
  }
  function thumb(f, i) {
    const isPdf = f.mime === "application/pdf";
    return '<div class="att" data-att="'.concat(i, '">\n    <button type="button" class="att-view" data-att-view="').concat(i, '" aria-label="').concat(esc(f.name || "Anhang"), ' ansehen">\n      ').concat(isPdf ? '<span class="att-pdf">PDF<small>'.concat(esc((f.name || "").slice(0, 14)), "</small></span>") : '<img src="'.concat(f.data, '" alt="">'), '\n    </button>\n    <span class="att-tag">').concat(f.kind === "receipt" ? "Rechnung" : "Foto", '</span>\n    <button type="button" class="att-x" data-att-del="').concat(i, '" aria-label="Entfernen">×</button></div>');
  }
  function wireAttachments(form, logId, filesForLog2) {
    const grid = form.querySelector("#att-grid");
    let items = [];
    let ready = !logId;
    const render2 = () => {
      grid.innerHTML = items.map(thumb).join("");
      grid.hidden = !items.length;
    };
    render2();
    if (logId && filesForLog2) filesForLog2(logId).then((rows) => {
      rows.sort((a, b) => (a.kind === "receipt") - (b.kind === "receipt") || (a.createdAt || "").localeCompare(b.createdAt || ""));
      items = [...rows.map((r) => ({ ...r, isNew: false })), ...items];
      ready = true;
      render2();
    });
    else ready = true;
    form.addEventListener("change", async (e) => {
      var _a;
      const input = e.target.closest("[data-att-kind]");
      if (!input || !((_a = input.files) == null ? void 0 : _a.length)) return;
      const kind = input.dataset.attKind;
      for (const file of input.files) {
        try {
          if (file.type === "application/pdf") {
            if (file.size > MAX_PDF_BYTES) {
              toast("Die PDF ist größer als 8 MB", "err");
              continue;
            }
            const data2 = await new Promise((res, rej) => {
              const r = new FileReader();
              r.onload = () => res(r.result);
              r.onerror = rej;
              r.readAsDataURL(file);
            });
            items.push({ kind, name: file.name, mime: "application/pdf", data: data2, isNew: true });
          } else {
            const data2 = await readPhoto(file, kind === "receipt" ? 2200 : 1600, kind === "receipt" ? 0.86 : 0.82);
            items.push({ kind, name: file.name || "Foto", mime: "image/jpeg", data: data2, isNew: true });
          }
        } catch {
          toast("Eine Datei konnte nicht gelesen werden", "err");
        }
      }
      input.value = "";
      render2();
    });
    grid.addEventListener("click", (e) => {
      const del = e.target.closest("[data-att-del]");
      if (del) {
        items.splice(+del.dataset.attDel, 1);
        render2();
        return;
      }
      const v = e.target.closest("[data-att-view]");
      if (v) openViewer(items[+v.dataset.attView]);
    });
    return {
      ready: () => ready,
      keep: () => items.filter((f) => !f.isNew).map(({ id, kind, name, mime }) => ({ id, kind, name, mime })),
      added: () => items.filter((f) => f.isNew).map(({ isNew, ...f }) => f)
    };
  }
  function openViewer(f) {
    if (!f) return;
    if (f.mime === "application/pdf") {
      const bin = atob(f.data.split(",")[1]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 6e4);
      return;
    }
    const el = document.createElement("div");
    el.className = "att-viewer";
    el.innerHTML = '<img src="'.concat(f.data, '" alt=""><button type="button" class="game-x" aria-label="Schließen">✕</button>');
    el.onclick = () => el.remove();
    document.body.appendChild(el);
  }

  // ../../t3-hub/js/views/wartung.js
  function originBox(o, s) {
    let werk = "";
    if (o.werk) werk = " Wartungsplan ab Werk: ".concat(esc(o.werk), ".");
    else if (o.werk === null) werk = " Das Werksintervall ist in T3 Hub noch nicht mit dem Handbuch geprüft.";
    return '<div class="origin"><div class="label">Intervall · '.concat(esc(o.label), "</div><p>").concat(esc(intervalText(s).replace(/^./, (c) => c.toUpperCase())), ". ").concat(esc(o.basis)).concat(werk, "</p></div>");
  }
  var CATEGORIES = ["Wartung", "Reparatur", "Ausbau", "Sonstiges"];
  var wartungTabs = (sub2) => '<h1 class="page-title">Serviceheft</h1>\n  <div class="seg sub wsub three" role="tablist">\n    <button type="button" data-wsub="intervalle" aria-pressed="'.concat(sub2 === "intervalle" || sub2 === "alle", '">Fällig</button>\n    <button type="button" data-wsub="eintraege" aria-pressed="').concat(sub2 === "eintraege", '">Einträge</button>\n    <button type="button" data-wsub="anleitungen" aria-pressed="').concat(sub2 === "anleitungen", '">Anleitungen</button></div>');
  var DUE_CLS = { over: "over", soon: "soon", ok: "ok" };
  var dueRow2 = ({ s, st }) => '<button type="button" class="row row-btn due-row" data-edit-service="'.concat(s.id, '">\n  <div class="t">').concat(esc(s.name), '</div><div class="r"><span class="pill ').concat(DUE_CLS[st.state] || "ok", '">').concat(esc(dueShort(st)), "</span></div></button>");
  function faelligView(services2, km) {
    const g = planGroups(services2, km);
    const n = g.next;
    const label = !n ? "" : n.st.state === "over" ? "Jetzt dran · überfällig" : n.st.state === "soon" ? "Jetzt dran" : "Als Nächstes";
    const hero = n ? '<section class="sec"><div class="card next-card next-'.concat(DUE_CLS[n.st.state], '">\n      <div class="label">').concat(label, "</div>\n      <h2>").concat(esc(n.s.name), '</h2>\n      <div class="next-due">').concat(esc(n.st.state === "over" ? statusText(n.st) : dueShort(n.st)), '</div>\n      <button type="button" class="btn" data-edit-service="').concat(n.s.id, '">Erledigt eintragen</button></div></section>') : '<section class="sec"><div class="card next-card"><div class="label">Als Nächstes</div><h2>Noch nichts eingetragen</h2><p class="hint" style="margin:0">Trag ein, wann zuletzt Ölwechsel, HU und Co. gemacht wurden – dann zeigt die App hier, was als Nächstes dran ist.</p></div></section>';
    const more = g.urgent.length > 1 ? '<p class="hint urgent-hint">Außerdem jetzt dran: '.concat(g.urgent.slice(1).map((x) => esc(x.s.name)).join(", "), "</p>") : "";
    return "".concat(hero).concat(more, '\n  <button type="button" class="btn wide" data-action="service-done">+ Service eintragen</button>\n  ').concat(g.then.length ? '<section class="sec"><div class="sec-head"><h2 class="muted-h">Danach</h2></div><div class="card list">'.concat(g.then.map(dueRow2).join(""), "</div></section>") : "", '\n  <section class="sec links">\n    <button type="button" class="link-row" data-wsub="alle"><span>Alle ').concat(g.total, ' Wartungspunkte</span><span aria-hidden="true">›</span></button>\n    ').concat(g.unknown.length ? '<button type="button" class="link-row quiet" data-action="bulk-done"><span>'.concat(g.unknown.length === 1 ? "1 Punkt hat" : g.unknown.length + " Punkte haben", ' noch kein Datum</span><span class="go">Eintragen ›</span></button>') : "", "\n  </section>");
  }
  function alleView(services2, km, family2 = null) {
    const rows = services2.map((s) => {
      const st = serviceStatus(s, km);
      return '<button type="button" class="row row-btn" data-edit-service="'.concat(s.id, '">\n      <div class="t">').concat(esc(s.name)).concat(isSafety(s) ? '<span class="tag">Sicherheit</span>' : "", '</div>\n      <div class="s">').concat(esc(dueShort(st).replace(/^./, (c) => c.toUpperCase())), '<br><span class="faint">').concat(intervalText(s), " · ").concat(esc(intervalOrigin(s, family2).label), '</span></div>\n      <div class="r">').concat(pill(st.state), "</div></button>");
    }).join("");
    return '<section class="sec"><button type="button" class="back-link" data-wsub="intervalle">‹ Zurück</button>\n    <div class="sec-head"><h2>Alle Wartungspunkte</h2><span class="label">Stand '.concat(de(km), ' km</span></div>\n    <div class="card list">').concat(rows, '</div>\n    <div class="sec-foot"><p class="hint" style="margin:0">Antippen für Details, Herkunft des Intervalls und zum Eintragen.</p>\n    <button type="button" class="add" data-action="add-service">+ Wartungspunkt</button></div></section>');
  }
  function eintraegeView(log) {
    const entries = [...log].sort((a, b) => b.date.localeCompare(a.date) || (b.km || 0) - (a.km || 0));
    const add = '<button type="button" class="btn wide" data-action="add-log">+ Neuer Eintrag</button>';
    if (!entries.length) return "".concat(add, '<section class="sec"><div class="card soon-card"><h3>Noch keine Einträge</h3><p>Hier landen Wartungen, Reparaturen und Ausbauten mit Datum, Kilometerstand und Kosten.</p></div></section>');
    const years = [];
    for (const l of entries) {
      const y = l.date.slice(0, 4);
      if (!years.length || years[years.length - 1].y !== y) years.push({ y, items: [] });
      years[years.length - 1].items.push(l);
    }
    return add + years.map(({ y, items }) => {
      const sum = items.reduce((a, l) => a + (l.cost || 0), 0);
      return '<section class="sec"><div class="sec-head"><h2>'.concat(y, '</h2><span class="label">').concat(sum ? eur(sum) + " · " : "").concat(items.length === 1 ? "1 Eintrag" : items.length + " Einträge", '</span></div>\n    <div class="card list">').concat(items.map((l) => {
        var _a, _b;
        return '<button type="button" class="row row-btn" data-edit-log="'.concat(l.id, '">\n      <div class="t">').concat(esc(l.title)).concat(l.category && l.category !== "Wartung" ? '<span class="tag">'.concat(esc(l.category), "</span>") : "", '</div>\n      <div class="s">').concat(fmtDate(l.date).slice(0, 6)).concat(l.km != null ? " · " + de(l.km) + " km" : "").concat(l.by === "werkstatt" ? " · Werkstatt" : l.by === "selbst" ? " · selbst" : "").concat(((_a = l.parts) == null ? void 0 : _a.length) ? " · " + (l.parts.length === 1 ? "1 Teil" : l.parts.length + " Teile") : "").concat(((_b = l.attachments) == null ? void 0 : _b.length) ? " · 📎 " + attachmentSummary(l.attachments) : "", '</div>\n      <div class="r num big">').concat(l.cost ? eurExact(l.cost) : "", "</div></button>");
      }).join(""), "</div></section>");
    }).join("");
  }
  var byField = (by = "") => '<div class="field"><label>Durchgeführt von</label><div class="seg by-seg" role="radiogroup">\n  <label class="by-opt"><input type="radio" name="by" value="selbst" '.concat(by === "selbst" ? "checked" : "", '><span>Selbst</span></label>\n  <label class="by-opt"><input type="radio" name="by" value="werkstatt" ').concat(by === "werkstatt" ? "checked" : "", "><span>Werkstatt</span></label></div></div>");
  function serviceSheet(service, raw, { km, family: family2 = null, saveService, saveLog, removeService, log = [], filesForLog: filesForLog2, syncFiles: syncFiles2, guides = GUIDES }) {
    var _a, _b;
    const s = service;
    const custom = !s.key || s.key.startsWith("custom-");
    const lastWithParts = log.filter((l) => {
      var _a2;
      return l.serviceKey === s.key && ((_a2 = l.parts) == null ? void 0 : _a2.length);
    }).sort((a, b) => b.date.localeCompare(a.date))[0];
    const lastParts = lastWithParts ? lastWithParts.parts : [];
    let readParts = () => [];
    let att = null;
    const guide = guideForService(guides, s.key);
    let mode = "done";
    openSheet({
      title: s.name,
      submitLabel: "Speichern",
      body: "\n      ".concat(s.hint ? '<p class="hint" style="margin:0">'.concat(esc(s.hint), "</p>") : "", "\n      ").concat(originBox(intervalOrigin(s, family2), s), "\n      ").concat(guide ? '<button type="button" class="add guide-link" data-open-guide="'.concat(esc(guide.id), '">Anleitung öffnen: ').concat(esc(guide.title), "</button>") : "", '\n      <div class="seg" role="group" aria-label="Was möchtest du tun?">\n        <button type="button" data-mode="done" aria-pressed="true">Erledigt eintragen</button>\n        <button type="button" data-mode="interval" aria-pressed="false">Intervall ändern</button></div>\n      <div data-pane="done" class="pane">\n        <div class="two"><div class="field"><label for="s-date">Datum</label><input id="s-date" name="date" type="date" value="').concat(todayIso(), '"></div>\n        <div class="field"><label for="s-km">Kilometerstand</label><input id="s-km" name="km" inputmode="numeric" value="').concat(km || "", '"></div></div>\n        ').concat(lastParts.length ? '<div class="last-parts"><div class="label">Zuletzt verbaut ('.concat(fmtDate(lastWithParts.date), ")</div>").concat(partsList(lastParts), "</div>") : "", "\n        ").concat(partsEditor([], lastParts), "\n        ").concat(attachEditor(), '\n        <div class="field"><label for="s-cost">Kosten in €</label><input id="s-cost" name="cost" inputmode="decimal" placeholder="leer = Summe der Teile"></div>\n        ').concat(byField(), '\n        <div class="field"><label for="s-note">Notiz</label><input id="s-note" name="note" placeholder="Werkstatt, Auffälligkeiten …"></div>\n        <label class="check"><input type="checkbox" name="onlyState"><span>Nur den Stand merken, kein Eintrag ins Serviceheft<br><span class="faint">Zum Beispiel, wenn du nur ungefähr weißt, wann es zuletzt gemacht wurde.</span></span></label>\n      </div>\n      <div data-pane="interval" class="pane" hidden>\n        ').concat(custom ? '<div class="field"><label for="s-name">Name</label><input id="s-name" name="name" value="'.concat(esc(s.name), '"></div>') : "", '\n        <div class="two"><div class="field"><label for="s-ikm">Alle … km</label><input id="s-ikm" name="intervalKm" inputmode="numeric" value="').concat((_a = s.intervalKm) != null ? _a : "", '" placeholder="leer = ohne"></div>\n        <div class="field"><label for="s-imo">Alle … Monate</label><input id="s-imo" name="intervalMonths" inputmode="numeric" value="').concat((_b = s.intervalMonths) != null ? _b : "", '" placeholder="leer = ohne"></div></div>\n        <p class="hint" style="margin:0">Fällig ist, was zuerst eintritt. Ein Feld leer lassen, wenn es nur nach Zeit oder nur nach Kilometern geht.</p>\n        ').concat(custom ? '<button type="button" class="danger-link" id="s-del">Wartungspunkt löschen</button>' : "", "\n      </div>"),
      onReady(form) {
        readParts = wireParts(form, lastParts);
        att = wireAttachments(form, null, filesForLog2);
        form.querySelectorAll("[data-mode]").forEach((b) => b.onclick = () => {
          mode = b.dataset.mode;
          form.querySelectorAll("[data-mode]").forEach((x) => x.setAttribute("aria-pressed", x === b));
          form.querySelectorAll("[data-pane]").forEach((p) => p.hidden = p.dataset.pane !== mode);
        });
        const del = form.querySelector("#s-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await removeService(s.id);
            closeSheet();
            toast("Wartungspunkt gelöscht");
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen";
        };
      },
      async onSubmit(form, { confirmed }) {
        var _a2;
        const el = form.elements;
        if (mode === "interval") {
          const ikm = el.intervalKm.value.trim() ? parseNumber(el.intervalKm.value, "km") : null;
          const imo = el.intervalMonths.value.trim() ? parseNumber(el.intervalMonths.value, "km") : null;
          if (ikm != null && !(ikm > 0) || imo != null && !(imo > 0)) return "Bitte nur positive Zahlen eintragen.";
          await saveService({ ...raw, name: custom && el.name ? el.name.value.trim() || raw.name : raw.name, intervalKm: ikm ? Math.round(ikm) : null, intervalMonths: imo ? Math.round(imo) : null });
          toast("Intervall gespeichert");
          return;
        }
        const date = el.date.value;
        const kmVal = el.km.value.trim() ? parseNumber(el.km.value, "km") : null;
        if (!date) return "Bitte ein Datum eintragen.";
        if (kmVal != null && !(kmVal >= 0)) return "Der Kilometerstand ist keine gültige Zahl.";
        const chk = checkEntryKm(el.km.value, { current: km, date, today: todayIso() });
        if (chk.error) return chk.error;
        if (chk.warnings && !confirmed) return { warnings: chk.warnings };
        if (el.onlyState.checked) {
          await saveService({ ...raw, lastDate: date, lastKm: kmVal != null ? Math.round(kmVal) : null });
          toast("Stand gespeichert");
          return;
        }
        const parts = readParts();
        const cost2 = el.cost.value.trim() ? parseNumber(el.cost.value) : partsTotal(parts);
        if (!(cost2 >= 0)) return "Die Kosten sind keine gültige Zahl.";
        const by = ((_a2 = form.querySelector("input[name=by]:checked")) == null ? void 0 : _a2.value) || null;
        const row2 = await saveLog({ date, km: kmVal != null ? Math.round(kmVal) : null, title: s.name, category: "Wartung", cost: cost2, note: el.note.value.trim(), serviceKey: s.key, parts, by });
        if (att && syncFiles2 && att.ready() && att.added().length) await saveLog({ ...row2, attachments: await syncFiles2(row2.id, att.keep(), att.added()) });
        const next = nextDueText(raw, { km: kmVal != null ? Math.round(kmVal) : null, date });
        toast(next ? "Eingetragen · nächstes Mal ".concat(next) : "Im Serviceheft eingetragen");
      }
    });
  }
  function newServiceSheet(saveService) {
    openSheet({
      title: "Neuer Wartungspunkt",
      body: '\n      <div class="field"><label for="n-name">Name</label><input id="n-name" name="name" placeholder="z. B. Keilriemen prüfen"></div>\n      <div class="two"><div class="field"><label for="n-ikm">Alle … km</label><input id="n-ikm" name="intervalKm" inputmode="numeric" placeholder="leer = ohne"></div>\n      <div class="field"><label for="n-imo">Alle … Monate</label><input id="n-imo" name="intervalMonths" inputmode="numeric" placeholder="leer = ohne"></div></div>',
      async onSubmit(form) {
        const el = form.elements;
        const name = el.name.value.trim();
        if (!name) return "Bitte einen Namen eintragen.";
        const ikm = el.intervalKm.value.trim() ? parseNumber(el.intervalKm.value, "km") : null;
        const imo = el.intervalMonths.value.trim() ? parseNumber(el.intervalMonths.value, "km") : null;
        if (!ikm && !imo) return "Bitte mindestens ein Intervall eintragen: Kilometer oder Monate.";
        await saveService({ key: "custom-" + Date.now().toString(36), name, intervalKm: ikm ? Math.round(ikm) : null, intervalMonths: imo ? Math.round(imo) : null, hint: "", lastKm: null, lastDate: null });
        toast("Wartungspunkt angelegt");
      }
    });
  }
  function logSheet(entry, { km, saveLog, removeLog, services: services2, prefill, filesForLog: filesForLog2, syncFiles: syncFiles2 }) {
    var _a;
    const edit = !!entry;
    const e = entry || { date: todayIso(), km, title: "", category: "Reparatur", cost: "", note: "", ...prefill || {} };
    const linked = edit ? entryServiceKeys(e).map((k) => services2.find((s) => s.key === k)).filter(Boolean) : [];
    let readParts = () => [];
    let att = null;
    openSheet({
      title: edit ? "Eintrag bearbeiten" : "Neuer Eintrag",
      body: '\n      <div class="field"><label for="l-title">Was wurde gemacht?</label><input id="l-title" name="title" value="'.concat(esc(e.title), '" placeholder="z. B. Wasserpumpe getauscht"></div>\n      <div class="field"><label for="l-cat">Art</label><select id="l-cat" name="category">').concat(CATEGORIES.map((c) => "<option ".concat(c === e.category ? "selected" : "", ">").concat(c, "</option>")).join(""), '</select></div>\n      <div class="two"><div class="field"><label for="l-date">Datum</label><input id="l-date" name="date" type="date" value="').concat(esc(e.date), '"></div>\n      <div class="field"><label for="l-km">Kilometerstand</label><input id="l-km" name="km" inputmode="numeric" value="').concat((_a = e.km) != null ? _a : "", '"></div></div>\n      ').concat(partsEditor(e.parts || []), "\n      ").concat(attachEditor(), '\n      <div class="field"><label for="l-cost">Kosten in €</label><input id="l-cost" name="cost" inputmode="decimal" value="').concat(e.cost ? String(e.cost).replace(".", ",") : "", '" placeholder="leer = Summe der Teile"></div>\n      ').concat(byField(e.by || ""), '\n      <div class="field"><label for="l-note">Notiz</label><input id="l-note" name="note" value="').concat(esc(e.note || ""), '" placeholder="Werkstatt, Auffälligkeiten …"></div>\n      ').concat(linked.length === 1 ? '<p class="hint" style="margin:0">Gehört zum Wartungspunkt „'.concat(esc(linked[0].name), "“.").concat(nextDueText(linked[0], e) ? " Nächstes Mal fällig ".concat(esc(nextDueText(linked[0], e)), ".") : "", "</p>") : linked.length ? '<div class="hint"><p style="margin:0 0 4px">Gehört zu '.concat(linked.length, ' Wartungspunkten. Nächstes Mal fällig:</p><ul class="g-list">').concat(linked.map((s) => "<li>".concat(esc(s.name)).concat(nextDueText(s, e) ? ": " + esc(nextDueText(s, e)) : "", "</li>")).join(""), "</ul></div>") : "", "\n      ").concat(edit ? '<button type="button" class="danger-link" id="l-del">Eintrag löschen</button>' : ""),
      onReady(form) {
        readParts = wireParts(form);
        att = wireAttachments(form, edit ? entry.id : null, filesForLog2);
        const del = form.querySelector("#l-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await removeLog(entry.id);
            closeSheet();
            toast("Eintrag gelöscht");
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen";
        };
      },
      async onSubmit(form, { confirmed }) {
        var _a2;
        const el = form.elements;
        const title = el.title.value.trim();
        if (!title) return "Bitte kurz beschreiben, was gemacht wurde.";
        if (!el.date.value) return "Bitte ein Datum eintragen.";
        const kmVal = el.km.value.trim() ? parseNumber(el.km.value, "km") : null;
        if (kmVal != null && !(kmVal >= 0)) return "Der Kilometerstand ist keine gültige Zahl.";
        const chk = checkEntryKm(el.km.value, { current: km, date: el.date.value, today: todayIso(), edit });
        if (chk.error) return chk.error;
        if (chk.warnings && !confirmed) return { warnings: chk.warnings };
        const parts = readParts();
        const cost2 = el.cost.value.trim() ? parseNumber(el.cost.value) : partsTotal(parts);
        if (!(cost2 >= 0)) return "Die Kosten sind keine gültige Zahl.";
        const row2 = await saveLog({ ...entry || {}, title, category: el.category.value, date: el.date.value, km: kmVal != null ? Math.round(kmVal) : null, cost: cost2, note: el.note.value.trim(), parts, by: ((_a2 = form.querySelector("input[name=by]:checked")) == null ? void 0 : _a2.value) || (entry == null ? void 0 : entry.by) || null });
        if (att && syncFiles2 && att.ready() && (att.added().length || edit)) await saveLog({ ...row2, attachments: await syncFiles2(row2.id, att.keep(), att.added()) });
        toast(edit ? "Eintrag geändert" : "Eintrag gespeichert");
      }
    });
  }

  // ../../t3-hub/js/views/guides.js
  var current = GUIDES;
  var family = null;
  var engineCode = "";
  var fuelSel = null;
  var fuelFor = void 0;
  var store2 = {
    get(id) {
      try {
        return JSON.parse(localStorage.getItem("t3hub-guide-" + id)) || [];
      } catch {
        return [];
      }
    },
    set(id, v) {
      try {
        localStorage.setItem("t3hub-guide-" + id, JSON.stringify(v));
      } catch {
      }
    }
  };
  var WR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z"/></svg>';
  var wrenches = (l) => '<span class="wr" title="Schwierigkeit '.concat(l, ' von 3">').concat(WR.repeat(l), "</span>");
  function valueState(g) {
    if (g.verified) return "";
    if (g.own) {
      const v2 = g.values || [];
      if (!v2.length) return "";
      return v2.every((x) => x.check) ? ' · <span class="ok-text">Werte geprüft</span>' : ' · <span class="faint">Werte teils ungeprüft</span>';
    }
    const v = g.values || [];
    if (v.some((x) => x.missing)) return ' · <span class="faint">Werte teils offen</span>';
    if (v.length && v.every((x) => x.check)) return ' · <span class="ok-text">Werte geprüft</span>';
    if (v.length && v.every((x) => x.check || x.src) && v.filter((x) => x.check).length * 2 >= v.length) return ' · <span class="ok-text">Werte größtenteils geprüft</span>';
    if (v.length && v.every((x) => x.check || x.src)) return ' · <span class="faint">Werte laut T3-Pedia</span>';
    return ' · <span class="faint">Werte ungeprüft</span>';
  }
  function row(g) {
    const p = progress(g, store2.get(g.id));
    const other = !fitsEngine(g, family);
    return '<button type="button" class="row row-btn" data-open-guide="'.concat(esc(g.id), '"').concat(matchesFuel(g, fuelSel) ? "" : " hidden", '>\n    <div class="t">').concat(esc(g.title), '<span class="tag">').concat(esc(g.group), "</span>").concat(g.own ? '<span class="tag own">'.concat(g.basedOn ? "Eigene Fassung" : "Eigene", "</span>") : "").concat(other ? '<span class="tag">anderer Motor</span>' : "", '</div>\n    <div class="s">').concat(levelText(g.level), " · ca. ").concat(g.minutes, " Min. · ").concat(plural(g.steps.length, "Schritt", "Schritte")).concat(p.done && !p.complete ? ' · <b class="amber">begonnen ('.concat(p.done, "/").concat(p.total, ")</b>") : "").concat(valueState(g), '</div>\n    <div class="r" aria-hidden="true">').concat(wrenches(g.level), "</div></button>");
  }
  var countText = (shown, total) => shown === total ? plural(total, "Anleitung", "Anleitungen") : "".concat(shown, " von ").concat(plural(total, "Anleitung", "Anleitungen"));
  function guidesView(list2 = GUIDES, fam = null, code = "") {
    family = fam;
    engineCode = code || "";
    if (fuelFor !== fam) {
      fuelSel = fuelOfFamily(fam);
      fuelFor = fam;
    }
    list2 = sortForEngine(list2, fam);
    current = list2;
    const groups = usedGroups(list2, GUIDE_GROUPS);
    return '<section class="sec">\n    <div class="sec-head"><span class="label" id="guide-count">'.concat(countText(list2.filter((x) => matchesFuel(x, fuelSel)).length, list2.length), '</span><button type="button" class="add" data-action="add-guide">+ Eigene Anleitung</button></div>\n    <div class="field"><label for="guide-q">Anleitung suchen</label><input id="guide-q" type="search" placeholder="z. B. Ölfilter, Zündkerze" autocomplete="off"></div>\n    <div class="seg guide-fuel" role="group" aria-label="Motor">').concat([["", "Alle Motoren"], ["Benzin", "Benziner"], ["Diesel", "Diesel"]].map(([v, l]) => '<button type="button" data-guide-fuel="'.concat(v, '" aria-pressed="').concat(fuelSel === v, '">').concat(l, "</button>")).join(""), '</div>\n    <div class="chips" role="group" aria-label="Baugruppe">\n      <button type="button" data-guide-group="" aria-pressed="true">Alle</button>\n      ').concat(groups.map((g) => '<button type="button" data-guide-group="'.concat(esc(g), '" aria-pressed="false">').concat(esc(g), "</button>")).join(""), '\n    </div>\n    <div class="card list" id="guide-list">').concat(list2.map(row).join(""), '</div>\n    <p class="hint" id="guide-empty" hidden>Keine Anleitung gefunden. Weitere Anleitungen kommen nach und nach dazu.</p>\n    <p class="hint">Die Anleitungen sind eigene Texte von T3 Hub. Drehmomente und Füllmengen immer mit deinem Reparaturhandbuch abgleichen, solange „Werte ungeprüft“ dabeisteht. Jede Anleitung kannst du als eigene Fassung anpassen.</p>\n  </section>');
  }
  function filterGuides() {
    var _a, _b;
    const q = ((_a = document.getElementById("guide-q")) == null ? void 0 : _a.value) || "";
    const g = ((_b = document.querySelector('[data-guide-group][aria-pressed="true"]')) == null ? void 0 : _b.dataset.guideGroup) || "";
    const ids = new Set(searchGuides(current, q, g).filter((x) => matchesFuel(x, fuelSel)).map((x) => x.id));
    document.querySelectorAll("#guide-list [data-open-guide]").forEach((b) => b.hidden = !ids.has(b.dataset.openGuide));
    const count = document.getElementById("guide-count");
    if (count) count.textContent = countText(ids.size, current.length);
    const empty = document.getElementById("guide-empty");
    if (empty) empty.hidden = ids.size > 0;
  }
  function setGuideFuel(btn) {
    fuelSel = btn.dataset.guideFuel;
    btn.parentElement.querySelectorAll("[data-guide-fuel]").forEach((b) => b.setAttribute("aria-pressed", b === btn));
    filterGuides();
  }
  function setGuideGroup(btn) {
    btn.parentElement.querySelectorAll("[data-guide-group]").forEach((b) => b.setAttribute("aria-pressed", b === btn));
    filterGuides();
  }
  var wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && "wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
      else if (!on && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch {
      wakeLock = null;
    }
  }
  var forgetProgress = (id) => {
    try {
      localStorage.removeItem("t3hub-guide-" + id);
    } catch {
    }
  };
  function closeGuide() {
    var _a;
    keepAwake(false);
    (_a = document.getElementById("guide-root")) == null ? void 0 : _a.remove();
    document.body.style.overflow = "";
  }
  function openGuide(id, { onDone, onClose, onEdit, guides = current, engineFamily, code } = {}) {
    var _a, _b, _c, _d, _e;
    if (engineFamily !== void 0) family = engineFamily;
    if (code !== void 0) engineCode = code || "";
    const g = guides.find((x) => x.id === id);
    if (!g) return;
    const vals = valuesFor(g, { code: engineCode, familyCodes: (_a = familyById(family)) == null ? void 0 : _a.codes });
    closeGuide();
    let done3 = store2.get(g.id);
    const root2 = document.createElement("div");
    root2.id = "guide-root";
    root2.className = "guide-full";
    const list2 = (items) => '<ul class="g-list">'.concat(items.map((x) => "<li>".concat(esc(x), "</li>")).join(""), "</ul>");
    root2.innerHTML = '\n    <div class="map-bar guide-bar"><button type="button" class="btn ghost" id="g-close">Schließen</button>\n      <button type="button" class="btn ghost" id="g-shop" aria-pressed="false">Werkstatt-Modus</button></div>\n    <div class="guide-body">\n      <div class="eyebrow">'.concat(esc(g.group), " · ").concat(esc(g.engine || "T3"), '</div>\n      <h2 class="g-title">').concat(esc(g.title), '</h2>\n      <p class="g-meta">').concat(levelText(g.level), " ").concat(wrenches(g.level), " · ca. ").concat(g.minutes, " Min. · ").concat(plural(g.steps.length, "Schritt", "Schritte"), "</p>\n      ").concat(!fitsEngine(g, family) ? '<div class="g-box g-other"><h3>Anderer Motor</h3><p>Diese Anleitung ist für '.concat(g.families.map((f) => {
      var _a2;
      return esc(((_a2 = familyById(f)) == null ? void 0 : _a2.label) || f);
    }).join(" und "), " geschrieben. Bei deinem Motor (").concat(esc(((_b = familyById(family)) == null ? void 0 : _b.label) || "unbekannt"), ") können Werte und Schritte abweichen – bitte mit deinem Handbuch vergleichen.</p></div>") : "", "\n      ").concat(onEdit ? '<button type="button" class="add g-edit" id="g-edit">'.concat(g.own ? "✎ Anleitung ändern" : "✎ Eigene Fassung erstellen", "</button>") : "", "\n      ").concat(vals.list.length || vals.missing ? '<div class="g-box"><h3>Wichtige Werte'.concat(engineCode ? ' <span class="g-src">für '.concat(esc(engineCode), "</span>") : "", "</h3>").concat(vals.missing ? '<p class="g-note">Für deinen Motor ('.concat(esc(engineCode), ") haben wir hier noch keine eigenen Werte – bitte im Handbuch nachsehen.</p>") : "", '<dl class="g-values">').concat(vals.list.map((v) => "<dt>".concat(esc(v.k), "</dt><dd>").concat(esc(v.v)).concat(v.check ? ' <span class="g-ok">geprüft</span>' : v.src ? ' <span class="g-src">laut '.concat(esc(v.src), "</span>") : ' <span class="g-warn">'.concat(v.missing ? "fehlt" : "ungeprüft", "</span>"), "</dd>")).join(""), "</dl></div>") : "", "\n      ").concat(((_c = g.warnings) == null ? void 0 : _c.length) ? '<div class="g-box g-danger"><h3>Achtung</h3>'.concat(list2(g.warnings), "</div>") : "", "\n      ").concat(((_d = g.tools) == null ? void 0 : _d.length) ? '<details class="g-box" open><summary><h3>Werkzeug</h3></summary>'.concat(list2(g.tools), "</details>") : "", "\n      ").concat(((_e = g.material) == null ? void 0 : _e.length) ? '<details class="g-box" open><summary><h3>Material</h3></summary>'.concat(list2(g.material), "</details>") : "", '\n      <div class="g-steps-head"><h3>Schritte</h3><span id="g-prog" class="label"></span></div>\n      <ol class="g-steps">').concat(g.steps.map((s, i) => '<li><label><input type="checkbox" data-step="'.concat(i, '" ').concat(done3.includes(i) ? "checked" : "", "><span><b>").concat(esc(s.t), "</b>").concat(s.d ? "<br>".concat(esc(s.d)) : "", "</span></label></li>")).join(""), "</ol>\n      ").concat(g.hint ? '<p class="hint g-hint">Tipp: '.concat(esc(g.hint), "</p>") : "", '\n      <div class="g-end">\n        <button type="button" class="btn" id="g-done">').concat(g.serviceKey ? "Fertig – ins Serviceheft eintragen" : "Fertig – im Serviceheft notieren", '</button>\n        <button type="button" class="add" id="g-reset">Häkchen zurücksetzen</button>\n      </div>\n      ').concat(g.source ? '<p class="hint">'.concat(esc(g.source), "</p>") : "", '\n      <p class="hint">Arbeiten auf eigene Verantwortung. Bei Bremsen, Lenkung und Fahrwerk im Zweifel in die Fachwerkstatt.</p>\n    </div>\n    <div class="g-focus" id="g-focus" hidden></div>');
    document.body.appendChild(root2);
    document.body.style.overflow = "hidden";
    const prog = root2.querySelector("#g-prog");
    const focus = root2.querySelector("#g-focus");
    let cur = 0;
    const update = () => {
      const p = progress(g, done3);
      prog.textContent = "".concat(p.done, " von ").concat(p.total, " erledigt");
      root2.querySelectorAll("[data-step]").forEach((c) => {
        c.checked = done3.includes(+c.dataset.step);
        c.closest("li").classList.toggle("done", c.checked);
      });
    };
    const valuesBox = vals.list.length ? '<details class="g-box f-values"><summary><h3>Wichtige Werte</h3></summary><dl class="g-values">'.concat(vals.list.map((v) => "<dt>".concat(esc(v.k), "</dt><dd>").concat(esc(v.v), "</dd>")).join(""), "</dl></details>") : "";
    const renderFocus = () => {
      var _a2;
      const total = g.steps.length;
      const pct = Math.round(progress(g, done3).done / total * 100);
      const bar = '<div class="f-bar" role="progressbar" aria-valuenow="'.concat(pct, '" aria-valuemin="0" aria-valuemax="100"><i style="width:').concat(pct, '%"></i></div>');
      if (cur < 0) {
        focus.innerHTML = "".concat(bar, '<div class="f-card f-done"><div class="f-count">Alle ').concat(total, ' Schritte erledigt</div><h2 class="f-title">Geschafft!</h2>\n        <p class="f-text">').concat(g.serviceKey ? "Trag die Arbeit jetzt ins Serviceheft ein – mit Kilometerstand und Teilen." : "Notier die Arbeit im Serviceheft, dann weißt du später, wann es war.", '</p></div>\n        <div class="f-actions"><button type="button" class="btn f-next" id="f-finish">').concat(g.serviceKey ? "Ins Serviceheft eintragen" : "Im Serviceheft notieren", '</button>\n        <button type="button" class="btn ghost" id="f-back">Letzten Schritt ansehen</button></div>');
        return;
      }
      const s = g.steps[cur];
      focus.innerHTML = "".concat(bar, "\n      ").concat(cur === 0 && ((_a2 = g.warnings) == null ? void 0 : _a2.length) ? '<div class="g-box g-danger f-warn"><h3>Vorher beachten</h3><ul class="g-list">'.concat(g.warnings.map((w) => "<li>".concat(esc(w), "</li>")).join(""), "</ul></div>") : "", '\n      <div class="f-card"><div class="f-count">Schritt ').concat(cur + 1, " von ").concat(total).concat(done3.includes(cur) ? " · erledigt" : "", '</div>\n        <h2 class="f-title">').concat(esc(s.t), "</h2>").concat(s.d ? '<p class="f-text">'.concat(esc(s.d), "</p>") : "", '</div>\n      <div class="f-actions"><button type="button" class="btn f-next" id="f-next">').concat(cur === total - 1 ? "Erledigt – fertig" : "Erledigt – weiter", "</button>\n        ").concat(cur > 0 ? '<button type="button" class="btn ghost" id="f-back">← Vorheriger Schritt</button>' : "", "</div>\n      ").concat(valuesBox);
    };
    focus.addEventListener("click", (e) => {
      if (e.target.closest("#f-next")) {
        done3 = [.../* @__PURE__ */ new Set([...done3, cur])];
        store2.set(g.id, done3);
        const n = nextStep(g, done3);
        cur = n === -1 ? -1 : cur + 1 < g.steps.length && !done3.includes(cur + 1) ? cur + 1 : n;
        update();
        renderFocus();
        focus.scrollTop = 0;
      } else if (e.target.closest("#f-back")) {
        cur = cur < 0 ? g.steps.length - 1 : Math.max(0, cur - 1);
        renderFocus();
        focus.scrollTop = 0;
      } else if (e.target.closest("#f-finish")) {
        store2.set(g.id, []);
        closeGuide();
        onDone == null ? void 0 : onDone(g);
      }
    });
    update();
    root2.addEventListener("change", (e) => {
      const c = e.target.closest("[data-step]");
      if (!c) return;
      const i = +c.dataset.step;
      done3 = c.checked ? [.../* @__PURE__ */ new Set([...done3, i])] : done3.filter((x) => x !== i);
      store2.set(g.id, done3);
      update();
    });
    root2.querySelector("#g-close").onclick = () => {
      closeGuide();
      onClose == null ? void 0 : onClose();
    };
    const edit = root2.querySelector("#g-edit");
    if (edit) edit.onclick = () => {
      closeGuide();
      onEdit(g);
    };
    const shop = root2.querySelector("#g-shop");
    shop.onclick = () => {
      const on = shop.getAttribute("aria-pressed") !== "true";
      shop.setAttribute("aria-pressed", on);
      root2.classList.toggle("workshop", on);
      shop.textContent = on ? "Alle Schritte zeigen" : "Werkstatt-Modus";
      root2.querySelector(".guide-body").hidden = on;
      focus.hidden = !on;
      if (on) {
        cur = nextStep(g, done3);
        renderFocus();
      }
      keepAwake(on);
    };
    root2.querySelector("#g-reset").onclick = () => {
      done3 = [];
      store2.set(g.id, done3);
      root2.querySelectorAll("[data-step]").forEach((c) => c.checked = false);
      update();
    };
    const fin = root2.querySelector("#g-done");
    if (fin) fin.onclick = () => {
      store2.set(g.id, []);
      closeGuide();
      onDone == null ? void 0 : onDone(g);
    };
  }

  // ../../t3-hub/js/views/guideEditor.js
  function valueRow(v = {}) {
    return '<div class="part-edit ge-val" data-val data-src="'.concat(esc(v.src || ""), '" data-orig="').concat(esc(v.v || ""), '" data-codes="').concat(esc((v.codes || []).join(",")), '">\n    <div class="part-grid">\n      <label class="pf"><span>Bezeichnung</span><input name="v-k" value="').concat(esc(v.k || ""), '" placeholder="z. B. Ölablassschraube" autocomplete="off"></label>\n      <label class="pf"><span>Wert</span><input name="v-v" value="').concat(esc(v.v || ""), '" placeholder="z. B. 25 Nm" autocomplete="off"></label>\n    </div>\n    <div class="ge-row"><label class="ge-check"><input type="checkbox" name="v-check" ').concat(v.check ? "checked" : "", '> Mit Handbuch geprüft</label>\n      <button type="button" class="danger-link" data-remove>Entfernen</button></div>\n  </div>');
  }
  function stepRow(s = {}) {
    return '<li class="part-edit ge-step" data-step-row>\n    <label class="pf full"><span class="ge-num">Schritt</span><input name="s-t" value="'.concat(esc(s.t || ""), '" placeholder="Kurz: was ist zu tun?" autocomplete="off"></label>\n    <label class="pf full"><span>Beschreibung</span><textarea name="s-d" rows="3" placeholder="Wie genau? Worauf achten?">').concat(esc(s.d || ""), '</textarea></label>\n    <div class="ge-row"><span class="ge-move">\n      <button type="button" class="add" data-up aria-label="Schritt nach oben">↑</button>\n      <button type="button" class="add" data-down aria-label="Schritt nach unten">↓</button></span>\n      <button type="button" class="danger-link" data-remove>Entfernen</button></div>\n  </li>');
  }
  var area = (id, label, items, ph) => '<div class="field"><label for="'.concat(id, '">').concat(label, '</label>\n  <textarea id="').concat(id, '" name="').concat(id, '" rows="').concat(Math.max(2, Math.min(6, (items || []).length + 1)), '" placeholder="').concat(ph, '">').concat(esc((items || []).join("\n")), "</textarea></div>");
  function guideSheet(guide, { services: services2 = [], save, remove: remove2, onSaved, onRemoved }) {
    var _a;
    const isOwn = !!(guide == null ? void 0 : guide.own);
    const fromBuiltIn = guide && !isOwn;
    const g = fromBuiltIn ? copyGuide(guide) : guide ? structuredClone(guide) : { group: "Motor", level: 1, minutes: 30, steps: [{}, {}, {}] };
    const choices = services2.filter((s) => s.key);
    openSheet({
      title: isOwn ? "Anleitung ändern" : fromBuiltIn ? "Eigene Fassung" : "Eigene Anleitung",
      sticky: true,
      body: "\n      ".concat(fromBuiltIn ? '<p class="hint" style="margin:0">Du bearbeitest eine Kopie, die nur dir gehört. Die mitgelieferte Anleitung bleibt im Hintergrund erhalten und ist wieder da, wenn du deine Fassung löschst.</p>' : "", "\n      ").concat(!guide ? '<p class="hint" style="margin:0">Schreib die Anleitung so, wie du sie in der Werkstatt lesen willst: kurze Schritte, je eine Sache. Bleibt nur auf diesem Gerät und ist im Backup enthalten.</p>' : "", '\n      <div class="field"><label for="ge-title">Titel</label><input id="ge-title" name="title" value="').concat(esc(g.title || ""), '" placeholder="z. B. Keilriemen spannen"></div>\n      <div class="two">\n        <div class="field"><label for="ge-group">Baugruppe</label><select id="ge-group" name="group">').concat(GUIDE_GROUPS.map((x) => "<option ".concat(x === g.group ? "selected" : "", ">").concat(x, "</option>")).join(""), '</select></div>\n        <div class="field"><label for="ge-level">Schwierigkeit</label><select id="ge-level" name="level">').concat([1, 2, 3].map((l) => '<option value="'.concat(l, '" ').concat(l === g.level ? "selected" : "", ">").concat(levelText(l), "</option>")).join(""), '</select></div>\n      </div>\n      <div class="two">\n        <div class="field"><label for="ge-min">Dauer (Minuten)</label><input id="ge-min" name="minutes" inputmode="numeric" value="').concat((_a = g.minutes) != null ? _a : "", '"></div>\n        <div class="field"><label for="ge-svc">Wartungspunkt</label><select id="ge-svc" name="serviceKey"><option value="">keiner</option>').concat(choices.map((s) => '<option value="'.concat(esc(s.key), '" ').concat(s.key === g.serviceKey ? "selected" : "", ">").concat(esc(s.name), "</option>")).join(""), '</select></div>\n      </div>\n      <div class="field"><label>Wichtige Werte</label>\n        <div id="ge-vals">').concat((g.values || []).map(valueRow).join(""), '</div>\n        <div class="part-actions"><button type="button" class="add" id="ge-add-val">+ Wert</button></div>\n        <p class="hint" style="margin:0">Drehmomente, Füllmengen, Abstände. Häkchen erst setzen, wenn du den Wert im Handbuch nachgeschlagen hast.</p></div>\n      <div class="field"><label>Schritte</label>\n        <ol id="ge-steps" class="ge-steps">').concat((g.steps || []).map(stepRow).join(""), '</ol>\n        <div class="part-actions"><button type="button" class="add" id="ge-add-step">+ Schritt</button></div></div>\n      ').concat(area("ge-warn", "Achtung (eine Zeile pro Punkt)", g.warnings, "z. B. Motor kalt werden lassen"), "\n      ").concat(area("ge-tools", "Werkzeug (eine Zeile pro Teil)", g.tools, "z. B. Nuss 13 mm"), "\n      ").concat(area("ge-mat", "Material (eine Zeile pro Teil)", g.material, "z. B. Keilriemen 9,5 × 875"), '\n      <div class="field"><label for="ge-hint">Tipp (optional)</label><input id="ge-hint" name="hint" value="').concat(esc(g.hint || ""), '"></div>\n      <div class="field"><label for="ge-src">Quelle / Notiz (optional)</label><input id="ge-src" name="source" value="').concat(esc(isOwn || fromBuiltIn ? g.source || "" : ""), '" placeholder="z. B. Jetzt helfe ich mir selbst, S. 112"></div>\n      ').concat(isOwn ? '<button type="button" class="danger-link" id="ge-del">'.concat(g.basedOn ? "Eigene Fassung löschen (Original kommt zurück)" : "Anleitung löschen", "</button>") : ""),
      onReady(form) {
        const vals = form.querySelector("#ge-vals");
        const steps = form.querySelector("#ge-steps");
        const renumber = () => steps.querySelectorAll(".ge-num").forEach((n, i) => n.textContent = "Schritt ".concat(i + 1));
        renumber();
        form.querySelector("#ge-add-val").onclick = () => {
          vals.insertAdjacentHTML("beforeend", valueRow());
          vals.lastElementChild.querySelector("input").focus();
        };
        form.querySelector("#ge-add-step").onclick = () => {
          steps.insertAdjacentHTML("beforeend", stepRow());
          renumber();
          steps.lastElementChild.querySelector("input").focus();
        };
        form.addEventListener("click", (e) => {
          const rm = e.target.closest("[data-remove]");
          if (rm) {
            const row2 = rm.closest("[data-val],[data-step-row]");
            if (row2.matches("[data-step-row]") && steps.children.length === 1) {
              toast("Mindestens ein Schritt bleibt", "info");
              return;
            }
            row2.remove();
            renumber();
            return;
          }
          const up = e.target.closest("[data-up]"), down = e.target.closest("[data-down]");
          if (up || down) {
            const li = (up || down).closest("li");
            if (up && li.previousElementSibling) li.parentNode.insertBefore(li, li.previousElementSibling);
            if (down && li.nextElementSibling) li.parentNode.insertBefore(li.nextElementSibling, li);
            renumber();
            (up || down).focus();
          }
        });
        const del = form.querySelector("#ge-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await remove2(guide.id);
            closeSheet();
            toast("Anleitung gelöscht");
            onRemoved == null ? void 0 : onRemoved();
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen";
        };
      },
      async onSubmit(form) {
        const el = form.elements;
        const values = [...form.querySelectorAll("[data-val]")].map((r) => {
          const k = r.querySelector("[name=v-k]").value.trim(), v = r.querySelector("[name=v-v]").value.trim();
          const out = { k, v, check: r.querySelector("[name=v-check]").checked };
          if (r.dataset.src && v === r.dataset.orig) out.src = r.dataset.src;
          if (r.dataset.codes) out.codes = r.dataset.codes.split(",");
          return out;
        }).filter((x) => x.k || x.v);
        if (values.some((x) => !x.k || !x.v)) return "Bei einem Wert fehlt die Bezeichnung oder die Zahl.";
        const stepList = [...form.querySelectorAll("[data-step-row]")].map((r) => ({ t: r.querySelector("[name=s-t]").value.trim(), d: r.querySelector("[name=s-d]").value.trim() })).filter((s) => s.t || s.d);
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const row2 = {
          ...isOwn ? guide : {},
          own: void 0,
          basedOn: g.basedOn || void 0,
          title: el.title.value.trim(),
          group: el.group.value,
          level: +el.level.value,
          minutes: Math.round(Number(el.minutes.value.replace(",", "."))),
          serviceKey: el.serviceKey.value || null,
          engine: "Eigene Anleitung",
          values,
          steps: stepList,
          warnings: lines(el["ge-warn"].value),
          tools: lines(el["ge-tools"].value),
          material: lines(el["ge-mat"].value),
          hint: el.hint.value.trim(),
          source: el.source.value.trim(),
          createdAt: isOwn && guide.createdAt || now,
          updatedAt: now
        };
        delete row2.own;
        if (!row2.basedOn) delete row2.basedOn;
        const err = checkGuide(row2);
        if (err) return err;
        const saved = await save(row2);
        toast(isOwn ? "Anleitung geändert" : "Anleitung gespeichert");
        setTimeout(() => onSaved == null ? void 0 : onSaved(saved), 0);
      }
    });
  }

  // ../../t3-hub/js/logic/geo.js
  var TILE = 256;
  var MAX_ZOOM = 15;
  var SINGLE_ZOOM = 12;
  function project(lat, lon, z) {
    const n = TILE * 2 ** z;
    const s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
    return { x: (lon + 180) / 360 * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
  }
  function fitView(points2, w, h, pad = 28) {
    if (!points2.length) return null;
    let zoom = SINGLE_ZOOM;
    if (points2.length > 1) {
      zoom = MAX_ZOOM;
      for (; zoom > 1; zoom--) {
        const ps2 = points2.map((p) => project(p.lat, p.lon, zoom));
        const xs2 = ps2.map((p) => p.x), ys2 = ps2.map((p) => p.y);
        if (Math.max(...xs2) - Math.min(...xs2) <= w - 2 * pad && Math.max(...ys2) - Math.min(...ys2) <= h - 2 * pad) break;
      }
    }
    const ps = points2.map((p) => project(p.lat, p.lon, zoom));
    const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
    return { zoom, cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 };
  }
  function tilesFor(view, w, h) {
    const left = view.cx - w / 2, top = view.cy - h / 2;
    const max = 2 ** view.zoom;
    const out = [];
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h) / TILE); ty++) {
      if (ty < 0 || ty >= max) continue;
      for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w) / TILE); tx++) {
        const wx = (tx % max + max) % max;
        out.push({ z: view.zoom, x: wx, y: ty, left: tx * TILE - left, top: ty * TILE - top });
      }
    }
    return out;
  }
  function toScreen(p, view, w, h) {
    const q = project(p.lat, p.lon, view.zoom);
    return { x: q.x - view.cx + w / 2, y: q.y - view.cy + h / 2 };
  }
  var sortStops = (stops = []) => [...stops].sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || "").localeCompare(b.createdAt || ""));

  // ../../t3-hub/js/views/stops.js
  var W = 360;
  var H = 240;
  var newId2 = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  var appleMaps = (s) => "https://maps.apple.com/?ll=".concat(s.lat, ",").concat(s.lon, "&q=").concat(encodeURIComponent(s.name || "Stellplatz"));
  function stopsMap(stops) {
    const list2 = sortStops(stops);
    if (!list2.length) return "";
    const view = fitView(list2, W, H);
    const pct = (v, total) => (v / total * 100).toFixed(3) + "%";
    const tiles = tilesFor(view, W, H).map((t) => '<img class="tile" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'" referrerpolicy="strict-origin-when-cross-origin" src="https://tile.openstreetmap.org/'.concat(t.z, "/").concat(t.x, "/").concat(t.y, '.png" style="left:').concat(pct(t.left, W), ";top:").concat(pct(t.top, H), ";width:").concat(pct(256, W), ";height:").concat(pct(256, H), '">')).join("");
    const pts = list2.map((s) => ({ s, ...toScreen(s, view, W, H) }));
    const line = pts.length > 1 ? '<polyline points="'.concat(pts.map((p) => "".concat(p.x.toFixed(1), ",").concat(p.y.toFixed(1))).join(" "), '" fill="none" stroke="#1c1d1b" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" opacity=".55"/><polyline points="').concat(pts.map((p) => "".concat(p.x.toFixed(1), ",").concat(p.y.toFixed(1))).join(" "), '" fill="none" stroke="#f0a43a" stroke-width="2.5" stroke-dasharray="6 5" stroke-linejoin="round" stroke-linecap="round"/>') : "";
    const pins = pts.map((p, i) => '<g class="pin"><circle cx="'.concat(p.x.toFixed(1), '" cy="').concat(p.y.toFixed(1), '" r="11" fill="#f0a43a" stroke="#1c1d1b" stroke-width="2.5"/><text x="').concat(p.x.toFixed(1), '" y="').concat((p.y + 4).toFixed(1), '" text-anchor="middle" font-size="11" font-weight="700" fill="#1c1d1b" font-family="Barlow,system-ui,sans-serif">').concat(i + 1, "</text></g>")).join("");
    return '<div class="map" role="button" tabindex="0" data-action="open-map" aria-label="Karte mit '.concat(list2.length, ' Stellplätzen vergrößern">\n    <span class="map-zoom-hint">Vergrößern</span>\n    <div class="tiles">').concat(tiles, '</div>\n    <svg viewBox="0 0 ').concat(W, " ").concat(H, '" preserveAspectRatio="none">').concat(line).concat(pins, '</svg>\n    <div class="map-attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende</div>\n  </div>');
  }
  function stopsSection(tour) {
    const list2 = sortStops(tour.stops);
    const running = !tour.endKm;
    return '<section class="sec"><div class="sec-head"><h2>Stellplätze</h2><button type="button" class="add" data-action="add-stop">'.concat(running ? "Hier stehen wir" : "+ Stellplatz", "</button></div>\n    ").concat(list2.length ? '<div class="card map-card">'.concat(stopsMap(list2), '</div>\n      <div class="card list">').concat(list2.map((s, i) => '<div class="row stop-row"><button type="button" class="stop-main" data-edit-stop="'.concat(s.id, '"><span class="stop-no">').concat(i + 1, '</span><span><span class="t">').concat(esc(s.name || "Stellplatz"), '</span><br><span class="s">').concat(fmtDate(s.date)).concat(s.note ? " · " + esc(s.note) : "", '</span></span></button><a class="add" href="').concat(appleMaps(s), '" target="_blank" rel="noopener">Karte</a></div>')).join(""), "</div>") : '<div class="card soon-card"><p>'.concat(running ? "Tipp abends auf „Hier stehen wir“. Die App merkt sich den Platz, und am Ende siehst du alle Übernachtungen auf einer Karte." : "Noch keine Stellplätze. Über „+ Stellplatz“ kannst du sie auch nachträglich per Ortssuche eintragen.", "</p></div>"), "\n  </section>");
  }
  function placeName(r) {
    const a = r.address || {};
    const town = a.village || a.town || a.city || a.municipality || a.hamlet || a.county || "";
    const spot = r.name && r.name !== town ? r.name : a.tourism || a.leisure || "";
    return [spot, town].filter(Boolean).join(", ") || (r.display_name || "").split(",").slice(0, 2).join(",");
  }
  async function reverseName(lat, lon) {
    try {
      const res = await fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=".concat(lat, "&lon=").concat(lon, "&zoom=14&accept-language=de"));
      if (!res.ok) return "";
      return placeName(await res.json());
    } catch {
      return "";
    }
  }
  async function searchPlaces(q) {
    const res = await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&accept-language=de&q=".concat(encodeURIComponent(q)));
    if (!res.ok) throw new Error("Suche fehlgeschlagen");
    return (await res.json()).map((r) => ({ lat: +r.lat, lon: +r.lon, name: placeName(r), full: r.display_name }));
  }
  function stopSheet(tour, stop, saveTour) {
    const edit = !!stop;
    const s = stop || { date: todayIso() > (tour.to || "9") ? tour.to || tour.from : todayIso(), name: "", note: "", lat: null, lon: null };
    let pos = s.lat != null ? { lat: s.lat, lon: s.lon, accuracy: s.accuracy } : null;
    const useGps = !edit && !tour.endKm;
    openSheet({
      title: edit ? "Stellplatz bearbeiten" : useGps ? "Hier stehen wir heute" : "Stellplatz eintragen",
      body: '\n      <div class="pos-box" id="st-pos">'.concat(pos ? "Standort gespeichert (".concat(pos.lat.toFixed(5), ", ").concat(pos.lon.toFixed(5), ")") : "Noch kein Standort", '</div>\n      <div class="two"><button type="button" class="btn ghost" id="st-gps">Aktuellen Standort</button><button type="button" class="btn ghost" id="st-find">Ort suchen</button></div>\n      <div class="field" id="st-search" hidden><label for="st-q">Ort, Campingplatz oder Adresse</label>\n        <div class="search-row"><input id="st-q" placeholder="z. B. Camping Skagen" enterkeyhint="search"><button type="button" class="add" id="st-go">Suchen</button></div>\n        <div id="st-results" class="results"></div></div>\n      <div class="two"><div class="field"><label for="st-name">Name</label><input id="st-name" name="name" value="').concat(esc(s.name || ""), '" placeholder="z. B. Stellplatz am Hafen"></div>\n      <div class="field"><label for="st-date">Datum</label><input id="st-date" name="date" type="date" value="').concat(esc(s.date), '"></div></div>\n      <div class="field"><label for="st-note">Notiz</label><input id="st-note" name="note" value="').concat(esc(s.note || ""), '" placeholder="Preis, Strom, Duschen, ruhig …"></div>\n      ').concat(edit ? "" : '<label class="check"><input type="checkbox" name="journal"><span>Auch als Eintrag ins Reisetagebuch</span></label>', "\n      ").concat(edit ? '<a class="add" style="justify-self:start" href="'.concat(appleMaps(s), '" target="_blank" rel="noopener">In Apple Karten öffnen</a><button type="button" class="danger-link" id="st-del">Stellplatz löschen</button>') : ""),
      onReady(form) {
        const box = form.querySelector("#st-pos");
        const setPos = (p, label) => {
          pos = p;
          box.textContent = label;
          box.classList.add("ok-box");
        };
        const nameEl = form.elements.name;
        const gps = async () => {
          if (!navigator.geolocation) {
            box.textContent = "Dieses Gerät kann den Standort nicht ermitteln. Nutze „Ort suchen“.";
            return;
          }
          box.textContent = "Standort wird ermittelt …";
          navigator.geolocation.getCurrentPosition(async (r) => {
            const p = { lat: r.coords.latitude, lon: r.coords.longitude, accuracy: Math.round(r.coords.accuracy) };
            setPos(p, "Standort gefunden (auf ca. ".concat(p.accuracy, " m genau)"));
            if (!nameEl.value.trim()) {
              const n = await reverseName(p.lat, p.lon);
              if (n && !nameEl.value.trim()) nameEl.value = n;
            }
          }, (err) => {
            box.textContent = err.code === 1 ? "Kein Zugriff auf den Standort. Erlaube ihn in den iPhone-Einstellungen unter Datenschutz → Ortungsdienste, oder nutze „Ort suchen“." : "Standort konnte nicht ermittelt werden. Versuch es draußen nochmal oder nutze „Ort suchen“.";
          }, { enableHighAccuracy: true, timeout: 2e4, maximumAge: 0 });
        };
        form.querySelector("#st-gps").onclick = gps;
        const searchBox = form.querySelector("#st-search");
        form.querySelector("#st-find").onclick = () => {
          searchBox.hidden = false;
          form.querySelector("#st-q").focus();
        };
        const results2 = form.querySelector("#st-results");
        const run = async () => {
          const q = form.querySelector("#st-q").value.trim();
          if (!q) return;
          results2.innerHTML = '<p class="hint">Suche läuft …</p>';
          try {
            const found = await searchPlaces(q);
            results2.innerHTML = found.length ? found.map((r, i) => '<button type="button" class="result" data-i="'.concat(i, '"><b>').concat(esc(r.name), '</b><br><span class="faint">').concat(esc(r.full), "</span></button>")).join("") : '<p class="hint">Nichts gefunden. Versuch es mit Ort und Land, z. B. „Skagen Dänemark“.</p>';
            results2.onclick = (e) => {
              const b = e.target.closest(".result");
              if (!b) return;
              const r = found[+b.dataset.i];
              setPos({ lat: r.lat, lon: r.lon }, "Ort gewählt: ".concat(r.name));
              if (!nameEl.value.trim()) nameEl.value = r.name;
              results2.innerHTML = "";
              searchBox.hidden = true;
            };
          } catch {
            results2.innerHTML = '<p class="hint">Die Suche braucht eine Internetverbindung.</p>';
          }
        };
        form.querySelector("#st-go").onclick = run;
        form.querySelector("#st-q").addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            run();
          }
        });
        const del = form.querySelector("#st-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await saveTour({ ...tour, stops: (tour.stops || []).filter((x) => x.id !== stop.id) });
            closeSheet();
            toast("Stellplatz gelöscht");
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen";
        };
        if (useGps) gps();
      },
      async onSubmit(form) {
        var _a;
        if (!pos) return "Bitte zuerst den Standort ermitteln oder einen Ort suchen.";
        const el = form.elements;
        const row2 = { id: edit ? stop.id : newId2(), createdAt: edit ? stop.createdAt : (/* @__PURE__ */ new Date()).toISOString(), date: el.date.value || todayIso(), name: el.name.value.trim(), note: el.note.value.trim(), lat: pos.lat, lon: pos.lon, accuracy: (_a = pos.accuracy) != null ? _a : null };
        const next = { ...tour, stops: (tour.stops || []).filter((x) => x.id !== row2.id).concat(row2) };
        if (!edit && el.journal && el.journal.checked) next.journal = (tour.journal || []).concat({ id: newId2(), date: row2.date, place: row2.name, text: row2.note });
        await saveTour(next);
        toast(edit ? "Stellplatz geändert" : "Stellplatz gespeichert");
      }
    });
  }
  var leafletReady = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletReady) return leafletReady;
    leafletReady = new Promise((resolve2, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "./vendor/leaflet/leaflet.css";
      document.head.appendChild(css);
      const js = document.createElement("script");
      js.src = "./vendor/leaflet/leaflet.js";
      js.onload = () => resolve2(window.L);
      js.onerror = () => {
        leafletReady = null;
        reject(new Error("Karte konnte nicht geladen werden"));
      };
      document.head.appendChild(js);
    });
    return leafletReady;
  }
  function closeMapView() {
    var _a;
    (_a = document.getElementById("map-full")) == null ? void 0 : _a.remove();
    document.body.style.overflow = "";
  }
  async function openMapView(tour, onEdit) {
    const list2 = sortStops(tour.stops);
    if (!list2.length) return;
    closeMapView();
    const root2 = document.createElement("div");
    root2.id = "map-full";
    root2.className = "map-full";
    root2.innerHTML = '<div class="map-bar"><div><div class="label">Stellplätze</div><div class="map-title">'.concat(esc(tour.name), '</div></div><button type="button" class="btn" id="map-close">Fertig</button></div>\n    <div id="lmap" class="lmap"><p class="hint" style="padding:16px">Karte wird geladen …</p></div>');
    document.body.appendChild(root2);
    document.body.style.overflow = "hidden";
    root2.querySelector("#map-close").onclick = closeMapView;
    let L;
    try {
      L = await loadLeaflet();
    } catch {
      root2.querySelector("#lmap").innerHTML = '<p class="hint" style="padding:16px">Die Karte konnte nicht geladen werden. Prüf die Internetverbindung.</p>';
      return;
    }
    const el = root2.querySelector("#lmap");
    el.innerHTML = "";
    const map = L.map(el, { zoomControl: true, attributionControl: true, tap: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende'
    }).addTo(map);
    const latlngs = list2.map((s) => [s.lat, s.lon]);
    if (latlngs.length > 1) {
      L.polyline(latlngs, { color: "#1c1d1b", weight: 6, opacity: 0.45 }).addTo(map);
      L.polyline(latlngs, { color: "#f0a43a", weight: 3, dashArray: "7 6" }).addTo(map);
    }
    list2.forEach((s, i) => {
      const icon = L.divIcon({ className: "lpin", html: "<span>".concat(i + 1, "</span>"), iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
      const popup = document.createElement("div");
      popup.className = "lpop";
      popup.innerHTML = "<b>".concat(i + 1, ". ").concat(esc(s.name || "Stellplatz"), "</b><br><span>").concat(fmtDate(s.date), "</span>").concat(s.note ? "<br><span>".concat(esc(s.note), "</span>") : "", '\n      <div class="lpop-actions"><button type="button" class="add" data-pop-edit>Bearbeiten</button><a class="add" href="').concat(appleMaps(s), '" target="_blank" rel="noopener">Apple Karten</a></div>');
      popup.querySelector("[data-pop-edit]").onclick = () => {
        closeMapView();
        onEdit(s.id);
      };
      L.marker([s.lat, s.lon], { icon, title: s.name || "Stellplatz" }).addTo(map).bindPopup(popup);
    });
    if (latlngs.length === 1) map.setView(latlngs[0], 12);
    else map.fitBounds(L.latLngBounds(latlngs), { padding: [40, 40] });
    setTimeout(() => map.invalidateSize(), 50);
  }

  // ../../t3-hub/js/views/touren.js
  var openTourId = null;
  var setOpenTour = (id) => {
    openTourId = id;
  };
  var getOpenTour = () => openTourId;
  var dayLabel = (n) => n === 1 ? "1 Tag" : "".concat(n, " Tage");
  var newId3 = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  function tourenView(state2, km) {
    const open = openTourId && state2.tours.find((t) => t.id === openTourId);
    if (open) return tourDetail(state2, open, km);
    openTourId = null;
    const tours = [...state2.tours].sort((a, b) => b.from.localeCompare(a.from));
    const head = '<div class="sec-head"><h2>Touren</h2><button type="button" class="add" data-action="add-tour">+ Tour</button></div>';
    if (!tours.length) {
      return '<section class="sec">'.concat(head, '<div class="card soon-card"><h3>Noch keine Touren</h3>\n      <p>Leg eine Reise an, zum Beispiel „Dänemark“. Tankungen im Reisezeitraum ordnet die App automatisch zu. Während eine Tour läuft, landen neue Tankungen direkt darin.</p></div></section>');
    }
    const cards = tours.map((t) => {
      const s = tourStats(t, state2.fuels, km);
      const when = "".concat(fmtDate(t.from), " – ").concat(t.to ? fmtDate(t.to) : "läuft").concat(s.days ? " · " + dayLabel(s.days) : "");
      const top = s.byCategory.slice(0, 3).map(([k, v]) => "".concat(esc(k), " ").concat(eur(v))).join(" · ");
      return '<button type="button" class="card list tour-card" data-open-tour="'.concat(t.id, '">\n      <div class="row"><div class="t tour-name">').concat(esc(t.name)).concat(s.running ? '<span class="tag live">läuft</span>' : "", '</div><div class="s">').concat(when, '</div><div class="r"><span class="num big">').concat(de(s.km), '</span><div class="label">km</div></div></div>\n      <div class="row"><div class="t">Gesamt</div><div class="s">').concat(top || "Noch keine Kosten", '</div><div class="r num big" style="color:var(--amber)">').concat(eur(s.total), "</div></div>\n      ").concat((t.journal || []).length ? '<div class="row"><div class="s">'.concat(plural(t.journal.length, "Tagebuch-Eintrag", "Tagebuch-Einträge"), "</div></div>") : "", "\n    </button>");
    }).join("");
    return "".concat(runningCard(state2), '<section class="sec">').concat(head).concat(cards, '<p class="hint">Antippen für Details, Stellplätze, Ausgaben und Tagebuch.</p></section>').concat(compareCard(state2, km));
  }
  function runningCard(state2) {
    const t = runningTour(state2.tours, todayIso());
    if (!t) return "";
    const today = (t.stops || []).some((x) => x.date === todayIso());
    return '<section class="sec"><div class="card reminder"><div><div class="t">Unterwegs: '.concat(esc(t.name), '</div>\n    <div class="s">').concat(today ? "Stellplatz für heute ist gespeichert." : "Wo steht ihr heute Nacht?", '</div></div>\n    <button type="button" class="btn" data-action="add-stop" data-tour="').concat(t.id, '">').concat(today ? "Noch einer" : "Hier stehen wir", "</button></div></section>");
  }
  function compareCard(state2, km) {
    const rows = compareTours(state2.tours, state2.fuels, km);
    if (rows.length < 2) return "";
    const best2 = (key) => Math.min(...rows.map((r) => {
      var _a;
      return (_a = r[key]) != null ? _a : Infinity;
    }));
    const bDay = best2("perDay"), b100 = best2("per100");
    return '<section class="sec"><div class="sec-head"><h2>Touren-Vergleich</h2><span class="label">abgeschlossene Touren</span></div>\n    <div class="card table-wrap"><table class="cmp">\n      <thead><tr><th>Tour</th><th>km</th><th>Tage</th><th>€ / Tag</th><th>€ / 100 km</th></tr></thead>\n      <tbody>'.concat(rows.map((r) => {
      var _a;
      return '<tr data-open-tour="'.concat(r.tour.id, '">\n        <td>').concat(esc(r.tour.name), '<span class="faint"><br>').concat(fmtDate(r.tour.from), '</span></td>\n        <td class="num">').concat(de(r.km), '</td><td class="num">').concat((_a = r.days) != null ? _a : "–", '</td>\n        <td class="num ').concat(r.perDay === bDay ? "best" : "", '">').concat(r.perDay != null ? de(r.perDay, 0) : "–", '</td>\n        <td class="num ').concat(r.per100 === b100 ? "best" : "", '">').concat(r.per100 != null ? de(r.per100, 0) : "–", "</td></tr>");
    }).join(""), '</tbody>\n    </table></div>\n    <p class="hint">Gesamtkosten mit Sprit und allen Ausgaben. Hervorgehoben ist die jeweils günstigste Tour.</p></section>');
  }
  function tourDetail(state2, t, km) {
    const s = tourStats(t, state2.fuels, km);
    const when = "".concat(fmtDate(t.from), " – ").concat(t.to ? fmtDate(t.to) : "läuft").concat(s.days ? " · " + dayLabel(s.days) : "");
    const max = Math.max(1, ...s.byCategory.map(([, v]) => v));
    const stat = (l, v, u) => '<div class="stat"><div class="label">'.concat(l, '</div><div class="v num">').concat(v, '<span class="u"> ').concat(u, "</span></div></div>");
    const expenses = [...t.expenses || []].sort((a, b) => b.date.localeCompare(a.date));
    const journal = [...t.journal || []].sort((a, b) => a.date.localeCompare(b.date));
    const fuels = [...s.fuels].sort((a, b) => a.km - b.km);
    return '\n  <div class="detail-head"><button type="button" class="add" data-action="close-tour">‹ Alle Touren</button><button type="button" class="add" data-edit-tour="'.concat(t.id, '">Bearbeiten</button></div>\n  <section class="sec"><div><h2 class="tour-title">').concat(esc(t.name)).concat(s.running ? '<span class="tag live">läuft</span>' : "", '</h2><div class="hint">').concat(when).concat(t.note ? " · " + esc(t.note) : "", '</div></div>\n    <div class="card stats">\n      ').concat(stat("Gefahren", de(s.km), "km"), "\n      ").concat(stat("Gesamtkosten", de(s.total, 0), "€"), "\n      ").concat(stat("Pro Tag", s.perDay != null ? de(s.perDay, 0) : "–", "€"), "\n      ").concat(stat("Pro 100 km", s.per100 != null ? de(s.per100, 0) : "–", "€"), "\n    </div></section>\n  ").concat(stopsSection(t), '\n  <section class="sec"><div class="sec-head"><h2>Kosten nach Art</h2><button type="button" class="add" data-action="add-expense">+ Ausgabe</button></div>\n    ').concat(s.byCategory.length ? '<div class="card"><div class="bars">'.concat(s.byCategory.map(([k, v], i) => '<div class="bar-row"><span>'.concat(esc(k), '</span><div class="bar"><i style="width:').concat((v / max * 100).toFixed(1), "%;").concat(i === 0 ? "background:var(--amber)" : "", '"></i></div><span class="num" style="font-size:17px">').concat(eur(v), "</span></div>")).join(""), "</div></div>") : '<div class="card soon-card"><p>Noch keine Kosten. Trag Ausgaben wie Camping, Fähre oder Maut ein.</p></div>', "\n    ").concat(expenses.length ? '<div class="card list">'.concat(expenses.map((e) => '<button type="button" class="row row-btn" data-edit-expense="'.concat(e.id, '"><div class="t">').concat(esc(e.category), '</div><div class="s">').concat(fmtDate(e.date)).concat(e.note ? " · " + esc(e.note) : "", '</div><div class="r num big">').concat(eurExact(e.amount), "</div></button>")).join(""), "</div>") : "", '\n  </section>\n  <section class="sec"><div class="sec-head"><h2>Reisetagebuch</h2><button type="button" class="add" data-action="add-journal">+ Eintrag</button></div>\n    ').concat(journal.length ? '<div class="card list journal">'.concat(journal.map((j) => '<button type="button" class="row row-btn" data-edit-journal="'.concat(j.id, '"><div class="t">').concat(fmtDate(j.date)).concat(j.place ? " · " + esc(j.place) : "", '</div><div class="s jtext">').concat(esc(j.text), "</div></button>")).join(""), "</div>") : '<div class="card soon-card"><p>Halte fest, wo ihr wart und was ihr erlebt habt. Ein Satz pro Tag reicht.</p></div>', '\n  </section>\n  <section class="sec"><div class="sec-head"><h2>Tankungen</h2><span class="hint">').concat(s.fuels.length, " · ").concat(de(s.liters, 0), " l · ").concat(eur(s.fuelCost), "</span></div>\n    ").concat(fuels.length ? '<div class="card list">'.concat(fuels.map((f) => '<button type="button" class="row row-btn" data-edit-fuel="'.concat(f.id, '"><div class="t num" style="font-size:17px">').concat(de(f.km), ' km<span class="tag">').concat(f.full ? "Voll" : "Teil", '</span></div><div class="s">').concat(fmtDate(f.date), " · ").concat(de(f.liters, 1), " l · ").concat(de(f.pricePerLiter, 3), " €/l").concat(f.note ? " · " + esc(f.note) : "", '</div><div class="r num big">').concat(eurExact(f.liters * f.pricePerLiter), "</div></button>")).join(""), "</div>") : '<div class="card soon-card"><p>Noch keine Tankungen auf dieser Tour.</p></div>', "\n  </section>");
  }
  function expenseSheet(tour, expense, saveTour) {
    const edit = !!expense;
    const e = expense || { date: todayIso() > (tour.to || "9") ? tour.from : todayIso(), category: TRIP_CATEGORIES[0], amount: "", note: "" };
    openSheet({
      title: edit ? "Ausgabe bearbeiten" : "Neue Ausgabe",
      body: '\n      <div class="field"><label>Art</label><div class="chips" id="x-cats">'.concat(TRIP_CATEGORIES.map((c) => '<button type="button" class="chip-btn" data-cat="'.concat(esc(c), '" aria-pressed="').concat(c === e.category, '">').concat(esc(c), "</button>")).join(""), '</div></div>\n      <div class="two"><div class="field"><label for="x-amount">Betrag in €</label><input id="x-amount" name="amount" inputmode="decimal" value="').concat(e.amount !== "" ? String(e.amount).replace(".", ",") : "", '" placeholder="z. B. 28,50"></div>\n      <div class="field"><label for="x-date">Datum</label><input id="x-date" name="date" type="date" value="').concat(esc(e.date), '"></div></div>\n      <div class="field"><label for="x-note">Notiz</label><input id="x-note" name="note" value="').concat(esc(e.note || ""), '" placeholder="z. B. Stellplatz am See"></div>\n      ').concat(edit ? '<button type="button" class="danger-link" id="x-del">Ausgabe löschen</button>' : ""),
      onReady(form) {
        form.querySelector("#x-cats").addEventListener("click", (ev) => {
          const b = ev.target.closest("[data-cat]");
          if (!b) return;
          form.querySelectorAll("[data-cat]").forEach((x) => x.setAttribute("aria-pressed", x === b));
        });
        const del = form.querySelector("#x-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await saveTour({ ...tour, expenses: (tour.expenses || []).filter((x) => x.id !== expense.id) });
            closeSheet();
            toast("Ausgabe gelöscht");
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen";
        };
      },
      async onSubmit(form) {
        const amount = parseNumber(form.elements.amount.value);
        if (!(amount > 0)) return "Bitte einen Betrag eintragen, z. B. 28,50.";
        const category = form.querySelector('[data-cat][aria-pressed="true"]').dataset.cat;
        const row2 = { id: edit ? expense.id : newId3(), date: form.elements.date.value || todayIso(), category, amount: Math.round(amount * 100) / 100, note: form.elements.note.value.trim() };
        const list2 = (tour.expenses || []).filter((x) => x.id !== row2.id).concat(row2);
        await saveTour({ ...tour, expenses: list2 });
        toast(edit ? "Ausgabe geändert" : "Ausgabe gespeichert");
      }
    });
  }
  function journalSheet(tour, entry, saveTour) {
    const edit = !!entry;
    const j = entry || { date: todayIso() > (tour.to || "9") ? tour.to || tour.from : todayIso(), place: "", text: "" };
    openSheet({
      title: edit ? "Tagebuch-Eintrag bearbeiten" : "Neuer Tagebuch-Eintrag",
      body: '\n      <div class="two"><div class="field"><label for="j-date">Datum</label><input id="j-date" name="date" type="date" value="'.concat(esc(j.date), '"></div>\n      <div class="field"><label for="j-place">Ort</label><input id="j-place" name="place" value="').concat(esc(j.place || ""), '" placeholder="z. B. Skagen"></div></div>\n      <div class="field"><label for="j-text">Was war heute?</label><textarea id="j-text" name="text" rows="5" placeholder="Route, Stellplatz, Erlebnisse, Pannen …">').concat(esc(j.text || ""), "</textarea></div>\n      ").concat(edit ? '<button type="button" class="danger-link" id="j-del">Eintrag löschen</button>' : ""),
      onReady(form) {
        const del = form.querySelector("#j-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await saveTour({ ...tour, journal: (tour.journal || []).filter((x) => x.id !== entry.id) });
            closeSheet();
            toast("Eintrag gelöscht");
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen";
        };
      },
      async onSubmit(form) {
        const text = form.elements.text.value.trim();
        const place = form.elements.place.value.trim();
        if (!text && !place) return "Bitte einen Ort oder ein paar Worte eintragen.";
        const row2 = { id: edit ? entry.id : newId3(), date: form.elements.date.value || todayIso(), place, text };
        await saveTour({ ...tour, journal: (tour.journal || []).filter((x) => x.id !== row2.id).concat(row2) });
        toast(edit ? "Eintrag geändert" : "Eintrag gespeichert");
      }
    });
  }
  function tourSheet(state2, tour, { km, saveTour, removeTour, saveFuels }) {
    var _a, _b;
    const edit = !!tour;
    const t = tour || { name: "", from: todayIso(), to: "", startKm: km || "", endKm: null, otherCost: 0, note: "" };
    openSheet({
      title: edit ? "Tour bearbeiten" : "Neue Tour",
      body: '\n      <div class="field"><label for="t-name">Name</label><input id="t-name" name="name" value="'.concat(esc(t.name), '" placeholder="z. B. Dänemark"></div>\n      <div class="two"><div class="field"><label for="t-from">Von</label><input id="t-from" name="from" type="date" value="').concat(esc(t.from), '"></div>\n      <div class="field"><label for="t-to">Bis</label><input id="t-to" name="to" type="date" value="').concat(esc(t.to || ""), '"></div></div>\n      <div class="two"><div class="field"><label for="t-s">Start-km</label><input id="t-s" name="startKm" inputmode="numeric" value="').concat((_a = t.startKm) != null ? _a : "", '"></div>\n      <div class="field"><label for="t-e">End-km</label><input id="t-e" name="endKm" inputmode="numeric" value="').concat((_b = t.endKm) != null ? _b : "", '" placeholder="leer = läuft noch"></div></div>\n      ').concat(t.otherCost ? '<div class="field"><label for="t-o">Pauschalbetrag in € (alt)</label><input id="t-o" name="otherCost" inputmode="decimal" value="'.concat(String(t.otherCost).replace(".", ","), '"><span class="faint">Neue Kosten besser einzeln als Ausgabe auf der Tour-Seite eintragen.</span></div>') : "", '\n      <div class="field"><label for="t-note">Kurzbeschreibung</label><input id="t-note" name="note" value="').concat(esc(t.note || ""), '" placeholder="z. B. Küste entlang bis Skagen"></div>\n      <label class="check"><input type="checkbox" name="assign" ').concat(edit ? "" : "checked", '><span>Tankungen im Reisezeitraum dieser Tour zuordnen<br><span class="faint">Tankungen, die schon zu einer anderen Tour gehören, bleiben dort.</span></span></label>\n      ').concat(edit ? '<button type="button" class="danger-link" id="t-del">Tour löschen</button>' : ""),
      onReady(form) {
        const del = form.querySelector("#t-del");
        if (del) del.onclick = async () => {
          if (del.dataset.armed) {
            await saveFuels(state2.fuels.filter((f) => f.tourId === tour.id).map((f) => ({ ...f, tourId: null })));
            await removeTour(tour.id);
            openTourId = null;
            closeSheet();
            toast("Tour gelöscht");
            return;
          }
          del.dataset.armed = "1";
          del.textContent = "Wirklich löschen? Nochmal tippen (Tankungen bleiben erhalten)";
        };
      },
      async onSubmit(form) {
        const el = form.elements;
        const name = el.name.value.trim();
        if (!name) return "Bitte der Tour einen Namen geben.";
        if (!el.from.value) return "Bitte das Startdatum eintragen.";
        if (el.to.value && el.to.value < el.from.value) return "Das Enddatum liegt vor dem Startdatum.";
        const startKm = parseNumber(el.startKm.value, "km");
        if (!(startKm >= 0)) return "Bitte den Kilometerstand beim Start eintragen.";
        const endKm = el.endKm.value.trim() ? parseNumber(el.endKm.value, "km") : null;
        if (endKm != null && !(endKm > startKm)) return "Der End-km muss größer als der Start-km sein.";
        const otherCost = el.otherCost && el.otherCost.value.trim() ? parseNumber(el.otherCost.value) : 0;
        if (!(otherCost >= 0)) return "Der Pauschalbetrag ist keine gültige Zahl.";
        const saved = await saveTour({ expenses: [], journal: [], ...tour || {}, name, from: el.from.value, to: el.to.value || null, startKm: Math.round(startKm), endKm: endKm != null ? Math.round(endKm) : null, otherCost, note: el.note.value.trim() });
        if (!edit) openTourId = saved.id;
        if (el.assign.checked) {
          const match = fuelsInTour(saved, state2.fuels).filter((f) => !f.tourId || f.tourId === saved.id);
          if (match.length) await saveFuels(match.map((f) => ({ ...f, tourId: saved.id })));
          toast(match.length ? "Tour gespeichert, ".concat(plural(match.length, "Tankung", "Tankungen"), " zugeordnet") : "Tour gespeichert");
        } else {
          toast("Tour gespeichert");
        }
      }
    });
  }
  var costYear = null;
  var setCostYear = (y) => {
    costYear = y === "all" ? null : y;
  };
  function costCard(state2, km) {
    const years = costYears(state2);
    if (!years.length) return "";
    if (costYear && !years.includes(costYear)) costYear = null;
    const { byCategory, total } = costsByCategory(state2, costYear);
    const rows = COST_CATEGORIES.map((k) => [k, byCategory[k]]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const max = Math.max(1, ...rows.map(([, v]) => v));
    const firstKm = state2.fuels.length ? Math.min(...state2.fuels.map((f) => f.km)) : 0;
    const allTotal = costsByCategory(state2, null).total;
    const chips = [["all", "Gesamt"], ...years.map((y) => [y, y])].map(([v, l]) => '<button type="button" class="chip-btn" data-cost-year="'.concat(v, '" aria-pressed="').concat((costYear || "all") === v, '">').concat(l, "</button>")).join("");
    return '<section class="sec"><div class="sec-head"><h2>Was kostet der T3?</h2></div>\n    <div class="chips">'.concat(chips, '</div>\n    <div class="card"><div class="bars">').concat(rows.map(([k, v], i) => '<div class="bar-row"><span>'.concat(k, '</span><div class="bar"><i style="width:').concat((v / max * 100).toFixed(1), "%;").concat(i === 0 ? "background:var(--amber)" : "", '"></i></div><span class="num" style="font-size:17px">').concat(eur(v), "</span></div>")).join("") || '<p class="hint" style="margin:0">Keine Kosten in diesem Zeitraum.</p>', '</div>\n    <div class="row" style="border-top:1px solid var(--hair)"><div class="t">Summe ').concat(costYear || "gesamt", '</div>\n      <div class="s">').concat(!costYear && km > firstKm ? de(allTotal / (km - firstKm) * 100, 0) + " € pro 100 km seit der ersten Tankung" : "", '</div>\n      <div class="r num big">').concat(eur(total), "</div></div></div></section>");
  }

  // ../../t3-hub/js/logic/stromkarte.js
  function checkMap(map) {
    if (!map || typeof map !== "object" || !Array.isArray(map.nodes) || !Array.isArray(map.wires)) return false;
    const ids = new Set(map.nodes.map((n) => n && n.id));
    if (map.nodes.some((n) => !n || typeof n.id !== "string" || typeof n.x !== "number" || typeof n.y !== "number")) return false;
    return map.wires.every((w) => w && Array.isArray(w.pts) && w.pts.length >= 2 && w.pts.every((p) => ids.has(p)));
  }
  function wireWidth(mm) {
    const v = parseFloat(String(mm).replace(",", "."));
    return Number.isNaN(v) ? 5 : Math.max(4, Math.min(14, 3 + v * 1.1));
  }
  function pairIndex(wires2) {
    const count = {};
    return wires2.map((w) => {
      var _a;
      const key = [w.pts[0], w.pts[w.pts.length - 1]].sort().join("|");
      count[key] = ((_a = count[key]) != null ? _a : -1) + 1;
      return count[key];
    });
  }
  function wirePath(points2, k = 0) {
    let d = "M ".concat(points2[0].x, " ").concat(points2[0].y);
    for (let j = 1; j < points2.length; j++) {
      const a = points2[j - 1], b = points2[j];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const bend = 0.12 * len + k * 16;
      const cx = (a.x + b.x) / 2 - dy / len * bend, cy = (a.y + b.y) / 2 + dx / len * bend;
      d += " Q ".concat(Math.round(cx), " ").concat(Math.round(cy), " ").concat(b.x, " ").concat(b.y);
    }
    return d;
  }
  var inArea = (w, area3) => !area3 || area3 === "alle" || (w.sys || []).includes(area3);
  function visibleIn(map, area3) {
    const wires2 = /* @__PURE__ */ new Set(), nodes = /* @__PURE__ */ new Set();
    map.wires.forEach((w, i) => {
      if (inArea(w, area3)) {
        wires2.add(i);
        w.pts.forEach((p) => nodes.add(p));
      }
    });
    return { wires: wires2, nodes };
  }
  function fitBox(points2, ratio = 2, pad = 100) {
    if (!points2.length) return null;
    const xs = points2.map((p) => p.x), ys = points2.map((p) => p.y);
    const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
    let w = Math.max(x1 - x0, 400), h = Math.max(y1 - y0, 300);
    if (w / h < ratio) w = h * ratio;
    else h = w / ratio;
    return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
  }
  var norm2 = (s) => String(s != null ? s : "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  var tester = (q) => {
    const words = norm2(q).split(/\s+/).filter(Boolean);
    const tests = words.map((y) => /^[a-z]+\d+$/.test(y) ? (h) => new RegExp("(^|[^a-z0-9])".concat(y, "($|[^0-9])")).test(h) : (h) => h.includes(y));
    return words.length ? (h) => tests.every((t) => t(norm2(h))) : null;
  };
  function searchMap(map, q, area3, colorName2 = (c) => c) {
    const test = tester(q);
    if (!test) return { nodes: [], wires: [] };
    const vis = visibleIn(map, area3);
    return {
      nodes: map.nodes.filter((n) => vis.nodes.has(n.id) && test("".concat(n.code, " ").concat(n.name))).map((n) => n.id),
      wires: map.wires.map((w, i) => [w, i]).filter(([w, i]) => vis.wires.has(i) && test([w.c, colorName2(w.c), w.mm, w.a, w.b, w.what].join(" "))).map(([, i]) => i)
    };
  }

  // ../../t3-hub/js/logic/wiring.js
  var WIRING_FORMAT = "t3hub-wiring";
  var WIRING_VERSION = 1;
  var WIRE_COLORS = {
    ge: "gelb",
    ws: "weiß",
    ro: "rot",
    li: "lila",
    bl: "blau",
    gr: "grau",
    gn: "grün",
    br: "braun",
    sw: "schwarz"
  };
  var colorName = (c = "") => String(c).split("/").map((x) => WIRE_COLORS[x] || x).join("-");
  function checkWiring(obj) {
    if (!obj || typeof obj !== "object" || obj.format !== WIRING_FORMAT) return { ok: false, error: "Das ist keine Plandaten-Datei." };
    if (typeof obj.version !== "number" || obj.version > WIRING_VERSION) return { ok: false, error: "Diese Plandaten stammen aus einer neueren Version der App. Bitte die App aktualisieren." };
    if (!Array.isArray(obj.wires) || !obj.wires.length) return { ok: false, error: "In der Datei sind keine Kabel enthalten." };
    if (obj.wires.some((w) => !w || typeof w.c !== "string" || typeof w.from !== "string" || typeof w.to !== "string")) return { ok: false, error: "Die Plandaten-Datei ist beschädigt." };
    if (obj.map !== void 0 && !checkMap(obj.map)) return { ok: false, error: "Die Stromkarte in der Datei ist beschädigt." };
    return { ok: true, counts: { wires: obj.wires.length, fuses: Array.isArray(obj.fuses) ? obj.fuses.length : 0, map: !!obj.map } };
  }
  var norm3 = (s) => String(s != null ? s : "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  var hay = (w) => norm3([w.c, colorName(w.c), w.mm, w.from, w.via, w.to, w.what, w.tags, w.note, w.plan ? "plan " + w.plan : "", "strompfad " + (w.path || "")].join(" "));
  function searchWires(wires2 = [], q = "") {
    const words = norm3(q).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const tests = words.map((y) => /^[a-z]+\d+$/.test(y) ? ((h) => new RegExp("(^|[^a-z0-9])".concat(y, "($|[^0-9])")).test(h)) : ((h) => h.includes(y)));
    return wires2.filter((w) => {
      const h = hay(w);
      return tests.every((t) => t(h));
    });
  }
  var wireStops = (w) => [w.from, ...w.via ? String(w.via).split(" → ") : [], w.to].filter(Boolean);

  // ../../t3-hub/js/data/faults.js
  var FAULTS = [
    { id: "blinker", icon: "blink", title: "Blinker geht nicht oder blinkt zu schnell", short: "Sicherung, Birne, Blinkrelais", steps: [
      { t: "Blinkt es auf einer Seite doppelt so schnell?", d: "Dann ist fast immer eine Birne auf dieser Seite durch. Vorn, hinten und seitlich nachsehen." },
      { t: "Geht der Warnblinker?", d: "Warnblinker geht, normaler Blinker nicht: Das Problem liegt bei Klemme 15 (Zündungsplus). Sicherung S19 prüfen.", q: "Klemme 15 Blinker" },
      { t: "Sicherungen prüfen", d: "S19 (10 A, Blinker) und S4 (15 A, Warnblinker) in der Relaisplatte.", q: "S19" },
      { t: "Blinkrelais tauschen", d: "Sitzt auf Relaisplatz 12. Klickt es gar nicht, ist es oft das Relais selbst.", q: "Blinkrelais" },
      { t: "Masse an der Rückleuchte", d: "Nur hinten tot? Massepunkte 63 (links) und 64 (rechts) am Lampenträger sauber machen.", q: "Blinker hinten" }
    ] },
    { id: "licht", icon: "light", title: "Licht geht auf einer Seite nicht", short: "Abblend-, Fern-, Stand- oder Rücklicht", steps: [
      { t: "Birne prüfen", d: "Am einfachsten zuerst: Birne raus, Glühfaden ansehen." },
      { t: "Sicherung der Seite prüfen", d: "Jede Seite hat eigene Sicherungen: Abblendlicht S21 / S22, Fernlicht S10 / S9, Stand- und Rücklicht S7 / S8.", q: "Licht Sicherung" },
      { t: "Strom am Stecker messen", d: "Licht an, Multimeter auf 20 V: Rot an das Plus-Kabel, Schwarz an Masse. Um 12 V heißt: Strom kommt an.", q: "Scheinwerfer" },
      { t: "Masse prüfen", d: "Kommt Strom an und die Birne ist gut, fehlt die Masse. Vorn Massepunkt 30, hinten Massepunkt 12.", q: "Masse Scheinwerfer" }
    ] },
    { id: "luefter", icon: "fan", title: "Kühlerlüfter springt nicht an", short: "Thermoschalter, Sicherung S1, Relais", steps: [
      { t: "Sicherung S1 (30 A) prüfen", d: "Ohne sie läuft der Lüfter in keiner Stufe.", q: "S1 Kühlerlüfter" },
      { t: "Thermoschalter überbrücken", d: "Stecker am Thermoschalter abziehen, die Kontakte für Plus (rot-weiß) und Stufe 1 (rot-schwarz) mit einem Stück Kabel verbinden. Läuft der Lüfter jetzt, ist der Thermoschalter defekt.", q: "Thermoschalter" },
      { t: "Nur Stufe 2 fehlt?", d: "Dann das Relais auf Relaisplatz 5 prüfen.", q: "J101" },
      { t: "Masse am Lüfter", d: "Braunes Kabel zum Massepunkt 30.", q: "Kühlerlüfter V7" }
    ] },
    { id: "anzeigen", icon: "gauge", title: "Tank- oder Temperaturanzeige spinnt", short: "Geber, Masse, Spannungskonstanter", steps: [
      { t: "Spinnen beide Anzeigen gleichzeitig?", d: "Dann ist meist der Spannungskonstanter hinten im Tacho schuld, nicht die Geber.", q: "J6" },
      { t: "Nur Tank falsch", d: "Massepunkt 29 am Tankgeber sauber machen, dann den Geber selbst prüfen.", q: "Tankgeber" },
      { t: "Nur Temperatur falsch", d: "Kabel und Stecker am Temperaturgeber für die Anzeige prüfen.", q: "Kühlmittel G2" },
      { t: "Geber-Test", d: "Kabel vom Geber abziehen und kurz an Masse halten: Die Anzeige muss auf Anschlag gehen. Tut sie das, ist der Geber defekt." }
    ] },
    { id: "anlasser", icon: "start", title: "Anlasser dreht nicht", short: "Batterie, Masse, Startsignal", steps: [
      { t: "Batteriespannung messen", d: "Unter 12,2 V ist die Batterie zu schwach. Erst laden." },
      { t: "Massebänder prüfen", d: "Masseband Batterie → Karosserie und Getriebe → Karosserie. Locker oder gammelig: Es klackt, aber nichts dreht.", q: "Masseband" },
      { t: "Startsignal messen", d: "Am Anlasser Klemme 50 (rot-schwarz): Beim Starten müssen dort 12 V ankommen.", q: "Klemme 50" },
      { t: "Kommt Strom, dreht aber nichts", d: "Dann ist meist der Anlasser oder sein Magnetschalter das Problem." }
    ] },
    { id: "lima", icon: "batt", title: "Batterielampe leuchtet während der Fahrt", short: "Keilriemen, D+, Regler", steps: [
      { t: "Keilriemen prüfen", d: "Gerissen oder rutscht? Dann dreht die Lichtmaschine nicht. Achtung: Der Riemen treibt auch die Wasserpumpe an – sofort anhalten." },
      { t: "Ladespannung messen", d: "Motor im Leerlauf, an der Batterie messen: 13,8 bis 14,4 V ist gut. Darunter lädt sie nicht." },
      { t: "D+ Kabel prüfen", d: "Dünnes blaues Kabel an der Lichtmaschine. Abgerutscht oder gebrochen?", q: "D+" },
      { t: "Regler oder Kohlen", d: "Alles in Ordnung, aber keine Ladung: Spannungsregler oder Schleifkohlen in der Lichtmaschine." }
    ] },
    { id: "pumpe", icon: "fuel", title: "Motor springt nicht an (Einspritzer)", short: "Benzinpumpe, Relais, Zündung", steps: [
      { t: "Hörst du die Benzinpumpe?", d: "Beim Starten muss die Pumpe hinten summen. Bleibt es still, weiter mit dem Pumpenrelais.", q: "Kraftstoffpumpe" },
      { t: "Relais in der Relaisdose im Motorraum", d: "Kraftstoffpumpenrelais und Stromversorgungsrelais. Ein Tausch gegen ein gleiches Relais ist der schnellste Test.", q: "Relaisdose" },
      { t: "Kommt ein Zündfunke?", d: "Zündkerze raus, an Masse halten, starten lassen. Kein Funke: Zündspule und Hallgeber prüfen.", q: "Zündspule" },
      { t: "Masse des Steuergeräts", d: "Massepunkte am Steuergerät und am Motorblock sauber und fest?", q: "Masse Digifant" }
    ] },
    { id: "hupe", icon: "horn", title: "Hupe geht nicht", short: "Sicherung S16, Masse am Lenkgetriebe", steps: [
      { t: "Sicherung S16 (15 A)", d: "In der Relaisplatte.", q: "S16" },
      { t: "Masse am Lenkgetriebe", d: "Die Hupe schaltet über Masse. Die Masseleitung am Lenkgetriebe ist eine typische Schwachstelle.", q: "Hupenknopf" },
      { t: "Hupe direkt testen", d: "Hupe mit einem Kabel direkt an Plus und Masse anschließen. Bleibt sie still, ist sie defekt." }
    ] },
    { id: "bremslicht", icon: "brake", title: "Bremslicht geht nicht", short: "Sicherung S2, Bremslichtschalter", steps: [
      { t: "Sicherung S2 (15 A)", d: "Das Bremslicht hat immer Strom, auch ohne Zündung.", q: "S2" },
      { t: "Bremslichtschalter", d: "Zwei Schalter am Hauptbremszylinder. Stecker abziehen und die beiden Kontakte verbinden: Leuchtet es jetzt, ist der Schalter defekt.", q: "Bremslichtschalter" },
      { t: "Birnen und Masse hinten", d: "Massepunkte 63 und 64 an den Lampenträgern.", q: "Bremsleuchte" }
    ] },
    { id: "wischer", icon: "wiper", title: "Scheibenwischer geht nicht oder bleibt stehen", short: "Sicherung, Endabschaltung, Relais", steps: [
      { t: "Sicherungen S11 (15 A) und S17 (10 A)", d: "S17 ist nur für die Ruhestellung. Fehlt sie, bleiben die Wischer irgendwo stehen.", q: "Scheibenwischer" },
      { t: "Geht nur Intervall nicht?", d: "Relais auf Relaisplatz 10 tauschen.", q: "Intervall" },
      { t: "Masse am Wischermotor", d: "Braunes Kabel zum Massepunkt 30.", q: "Masse Wischermotor" }
    ] }
  ];

  // ../../t3-hub/js/views/elektrik.js
  var COLOR_CSS = { ge: "#e8c21b", ws: "#f4f4f4", ro: "#d23b2a", li: "#8a4fc4", bl: "#2f6fd1", gr: "#8b8b8b", gn: "#2f9a4c", br: "#7a4a22", sw: "#0e0e0e" };
  var ICON = {
    blink: '<path d="M12 3v3M5 6l2 2M19 6l-2 2"/><circle cx="12" cy="14" r="5"/>',
    light: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3z"/>',
    fan: '<circle cx="12" cy="12" r="2"/><path d="M12 10c0-4 1-6 4-6s2 4-2 6M14 12c4 0 6 1 6 4s-4 2-6-2M12 14c0 4-1 6-4 6s-2-4 2-6M10 12c-4 0-6-1-6-4s4-2 6 2"/>',
    gauge: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l3-5"/>',
    start: '<path d="M12 3v9"/><path d="M6.5 7a8 8 0 1 0 11 0"/>',
    batt: '<rect x="3" y="7" width="18" height="12" rx="2"/><path d="M7 7V5M17 7V5M7 13h3M15 11.5v3M13.5 13h3"/>',
    horn: '<path d="M4 10v4h3l6 4V6L7 10z"/><path d="M17 9a4 4 0 0 1 0 6"/>',
    fuel: '<path d="M5 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M4 20h11M5 10h9"/>',
    brake: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5M12 16h.01"/>',
    wiper: '<path d="M4 18a10 10 0 0 1 16 0"/><path d="M12 18l5-9"/>'
  };
  var CHIPS = ["Blinker", "Lüfter", "Tank", "Anlasser", "Masse", "Klemme 15", "Drehzahl", "Radio"];
  var part = "fehler";
  var query = "";
  var wires = [];
  var done = /* @__PURE__ */ new Map();
  var setElPart = (p) => {
    part = p === "kabel" ? "kabel" : "fehler";
  };
  var setElQuery = (q) => {
    query = q;
  };
  var swatch = (c) => {
    const [a, b] = String(c).split("/");
    const ca = COLOR_CSS[a] || "transparent";
    const bg = b && COLOR_CSS[b] ? "linear-gradient(180deg,".concat(ca, " 0 35%,").concat(COLOR_CSS[b], " 35% 65%,").concat(ca, " 65%)") : ca;
    return '<span class="el-sw" style="background:'.concat(bg, '" aria-hidden="true"></span>');
  };
  var wireRow = (w) => '<button type="button" class="row row-btn el-row" data-el-wire="'.concat(wires.indexOf(w), '">').concat(swatch(w.c), '\n  <div class="t">').concat(esc(w.to), '</div><div class="s">').concat(esc(colorName(w.c)), " · ").concat(esc(w.mm), " mm²").concat(w.plan ? " · Plan ".concat(esc(w.plan)) : "").concat(w.unsure || w.note ? ' · <span class="el-warn">prüfen</span>' : "", "</div></button>");
  var results = () => {
    if (!query.trim()) return '<div class="card el-pad"><div class="label">Deine Plandaten</div><p>'.concat(de(wires.length), " Kabel · ").concat(esc(current2.title || ""), '</p><p class="hint">Nur auf diesem Gerät gespeichert.</p></div>');
    const hits2 = searchWires(wires, query);
    return '<div class="label">'.concat(de(hits2.length), ' Kabel</div><div class="card list">').concat(hits2.slice(0, 60).map(wireRow).join("") || '<p class="el-pad">Nichts gefunden. Probier ein anderes Wort, zum Beispiel „Masse“ oder „rot“.</p>', "</div>");
  };
  var current2 = {};
  function elektrikView(wiring, { diagnose = false } = {}) {
    current2 = wiring || {};
    wires = current2.wires || [];
    const hasMap = !!current2.map;
    const seg = '<div class="seg'.concat(hasMap ? " three" : "", '"><button type="button" data-el-part="fehler" aria-pressed="').concat(part === "fehler", '">Fehlersuche</button><button type="button" data-el-part="kabel" aria-pressed="').concat(part === "kabel", '">').concat(hasMap ? "Kabel" : "Kabel suchen", "</button>").concat(hasMap ? '<button type="button" data-action="open-stromkarte" aria-pressed="false">Karte</button>' : "", "</div>");
    const noMap = hasMap ? "" : '<p class="hint">Die Stromkarte fehlt noch. Lade die neue Plandaten-Datei (mit Karte) noch einmal über Mehr → Daten → „Backup wiederherstellen“.</p>';
    if (part === "fehler") {
      return '<section class="sec">'.concat(seg).concat(noMap, '<div class="label">Was ist los?</div><div class="card list">').concat(FAULTS.map((f) => f.id === "pumpe" && diagnose ? '<button type="button" class="row row-btn el-row" data-action="open-diagnose"><span class="el-ico"><svg viewBox="0 0 24 24" aria-hidden="true">'.concat(ICON.fuel, '</svg></span><div class="t">Motor dreht, springt nicht an</div><div class="s">Geführte Diagnose, Schritt für Schritt</div></button>') : '<button type="button" class="row row-btn el-row" data-el-fault="'.concat(f.id, '">\n        <span class="el-ico"><svg viewBox="0 0 24 24" aria-hidden="true">').concat(ICON[f.icon] || "", '</svg></span><div class="t">').concat(esc(f.title), '</div><div class="s">').concat(esc(f.short), "</div></button>")).join(""), '</div>\n      <div class="card el-pad"><div class="label">Multimeter in 30 Sekunden</div>\n        <p><b>Strom da?</b> Auf 20 V Gleichspannung stellen. Schwarz an Masse (blankes Metall), Rot an das Kabel. Um 12 V heißt: Strom kommt an.</p>\n        <p><b>Kabel heil?</b> Auf Durchgang (Piepser) stellen, Kabel an beiden Enden abklemmen, beide Enden messen. Piept es, ist es heil.</p></div></section>');
    }
    return '<section class="sec">'.concat(seg).concat(noMap, '<input type="search" id="el-q" class="el-search" placeholder="Bauteil, Farbe, Sicherung, Stecker" value="').concat(esc(query), '" autocomplete="off">\n    <div class="chips el-chips">').concat(CHIPS.map((c) => '<button type="button" data-el-chip="'.concat(esc(c), '">').concat(esc(c), "</button>")).join(""), '</div>\n    <div id="el-results">').concat(results(), '</div>\n    <button type="button" class="add el-remove" data-action="remove-wiring">Plandaten von diesem Gerät entfernen</button></section>');
  }
  function refreshWireResults() {
    var _a;
    query = ((_a = document.getElementById("el-q")) == null ? void 0 : _a.value) || "";
    const box = document.getElementById("el-results");
    if (box) box.innerHTML = results();
  }
  var stack = [];
  var closeEl = () => {
    var _a;
    (_a = document.getElementById("el-root")) == null ? void 0 : _a.remove();
    document.body.style.overflow = "";
  };
  function show(html) {
    closeEl();
    const root2 = document.createElement("div");
    root2.id = "el-root";
    root2.className = "guide-full";
    root2.innerHTML = '<div class="map-bar guide-bar"><button type="button" class="btn ghost" id="el-back">'.concat(stack.length > 1 ? "‹ Zurück" : "Schließen", '</button></div><div class="guide-body el-body">').concat(html, "</div>");
    document.body.appendChild(root2);
    document.body.style.overflow = "hidden";
    root2.querySelector("#el-back").onclick = () => {
      stack.pop();
      const prev = stack.pop();
      if (prev) prev();
      else closeEl();
    };
    root2.addEventListener("click", (e) => {
      const w = e.target.closest("[data-el-wire]");
      if (w) {
        openWire(+w.dataset.elWire);
        return;
      }
      const s = e.target.closest("[data-el-step]");
      if (s) {
        const [id, i] = s.dataset.elStep.split(":");
        const set = done.get(id) || /* @__PURE__ */ new Set();
        set.has(+i) ? set.delete(+i) : set.add(+i);
        done.set(id, set);
        stack.pop();
        openFault(id);
      }
    });
  }
  function openFault(id) {
    const f = FAULTS.find((x) => x.id === id);
    if (!f) return;
    const set = done.get(id) || /* @__PURE__ */ new Set();
    stack.push(() => openFault(id));
    show('<div class="eyebrow">Fehlersuche Elektrik</div><h2 class="g-title">'.concat(esc(f.title), '</h2>\n    <p class="g-meta">').concat(set.size, " von ").concat(f.steps.length, ' geprüft · der Reihe nach, vom Einfachen zum Aufwendigen</p>\n    <ol class="el-steps">').concat(f.steps.map((s, i) => {
      const hits2 = s.q ? searchWires(wires, s.q).slice(0, 3) : [];
      return '<li class="'.concat(set.has(i) ? "done" : "", '"><button type="button" class="el-n" data-el-step="').concat(id, ":").concat(i, '" aria-label="Schritt ').concat(i + 1, " ").concat(set.has(i) ? "nicht mehr " : "", 'abhaken">').concat(set.has(i) ? "✓" : i + 1, "</button>\n        <div><b>").concat(esc(s.t), "</b><p>").concat(esc(s.d), "</p>").concat(hits2.map((w) => '<button type="button" class="el-link" data-el-wire="'.concat(wires.indexOf(w), '">').concat(swatch(w.c), "<span>").concat(esc(colorName(w.c)), ": ").concat(esc(w.to), " ›</span></button>")).join(""), "</div></li>");
    }).join(""), '</ol>\n    <p class="hint">Hilft nichts davon? Unter „Kabel suchen“ dem Weg Stück für Stück folgen. Plandaten sind vom Modelljahr 1991 – vor dem Arbeiten nachmessen.</p>'));
  }
  function openWire(i) {
    const w = wires[i];
    if (!w) return;
    stack.push(() => openWire(i));
    show('<div class="eyebrow">Kabel'.concat(w.plan ? " · Plan ".concat(esc(w.plan)) : "", '</div>\n    <h2 class="g-title el-title">').concat(swatch(w.c), " ").concat(esc(colorName(w.c)), " · ").concat(esc(w.mm), " mm²</h2>\n    ").concat(w.unsure ? '<p class="el-tag">unsicher gelesen</p>' : "").concat(w.unk ? '<p class="el-tag">Ziel noch offen</p>' : "", "\n    <p>").concat(esc(w.what), '</p>\n    <div class="g-box"><h3>Weg des Kabels</h3><ol class="el-chain">').concat(wireStops(w).map((s) => "<li>".concat(esc(s), "</li>")).join(""), "</ol></div>\n    ").concat(w.note ? '<div class="g-box g-other"><h3>Prüfen</h3><p>'.concat(esc(w.note), "</p></div>") : "", '\n    <p class="hint">').concat(w.plan ? "Plan ".concat(esc(w.plan), " · ") : "", "Strompfad ").concat(esc(w.path || "–"), " · Modelljahr 1991. Farben können bei deinem Bus abweichen – vor dem Arbeiten nachmessen.</p>"));
  }
  var startFault = (id) => {
    stack.length = 0;
    openFault(id);
  };
  var startWire = (i) => {
    stack.length = 0;
    openWire(i);
  };
  function wiringFromObject(obj, saveWiring2) {
    const check2 = checkWiring(obj);
    if (!check2.ok) {
      toast(check2.error, "err");
      return;
    }
    openSheet({
      title: "Plandaten laden?",
      submitLabel: "Laden",
      body: '<p style="margin:0"><b>'.concat(esc(obj.title || "Plandaten"), '</b></p>\n      <p class="hint" style="margin:0">').concat(de(check2.counts.wires), " Kabel").concat(check2.counts.fuses ? " · ".concat(de(check2.counts.fuses), " Sicherungen") : "").concat(check2.counts.map ? " · mit Stromkarte" : "").concat(obj.createdAt ? " · erstellt ".concat(fmtDate(String(obj.createdAt).slice(0, 10))) : "", '</p>\n      <p style="margin:0">Die Plandaten bleiben nur auf diesem Gerät. Danach findest du unter Mehr den Punkt „Elektrik“. Deine übrigen Daten bleiben unverändert.</p>'),
      async onSubmit() {
        await saveWiring2(obj);
        toast("Plandaten geladen");
      }
    });
  }
  function removeWiringSheet(removeWiring2) {
    openSheet({
      title: "Plandaten entfernen?",
      submitLabel: "Entfernen",
      body: '<p style="margin:0">Die Kabel werden von diesem Gerät gelöscht und der Reiter „Elektrik“ verschwindet. Du kannst die Datei jederzeit wieder laden.</p>',
      async onSubmit() {
        await removeWiring2();
        toast("Plandaten entfernt");
      }
    });
  }

  // ../../t3-hub/js/views/daten.js
  var REMIND_DAYS = 30;
  var lastText = (iso2) => {
    const d = daysSince(iso2);
    if (d == null) return "Noch kein Backup erstellt.";
    if (d === 0) return "Letztes Backup: heute.";
    if (d === 1) return "Letztes Backup: gestern.";
    return "Letztes Backup: vor ".concat(d, " Tagen (").concat(fmtDate(iso2.slice(0, 10)), ").");
  };
  function dataCard(state2) {
    return '<section class="sec"><div class="sec-head"><h2>Daten</h2></div>\n    <div class="card list">\n      <button type="button" class="row row-btn" data-action="backup"><div class="t">Backup erstellen</div><div class="s">'.concat(lastText(state2.lastBackup), ' Die Datei am besten in iCloud Drive sichern.</div><div class="r"><span class="chip">Sichern</span></div></button>\n      <label class="row row-btn file-row"><div class="t">Backup wiederherstellen</div><div class="s">Ersetzt alle Daten auf diesem Gerät durch die Backup-Datei.</div><div class="r"><span class="chip">Datei</span></div><input type="file" id="restore-in"></label>\n      <label class="row row-btn file-row"><div class="t">Aus Road Trip übernehmen</div><div class="s">CSV-Export der App Road Trip einlesen. Doppelte Tankungen werden übersprungen.</div><div class="r"><span class="chip">CSV</span></div><input type="file" id="roadtrip-in" accept=".csv,text/csv,text/plain"></label>\n    </div>\n    <p class="hint">Deine Daten liegen nur auf diesem Gerät. Ohne Backup sind sie weg, wenn das iPhone verloren geht oder Safari die Website-Daten löscht.</p></section>');
  }
  function backupReminder(state2) {
    const hasData = state2.fuels.length || state2.log.length || state2.tours.length;
    const d = daysSince(state2.lastBackup);
    if (!hasData || d != null && d < REMIND_DAYS) return "";
    return '<section class="sec"><div class="card reminder"><div><div class="t">'.concat(d == null ? "Noch kein Backup" : "Letztes Backup vor ".concat(d, " Tagen"), '</div>\n    <div class="s">Sichere deine Daten als Datei, zum Beispiel in iCloud Drive.</div></div>\n    <button type="button" class="btn" data-action="backup">Sichern</button></div></section>');
  }
  async function createBackup(exportAll2, markBackup2, vehicleName) {
    const data2 = buildBackup(await exportAll2());
    const name = backupFileName(vehicleName);
    const blob = new Blob([JSON.stringify(data2)], { type: "application/json" });
    const file = new File([blob], name, { type: "application/json" });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        await markBackup2();
        toast("Backup erstellt");
        return;
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        toast("Backup abgebrochen", "info");
        return;
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1e4);
    await markBackup2();
    toast("Backup heruntergeladen");
  }
  async function restoreFromFile(file, restoreAll2, saveWiring2) {
    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch {
      toast("Die Datei konnte nicht gelesen werden", "err");
      return;
    }
    if (obj && obj.format === WIRING_FORMAT && saveWiring2) {
      wiringFromObject(obj, saveWiring2);
      return;
    }
    const check2 = checkBackup(obj);
    if (!check2.ok) {
      toast(check2.error, "err");
      return;
    }
    const c = check2.counts;
    const v = obj.vehicles[0];
    openSheet({
      title: "Backup wiederherstellen?",
      submitLabel: "Ersetzen",
      body: '<p style="margin:0">Backup von <b>'.concat(esc(v.name), "</b> vom ").concat(fmtDate(obj.exportedAt.slice(0, 10)), ':</p>\n      <p class="hint" style="margin:0">').concat(plural(c.fuels, "Tankung", "Tankungen"), " · ").concat(plural(c.log, "Serviceheft-Eintrag", "Serviceheft-Einträge"), " · ").concat(plural(c.tours, "Tour", "Touren"), " · ").concat(plural(c.services, "Wartungspunkt", "Wartungspunkte")).concat(c.files ? " · ".concat(plural(c.files, "Foto/Rechnung", "Fotos/Rechnungen")) : "").concat(c.guides ? " · ".concat(plural(c.guides, "eigene Anleitung", "eigene Anleitungen")) : "").concat(c.wiring ? " · Plandaten Elektrik" : "", '</p>\n      <p style="margin:0;color:var(--bad)">Alle Daten, die jetzt auf diesem Gerät sind, werden dabei ersetzt.</p>'),
      async onSubmit() {
        await restoreAll2(obj);
        toast("Backup wiederhergestellt");
      }
    });
  }
  async function roadTripFromFile(file, importRoadTrip2) {
    let parsed;
    try {
      parsed = fromRoadTrip(await file.text());
    } catch (err) {
      toast(err.message || "Die Datei konnte nicht gelesen werden", "err");
      return;
    }
    const tourList = parsed.tours.map((t) => '<label class="check"><input type="checkbox" name="tour" value="'.concat(esc(t.ref), '" checked><span>').concat(esc(t.name), '<br><span class="faint">').concat(fmtDate(t.from), " – ").concat(fmtDate(t.to), " · ").concat(de(t.endKm - t.startKm), " km</span></span></label>")).join("");
    openSheet({
      title: "Aus Road Trip übernehmen",
      submitLabel: "Übernehmen",
      body: '<p style="margin:0">Gefunden'.concat(parsed.vehicleName ? " für <b>".concat(esc(parsed.vehicleName), "</b>") : "", ": ").concat(plural(parsed.fuels.length, "Tankung", "Tankungen"), ", ").concat(plural(parsed.log.length, "Wartung", "Wartungen"), ", ").concat(plural(parsed.tours.length, "Tour", "Touren"), ".</p>\n      ").concat(parsed.skipped.length ? '<p class="hint" style="margin:0">Unvollständig und deshalb nicht übernommen: '.concat(esc(parsed.skipped.join(", ")), ". Touren brauchen einen End-Kilometerstand.</p>") : "", "\n      ").concat(tourList ? '<div class="field"><label>Welche Touren übernehmen?</label><div class="tour-pick">'.concat(tourList, '</div></div>\n      <p class="hint" style="margin:0">Tipp: Zeiträume wie „Sommer 2026“ sind keine echten Reisen. Die kannst du hier abwählen.</p>') : ""),
      async onSubmit(form) {
        const refs = [...form.querySelectorAll("input[name=tour]:checked")].map((x) => x.value);
        const r = await importRoadTrip2(parsed, refs);
        toast("".concat(plural(r.fuels, "Tankung", "Tankungen"), " übernommen").concat(r.duplicates ? ", ".concat(r.duplicates, " schon vorhanden") : ""));
      }
    });
  }

  // ../../t3-hub/js/views/install.js
  var isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  var isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  function installCard() {
    if (isStandalone()) {
      return '<section class="sec"><div class="card soon-card"><span class="label">Als App installiert</span>\n      <p>T3 Hub läuft vom Home-Bildschirm. Hier sind deine Daten am besten aufgehoben und die App funktioniert auch ohne Netz.</p></div></section>';
    }
    const steps = isIos() ? '<ol class="steps"><li>Unten in Safari auf <b>Teilen</b> tippen (Quadrat mit Pfeil).</li><li><b>Zum Home-Bildschirm</b> wählen, eventuell erst nach unten scrollen.</li><li>Auf <b>Hinzufügen</b> tippen.</li><li>T3 Hub vom Home-Bildschirm öffnen und dort unter <b>Mehr → Backup wiederherstellen</b> deine Backup-Datei laden.</li></ol>' : "<p>Im Browser-Menü „App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.</p>";
    return '<section class="sec"><div class="card soon-card install"><span class="label">Empfohlen</span><h3>Als App auf den Home-Bildschirm</h3>\n    '.concat(steps, '\n    <p class="hint" style="margin:0">Wichtig: Auf dem iPhone hat die App vom Home-Bildschirm einen eigenen Datenspeicher, getrennt von Safari. Deshalb dort einmal das Backup laden. Safari löscht Website-Daten außerdem, wenn eine Seite länger nicht geöffnet wurde. Die installierte App ist davon nicht betroffen.</p></div></section>');
  }

  // ../../t3-hub/js/logic/game.js
  var CAR = { w: 34, h: 58 };
  var KINDS = {
    loch: { w: 34, h: 22 },
    // Schlagloch
    pylone: { w: 22, h: 26 },
    ballen: { w: 30, h: 30 },
    // Strohballen
    kanister: { w: 20, h: 26, pickup: true }
  };
  var VMAX = 141;
  var VSTART = 50;
  var TANK = 60;
  var CONSUMPTION = 14;
  var KM_PER_PX = 4e-4;
  var PX_PER_KMH = 4.2;
  function rng(seed = Date.now()) {
    let s = seed >>> 0 || 1;
    return () => (s = s * 1664525 + 1013904223 >>> 0) / 4294967296;
  }
  function createGame(width, height, seed, bottom = 0) {
    const verge = Math.round(width * 0.08);
    return {
      width,
      height,
      verge,
      road: { left: verge, right: width - verge },
      car: { x: width / 2 - CAR.w / 2, y: height - bottom - CAR.h - 28, ...CAR },
      bottom,
      targetX: width / 2 - CAR.w / 2,
      things: [],
      speed: VSTART,
      km: 0,
      fuel: TANK * 0.6,
      time: 0,
      nextSpawn: 0,
      over: false,
      reason: "",
      rand: rng(seed),
      scroll: 0
    };
  }
  function hits(a, b, slack = 6) {
    return a.x + slack < b.x + b.w - slack && a.x + a.w - slack > b.x + slack && a.y + slack < b.y + b.h - slack && a.y + a.h - slack > b.y + slack;
  }
  function spawnRow(g) {
    const r = g.rand;
    const { left, right } = g.road;
    const gapW = CAR.w + 34;
    const gapX = left + r() * (right - left - gapW);
    const row2 = [];
    const n = 1 + Math.floor(r() * (g.speed > 100 ? 3 : 2));
    for (let i = 0; i < n; i++) {
      const kind = ["loch", "pylone", "ballen", "loch"][Math.floor(r() * 4)];
      const k = KINDS[kind];
      let x = left + r() * (right - left - k.w);
      if (x + k.w > gapX && x < gapX + gapW) x = x < gapX + gapW / 2 ? Math.max(left, gapX - k.w - 2) : Math.min(right - k.w, gapX + gapW + 2);
      row2.push({ kind, x, y: -k.h - r() * 30, w: k.w, h: k.h });
    }
    if (r() < (g.fuel < 15 ? 0.55 : 0.22)) {
      const k = KINDS.kanister;
      row2.push({ kind: "kanister", x: gapX + (gapW - k.w) / 2, y: -k.h - 70, w: k.w, h: k.h, pickup: true });
    }
    return row2;
  }
  function step(g, dt, targetX) {
    if (g.over) return [];
    const ev = [];
    dt = Math.min(dt, 0.05);
    g.time += dt;
    if (targetX != null) g.targetX = targetX;
    const maxX = g.road.right - g.car.w, minX = g.road.left;
    const want = Math.max(minX, Math.min(maxX, g.targetX));
    g.car.x += (want - g.car.x) * Math.min(1, dt * 9);
    g.speed = Math.min(VMAX, VSTART + g.time * 2.2);
    const dy = g.speed * PX_PER_KMH * dt;
    g.scroll = (g.scroll + dy) % 80;
    const dKm = dy * KM_PER_PX;
    g.km += dKm;
    g.fuel = Math.max(0, g.fuel - dKm * CONSUMPTION / 100 * 9);
    for (const t of g.things) t.y += dy;
    g.things = g.things.filter((t) => t.y < g.height + 40);
    g.nextSpawn -= dy;
    if (g.nextSpawn <= 0) {
      g.things.push(...spawnRow(g));
      g.nextSpawn = 200 + g.rand() * 100 - Math.min(80, (g.speed - VSTART) * 0.9);
    }
    for (const t of g.things) {
      if (!hits(g.car, t)) continue;
      if (t.pickup) {
        t.taken = true;
        g.fuel = Math.min(TANK, g.fuel + 15);
        ev.push("tank");
      } else {
        g.over = true;
        g.reason = t.kind;
        ev.push("crash");
        return ev;
      }
    }
    g.things = g.things.filter((t) => !t.taken);
    if (g.fuel <= 0) {
      g.over = true;
      g.reason = "leer";
      ev.push("leer");
    }
    return ev;
  }
  var reasonText = (r) => ({
    loch: "Ins Schlagloch – Achse hin.",
    pylone: "Pylone mitgenommen.",
    ballen: "Strohballen geknutscht – jetzt riecht der Bus nach Bauernhof.",
    leer: "Tank leer – der T3 säuft halt."
  })[r] || "Aus.";

  // ../../t3-hub/js/views/game.js
  var HS_KEY = "t3hub-game-best";
  var best = { get() {
    try {
      return +localStorage.getItem(HS_KEY) || 0;
    } catch {
      return 0;
    }
  }, set(v) {
    try {
      localStorage.setItem(HS_KEY, String(v));
    } catch {
    }
  } };
  var raf = 0;
  function closeGame() {
    var _a;
    cancelAnimationFrame(raf);
    (_a = document.getElementById("game-root")) == null ? void 0 : _a.remove();
    document.body.style.overflow = "";
  }
  function gameCard() {
    return '<section class="sec"><div class="card game-card"><div><h3>Pause machen?</h3><p class="hint" style="margin:4px 0 0">Schlaglochslalom: Weich mit dem T3 Schlaglöchern, Pylonen und Strohballen aus – und behalte den Tank im Blick.</p></div>\n    <button type="button" class="btn" data-action="open-game">Spielen</button></div></section>';
  }
  function openGame(seed) {
    closeGame();
    const root2 = document.createElement("div");
    root2.id = "game-root";
    root2.className = "game-full";
    root2.innerHTML = '<canvas id="game-cv" aria-label="Spielfeld"></canvas>\n    <div class="game-hud" id="game-hud"></div>\n    <button type="button" class="game-x" id="game-x" aria-label="Spiel schließen">✕</button>\n    <div class="game-panel" id="game-panel"></div>';
    document.body.appendChild(root2);
    document.body.style.overflow = "hidden";
    const cv = root2.querySelector("#game-cv");
    const ctx = cv.getContext("2d");
    const hud = root2.querySelector("#game-hud");
    const panel = root2.querySelector("#game-panel");
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    let W2 = 0, H2 = 0, PAD = 0, g = null, running = false, last = 0, finger = null, flash = 0;
    const size = () => {
      W2 = root2.clientWidth;
      H2 = root2.clientHeight;
      cv.width = W2 * dpr;
      cv.height = H2 * dpr;
      cv.style.width = W2 + "px";
      cv.style.height = H2 + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      PAD = Math.round(Math.max(120, H2 * 0.17));
    };
    size();
    g = createGame(W2, H2, seed, PAD);
    const showPanel = (html) => {
      panel.innerHTML = html;
      panel.hidden = false;
    };
    const start = () => {
      g = createGame(W2, H2, seed, PAD);
      panel.hidden = true;
      running = true;
      last = performance.now();
      loop(last);
    };
    const startPanel = () => showPanel('<div class="gp-title">Schlagloch&shy;slalom</div>\n    <p>Finger auf den Bildschirm und nach links oder rechts ziehen.<br>Weich Schlaglöchern, Pylonen und Strohballen aus. Sammel Benzinkanister ein – der T3 säuft.</p>\n    '.concat(best.get() ? '<p class="gp-best">Rekord: '.concat(de(best.get(), 1), " km</p>") : "", '\n    <button type="button" class="btn gp-go" id="gp-go">Losfahren</button>'));
    const overPanel = () => {
      const rec = g.km > best.get();
      if (rec) best.set(Math.round(g.km * 10) / 10);
      showPanel('<div class="gp-title">'.concat(g.reason === "leer" ? "Liegengeblieben" : "Aua!", "</div>\n      <p>").concat(reasonText(g.reason), '</p>\n      <p class="gp-score">').concat(de(g.km, 1), ' km</p>\n      <p class="gp-best">').concat(rec ? "Neuer Rekord!" : "Rekord: ".concat(de(best.get(), 1), " km"), '</p>\n      <button type="button" class="btn gp-go" id="gp-go">Nochmal</button>'));
    };
    const rr = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
    };
    function drawRoad() {
      const { left, right } = g.road;
      ctx.fillStyle = "#23251f";
      ctx.fillRect(0, 0, W2, H2);
      ctx.fillStyle = "#2c2f27";
      for (let y = -80 + g.scroll % 80; y < H2; y += 40) {
        ctx.fillRect(0, y, left - 4, 18);
        ctx.fillRect(right + 4, y + 20, W2 - right, 18);
      }
      ctx.fillStyle = "#34352f";
      ctx.fillRect(left, 0, right - left, H2);
      ctx.fillStyle = "#d8d0bc";
      ctx.fillRect(left + 4, 0, 3, H2);
      ctx.fillRect(right - 7, 0, 3, H2);
      ctx.fillStyle = "#f0a43a";
      const mid = (left + right) / 2 - 2;
      for (let y = -80 + g.scroll; y < H2; y += 80) ctx.fillRect(mid, y, 4, 40);
    }
    function drawCar(c) {
      const { x, y, w, h } = c;
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,.35)";
      rr(x + 3, y + 5, w, h, 7);
      ctx.fill();
      ctx.fillStyle = "#e9c24b";
      rr(x, y, w, h, 7);
      ctx.fill();
      ctx.fillStyle = "#f4e3b0";
      rr(x + 4, y + 14, w - 8, h - 22, 4);
      ctx.fill();
      ctx.fillStyle = "#1b1c19";
      rr(x + 4, y + 4, w - 8, 9, 3);
      ctx.fill();
      ctx.fillStyle = "#1b1c19";
      rr(x + 6, y + h - 7, w - 12, 4, 2);
      ctx.fill();
      ctx.fillStyle = "#c9a43a";
      ctx.fillRect(x + 6, y + 22, w - 12, 2);
      ctx.fillRect(x + 6, y + 34, w - 12, 2);
      ctx.fillStyle = "#fff6d8";
      ctx.fillRect(x + 3, y + 1, 6, 3);
      ctx.fillRect(x + w - 9, y + 1, 6, 3);
      ctx.fillStyle = "#1b1c19";
      ctx.fillRect(x - 3, y + 11, 3, 5);
      ctx.fillRect(x + w, y + 11, 3, 5);
      ctx.restore();
    }
    function drawThing(t) {
      const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
      if (t.kind === "loch") {
        ctx.fillStyle = "#4a4a42";
        ctx.beginPath();
        ctx.ellipse(cx, cy, t.w / 2, t.h / 2, 0, 0, 7);
        ctx.fill();
        ctx.fillStyle = "#141412";
        ctx.beginPath();
        ctx.ellipse(cx, cy + 1, t.w / 2 - 4, t.h / 2 - 4, 0, 0, 7);
        ctx.fill();
      } else if (t.kind === "pylone") {
        ctx.fillStyle = "#1b1c19";
        ctx.fillRect(t.x, t.y + 3, t.w, t.w);
        ctx.fillStyle = "#ee7d2b";
        ctx.beginPath();
        ctx.arc(cx, t.y + 3 + t.w / 2, t.w / 2 - 2, 0, 7);
        ctx.fill();
        ctx.strokeStyle = "#f6efdc";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, t.y + 3 + t.w / 2, t.w / 4, 0, 7);
        ctx.stroke();
      } else if (t.kind === "ballen") {
        ctx.fillStyle = "#c9a24a";
        ctx.beginPath();
        ctx.arc(cx, cy, t.w / 2, 0, 7);
        ctx.fill();
        ctx.strokeStyle = "#a5822f";
        ctx.lineWidth = 2;
        for (const r of [t.w / 2 - 4, t.w / 2 - 9]) {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, 7);
          ctx.stroke();
        }
        ctx.fillStyle = "#e3c46e";
        ctx.beginPath();
        ctx.arc(cx - 3, cy - 3, 3, 0, 7);
        ctx.fill();
      } else if (t.kind === "kanister") {
        ctx.fillStyle = "#c8392b";
        rr(t.x, t.y + 4, t.w, t.h - 4, 3);
        ctx.fill();
        ctx.fillStyle = "#8f2318";
        ctx.fillRect(t.x + 4, t.y, t.w - 10, 6);
        ctx.fillStyle = "#f6efdc";
        ctx.font = "700 13px system-ui";
        ctx.textAlign = "center";
        ctx.fillText("+", cx, cy + 6);
      }
    }
    function drawPad() {
      const y = H2 - PAD;
      ctx.fillStyle = "#0f100e";
      ctx.fillRect(0, y, W2, PAD);
      ctx.fillStyle = "#3a3b36";
      ctx.fillRect(0, y, W2, 1);
      const cx = g.car.x + g.car.w / 2;
      ctx.fillStyle = "rgba(240,164,58,.18)";
      rr(cx - 34, y + 18, 68, PAD - 48, 14);
      ctx.fill();
      ctx.fillStyle = "#f0a43a";
      ctx.fillRect(cx - 1, y + 10, 2, 8);
      ctx.fillStyle = "#8b8576";
      ctx.font = "600 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("←  hier mit dem Finger lenken  →", W2 / 2, H2 - 16 - Math.max(0, PAD - 140) / 2);
    }
    function draw2() {
      drawRoad();
      for (const t of g.things) drawThing(t);
      drawCar(g.car);
      drawPad();
      if (flash > 0) {
        ctx.fillStyle = "rgba(240,164,58,".concat(flash, ")");
        ctx.fillRect(0, 0, W2, H2);
        flash = Math.max(0, flash - 0.04);
      }
      const pct = g.fuel / TANK;
      hud.innerHTML = "<span><b>".concat(de(g.km, 1), "</b> km</span><span><b>").concat(Math.round(g.speed), '</b> km/h</span>\n      <span class="tank ').concat(pct < 0.2 ? "low" : "", '">Tank <i><em style="width:').concat(Math.round(pct * 100), '%"></em></i></span>');
    }
    function loop(now) {
      if (!running) return;
      const dt = (now - last) / 1e3;
      last = now;
      const ev = step(g, dt, finger);
      if (ev.includes("tank")) flash = 0.25;
      draw2();
      if (g.over) {
        running = false;
        setTimeout(overPanel, 350);
        return;
      }
      raf = requestAnimationFrame(loop);
    }
    const aim = (clientX) => {
      finger = clientX - root2.getBoundingClientRect().left - g.car.w / 2;
    };
    cv.addEventListener("pointerdown", (e) => {
      aim(e.clientX);
      try {
        cv.setPointerCapture(e.pointerId);
      } catch {
      }
    });
    cv.addEventListener("pointermove", (e) => {
      if (e.buttons || e.pointerType === "touch") aim(e.clientX);
    });
    root2.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") finger = g.car.x - 40;
      if (e.key === "ArrowRight") finger = g.car.x + 40;
    });
    root2.tabIndex = -1;
    root2.focus();
    panel.addEventListener("click", (e) => {
      if (e.target.closest("#gp-go")) start();
    });
    root2.querySelector("#game-x").onclick = closeGame;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && running) {
        running = false;
        showPanel('<div class="gp-title">Pause</div><button type="button" class="btn gp-go" id="gp-resume">Weiterfahren</button>');
        panel.querySelector("#gp-resume").onclick = () => {
          panel.hidden = true;
          running = true;
          last = performance.now();
          loop(last);
        };
      }
    }, { once: false });
    draw2();
    startPanel();
    return { state: () => g, draw: draw2 };
  }

  // ../../t3-hub/js/views/about.js
  var ANBIETER = {
    name: "Niklaas Max Wilde",
    strasse: "Hannoversche Straße 1",
    ort: "10115 Berlin",
    mail: "nick.wilde@ymail.com"
  };
  function aboutCard() {
    return '<section class="sec"><div class="sec-head"><h2>Über T3 Hub</h2></div>\n    <div class="card about">\n      <details><summary>Deine Daten</summary>\n        <p>Alles, was du einträgst – Tankungen, Serviceheft, Fotos, Touren –, wird <b>nur auf diesem Gerät</b> gespeichert. Es gibt kein Konto und keinen Server, der deine Daten sammelt. Auch wir sehen sie nicht.</p>\n        <p>Die App stellt nur in diesen Fällen eine Verbindung ins Internet her:</p>\n        <ul>\n          <li><b>Laden der App</b> von GitHub Pages (GitHub Inc.). Dabei sieht GitHub wie jede Webseite deine IP-Adresse.</li>\n          <li><b>Karten</b> bei Touren und Stellplätzen: Kartenbilder kommen von OpenStreetMap.</li>\n          <li><b>Ortssuche und Ortsnamen</b> bei Stellplätzen: Die Suche bzw. die Koordinaten gehen an OpenStreetMap (Nominatim).</li>\n        </ul>\n        <p>Den Standort fragt die App nur, wenn du „Hier stehen wir“ antippst. Es gibt keine Werbung, kein Tracking und keine Analyse-Werkzeuge. Schriften liegen in der App selbst.</p>\n        <p>Weil die Daten nur hier liegen: Mach regelmäßig ein Backup (unter „Daten“). Wenn du die App löschst oder den Browser-Speicher leerst, sind sie sonst weg.</p>\n      </details>\n      <details id="impressum"><summary>Impressum</summary>\n        <p><b>Angaben gemäß § 5 Digitale-Dienste-Gesetz (DDG)</b></p>\n        <p>'.concat(ANBIETER.name, "<br>").concat(ANBIETER.strasse, "<br>").concat(ANBIETER.ort, '</p>\n        <p><b>Kontakt:</b> <a href="mailto:').concat(ANBIETER.mail, '">').concat(ANBIETER.mail, '</a></p>\n        <p>T3 Hub ist ein privates, nicht kommerzielles Projekt.</p>\n      </details>\n      <details id="datenschutz"><summary>Datenschutzerklärung</summary>\n        <p><b>Verantwortlich</b> ist ').concat(ANBIETER.name, ", ").concat(ANBIETER.strasse, ", ").concat(ANBIETER.ort, ', <a href="mailto:').concat(ANBIETER.mail, '">').concat(ANBIETER.mail, "</a>.</p>\n        <p><b>Deine Eingaben.</b> Fahrzeugdaten, Tankungen, Serviceheft, Fotos, Rechnungen und Touren speichert die App ausschließlich im Speicher deines Geräts (Browser-Datenbank). Sie werden nicht an uns oder an einen Server übertragen. Wir haben keinen Zugriff darauf und können sie nicht wiederherstellen. Löschen kannst du sie jederzeit selbst, zum Beispiel über die App-Einstellungen deines Geräts oder indem du die App entfernst.</p>\n        <p><b>Laden der App.</b> Die App wird über GitHub Pages ausgeliefert (GitHub Inc., USA). Dabei verarbeitet GitHub technisch notwendige Daten wie deine IP-Adresse. Weitere Informationen stehen in der Datenschutzerklärung von GitHub.</p>\n        <p><b>Karten und Ortssuche.</b> Zeigst du bei Touren Karten oder Stellplätze an, werden Kartenbilder von OpenStreetMap geladen (OpenStreetMap Foundation, Großbritannien). Dabei wird deine IP-Adresse übertragen. Bei der Ortssuche und beim Benennen eines Stellplatzes gehen der eingegebene Suchbegriff oder die Koordinaten an den Dienst Nominatim von OpenStreetMap. Öffnest du einen Stellplatz in Apple Karten, gilt dafür die Datenschutzerklärung von Apple. Diese Verbindungen entstehen nur, wenn du die jeweilige Funktion benutzt.</p>\n        <p><b>Standort.</b> Die App fragt deinen Standort nur, wenn du „Hier stehen wir“ antippst. Er wird auf deinem Gerät verarbeitet und nur für die Ortssuche (siehe oben) weitergegeben.</p>\n        <p><b>Was es nicht gibt.</b> Keine Konten, keine Cookies zu Werbe- oder Analysezwecken, kein Tracking und keine Werbung. Die Schriften liegen in der App selbst, es werden keine Schriften von Drittanbietern nachgeladen.</p>\n        <p><b>Deine Rechte.</b> Du hast das Recht auf Auskunft, Berichtigung, Löschung und Einschränkung der Verarbeitung deiner personenbezogenen Daten sowie auf Widerspruch. Da die App deine Eingaben nicht an uns übermittelt, können wir nur Anfragen zu Daten beantworten, die wir selbst haben, etwa deine Nachrichten an die oben genannte E-Mail-Adresse. Du kannst dich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel bei der Berliner Beauftragten für Datenschutz und Informationsfreiheit.</p>\n      </details>\n      <details><summary>Anleitungen – bitte lesen</summary>\n        <p>Die Anleitungen sind eine Hilfe für erfahrene Schrauber, kein Ersatz für ein Reparaturhandbuch oder eine Werkstatt. Werte sind gekennzeichnet: „geprüft“ (mit einem Reparaturhandbuch abgeglichen), „laut …“ (aus der genannten Quelle) oder „ungeprüft“.</p>\n        <p>Arbeiten an Bremsen, Lenkung und Fahrwerk sind sicherheitsrelevant. Wenn du unsicher bist, lass sie von einer Fachwerkstatt machen. Du arbeitest auf eigene Verantwortung; für Schäden durch fehlerhafte Angaben wird keine Haftung übernommen, soweit das gesetzlich zulässig ist.</p>\n      </details>\n      <details><summary>Quellen und Lizenzen</summary>\n        <ul>\n          <li><b>T3-Pedia</b> (t3-pedia.de): Fakten und Werte, Texte unter CC BY-SA 3.0. Die Anleitungen in T3 Hub sind eigene Texte.</li>\n          <li><b>Reparaturhandbücher</b> „So wird’s gemacht“ (Etzold, Delius Klasing) und „Jetzt helfe ich mir selbst“ (Korp, Motorbuch Verlag): zum Prüfen von Werten. Es wurden nur Zahlen übernommen, keine Texte oder Abbildungen.</li>\n          <li><b>Foren</b> (TheSamba, Club 80-90, GoWesty, Van Café): Erfahrungswerte, jeweils gekennzeichnet.</li>\n          <li><b>Kartendaten</b> © OpenStreetMap-Mitwirkende, ODbL.</li>\n          <li><b>Leaflet</b> (Karte zum Zoomen), BSD-2-Lizenz.</li>\n          <li><b>Schrift Barlow</b> von Jeremy Tribby, SIL Open Font License 1.1.</li>\n        </ul>\n        <p>T3 Hub ist ein privates Projekt und hat nichts mit der Volkswagen AG zu tun. „VW“ und „Volkswagen“ sind Marken der Volkswagen AG.</p>\n      </details>\n    </div></section>");
  }

  // ../../t3-hub/js/logic/feedback.js
  var FEEDBACK_KINDS = ["Fehler", "Idee", "Unklar", "Lob"];
  function deviceText(ua = "", standalone = false) {
    let dev = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Gerät";
    const ios = ua.match(/OS (\d+)[_.](\d+)/);
    const and = ua.match(/Android (\d+(?:\.\d+)?)/);
    if ((dev === "iPhone" || dev === "iPad") && ios) dev += " · iOS ".concat(ios[1], ".").concat(ios[2]);
    if (dev === "Android" && and) dev += " ".concat(and[1]);
    return "".concat(dev, " · ").concat(standalone ? "als App" : "im Browser");
  }
  function feedbackText({ kind, text, where, version, device }) {
    return ["T3 Hub – ".concat(kind), where ? "Wo: ".concat(where) : "", "", text.trim(), "", "(Version ".concat(version, " · ").concat(device, ")")].filter((l, i, a) => l !== "" || a[i - 1] !== "" && i > 0).join("\n").trim();
  }

  // ../../t3-hub/js/views/feedback.js
  var AREAS = ["Home", "Serviceheft", "Anleitungen", "Tanken", "Touren", "Mehr", "Einrichtung", "Sonstiges"];
  function feedbackCard() {
    return '<section class="sec"><div class="card soon-card"><span class="label">Testphase</span><h3>Feedback geben</h3>\n    <p>Etwas klappt nicht, ist unklar oder du hast eine Idee? Schreib es kurz auf und schick es per WhatsApp, Mail oder SMS an die Person, die dir T3 Hub empfohlen hat.</p>\n    <button type="button" class="btn" data-action="feedback" style="justify-self:start">Feedback schreiben</button></div></section>';
  }
  function feedbackSheet(version) {
    let kind = FEEDBACK_KINDS[0];
    openSheet({
      title: "Feedback",
      submitLabel: "Teilen …",
      body: '\n      <div class="field"><label>Worum geht\'s?</label><div class="chips" id="fb-kinds">'.concat(FEEDBACK_KINDS.map((k) => '<button type="button" class="chip-btn" data-kind="'.concat(esc(k), '" aria-pressed="').concat(k === kind, '">').concat(esc(k), "</button>")).join(""), '</div></div>\n      <div class="field"><label for="fb-where">Wo in der App?</label><select id="fb-where" name="where"><option value="">–</option>').concat(AREAS.map((a) => "<option>".concat(a, "</option>")).join(""), '</select></div>\n      <div class="field"><label for="fb-text">Was ist passiert bzw. was wünschst du dir?</label><textarea id="fb-text" name="text" rows="5" placeholder="z. B. Beim Speichern einer Tankung kommt eine Fehlermeldung …"></textarea></div>\n      <p class="hint" style="margin:0">Mitgeschickt werden nur die App-Version und die Geräteart (z. B. „iPhone · als App“). Keine Daten aus deinem Bordbuch.</p>'),
      onReady(form) {
        form.querySelector("#fb-kinds").addEventListener("click", (e) => {
          const b = e.target.closest("[data-kind]");
          if (!b) return;
          kind = b.dataset.kind;
          form.querySelectorAll("[data-kind]").forEach((x) => x.setAttribute("aria-pressed", x === b));
        });
      },
      async onSubmit(form) {
        const text = form.elements.text.value.trim();
        if (!text) return "Bitte kurz beschreiben, worum es geht.";
        const msg = feedbackText({ kind, text, where: form.elements.where.value, version, device: deviceText(navigator.userAgent, isStandalone()) });
        try {
          if (navigator.share) {
            await navigator.share({ text: msg });
            toast("Danke für dein Feedback!");
            return;
          }
        } catch (err) {
          if (err && err.name === "AbortError") return "Teilen abgebrochen – du kannst es nochmal versuchen.";
        }
        try {
          await navigator.clipboard.writeText(msg);
          toast("Text kopiert – jetzt z. B. in WhatsApp einfügen");
        } catch {
          return "Teilen geht auf diesem Gerät nicht. Bitte den Text abschreiben.";
        }
      }
    });
  }

  // ../../t3-hub/js/views/stromkarte.js
  var NS = "http://www.w3.org/2000/svg";
  var COLORS = { ge: "#e8c21b", ws: "#f4f4f4", ro: "#d23b2a", li: "#8a4fc4", bl: "#2f6fd1", gr: "#8b8b8b", gn: "#2f9a4c", br: "#8a5a2e", sw: "#111" };
  var KL = { 30: "Dauerplus (Klemme 30)", 15: "Zündungsplus (Klemme 15)", X: "Entlastung (Klemme X)", 31: "Masse (Klemme 31)", 50: "Startsignal (Klemme 50)", 58: "Licht (Klemme 56/58)", sig: "Signal" };
  var FILTERS = [["30", "Dauerplus"], ["15", "Zündung"], ["31", "Masse"], ["58", "Licht"], ["sig", "Signale"]];
  var area2 = "alle";
  var mk = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  var swatch2 = (c) => {
    const [a, b] = String(c).split("/");
    const ca = COLORS[a] || "#888";
    const bg = b && COLORS[b] ? "linear-gradient(180deg,".concat(ca, " 0 35%,").concat(COLORS[b], " 35% 65%,").concat(ca, " 65%)") : ca;
    return '<span class="sk-sw" style="background:'.concat(bg, '" aria-hidden="true"></span>');
  };
  function closeStromkarte() {
    var _a;
    (_a = document.getElementById("sk-root")) == null ? void 0 : _a.remove();
    document.body.style.overflow = "";
  }
  function openStromkarte(map) {
    var _a, _b, _c, _d, _e, _f;
    closeStromkarte();
    const N = Object.fromEntries(map.nodes.map((n) => [n.id, n]));
    const W2 = map.wires.map((w, i) => ({ ...w, i }));
    const areas = ((_a = map.areas) == null ? void 0 : _a.length) ? map.areas : [{ id: "alle", label: "Alle" }];
    const full = { x: 0, y: 0, w: ((_b = map.view) == null ? void 0 : _b.w) || 2100, h: ((_c = map.view) == null ? void 0 : _c.h) || 1e3 };
    const root2 = document.createElement("div");
    root2.id = "sk-root";
    root2.className = "sk";
    root2.innerHTML = '\n    <div class="sk-top"><button type="button" class="btn ghost" id="sk-close">Schließen</button>\n      <input type="search" id="sk-q" placeholder="Suchen: S19, Zündspule, gelb …" autocomplete="off" aria-label="Bauteil oder Kabel suchen"></div>\n    <div class="sk-areas" role="tablist" aria-label="Bereiche">'.concat(areas.map((a) => '<button type="button" role="tab" data-sk-area="'.concat(esc(a.id), '" aria-selected="').concat(a.id === area2, '">').concat(esc(a.label), "</button>")).join(""), '</div>\n    <div class="sk-filters">').concat(FILTERS.map(([k, l]) => '<button type="button" data-sk-kl="'.concat(k, '" aria-pressed="false">').concat(l, "</button>")).join(""), '</div>\n    <div class="sk-map" id="sk-map"><svg id="sk-svg" role="img" aria-label="Bus von oben mit Bauteilen und Kabeln"><g id="sk-bg"></g><g id="sk-wires"></g><g id="sk-nodes"></g></svg>\n      <div class="sk-zoom"><button type="button" id="sk-zin" aria-label="Hineinzoomen">+</button><button type="button" id="sk-zout" aria-label="Herauszoomen">−</button><button type="button" id="sk-zfit" aria-label="Ganzen Bereich zeigen">⤢</button></div></div>\n    <div class="sk-panel" id="sk-panel" aria-live="polite"></div>');
    document.body.appendChild(root2);
    document.body.style.overflow = "hidden";
    const svg = root2.querySelector("#sk-svg"), mapEl = root2.querySelector("#sk-map"), panel = root2.querySelector("#sk-panel");
    const bg = root2.querySelector("#sk-bg");
    (((_d = map.bg) == null ? void 0 : _d.rects) || []).forEach(([cls, x, y, w, h, rx]) => mk("rect", { class: "sk-" + cls, x, y, width: w, height: h, rx }, bg));
    (((_e = map.bg) == null ? void 0 : _e.paths) || []).forEach(([cls, d]) => mk("path", { class: "sk-" + cls, d }, bg));
    (((_f = map.bg) == null ? void 0 : _f.labels) || []).forEach(([t, x, y, s]) => {
      const e = mk("text", { class: "sk-label", x, y }, bg);
      e.textContent = t;
      if (s) e.style.fontSize = s + "px";
    });
    const ks = pairIndex(W2);
    const wiresG = root2.querySelector("#sk-wires");
    W2.forEach((w, i) => {
      const d = wirePath(w.pts.map((p) => N[p]), ks[i]), sw = wireWidth(w.mm);
      const [c1, c2] = String(w.c).split("/");
      const g = mk("g", { class: "sk-wire", "data-w": i }, wiresG);
      mk("path", { class: "edge", d, "stroke-width": sw + 4 }, g);
      mk("path", { class: "base", d, stroke: COLORS[c1] || "#888", "stroke-width": sw }, g);
      if (c2) mk("path", { class: "base", d, stroke: COLORS[c2] || "#888", "stroke-width": Math.max(2, sw * 0.38), "stroke-dasharray": "14 10" }, g);
      mk("path", { class: "hit", d }, g);
      w.el = g;
    });
    const nodesG = root2.querySelector("#sk-nodes");
    map.nodes.forEach((n) => {
      const g = mk("g", { class: "sk-node " + (n.k || "part"), "data-n": n.id, transform: "translate(".concat(n.x, " ").concat(n.y, ")") }, nodesG);
      if (n.k === "plug") mk("rect", { class: "shape", x: -11, y: -11, width: 22, height: 22, transform: "rotate(45)" }, g);
      else if (n.k === "ground") mk("path", { class: "shape", d: "M -15 -10 L 15 -10 L 0 14 Z" }, g);
      else if (n.k === "fuse") mk("rect", { class: "shape", x: -14, y: -14, width: 28, height: 28, rx: 4 }, g);
      else mk("circle", { class: "shape", r: 22 }, g);
      if (!n.k) {
        const c = mk("text", { class: "code", "text-anchor": "middle", y: 5 }, g);
        c.textContent = n.code.length > 4 ? n.code.slice(0, 3) : n.code;
      }
      const l = mk("text", { "text-anchor": "middle", y: n.k ? 30 : 42 }, g);
      l.textContent = n.k === "ground" ? "Masse ".concat(n.code) : n.k ? n.code : n.short || n.name.split(" (")[0];
      n.el = g;
    });
    let view = { ...full };
    const setView = () => svg.setAttribute("viewBox", "".concat(view.x, " ").concat(view.y, " ").concat(view.w, " ").concat(view.h));
    const ratio = () => {
      const r = mapEl.getBoundingClientRect();
      return r.width / Math.max(r.height, 1);
    };
    const toWorld = (cx, cy) => {
      const r = svg.getBoundingClientRect(), s = Math.max(view.w / r.width, view.h / r.height);
      return { x: view.x - (r.width * s - view.w) / 2 + (cx - r.left) * s, y: view.y - (r.height * s - view.h) / 2 + (cy - r.top) * s, s };
    };
    const zoomAt = (cx, cy, f) => {
      const p = toWorld(cx, cy), nw = Math.min(full.w * 1.3, Math.max(200, view.w * f)), k = nw / view.w;
      view = { x: p.x - (p.x - view.x) * k, y: p.y - (p.y - view.y) * k, w: nw, h: view.h * k };
      setView();
    };
    const fit = () => {
      const ids = [...visibleIn(map, area2).nodes];
      view = (area2 === "alle" ? null : fitBox(ids.map((id) => N[id]), ratio(), 110)) || { ...full };
      setView();
    };
    const focusNode = (id) => {
      const n = N[id], w = 800, h = w / ratio();
      view = { x: n.x - w / 2, y: n.y - h / 2, w, h };
      setView();
    };
    let sel = null, kl = null, history2 = [];
    function apply() {
      const vis = visibleIn(map, area2);
      const on = /* @__PURE__ */ new Set(), lit = /* @__PURE__ */ new Set();
      if ((sel == null ? void 0 : sel.type) === "node") {
        W2.forEach((w) => {
          if (vis.wires.has(w.i) && w.pts.includes(sel.id)) {
            on.add(w.i);
            w.pts.forEach((p) => lit.add(p));
          }
        });
        lit.add(sel.id);
      }
      if ((sel == null ? void 0 : sel.type) === "wire") {
        on.add(sel.i);
        W2[sel.i].pts.forEach((p) => lit.add(p));
      }
      if ((sel == null ? void 0 : sel.type) === "search") {
        sel.wires.forEach((i) => {
          on.add(i);
          W2[i].pts.forEach((p) => lit.add(p));
        });
        sel.nodes.forEach((id) => lit.add(id));
      }
      const active = !!sel;
      W2.forEach((w) => {
        const shown = vis.wires.has(w.i), klOk = !kl || w.kl === kl;
        w.el.classList.toggle("hide", !shown);
        w.el.classList.toggle("dim", active ? !(on.has(w.i) && klOk) : !klOk);
        w.el.classList.toggle("on", active && on.has(w.i));
      });
      map.nodes.forEach((n) => {
        n.el.classList.toggle("hide", !vis.nodes.has(n.id));
        let l = active ? lit.has(n.id) : true;
        if (!active && kl) l = W2.some((w) => vis.wires.has(w.i) && w.kl === kl && w.pts.includes(n.id));
        n.el.classList.toggle("dim", !l);
        n.el.classList.toggle("sel", (sel == null ? void 0 : sel.type) === "node" && sel.id === n.id);
      });
    }
    const wireItem = (w, from) => {
      const other = from ? N[w.pts[0] === from ? w.pts[w.pts.length - 1] : w.pts[0]] : null;
      const title = other ? other.k === "ground" ? "Masse ".concat(other.code, " · ").concat(other.name) : other.name : w.b;
      return '<button type="button" class="sk-item" data-sk-wire="'.concat(w.i, '">').concat(swatch2(w.c), '<span class="t">').concat(esc(title), '</span>\n      <span class="s">').concat(esc(colorName(w.c)), " · ").concat(esc(w.mm), " mm² · ").concat(esc(KL[w.kl] || "")).concat(w.note || w.unsure || w.unk ? ' · <b class="el-warn">prüfen</b>' : "", "</span></button>");
    };
    const nodeItem = (id) => '<button type="button" class="sk-item" data-sk-node="'.concat(esc(id), '"><span class="sk-sw sk-dot" aria-hidden="true"></span><span class="t">').concat(esc(N[id].name), '</span><span class="s">').concat(esc(N[id].code), "</span></button>");
    const back = () => history2.length ? '<button type="button" class="sk-back" data-sk-back>‹ Zurück</button>' : "";
    const areaLabel = () => {
      var _a2;
      return ((_a2 = areas.find((a) => a.id === area2)) == null ? void 0 : _a2.label) || "";
    };
    function showStart2() {
      const vis = visibleIn(map, area2);
      const count = {};
      W2.filter((w) => vis.wires.has(w.i)).forEach((w) => w.pts.forEach((p) => {
        if (!N[p].k) count[p] = (count[p] || 0) + 1;
      }));
      const top = Object.keys(count).sort((a, b) => count[b] - count[a]).slice(0, 5);
      panel.innerHTML = '<p class="hint">Tipp ein Bauteil oder Kabel an. Zwei Finger zum Zoomen, ein Finger zum Verschieben. '.concat(esc(areaLabel()), ": ").concat(vis.wires.size, ' Kabel.</p>\n      <div class="sk-list">').concat(top.map(nodeItem).join(""), "</div>");
    }
    function showNode(id) {
      const n = N[id], vis = visibleIn(map, area2);
      const all = W2.filter((w) => w.pts.includes(id)), list2 = all.filter((w) => vis.wires.has(w.i));
      const type = n.k === "plug" ? "Stecker" : n.k === "ground" ? "Massepunkt" : n.k === "fuse" ? "Sicherung" : "Bauteil";
      panel.innerHTML = "".concat(back(), '<div class="label">').concat(type, " · ").concat(esc(n.code), "</div><h3>").concat(esc(n.name), "</h3>").concat(n.info ? "<p>".concat(esc(n.info), "</p>") : "", '\n      <div class="label">').concat(list2.length, " Kabel").concat(area2 !== "alle" ? " in „".concat(esc(areaLabel()), "“") : "", '</div><div class="sk-list">').concat(list2.map((w) => wireItem(w, id)).join(""), "</div>\n      ").concat(all.length > list2.length ? '<p class="hint">'.concat(all.length - list2.length, ' weitere in anderen Bereichen. <button type="button" class="sk-back" data-sk-all>Alle zeigen</button></p>') : "");
    }
    function showWire(i) {
      const w = W2[i];
      panel.innerHTML = "".concat(back(), '<div class="label">Kabel · Plan ').concat(esc(w.plan), " · ").concat(esc(KL[w.kl] || ""), '</div>\n      <h3 class="sk-wt">').concat(swatch2(w.c), " ").concat(esc(colorName(w.c)), " · ").concat(esc(w.mm), " mm²</h3>\n      ").concat(w.unsure ? '<p class="el-tag">unsicher gelesen</p>' : "").concat(w.unk ? '<p class="el-tag">Ziel offen</p>' : "", "\n      <p>").concat(esc(w.what), '</p>\n      <ol class="el-chain"><li>').concat(esc(w.a), "</li>").concat(w.pts.slice(1, -1).map((p) => "<li>".concat(esc(N[p].code), " · ").concat(esc(N[p].name), "</li>")).join(""), "<li>").concat(esc(w.b), "</li></ol>\n      ").concat(w.note ? '<p class="sk-note"><b>Prüfen:</b> '.concat(esc(w.note), "</p>") : "", '\n      <div class="sk-list">').concat([...new Set(w.pts)].map(nodeItem).join(""), '</div>\n      <p class="hint">Modelljahr 1991 – vor dem Arbeiten nachmessen.</p>');
    }
    function select(s, push2 = true) {
      if (push2 && sel) history2.push(sel);
      sel = s;
      if (!s) {
        history2 = [];
        showStart2();
      } else if (s.type === "node") showNode(s.id);
      else if (s.type === "wire") showWire(s.i);
      panel.scrollTop = 0;
      apply();
    }
    root2.querySelector("#sk-close").onclick = closeStromkarte;
    root2.querySelector(".sk-areas").addEventListener("click", (e) => {
      const b = e.target.closest("[data-sk-area]");
      if (!b) return;
      area2 = b.dataset.skArea;
      root2.querySelectorAll("[data-sk-area]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
      root2.querySelector("#sk-q").value = "";
      history2 = [];
      sel = null;
      fit();
      showStart2();
      apply();
    });
    root2.querySelector(".sk-filters").addEventListener("click", (e) => {
      const b = e.target.closest("[data-sk-kl]");
      if (!b) return;
      kl = kl === b.dataset.skKl ? null : b.dataset.skKl;
      root2.querySelectorAll("[data-sk-kl]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.skKl === kl)));
      apply();
    });
    root2.querySelector("#sk-q").addEventListener("input", (e) => {
      const q = e.target.value.trim();
      if (!q) {
        select(null, false);
        return;
      }
      const r = searchMap(map, q, area2, colorName);
      history2 = [];
      sel = { type: "search", ...r };
      panel.innerHTML = '<div class="label">Suche</div><h3>'.concat(r.nodes.length + r.wires.length ? "".concat(r.nodes.length, " Bauteile, ").concat(r.wires.length, " Kabel") : "Nichts gefunden", '</h3>\n      <div class="sk-list">').concat(r.nodes.map(nodeItem).join("")).concat(r.wires.map((i) => wireItem(W2[i])).join(""), "</div>\n      ").concat(area2 !== "alle" ? '<p class="hint">Gesucht wird nur in „'.concat(esc(areaLabel()), "“. Für alles den Reiter „Alle“ wählen.</p>") : "");
      apply();
    });
    panel.addEventListener("click", (e) => {
      const w = e.target.closest("[data-sk-wire]");
      if (w) {
        select({ type: "wire", i: +w.dataset.skWire });
        return;
      }
      const n = e.target.closest("[data-sk-node]");
      if (n) {
        select({ type: "node", id: n.dataset.skNode });
        focusNode(n.dataset.skNode);
        return;
      }
      if (e.target.closest("[data-sk-all]")) {
        area2 = "alle";
        root2.querySelectorAll("[data-sk-area]").forEach((x) => x.setAttribute("aria-selected", String(x.dataset.skArea === "alle")));
        if ((sel == null ? void 0 : sel.type) === "node") showNode(sel.id);
        apply();
        return;
      }
      if (e.target.closest("[data-sk-back]")) select(history2.pop() || null, false);
    });
    const ptrs = /* @__PURE__ */ new Map();
    let moved = 0, pinch = null, down = null;
    mapEl.addEventListener("wheel", (e) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, Math.exp(e.deltaY * 15e-4));
    }, { passive: false });
    mapEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".sk-zoom")) return;
      mapEl.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      down = e.target;
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    mapEl.addEventListener("pointermove", (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const prev = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 2 && pinch) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinch / d);
        pinch = d;
        moved += 10;
        return;
      }
      const s = toWorld(0, 0).s, dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      moved += Math.abs(dx) + Math.abs(dy);
      view.x -= dx * s;
      view.y -= dy * s;
      setView();
    });
    const end = (e) => {
      var _a2, _b2;
      if (!ptrs.has(e.pointerId)) return;
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (moved < 8 && down && !ptrs.size) {
        const n = (_a2 = down.closest) == null ? void 0 : _a2.call(down, "[data-n]"), w = (_b2 = down.closest) == null ? void 0 : _b2.call(down, "[data-w]");
        if (n) select({ type: "node", id: n.dataset.n });
        else if (w) select({ type: "wire", i: +w.dataset.w });
        else if (sel) {
          root2.querySelector("#sk-q").value = "";
          select(null, false);
        }
      }
      if (!ptrs.size) down = null;
    };
    mapEl.addEventListener("pointerup", end);
    mapEl.addEventListener("pointercancel", end);
    const center = () => {
      const r = mapEl.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    };
    root2.querySelector("#sk-zin").onclick = () => zoomAt(...center(), 0.7);
    root2.querySelector("#sk-zout").onclick = () => zoomAt(...center(), 1.4);
    root2.querySelector("#sk-zfit").onclick = fit;
    fit();
    showStart2();
    apply();
  }

  // ../../t3-hub/js/views/km.js
  function kmSheet(current3, setKmNow2) {
    openSheet({
      title: "Kilometerstand eintragen",
      body: '<div class="field"><label for="km-now">Tacho heute</label>\n        <input id="km-now" name="km" inputmode="numeric" autocomplete="off" placeholder="z. B. '.concat(de(Math.max(current3, 0) + 350), '"></div>\n      <p class="hint" style="margin:0">Bisher bekannt: ').concat(current3 ? "".concat(de(current3), " km") : "noch kein Stand", ". Ohne Tankung eintragen, damit die Fälligkeiten stimmen, zum Beispiel vor einer Reise oder einem Service.</p>"),
      async onSubmit(form, { confirmed }) {
        const r = checkKm(form.km.value, current3);
        if (r.error) return r.error;
        if (r.warnings && !confirmed) return { warnings: r.warnings };
        await setKmNow2(r.km, todayIso());
        toast("".concat(de(r.km), " km eingetragen"));
      },
      onReady(form) {
        setTimeout(() => form.km.focus(), 50);
      }
    });
  }

  // ../../t3-hub/js/logic/start.js
  var experienceOf = (vehicle) => (vehicle == null ? void 0 : vehicle.experience) === "erfahren" ? "erfahren" : "neu";
  var unknownServices = (services2, km) => services2.filter((s) => serviceStatus(s, km).state === "unknown");
  function startSteps(services2, km) {
    const known = (key) => {
      const s = services2.find((x) => x.key === key);
      return !s || serviceStatus(s, km).state !== "unknown";
    };
    return [
      { id: "km", done: km > 0 },
      { id: "hu", done: known("hu") },
      { id: "oil", done: known("oil") },
      { id: "rest", done: unknownServices(services2, km).length === 0 }
    ];
  }
  function showStart(vehicle, services2, km) {
    if (!vehicle || vehicle.demo || vehicle.startHidden) return false;
    return startSteps(services2, km).some((s) => !s.done);
  }

  // ../../t3-hub/js/views/start.js
  var TEXT = {
    km: ["Kilometerstand eintragen", "Tippe oben im Cockpit auf den Tachostand.", { action: "set-km", label: "Eintragen" }],
    hu: ["Letzte HU eintragen", "Das Datum steht auf dem letzten Prüfbericht. Weißt du nur, wann die nächste fällig ist (Plakette hinten am Kennzeichen, Fahrzeugschein), zieh einfach zwei Jahre ab.", { service: "hu", label: "Eintragen" }],
    oil: ["Letzten Ölwechsel eintragen", "Oft klebt ein Zettel im Motorraum oder an der Tür. Sonst steht es auf der letzten Werkstattrechnung oder im Serviceheft.", { service: "oil", label: "Eintragen" }],
    rest: ["Der Rest ist unbekannt? Ganz normal.", "Bei einem gebrauchten T3 weiß das kaum jemand. Lass beim nächsten Werkstattbesuch einen Komplettservice machen (Inspektion mit allen Flüssigkeiten und Filtern) und trag danach alles auf einmal ein.", { action: "bulk-done", label: "Alles auf einmal eintragen" }]
  };
  var startRestoreCard = (vehicle) => vehicle && !vehicle.demo && vehicle.startHidden ? '<section class="sec"><button type="button" class="card link-card" data-action="start-show"><span><b>Einstiegshilfe wieder anzeigen</b><br><span class="faint">Die Karte „So fängst du an“ auf der Startseite</span></span><span aria-hidden="true">›</span></button></section>' : "";
  function startCard(vehicle, services2, km) {
    const exp = experienceOf(vehicle);
    const steps = startSteps(services2, km);
    const open = unknownServices(services2, km).length;
    const foot = '<div class="st-foot"><button type="button" class="add" data-action="start-level">'.concat(exp === "neu" ? "Ich kenne mich aus – kurz anzeigen" : "Ausführlich anzeigen", '</button>\n    <button type="button" class="add" data-action="start-hide">Ausblenden</button></div>');
    if (exp === "erfahren") {
      return '<section class="sec"><div class="card st-card"><div class="label">Einrichten</div>\n      <h3>Trag ein, was du weißt</h3>\n      <p>'.concat(open ? "".concat(open, " Wartungspunkte haben noch kein Datum.") : "Alle Wartungspunkte haben ein Datum.", " Einzeln im Serviceheft antippen oder alles auf einmal eintragen.").concat(km > 0 ? "" : " Den Tachostand setzt du oben im Cockpit.", '</p>\n      <p class="hint">Die Intervalle sind Startwerte und im Serviceheft änderbar. Alte Tankungen aus Road Trip holst du unter Mehr → Daten.</p>\n      <div class="st-btns">').concat(open ? '<button type="button" class="btn" data-action="bulk-done">Alles auf einmal eintragen</button>' : "", '<button type="button" class="btn ghost" data-tab="wartung">Zum Serviceheft</button></div>\n      ').concat(foot, "</div></section>");
    }
    const done3 = steps.filter((s) => s.done).length;
    return '<section class="sec"><div class="card st-card"><div class="label">So fängst du an · '.concat(done3, " von ").concat(steps.length, ' erledigt</div>\n    <h3>Willkommen an Bord!</h3>\n    <p>T3 Hub rechnet aus, wann Ölwechsel, HU und Co. fällig sind. Dafür muss die App einmal wissen, wann sie zuletzt gemacht wurden. „Offen“ heißt nur: noch nicht eingetragen. Kein Grund zur Sorge.</p>\n    <ol class="st-steps">').concat(steps.map((s, i) => {
      const [title, text, btn] = TEXT[s.id];
      const attr = btn.action ? 'data-action="'.concat(btn.action, '"') : 'data-start-service="'.concat(btn.service, '"');
      return '<li class="'.concat(s.done ? "done" : "", '"><span class="st-n" aria-hidden="true">').concat(s.done ? "✓" : i + 1, "</span><div><b>").concat(esc(title), "</b>").concat(s.done ? "" : "<p>".concat(esc(text), '</p><button type="button" class="add" ').concat(attr, ">").concat(esc(btn.label), "</button>"), "</div></li>");
    }).join(""), '\n      <li><span class="st-n" aria-hidden="true">').concat(steps.length + 1, '</span><div><b>Deinen Bus kennenlernen</b><p>Die Anleitung „Frühjahrscheck“ zeigt Schritt für Schritt, was du selbst nachsehen kannst – mit Taschenlampe und Auffahrrampen, ohne zu schrauben.</p><button type="button" class="add" data-open-guide="fruehjahrscheck">Anleitung öffnen</button></div></li>\n    </ol>\n    ').concat(foot, "</div></section>");
  }
  function bulkDoneSheet({ raw, shown, km, saveMany: saveMany2, saveLog, mode = "unknown" }) {
    const all = new Set(unknownServices(shown, km).map((s) => s.key));
    const pre = mode === "service" ? new Set(shown.filter((s) => ["over", "soon"].includes(serviceStatus(s, km).state)).map((s) => s.key)) : all;
    const unknown = new Set([...pre].filter((k) => !NOT_IN_SERVICE.includes(k)));
    const note = (s) => unknown.has(s.key) ? "" : NOT_IN_SERVICE.includes(s.key) && pre.has(s.key) ? ' <span class="faint">(gehört nicht zum Service)</span>' : mode === "unknown" ? ' <span class="faint">(schon eingetragen)</span>' : "";
    const rows = shown.map((s) => '<label class="check"><input type="checkbox" name="svc" value="'.concat(esc(s.id), '" ').concat(unknown.has(s.key) ? "checked" : "", "><span>").concat(esc(s.name)).concat(note(s), "</span></label>")).join("");
    openSheet({
      title: mode === "service" ? "Service eintragen" : "Alles auf einmal eintragen",
      submitLabel: "Eintragen",
      sticky: true,
      body: '<p class="hint" style="margin:0">'.concat(mode === "service" ? "Haken an alles, was gemacht wurde. Daraus wird ein Eintrag im Serviceheft." : "Zum Beispiel nach einem Komplettservice: Haken an alles, was gemacht wurde. Nicht Gemachtes bleibt offen.", '</p>\n      <div class="two"><div class="field"><label for="b-date">Datum</label><input id="b-date" name="date" type="date" value="').concat(todayIso(), '" max="').concat(todayIso(), '"></div>\n      <div class="field"><label for="b-km">Kilometerstand</label><input id="b-km" name="km" inputmode="numeric" value="').concat(km || "", '"></div></div>\n      <div class="field"><label>Was wurde gemacht?</label><div class="tour-pick st-pick">').concat(rows, "</div></div>\n      ").concat(byField(), '\n      <label class="check"><input type="checkbox" name="log" checked><span>Als ').concat(mode === "service" ? "„Service“" : "„Komplettservice“", ' ins Serviceheft eintragen</span></label>\n      <div class="two"><div class="field"><label for="b-cost">Kosten in € (optional)</label><input id="b-cost" name="cost" inputmode="decimal"></div>\n      <div class="field"><label for="b-note">Werkstatt / Notiz</label><input id="b-note" name="note" autocomplete="off"></div></div>'),
      async onSubmit(form, { confirmed }) {
        var _a;
        const el = form.elements;
        const ids = [...form.querySelectorAll("input[name=svc]:checked")].map((x) => x.value);
        if (!ids.length) return "Bitte mindestens einen Punkt ankreuzen.";
        const date = el.date.value;
        if (!date) return "Bitte ein Datum eintragen.";
        const kmVal = el.km.value.trim() ? Math.round(parseNumber(el.km.value, "km")) : null;
        if (kmVal != null && !(kmVal >= 0)) return "Der Kilometerstand ist keine gültige Zahl.";
        const chk = checkEntryKm(el.km.value, { current: km, date, today: todayIso() });
        if (chk.error) return chk.error;
        if (chk.warnings && !confirmed) return { warnings: chk.warnings };
        const cost2 = el.cost.value.trim() ? parseNumber(el.cost.value) : null;
        if (cost2 != null && !(cost2 >= 0)) return "Die Kosten sind keine gültige Zahl.";
        const chosen = raw.filter((s) => ids.includes(s.id));
        if (el.log.checked) {
          await saveLog({
            date,
            km: kmVal,
            title: mode === "service" ? "Service" : "Komplettservice",
            category: "Wartung",
            cost: cost2,
            by: ((_a = form.querySelector("input[name=by]:checked")) == null ? void 0 : _a.value) || null,
            serviceKeys: chosen.map((s) => s.key),
            note: [el.note.value.trim(), "Erledigt: ".concat(chosen.map((s) => s.name).join(", "))].filter(Boolean).join(" · "),
            parts: []
          });
        } else {
          await saveMany2("services", chosen.map((s) => ({ ...s, lastDate: date, lastKm: kmVal })));
        }
        toast("".concat(de(chosen.length), " Punkte eingetragen"));
      }
    });
  }

  // ../../t3-hub/js/views/setup.js
  var data = null;
  var step2 = 0;
  var dots = () => '<div class="su-dots" aria-label="Schritt '.concat(step2, ' von 3">').concat([1, 2, 3].map((i) => '<i class="'.concat(i <= step2 ? "on" : "", '"></i>')).join(""), "</div>");
  function welcome() {
    return '<div class="su-hero">\n      <div class="eyebrow">Willkommen bei</div>\n      <h1 class="su-title">T3 Hub</h1>\n      <p class="su-lead">Das digitale Bordbuch für deinen VW T3.</p>\n    </div>\n    <ul class="su-feat">\n      <li><b>Wartung im Blick</b><span>Ölwechsel, Zündkerzen, Bremsflüssigkeit … die App sagt dir, was fällig ist.</span></li>\n      <li><b>Tankbuch und Verbrauch</b><span>Jede Tankung in Sekunden, mit Verbrauch und Kosten.</span></li>\n      <li><b>Touren und Serviceheft</b><span>Reisen, Stellplätze, Reparaturen, Rechnungen und Anleitungen an einem Ort.</span></li>\n    </ul>\n    <p class="hint su-note">Alle Daten bleiben auf diesem Gerät. Kein Konto, keine Anmeldung.</p>\n    '.concat(isIos() && !isStandalone() ? '<div class="su-box su-ios"><b>Erst auf den Home-Bildschirm!</b>\n      <span>Auf dem iPhone hat die App vom Home-Bildschirm einen eigenen Speicher – was du hier in Safari einträgst, ist dort nicht zu sehen. Deshalb zuerst: unten auf <b>Teilen</b> (Quadrat mit Pfeil) → <b>Zum Home-Bildschirm</b> → <b>Hinzufügen</b>. Dann T3 Hub vom Home-Bildschirm öffnen und dort einrichten.</span></div>' : "", '\n    <div class="su-actions">\n      <button type="button" class="btn su-next" data-su="start">Bus einrichten</button>\n      <button type="button" class="btn ghost" data-su="demo">Erst mal ausprobieren</button>\n      <label class="btn ghost su-restore">Backup wiederherstellen<input type="file" id="restore-in" hidden></label>\n    </div>');
  }
  function step1() {
    return "".concat(dots(), '<h2 class="su-h">Wie heißt dein Bus?</h2>\n    <p class="su-text">Viele T3 haben einen Spitznamen. Sonst geht auch einfach „Mein T3“.</p>\n    <div class="field"><label for="su-name">Name</label><input id="su-name" value="').concat(esc(data.name), '" placeholder="z. B. Peanut" autocomplete="off" enterkeyhint="next"></div>\n    <div class="field"><label>Foto (optional)</label>\n      <div class="su-photo">').concat(data.photo ? '<img src="'.concat(data.photo, '" alt="">') : "<span>Noch kein Foto</span>", '</div>\n      <label class="add su-photo-btn">').concat(data.photo ? "Anderes Foto" : "+ Foto wählen", '<input type="file" id="su-photo" accept="image/*" hidden></label></div>\n    <div class="field"><label>Wie gut kennst du den T3?</label>\n      <div class="su-opts" role="radiogroup" aria-label="Erfahrung">\n        <label class="su-opt"><input type="radio" name="su-exp" value="neu" ').concat(data.experience !== "erfahren" ? "checked" : "", '><span><b>Mein erster T3 – ich lerne noch</b><small>Die App erklärt mehr und zeigt dir, womit du anfängst.</small></span></label>\n        <label class="su-opt"><input type="radio" name="su-exp" value="erfahren" ').concat(data.experience === "erfahren" ? "checked" : "", "><span><b>Ich kenne mich aus</b><small>Kurze Hinweise, du trägst direkt ein.</small></span></label></div></div>");
  }
  function step22() {
    var _a;
    const fam = (f) => '<label class="su-opt"><input type="radio" name="su-fam" value="'.concat(f.id, '" ').concat(data.family === f.id ? "checked" : "", ">\n    <span><b>").concat(esc(f.label), "</b><small>").concat(esc(f.fuel), " · ").concat(esc(f.hint), " · ").concat(f.codes.join(", "), "</small></span></label>");
    return "".concat(dots(), '<h2 class="su-h">Welcher Motor?</h2>\n    <p class="su-text">Davon hängen die Wartungspunkte ab – ein Diesel braucht zum Beispiel keine Zündkerzen.</p>\n    <div class="field"><label for="su-year">Baujahr (optional)</label><input id="su-year" inputmode="numeric" value="').concat((_a = data.year) != null ? _a : "", '" placeholder="z. B. 1985"></div>\n    <div class="su-opts" role="radiogroup" aria-label="Motor">').concat(ENGINE_FAMILIES.map(fam).join(""), '\n      <label class="su-opt"><input type="radio" name="su-fam" value="" ').concat(!data.family ? "checked" : "", '><span><b>Weiß ich nicht</b><small>Kein Problem – du kannst es später in der Fahrzeugakte ergänzen.</small></span></label></div>\n    <div class="field"><label for="su-code">Motorkennbuchstaben (optional)</label><input id="su-code" value="').concat(esc(data.code), '" placeholder="z. B. MV" autocapitalize="characters" autocomplete="off" maxlength="3">\n      <p class="hint" style="margin:0">Stehen am Motorgehäuse eingeschlagen, oft auch im Serviceheft oder auf dem Datenaufkleber.</p></div>\n    <div class="field"><label for="su-gear">Getriebe (optional)</label><select id="su-gear"><option value="">weiß ich nicht</option>').concat(GEARBOXES.map((g) => '<option value="'.concat(g.id, '" ').concat(data.gearbox === g.id ? "selected" : "", ">").concat(esc(g.label), "</option>")).join(""), "</select></div>");
  }
  function step3() {
    var _a, _b;
    return "".concat(dots(), '<h2 class="su-h">Wo steht der Tacho?</h2>\n    <p class="su-text">Mit dem Kilometerstand kann die App ausrechnen, wann die nächste Wartung fällig ist.</p>\n    <div class="field"><label for="su-km">Kilometerstand heute</label><input id="su-km" inputmode="numeric" value="').concat((_a = data.km) != null ? _a : "", '" placeholder="z. B. 128500"></div>\n    <div class="su-box"><b>Letzter Ölwechsel</b> <span class="faint">(optional – falls du es weißt)</span>\n      <div class="two"><div class="field"><label for="su-oil-km">bei km</label><input id="su-oil-km" inputmode="numeric" value="').concat((_b = data.oilKm) != null ? _b : "", '"></div>\n      <div class="field"><label for="su-oil-date">am</label><input id="su-oil-date" type="date" value="').concat(esc(data.oilDate || ""), '" max="').concat(todayIso(), '"></div></div></div>\n    <p class="hint" style="margin:0">Weitere Wartungen trägst du später im Reiter „Serviceheft“ ein.</p>');
  }
  function done2() {
    return '<div class="su-hero"><div class="eyebrow">Fertig</div><h1 class="su-title">'.concat(esc(data.name), ' ist an Bord</h1></div>\n    <ul class="su-feat">\n      ').concat(isStandalone() || isIos() ? "" : "<li><b>Als App installieren</b><span>Im Browser-Menü „App installieren“ bzw. „Zum Startbildschirm hinzufügen“ wählen. Dann startet T3 Hub wie eine normale App und funktioniert auch offline.</span></li>", "\n      <li><b>Ab und zu ein Backup</b><span>Deine Daten liegen nur auf diesem Gerät. Unter „Mehr“ sicherst du sie mit einem Tipp – die App erinnert dich daran.</span></li>\n      ").concat(data.experience === "erfahren" ? "<li><b>Erster Schritt</b><span>Im Serviceheft eintragen, was du weißt – nach einem Service auch alles auf einmal. Die Intervalle kannst du anpassen.</span></li>" : "<li><b>Erster Schritt</b><span>Auf der Startseite zeigt dir „So fängst du an“, was du als Erstes einträgst. Das dauert nur ein paar Minuten.</span></li>", '\n      <li><b>Tanken</b><span>Beim nächsten Tanken gleich die Tankung eintragen. Ab der zweiten Volltankung siehst du deinen Verbrauch.</span></li>\n    </ul>\n    <div class="su-actions"><button type="button" class="btn su-next" data-su="close">Los geht\'s</button></div>');
  }
  var SCREENS = [welcome, step1, step22, step3, done2];
  function draw(root2) {
    root2.querySelector(".su-body").innerHTML = SCREENS[step2]();
    root2.querySelector(".su-bar").innerHTML = step2 >= 1 && step2 <= 3 ? '<button type="button" class="btn ghost" data-su="back">Zurück</button><button type="button" class="btn" data-su="next">'.concat(step2 === 3 ? "Fertig" : "Weiter", "</button>") : "";
    root2.querySelector(".su-bar").hidden = !(step2 >= 1 && step2 <= 3);
    root2.scrollTop = 0;
    root2.querySelector(".su-body").scrollTop = 0;
  }
  function read(root2) {
    var _a, _b;
    const v = (id) => {
      var _a2, _b2;
      return (_b2 = (_a2 = root2.querySelector("#" + id)) == null ? void 0 : _a2.value.trim()) != null ? _b2 : "";
    };
    if (step2 === 1) {
      data.name = v("su-name");
      if (!data.name) return "Bitte gib deinem Bus einen Namen.";
      data.experience = ((_a = root2.querySelector("[name=su-exp]:checked")) == null ? void 0 : _a.value) || "neu";
    }
    if (step2 === 2) {
      const py = parseYear(v("su-year"));
      if (py.error) return py.error;
      data.year = py.year;
      data.gearbox = v("su-gear");
      data.code = v("su-code").toUpperCase();
      data.family = ((_b = root2.querySelector("[name=su-fam]:checked")) == null ? void 0 : _b.value) || "";
      if (data.code && !data.family) data.family = familyForCode(data.code) || "";
    }
    if (step2 === 3) {
      const km = v("su-km"), ok = v("su-oil-km");
      data.km = km ? Math.round(parseNumber(km, "km")) : null;
      if (km && !(data.km >= 0)) return "Der Kilometerstand ist keine gültige Zahl.";
      data.oilKm = ok ? Math.round(parseNumber(ok, "km")) : null;
      if (ok && !(data.oilKm >= 0)) return "Der Kilometerstand beim Ölwechsel ist keine gültige Zahl.";
      if (data.oilKm != null && data.km != null && data.oilKm > data.km) return "Der Ölwechsel kann nicht bei mehr Kilometern gewesen sein als heute auf dem Tacho stehen.";
      data.oilDate = v("su-oil-date") || null;
    }
    return "";
  }
  function showSetup(create, demo) {
    if (document.getElementById("setup-root")) return;
    data = { name: "", experience: "neu", photo: null, year: null, family: "", code: "", gearbox: "", km: null, oilKm: null, oilDate: null };
    step2 = 0;
    const root2 = document.createElement("div");
    root2.id = "setup-root";
    root2.className = "setup";
    root2.innerHTML = '<div class="su-body"></div><div class="su-bar" hidden></div>';
    document.body.appendChild(root2);
    document.body.classList.add("in-setup");
    draw(root2);
    root2.addEventListener("click", async (e) => {
      var _a;
      const b = e.target.closest("[data-su]");
      if (!b) return;
      const a = b.dataset.su;
      if (a === "start") {
        step2 = 1;
        draw(root2);
        (_a = root2.querySelector("#su-name")) == null ? void 0 : _a.focus();
        return;
      }
      if (a === "back") {
        read(root2);
        step2 = Math.max(0, step2 - 1);
        draw(root2);
        return;
      }
      if (a === "next") {
        const err = read(root2);
        if (err) {
          toast(err, "err");
          return;
        }
        if (step2 < 3) {
          step2 += 1;
          draw(root2);
          return;
        }
        b.disabled = true;
        try {
          await create({ ...data, family: data.family || null, engine: engineText(data.family, data.code) });
          step2 = 4;
          draw(root2);
        } catch (err2) {
          b.disabled = false;
          toast("Speichern hat nicht geklappt", "err");
          console.error(err2);
        }
        return;
      }
      if (a === "close") closeSetup();
      if (a === "demo") {
        b.disabled = true;
        try {
          await demo();
          closeSetup();
        } catch (err3) {
          b.disabled = false;
          toast("Das hat nicht geklappt", "err");
          console.error(err3);
        }
      }
    });
    root2.addEventListener("input", (e) => {
      if (e.target.id !== "su-code") return;
      const fam = familyForCode(e.target.value);
      if (fam) root2.querySelector('[name=su-fam][value="'.concat(fam, '"]')).checked = true;
    });
    root2.addEventListener("change", async (e) => {
      var _a, _b, _c;
      if (e.target.id !== "su-photo" || !((_a = e.target.files) == null ? void 0 : _a[0])) return;
      data.name = (_c = (_b = root2.querySelector("#su-name")) == null ? void 0 : _b.value.trim()) != null ? _c : data.name;
      try {
        data.photo = await readPhoto(e.target.files[0]);
        draw(root2);
      } catch {
        toast("Das Foto konnte nicht gelesen werden", "err");
      }
    });
  }
  function closeSetup() {
    var _a;
    (_a = document.getElementById("setup-root")) == null ? void 0 : _a.remove();
    document.body.classList.remove("in-setup");
  }
  var setupAtWelcome = () => !!document.getElementById("setup-root") && step2 === 0;

  // ../../t3-hub/js/app.js
  var APP_VERSION = "0.62";
  var TABS = [
    ["home", "Home", '<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-6"/>'],
    ["wartung", "Serviceheft", '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z"/>'],
    ["tanken", "Tanken", '<path d="M5 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M4 20h11M5 10h9M14 8l3 3v6a1.5 1.5 0 0 0 3 0V9l-3-3"/>'],
    ["touren", "Touren", '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>'],
    ["mehr", "Mehr", '<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>']
  ];
  var allGuides = () => mergeGuides(GUIDES, state.guides);
  var currentTour = () => state.tours.find((x) => x.id === getOpenTour());
  var TAB_IDS = TABS.map(([id]) => id);
  var tab = navFromHash(location.hash, TAB_IDS).tab;
  var wsub = "intervalle";
  var msub = "";
  var navState = () => ({ tab, wsub, msub, tour: tab === "touren" ? getOpenTour() : null });
  var pushNav = () => {
    if (sameNav(navState(), history.state, TAB_IDS)) return;
    history.pushState(navState(), "", "#" + tab);
  };
  var elektrikCard = (w) => w ? '<section class="sec"><button type="button" class="card link-card" data-msub="elektrik"><span><b>Elektrik</b><br><span class="faint">Fehlersuche, Kabel und Stromkarte · nur auf diesem Gerät</span></span><span aria-hidden="true">›</span></button></section>' : "";
  var VIEWS = {
    home: () => (showStart(state.vehicle, services(), currentKm()) ? startCard(state.vehicle, services(), currentKm()) : "") + (state.vehicle.demo ? "" : backupReminder(state)) + runningCard(state) + diagnoseRunningCard(MV_NO_START, state.diagnoses) + homeView({ services: services(), fuels: state.fuels, km: currentKm() }),
    wartung: () => wartungTabs(wsub) + (wsub === "anleitungen" ? guidesView(allGuides(), engineFamilyOf(state.vehicle), state.vehicle.engineCode) : wsub === "eintraege" ? eintraegeView(state.log) : wsub === "alle" ? alleView(services(), currentKm(), engineFamilyOf(state.vehicle || {})) : faelligView(services(), currentKm())),
    tanken: () => tankenView(state),
    touren: () => tourenView(state, currentKm()),
    mehr: () => msub === "elektrik" && state.wiring ? '<button type="button" class="back-link" data-msub="">‹ Zurück zu Mehr</button><h1 class="page-title">Elektrik</h1>' + elektrikView(state.wiring, { diagnose: appliesTo(MV_NO_START, vehicleIdentity(state.vehicle)).ok }) : costCard(state, currentKm()) + diagnoseCard(MV_NO_START, vehicleIdentity(state.vehicle), state.diagnoses) + vehicleCard(state.vehicle) + specsCard(state.vehicle) + elektrikCard(state.wiring) + modsCard(state.vehicle) + startRestoreCard(state.vehicle) + dataCard(state) + feedbackCard() + installCard() + gameCard() + aboutCard() + '<p class="foot">T3 Hub · Version '.concat(APP_VERSION, " · Deine Daten bleiben auf diesem Gerät.</p>")
  };
  function render() {
    if (state.needsSetup) {
      showSetup(createVehicle, createDemo);
      return;
    }
    if (setupAtWelcome()) closeSetup();
    if (!state.vehicle) return;
    const s = fuelStats(state.fuels);
    const km = currentKm();
    const st = services().map((x) => serviceStatus(x, km));
    document.getElementById("cockpit").innerHTML = cockpit({
      vehicle: state.vehicle,
      km,
      avg: s.avgConsumption,
      last: s.lastConsumption,
      check: consumptionCheck(state.fuels),
      due: st.filter((x) => x.state === "over").length,
      soon: st.filter((x) => x.state === "soon").length,
      unknown: st.filter((x) => x.state === "unknown").length,
      level: vehicleStatus(services(), km).level
    });
    document.getElementById("tabs").innerHTML = TABS.map(
      ([id, label, icon]) => '<button type="button" data-tab="'.concat(id, '" ').concat(tab === id ? 'aria-current="page"' : "", '><svg viewBox="0 0 24 24" aria-hidden="true">').concat(icon, "</svg>").concat(label, "</button>")
    ).join("");
    document.getElementById("cockpit").hidden = tab === "wartung" || tab === "mehr" && msub === "elektrik";
    document.getElementById("view").innerHTML = (state.vehicle.demo && tab !== "wartung" ? demoBanner() : "") + VIEWS[tab]();
  }
  var demoBanner = () => '<div class="card demo-banner"><div><b>Das ist ein Beispielbus.</b> Schau dich in Ruhe um und probier alles aus.</div>\n  <button type="button" class="btn" data-action="leave-demo">Eigenen Bus einrichten</button></div>';
  document.addEventListener("click", (e) => {
    var _a;
    const menu = document.querySelector("details.photo-menu[open]");
    if (menu && !menu.contains(e.target)) menu.open = false;
    const action = e.target.closest("[data-action]");
    if (action && action.dataset.action === "photo-frame") {
      if (menu) menu.open = false;
      photoFrameSheet(state.vehicle, saveVehicle);
      return;
    }
    if (action && action.dataset.action === "open-game") {
      openGame();
      return;
    }
    if (action && action.dataset.action === "set-km") {
      kmSheet(currentKm(), setKmNow);
      return;
    }
    if (action && action.dataset.action === "start-show") {
      saveVehicle({ ...state.vehicle, startHidden: false });
      toast("Einstiegshilfe wieder da – auf der Startseite", "info");
      return;
    }
    if (action && action.dataset.action === "start-hide") {
      saveVehicle({ ...state.vehicle, startHidden: true });
      toast("Ausgeblendet", "info");
      return;
    }
    if (action && action.dataset.action === "start-level") {
      saveVehicle({ ...state.vehicle, experience: state.vehicle.experience === "erfahren" ? "neu" : "erfahren" });
      return;
    }
    if (action && action.dataset.action === "bulk-done") {
      bulkDoneSheet({ raw: state.services, shown: services(), km: currentKm(), saveMany, saveLog: (x) => saveItem("log", x) });
      return;
    }
    if (action && action.dataset.action === "service-done") {
      bulkDoneSheet({ raw: state.services, shown: services(), km: currentKm(), saveMany, saveLog: (x) => saveItem("log", x), mode: "service" });
      return;
    }
    if (action && action.dataset.action === "add-mod") {
      modSheet(state.vehicle, null, saveVehicle);
      return;
    }
    const editMod = e.target.closest("[data-edit-mod]");
    if (editMod) {
      modSheet(state.vehicle, (state.vehicle.mods || []).find((m) => m.id === editMod.dataset.editMod), saveVehicle);
      return;
    }
    if (action && action.dataset.action === "edit-vehicle") {
      editVehicleSheet(state.vehicle, saveVehicle);
      return;
    }
    const fuelOps = { save: (f) => saveItem("fuels", f), remove: (id) => deleteItem("fuels", id), currentKm: currentKm() };
    if (action && action.dataset.action === "add-fuel") {
      fuelSheet(state, null, fuelOps);
      return;
    }
    const editFuel = e.target.closest("[data-edit-fuel]");
    if (editFuel) {
      fuelSheet(state, state.fuels.find((f) => f.id === editFuel.dataset.editFuel), fuelOps);
      return;
    }
    const wOps = {
      km: currentKm(),
      family: engineFamilyOf(state.vehicle || {}),
      services: services(),
      saveService: (x) => saveItem("services", x),
      removeService: (id) => deleteItem("services", id),
      saveLog: (x) => saveItem("log", x),
      removeLog: (id) => deleteLog(id),
      filesForLog,
      syncFiles,
      log: state.log,
      guides: allGuides()
    };
    const startSvc = e.target.closest("[data-start-service]");
    if (startSvc) {
      const s = services().find((x) => x.key === startSvc.dataset.startService);
      if (s) serviceSheet(s, state.services.find((x) => x.id === s.id), wOps);
      return;
    }
    const wsubBtn = e.target.closest("[data-wsub]");
    if (wsubBtn) {
      wsub = wsubBtn.dataset.wsub;
      pushNav();
      render();
      window.scrollTo(0, 0);
      return;
    }
    const msubBtn = e.target.closest("[data-msub]");
    if (msubBtn) {
      msub = msubBtn.dataset.msub;
      pushNav();
      render();
      window.scrollTo(0, 0);
      return;
    }
    const elPart = e.target.closest("[data-el-part]");
    if (elPart) {
      setElPart(elPart.dataset.elPart);
      render();
      return;
    }
    const elChip = e.target.closest("[data-el-chip]");
    if (elChip) {
      setElQuery(elChip.dataset.elChip);
      render();
      return;
    }
    const elFault = e.target.closest("[data-el-fault]");
    if (elFault) {
      startFault(elFault.dataset.elFault);
      return;
    }
    const elWire = e.target.closest("[data-el-wire]");
    if (elWire && !elWire.closest("#el-root")) {
      startWire(+elWire.dataset.elWire);
      return;
    }
    if (action && action.dataset.action === "open-stromkarte") {
      if ((_a = state.wiring) == null ? void 0 : _a.map) openStromkarte(state.wiring.map);
      return;
    }
    if (action && action.dataset.action === "remove-wiring") {
      removeWiringSheet(removeWiring);
      return;
    }
    const fuelBtn = e.target.closest("[data-guide-fuel]");
    if (fuelBtn) {
      setGuideFuel(fuelBtn);
      return;
    }
    const groupBtn = e.target.closest("[data-guide-group]");
    if (groupBtn) {
      setGuideGroup(groupBtn);
      return;
    }
    const guideBtn = e.target.closest("[data-open-guide]");
    const showGuide = (id) => openGuide(id, {
      guides: allGuides(),
      engineFamily: engineFamilyOf(state.vehicle),
      code: state.vehicle.engineCode || "",
      onClose: render,
      onEdit: (g) => editGuide(g),
      onDone: (g) => {
        const s = g.serviceKey ? services().find((x) => x.key === g.serviceKey) : null;
        if (s) serviceSheet(s, state.services.find((x) => x.id === s.id), { ...wOps, log: state.log });
        else logSheet(null, { ...wOps, prefill: { title: g.title, category: "Wartung" } });
      }
    });
    const editGuide = (g) => guideSheet(g, {
      services: services(),
      save: (row2) => saveItem("guides", row2),
      remove: async (id) => {
        await deleteItem("guides", id);
        forgetProgress(id);
      },
      onSaved: (row2) => {
        render();
        showGuide(row2.id);
      },
      onRemoved: render
    });
    if (action && action.dataset.action === "open-diagnose") {
      closeSheet();
      openDiagnose({
        tree: MV_NO_START,
        identity: vehicleIdentity(state.vehicle),
        vehicleId: state.vehicle.id,
        sessions: () => state.diagnoses,
        save: (s) => saveItem("diagnoses", s),
        remove: (id) => deleteItem("diagnoses", id),
        today: todayIso,
        openGuide: showGuide,
        openLog: (prefill) => logSheet(null, { ...wOps, prefill }),
        onClose: render
      }, { resume: action.dataset.resume === "1" });
      return;
    }
    if (guideBtn) {
      closeSheet();
      showGuide(guideBtn.dataset.openGuide);
      return;
    }
    if (action && action.dataset.action === "add-guide") {
      editGuide(null);
      return;
    }
    if (action && action.dataset.action === "feedback") {
      feedbackSheet(APP_VERSION);
      return;
    }
    if (action && action.dataset.action === "leave-demo") {
      openSheet({
        title: "Eigenen Bus einrichten?",
        submitLabel: "Beispiel löschen",
        body: '<p style="margin:0">Der Beispielbus mit allen Beispieldaten wird gelöscht. Danach richtest du deinen eigenen Bus ein.</p>',
        async onSubmit() {
          await resetAll();
          window.scrollTo(0, 0);
        }
      });
      return;
    }
    const editService = e.target.closest("[data-edit-service]");
    if (editService) {
      const id = editService.dataset.editService;
      serviceSheet(services().find((x) => x.id === id), state.services.find((x) => x.id === id), wOps);
      return;
    }
    if (action && action.dataset.action === "add-service") {
      newServiceSheet(wOps.saveService);
      return;
    }
    if (action && action.dataset.action === "add-log") {
      logSheet(null, wOps);
      return;
    }
    const editLog = e.target.closest("[data-edit-log]");
    if (editLog) {
      logSheet(state.log.find((x) => x.id === editLog.dataset.editLog), wOps);
      return;
    }
    const tOps = {
      km: currentKm(),
      saveTour: (x) => saveItem("tours", x),
      removeTour: (id) => deleteItem("tours", id),
      saveFuels: (list2) => saveMany("fuels", list2)
    };
    if (action && action.dataset.action === "backup") {
      createBackup(exportAll, markBackup, state.vehicle.name);
      return;
    }
    if (action && action.dataset.action === "add-tour") {
      tourSheet(state, null, tOps);
      return;
    }
    const openTour = e.target.closest("[data-open-tour]");
    if (openTour) {
      setOpenTour(openTour.dataset.openTour);
      tab = "touren";
      pushNav();
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (action && action.dataset.action === "close-tour") {
      setOpenTour(null);
      pushNav();
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (action && action.dataset.action === "add-expense") {
      expenseSheet(currentTour(), null, tOps.saveTour);
      return;
    }
    if (action && action.dataset.action === "add-journal") {
      journalSheet(currentTour(), null, tOps.saveTour);
      return;
    }
    if (action && action.dataset.action === "add-stop") {
      const t = state.tours.find((x) => x.id === (action.dataset.tour || getOpenTour()));
      if (t) stopSheet(t, null, tOps.saveTour);
      return;
    }
    if (action && action.dataset.action === "open-map") {
      const t = currentTour();
      if (t) openMapView(t, (id) => stopSheet(t, (t.stops || []).find((x) => x.id === id), tOps.saveTour));
      return;
    }
    const editStop = e.target.closest("[data-edit-stop]");
    if (editStop) {
      const t = currentTour();
      if (t) stopSheet(t, (t.stops || []).find((x) => x.id === editStop.dataset.editStop), tOps.saveTour);
      return;
    }
    const editExpense = e.target.closest("[data-edit-expense]");
    if (editExpense) {
      const t = currentTour();
      expenseSheet(t, t.expenses.find((x) => x.id === editExpense.dataset.editExpense), tOps.saveTour);
      return;
    }
    const editJournal = e.target.closest("[data-edit-journal]");
    if (editJournal) {
      const t = currentTour();
      journalSheet(t, t.journal.find((x) => x.id === editJournal.dataset.editJournal), tOps.saveTour);
      return;
    }
    const editTour = e.target.closest("[data-edit-tour]");
    if (editTour) {
      tourSheet(state, state.tours.find((x) => x.id === editTour.dataset.editTour), tOps);
      return;
    }
    const yearBtn = e.target.closest("[data-cost-year]");
    if (yearBtn) {
      setCostYear(yearBtn.dataset.costYear);
      render();
      return;
    }
    const subBtn = e.target.closest("[data-sub]");
    if (subBtn) {
      setSub(subBtn.dataset.sub);
      render();
      return;
    }
    const b = e.target.closest("[data-tab]");
    if (!b) return;
    if (b.dataset.tab === "touren" && b.closest("nav")) setOpenTour(null);
    tab = b.dataset.tab;
    if (b.closest("nav")) {
      msub = "";
      if (wsub === "alle") wsub = "intervalle";
    }
    pushNav();
    render();
    window.scrollTo(0, 0);
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "guide-q") filterGuides();
    if (e.target.id === "el-q") refreshWireResults();
  });
  document.addEventListener("change", async (e) => {
    const file0 = e.target.files && e.target.files[0];
    if (e.target.id === "restore-in" && file0) {
      await restoreFromFile(file0, restoreAll, saveWiring);
      e.target.value = "";
      return;
    }
    if (e.target.id === "roadtrip-in" && file0) {
      await roadTripFromFile(file0, importRoadTrip);
      e.target.value = "";
      return;
    }
    if (e.target.id !== "photo-in") return;
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const photo = await readPhoto(file);
      await saveVehicle({ ...state.vehicle, photo });
      toast("Foto gespeichert");
    } catch {
      toast("Das Foto konnte nicht gelesen werden", "err");
    }
  });
  onChange(render);
  history.replaceState(navState(), "", "#" + tab);
  initLayers(closeSheet);
  window.addEventListener("popstate", (e) => {
    if (popHandled()) return;
    const n = normalizeNav(e.state || navFromHash(location.hash, TAB_IDS), TAB_IDS);
    tab = n.tab;
    wsub = n.wsub;
    msub = n.msub;
    setOpenTour(n.tour);
    if (!state.vehicle) return;
    render();
    window.scrollTo(0, 0);
  });
  (async () => {
    try {
      await load();
      requestPersistence();
    } catch (err) {
      document.getElementById("view").innerHTML = '<div class="card soon-card"><h3>Daten konnten nicht geladen werden</h3><p>Der Browser erlaubt hier keine Speicherung (zum Beispiel im privaten Modus). Öffne die App in einem normalen Safari-Fenster.</p></div>';
      console.error(err);
    }
  })();
  if (false /* in PEANUT kein eigener Offline-Speicher */) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController && !reloaded) {
        reloaded = true;
        location.reload();
      }
    });
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((reg) => reg.update()).catch(console.error);
    });
  }
})();
