// mash: follow crush sessions and talk to them from any device.
"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const svg = (path, cls = "icon") =>
    `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const ICON = {
    file: svg("M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"),
    plus: svg("M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"),
    ok: svg("M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"),
    err: svg("M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"),
    close: svg("M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"),
    alert: svg("M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"),
    bot: svg("M20 9V7c0-1.1-.9-2-2-2h-3c0-1.66-1.34-3-3-3S9 3.34 9 5H6c-1.1 0-2 .9-2 2v2c-1.66 0-3 1.34-3 3s1.34 3 3 3v4c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-4c1.66 0 3-1.34 3-3s-1.34-3-3-3zM7.5 11.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5S9.83 13 9 13s-1.5-.67-1.5-1.5zM16 17H8v-2h8v2zm-1-4c-.83 0-1.5-.67-1.5-1.5S14.17 10 15 10s1.5.67 1.5 1.5S15.83 13 15 13z"),
    chevDown: svg("M16.59 8.59L12 13.17 7.41 8.59 6 10l6 6 6-6z", "chev"),
    chevRight: svg("M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z", "icon sub-open"),
    assignment: svg("M19 3h-4.18C14.4 1.84 13.3 1 12 1c-1.3 0-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm2 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"),
    folder: svg("M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z", "icon t-icon"),
    chat: svg("M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z", "icon t-icon"),
    botSm: svg("M20 9V7c0-1.1-.9-2-2-2h-3c0-1.66-1.34-3-3-3S9 3.34 9 5H6c-1.1 0-2 .9-2 2v2c-1.66 0-3 1.34-3 3s1.34 3 3 3v4c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-4c1.66 0 3-1.34 3-3s-1.34-3-3-3zM7.5 11.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5S9.83 13 9 13s-1.5-.67-1.5-1.5zM16 17H8v-2h8v2zm-1-4c-.83 0-1.5-.67-1.5-1.5S14.17 10 15 10s1.5.67 1.5 1.5S15.83 13 15 13z", "icon t-icon"),
    caret: svg("M10 17l5-5-5-5v10z", "icon caret"),
    edit: svg("M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"),
    stop: svg("M6 6h12v12H6z"),
    pause: svg("M6 19h4V5H6v14zm8-14v14h4V5h-4z"),
    play: svg("M8 5v14l11-7z"),
    del: svg("M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"),
    copy: svg("M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"),
    compress: svg("M8 19h3v3h2v-3h3l-4-4-4 4zm8-15h-3V1h-2v3H8l4 4 4-4zM4 9v2h16V9H4zm0 3h16v2H4z"),
    open: svg("M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"),
    tune: svg("M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z"),
    bolt: svg("M11 21h-1l1-7H7.5c-.58 0-.57-.32-.38-.66.19-.34.05-.08.07-.12C8.48 10.94 10.42 7.54 13 3h1l-1 7h3.5c.49 0 .56.33.47.51l-.07.15C12.96 17.55 11 21 11 21z"),
    terminal: svg("M20 4H4c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.89-2-2-2zm0 14H4V8h16v10zm-2-1h-6v-2h6v2zM7.5 17l-1.41-1.41L8.67 13l-2.59-2.59L7.5 9l4 4-4 4z"),
    puzzle: svg("M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7 1.49 0 2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11z"),
    checkBox: svg("M19 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.11 0 2-.9 2-2V5c0-1.1-.89-2-2-2zm-9 14l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z", "icon t-icon"),
    selectIcon: svg("M3 5h2V3c-1.1 0-2 .9-2 2zm0 8h2v-2H3v2zm4 8h2v-2H7v2zM3 9h2V7H3v2zm10-6h-2v2h2V3zm6 0v2h2c0-1.1-.9-2-2-2zM5 21v-2H3c0 1.1.9 2 2 2zm-2-4h2v-2H3v2zM9 3H7v2h2V3zm2 18h2v-2h-2v2zm8-8h2v-2h-2v2zm0 8c1.1 0 2-.9 2-2h-2v2zm0-12h2V7h-2v2zm0 8h2v-2h-2v2zm-4 4h2v-2h-2v2zm0-16h2V3h-2v2zM7 17h10V7H7v10zm2-8h6v6H9V9z"),
    eye: svg("M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"),
  };
  // Tools that start a subagent; its session id is "<message id>$$<call id>".
  const SUBAGENT_TOOLS = new Set(["agent", "agent_dispatch"]);
  const childId = (m, call) => m.id + "$$" + call.id;
  const isChild = (sid) => sid.includes("$$");

  // ---- State ----------------------------------------------------------
  const st = {
    workspaces: [],
    views: {}, // ws -> {clientId: sessionId}: what each TUI is viewing.
    sessions: {}, // ws -> [session]
    cur: null, // {ws, sid}
    msgs: new Map(), // id -> message, for the current session.
    results: new Map(), // tool_call_id -> tool_result data
    unread: new Set(), // "ws/sid"
    open: new Set(), // keys of expanded <details>
    expanded: new Set(), // project ids showing all sessions
    folded: new Set(JSON.parse(localStorage.getItem("folded") || "[]")), // collapsed project paths
    openChats: new Set(), // chats whose subagents are unfolded by hand
    shutChats: new Set(), // chats whose subagents are folded by hand
    pending: [], // files waiting to be sent: {file, url}
    sending: false,
    connected: false,
    running: false,
    activity: new Map(), // subagent session id -> {tool, arg, text}: what it is doing now.
    fetchedActivity: new Set(),
    children: new Map(), // subagent session id -> session; crush's list omits them.
    skills: [], // skills picked in the "/" menu, attached to the next message: {id, name}
    commands: {}, // ws -> {at, list}: the "/" menu entries
    models: {}, // ws -> {at, list}: configured providers and their models
    model: null, // the open chat's model: {provider, model, name, reasoning_effort}
    queue: [], // prompts waiting for the open chat's agent to finish
    fetchedChild: new Set(),
  };
  const treeIndex = new Map(); // tree row key -> what it shows, for the keyboard
  // Chats selected for bulk actions, as "ws/sid"; the anchor is where a
  // Shift-click range starts. In select mode (from the menu, for touch)
  // taps toggle instead of opening.
  const sel = { set: new Set(), anchor: null, mode: false };
  const keyOf = (ws, sid) => ws + "/" + sid;
  const isCur = (ws, sid) => st.cur && st.cur.ws === ws && st.cur.sid === sid;

  // ---- API ------------------------------------------------------------
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      credentials: "same-origin",
      ...opts,
      headers: { "X-Mash": "1", ...(opts.headers || {}) },
    });
    if (res.status === 401) {
      showLogin();
      throw new Error("not signed in");
    }
    const ct = res.headers.get("content-type") || "";
    const body = ct.includes("json") ? await res.json() : null;
    if (!res.ok) throw new Error((body && body.error) || res.statusText);
    return body;
  }

  // ---- Markdown -------------------------------------------------------
  const mdCache = new Map();
  function md(text) {
    if (!text) return "";
    let html = mdCache.get(text);
    if (html == null) {
      try {
        html = window.DOMPurify.sanitize(
          window.marked.parse(text, { gfm: true, breaks: true, async: false }),
          { ADD_ATTR: ["target"] },
        );
      } catch {
        html = escapeHTML(text).replace(/\n/g, "<br>");
      }
      if (mdCache.size > 2000) mdCache.clear();
      mdCache.set(text, html);
    }
    return html;
  }
  function escapeHTML(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  function mdNode(text, cls = "md") {
    const d = el("div", cls);
    d.innerHTML = md(text);
    d.querySelectorAll("a").forEach((a) => { a.target = "_blank"; a.rel = "noopener noreferrer"; });
    d.querySelectorAll("pre").forEach((pre) => {
      const b = el("button", "copy", "Copy");
      b.type = "button";
      pre.appendChild(b);
    });
    return d;
  }

  // ---- Formatting -----------------------------------------------------
  const base = (p) => (p || "").split("/").filter(Boolean).pop() || p;
  function ago(ts) {
    if (!ts) return "";
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 60) return "now";
    if (s < 3600) return Math.floor(s / 60) + "m";
    if (s < 86400) return Math.floor(s / 3600) + "h";
    if (s < 86400 * 30) return Math.floor(s / 86400) + "d";
    return new Date(ts * 1000).toLocaleDateString();
  }
  function size(n) {
    if (n < 1024) return n + " B";
    const u = ["KB", "MB", "GB"];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return n.toFixed(n < 10 ? 1 : 0) + " " + u[i];
  }
  function tokens(n) {
    return n >= 1000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + "k" : String(n);
  }
  function toast(text, error = false) {
    const t = el("div", "toast" + (error ? " error" : ""), text);
    document.body.appendChild(t);
    setTimeout(() => t.remove(), error ? 5000 : 2500);
  }

  // ---- Live events ----------------------------------------------------
  let es = null;
  let retry = 1000;
  let lastData = 0; // When the stream last delivered anything, keep-alives included.
  function connect() {
    if (es) es.close();
    lastData = Date.now();
    es = new EventSource("/api/events");
    es.onopen = () => {
      retry = 1000;
      lastData = Date.now();
      setConn(true);
      catchUp();
    };
    es.onerror = () => {
      setConn(false);
      es.close();
      fetch("/api/me").then((r) => r.json()).then((me) => {
        if (!me.logged_in) return showLogin();
        setTimeout(connect, retry);
        retry = Math.min(retry * 2, 15000);
      }).catch(() => setTimeout(connect, retry));
    };
    es.onmessage = (e) => {
      lastData = Date.now();
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.kind === "snapshot") onSnapshot(m);
      else if (m.kind === "event") onEvent(m);
    };
  }
  // Reload what the page shows, after a gap in the stream.
  function catchUp() {
    for (const w of st.workspaces) loadSessions(w.id);
    if (st.cur) loadMessages();
  }

  // Phones freeze background tabs, and a stream can then stall without
  // failing. The server sends a keep-alive every 25s: if nothing comes for
  // longer, or the page is shown again after a while, reconnect.
  const STALE_MS = 45000;
  function checkStream() {
    if ($("login").hidden === false) return;
    if (!es || es.readyState === EventSource.CLOSED || Date.now() - lastData > STALE_MS) connect();
  }
  setInterval(checkStream, 15000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (!es || es.readyState !== EventSource.OPEN || Date.now() - lastData > STALE_MS) connect();
    else catchUp();
  });
  addEventListener("online", () => connect());

  function setConn(on) {
    st.connected = on;
    const c = $("conn");
    c.className = "conn " + (on ? "on" : "off");
    c.title = on ? "Live" : "Reconnecting…";
  }

  function onSnapshot(m) {
    st.running = m.running;
    const before = new Set(st.workspaces.map((w) => w.id));
    st.workspaces = (m.workspaces || []).slice().sort((a, b) => base(a.path).localeCompare(base(b.path)));
    st.views = m.views || {};
    for (const w of st.workspaces) if (!before.has(w.id) || !st.sessions[w.id]) loadSessions(w.id);
    for (const id of Object.keys(st.sessions)) if (!st.workspaces.find((w) => w.id === id)) delete st.sessions[id];
    if (st.cur && !st.workspaces.find((w) => w.id === st.cur.ws)) {
      st.cur = null;
      st.msgs.clear();
      $("messages").replaceChildren();
      renderComposer();
    }
    renderSidebar();
    renderHeader();
    if (!st.cur) pickDefault();
    renderEmpty();
  }

  function onEvent(m) {
    const d = m.data;
    if (!d) return;
    if (m.type === "session") {
      if (isChild(d.id)) st.children.set(d.id, d);
      if (m.op === "deleted") {
        const list = st.sessions[m.ws] || [];
        const i = list.findIndex((s) => s.id === d.id);
        if (i >= 0) list.splice(i, 1);
      } else upsertSession(m.ws, d);
      renderSidebar();
      if (isCur(m.ws, d.id)) { renderHeader(); renderComposer(); renderTyping(); }
      else if (st.cur && st.cur.ws === m.ws && d.parent_session_id) renderComposer();
      if (st.cur && m.ws === st.cur.ws && d.parent_session_id === st.cur.sid) updateSubCard(d.id);
      if (!st.cur) pickDefault();
    } else if (m.type === "message") {
      if (!isCur(m.ws, d.session_id)) {
        if (isChild(d.session_id)) {
          noteActivity(d.session_id, d);
          if (st.cur && m.ws === st.cur.ws) updateSubCard(d.session_id);
          return;
        }
        if (m.op === "created" && d.role === "assistant") { st.unread.add(keyOf(m.ws, d.session_id)); renderSidebar(); }
        return;
      }
      if (m.op === "deleted") st.msgs.delete(d.id);
      else st.msgs.set(d.id, d);
      indexResults(d);
      scheduleRender(d.role === "tool" ? null : d.id);
    } else if (m.type === "run_complete" && d.session_id && !isCur(m.ws, d.session_id)) {
      st.unread.add(keyOf(m.ws, d.session_id));
      renderSidebar();
    }
  }

  // ---- Sessions -------------------------------------------------------
  async function loadSessions(ws) {
    try {
      st.sessions[ws] = await api(`/api/ws/${ws}/sessions`);
    } catch (e) {
      st.sessions[ws] = [];
    }
    renderSidebar();
    if (!st.cur) pickDefault();
  }

  // Add a session to a project's list, or update it if it is there.
  function upsertSession(ws, s) {
    const list = st.sessions[ws] || (st.sessions[ws] = []);
    const i = list.findIndex((x) => x.id === s.id);
    if (i >= 0) list[i] = { ...list[i], ...s };
    else list.push(s);
  }

  // The default view is the session a TUI is showing, else the newest.
  function pickDefault() {
    if (st.cur) return;
    const saved = sessionStorage.getItem("cur") || localStorage.getItem("cur");
    if (saved) {
      const [ws, sid] = saved.split("/");
      if ((st.sessions[ws] || []).some((s) => s.id === sid)) return select(ws, sid, false);
    }
    for (const w of st.workspaces) {
      const viewed = Object.values(st.views[w.id] || {});
      const s = (st.sessions[w.id] || []).find((x) => viewed.includes(x.id));
      if (s) return select(w.id, s.id, false);
    }
    let best = null;
    for (const w of st.workspaces)
      for (const s of st.sessions[w.id] || [])
        if (!s.parent_session_id && (!best || s.updated_at > best.s.updated_at)) best = { ws: w.id, s };
    if (best) select(best.ws, best.s.id, false);
  }

  function select(ws, sid, closeDrawer = true) {
    st.cur = { ws, sid };
    st.unread.delete(keyOf(ws, sid));
    try { localStorage.setItem("cur", keyOf(ws, sid)); sessionStorage.setItem("cur", keyOf(ws, sid)); } catch {}
    st.msgs.clear();
    st.results.clear();
    $("messages").replaceChildren();
    renderSidebar();
    renderHeader();
    renderComposer();
    renderEmpty();
    hist.idx = -1;
    st.queue = [];
    renderQueue();
    loadQueue();
    st.procs = [];
    st.procByCall = new Map();
    setTimeout(loadProcs, 500);
    loadMessages();
    if (isChild(sid)) fetchChild(sid);
    st.model = null;
    loadModel();
    try { $("input").value = localStorage.getItem("draft:" + keyOf(ws, sid)) || ""; } catch {}
    autoGrow();
    updateSend();
    if (closeDrawer) setDrawer(false);
  }

  function curSession() {
    if (!st.cur) return null;
    return (st.sessions[st.cur.ws] || []).find((s) => s.id === st.cur.sid) || st.children.get(st.cur.sid) || null;
  }

  // Crush's session list leaves subagents out: read one by id when needed.
  async function fetchChild(sid) {
    if (!st.cur || st.fetchedChild.has(sid)) return;
    st.fetchedChild.add(sid);
    const ws = st.cur.ws;
    try {
      const s = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}`);
      st.children.set(sid, s);
      if (!st.cur || st.cur.ws !== ws) return;
      updateSubCard(sid);
      renderSidebar();
      if (st.cur.sid === sid) { renderHeader(); renderComposer(); renderTyping(); }
    } catch {
      // Gone (deleted) or crush is busy: try again later, not every render.
      setTimeout(() => st.fetchedChild.delete(sid), 30000);
    }
  }

  async function loadMessages() {
    if (!st.cur) return;
    const { ws, sid } = st.cur;
    try {
      const list = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/messages`);
      if (!isCur(ws, sid)) return;
      st.msgs.clear();
      st.results.clear();
      for (const m of list) { st.msgs.set(m.id, m); indexResults(m); }
      renderAll(true);
      // Crush's session list omits subagents: learn this chat's from its calls.
      for (const m of list)
        for (const p of m.parts || [])
          if (p.type === "tool_call" && SUBAGENT_TOOLS.has(p.data.name)) fetchChild(childId(m, p.data));
    } catch (e) {
      if (isCur(ws, sid)) toast("Could not load messages: " + e.message, true);
    }
  }

  let creating = false;
  async function newSession(ws) {
    if (creating) return;
    creating = true;
    try {
      const s = await api(`/api/ws/${ws}/sessions`, { method: "POST" });
      // The live "created" event may have added it already.
      upsertSession(ws, s);
      select(ws, s.id);
      $("input").focus();
    } catch (e) {
      toast("Could not start a session: " + e.message, true);
    } finally {
      creating = false;
    }
  }

  // ---- Sidebar --------------------------------------------------------
  // The drawer is a tree: project > chats > subagents.
  function renderSidebar() {
    const nav = $("projects");
    // Re-rendering replaces the rows: keep the keyboard focus on the same one.
    const focusKey = document.activeElement && document.activeElement.closest && document.activeElement.closest("#projects .tree-row")
      ? document.activeElement.closest(".tree-row").dataset.key : null;
    treeIndex.clear();
    nav.replaceChildren();
    for (const w of st.workspaces) {
      const folded = st.folded.has(w.path);
      const box = el("div", "tree-project" + (folded ? " folded" : ""));
      const head = el("div", "tree-row project-row state");
      head.dataset.key = "p:" + w.id;
      head.tabIndex = -1;
      head.setAttribute("role", "treeitem");
      head.setAttribute("aria-expanded", String(!folded));
      treeIndex.set(head.dataset.key, { kind: "p", w, folded });
      head.innerHTML = ICON.caret + ICON.folder;
      const name = el("span", "label", base(w.path));
      head.title = w.path;
      head.onclick = () => toggleFold(w);
      const add = el("button", "icon-btn add");
      add.type = "button";
      add.title = "New chat in " + base(w.path);
      add.innerHTML = ICON.plus;
      add.onclick = (e) => { e.stopPropagation(); newSession(w.id); };
      head.append(name, add);
      onMenu(head, () => projectMenu(w));
      box.append(head);

      if (!folded) {
        const group = el("div", "tree-group");
        const tops = (st.sessions[w.id] || []).filter((s) => !s.parent_session_id).sort((a, b) => b.updated_at - a.updated_at);
        const viewed = Object.values(st.views[w.id] || {});
        const limit = st.expanded.has(w.id) ? Infinity : 8;
        let shown = 0;
        for (const s of tops) {
          const kids = [...st.children.values()].filter((k) => k.parent_session_id === s.id).sort((a, b) => a.created_at - b.created_at);
          const watching = isCur(w.id, s.id) || kids.some((k) => isCur(w.id, k.id));
          const important = s.is_busy || viewed.includes(s.id) || watching || kids.some((k) => k.is_busy);
          if (shown >= limit && !important) continue;
          shown++;
          const open = !!(kids.length && !st.shutChats.has(s.id) && (watching || st.openChats.has(s.id) || kids.some((k) => k.is_busy)));
          group.append(chatRow(w.id, s, viewed, kids, watching));
          treeIndex.set("c:" + s.id, { kind: "c", ws: w.id, s, kids: kids.length, open });
          for (const k of kids) treeIndex.set("s:" + k.id, { kind: "s", ws: w.id, s: k, parent: s.id });
          if (open) {
            const sub = el("div", "tree-group");
            for (const k of kids) sub.append(subRow(w.id, k));
            group.append(sub);
          }
        }
        if (tops.length > shown) {
          const more = el("button", "show-more", `Show ${tops.length - shown} more`);
          more.type = "button";
          more.onclick = () => { st.expanded.add(w.id); renderSidebar(); };
          group.append(more);
        }
        if (!tops.length) group.append(el("div", "empty-note", "No chats yet"));
        box.append(group);
      }
      nav.append(box);
    }
    renderSelbar();
    // One row takes Tab; arrows move from there.
    const rows = nav.querySelectorAll(".tree-row");
    const entry = nav.querySelector(".tree-row.active") || rows[0];
    if (entry) entry.tabIndex = 0;
    if (focusKey) {
      const r = nav.querySelector(`.tree-row[data-key="${CSS.escape(focusKey)}"]`);
      if (r) r.focus({ preventScroll: true });
    }
  }

  // ---- Selecting chats ------------------------------------------------
  function chatKeys() {
    return [...document.querySelectorAll("#projects .chat-row, #projects .sub-row")].map((r) => {
      const i = treeIndex.get(r.dataset.key);
      return i && i.ws + "/" + i.s.id;
    }).filter(Boolean);
  }
  function selectRange(fromKey, toKey, add) {
    const keys = chatKeys();
    let a = keys.indexOf(fromKey), b = keys.indexOf(toKey);
    if (a < 0) a = b;
    if (b < 0) return;
    if (!add) sel.set.clear();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) sel.set.add(keys[i]);
  }
  function toggleSel(key) {
    sel.set.has(key) ? sel.set.delete(key) : sel.set.add(key);
    sel.anchor = key;
    if (!sel.set.size) sel.mode = false;
  }
  function clearSel() {
    if (!sel.set.size && !sel.mode) return false;
    sel.set.clear();
    sel.mode = false;
    sel.anchor = null;
    renderSidebar();
    return true;
  }

  let dragJustEnded = false;
  function chatClick(e, ws, s) {
    if (dragJustEnded) { dragJustEnded = false; return; }
    const key = ws + "/" + s.id;
    if (e.ctrlKey || e.metaKey || sel.mode) {
      // Starting a selection takes the chat you were on along, as file
      // managers do: click A, Ctrl+click B selects both.
      if (!sel.set.size && !sel.mode) {
        const from = sel.anchor || (st.cur ? keyOf(st.cur.ws, st.cur.sid) : null);
        if (from && from !== key && chatKeys().includes(from)) sel.set.add(from);
      }
      toggleSel(key);
      renderSidebar();
      return;
    }
    if (e.shiftKey) { selectRange(sel.anchor || (st.cur && keyOf(st.cur.ws, st.cur.sid)), key, false); renderSidebar(); return; }
    if (sel.set.size) clearSel();
    sel.anchor = key;
    select(ws, s.id);
  }

  // Hold the button on a chat and drag over others to select them.
  function dragStart(e, ws, s) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest(".twisty, input")) return;
    const startKey = ws + "/" + s.id;
    const y0 = e.clientY;
    let dragging = false;
    const move = (ev) => {
      if (!dragging && Math.abs(ev.clientY - y0) < 6) return;
      if (!dragging) { dragging = true; document.body.classList.add("drag-select"); }
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const row = under && under.closest("#projects .chat-row, #projects .sub-row");
      const info = row && treeIndex.get(row.dataset.key);
      if (!info) return;
      selectRange(startKey, info.ws + "/" + info.s.id, false);
      sel.anchor = startKey;
      renderSidebar();
    };
    const up = () => {
      removeEventListener("mousemove", move);
      removeEventListener("mouseup", up);
      document.body.classList.remove("drag-select");
      if (dragging) dragJustEnded = true; // The click that follows must not open a chat.
    };
    addEventListener("mousemove", move);
    addEventListener("mouseup", up);
  }

  function sessionOf(ws, sid) {
    return (st.sessions[ws] || []).find((x) => x.id === sid) || st.children.get(sid);
  }
  // Forget a deleted session everywhere the page keeps it.
  function forgetSession(ws, sid) {
    st.sessions[ws] = (st.sessions[ws] || []).filter((x) => x.id !== sid);
    st.children.delete(sid);
    for (const [cid, c] of st.children) if (c.parent_session_id === sid) st.children.delete(cid);
    sel.set.delete(ws + "/" + sid);
    if (isCur(ws, sid)) { st.cur = null; st.msgs.clear(); $("messages").replaceChildren(); }
  }

  function renderSelbar() {
    const bar = $("selbar");
    // Drop chats that went away.
    for (const k of [...sel.set]) {
      const [ws, sid] = k.split("/");
      if (!sessionOf(ws, sid)) sel.set.delete(k);
    }
    bar.hidden = !sel.set.size && !sel.mode;
    if (bar.hidden) return;
    $("selcount").textContent = sel.set.size ? `${sel.set.size} selected` : "Tap chats to select";
    $("seldelete").disabled = !sel.set.size;
  }

  async function deleteSelected() {
    const picked = [...sel.set].map((k) => {
      const [ws, sid] = k.split("/");
      return { ws, s: sessionOf(ws, sid) };
    }).filter((x) => x.s);
    const kids = picked.filter((x) => x.s.parent_session_id).length;
    if (!picked.length) return;
    const names = picked.slice(0, 4).map((x) => "“" + (x.s.title || "New chat") + "”").join(", ") + (picked.length > 4 ? ` and ${picked.length - 4} more` : "");
    const what = kids === picked.length ? "subagent chat" : kids ? "item" : "chat";
    const yes = await confirmDialog({
      title: picked.length === 1 ? `Delete this ${what}?` : `Delete ${picked.length} ${what}s?`,
      text: `${names} will be deleted with all their messages. This cannot be undone.`,
      ok: picked.length === 1 ? "Delete" : `Delete ${picked.length}`, icon: "del", danger: true,
    });
    if (!yes) return;
    let failed = 0;
    for (const { ws, s } of picked) {
      try {
        await api(`/api/ws/${ws}/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
        forgetSession(ws, s.id);
      } catch { failed++; }
    }
    sel.set.clear();
    sel.mode = false;
    if (!st.cur) { renderHeader(); renderComposer(); renderEmpty(); pickDefault(); }
    renderSidebar();
    toast(failed ? `${picked.length - failed} deleted, ${failed} failed` : `${picked.length} deleted`, !!failed);
  }

  function toggleFold(w) {
    st.folded.has(w.path) ? st.folded.delete(w.path) : st.folded.add(w.path);
    try { localStorage.setItem("folded", JSON.stringify([...st.folded])); } catch {}
    renderSidebar();
  }

  function chatRow(ws, s, viewed, kids, watching) {
    const picked = sel.set.has(ws + "/" + s.id);
    const b = el("div", "tree-row chat-row state" + (isCur(ws, s.id) ? " active" : "") + (picked ? " selected" : ""));
    b.dataset.key = "c:" + s.id;
    b.setAttribute("aria-selected", String(picked));
    b.tabIndex = -1;
    b.setAttribute("role", "treeitem");
    if (kids.length) {
      const open = !st.shutChats.has(s.id) && (watching || st.openChats.has(s.id) || kids.some((k) => k.is_busy));
      const t = el("button", "twisty" + (open ? " open" : ""));
      t.type = "button";
      t.title = open ? "Hide subagents" : "Show subagents";
      t.innerHTML = ICON.caret;
      t.onclick = (e) => {
        e.stopPropagation();
        if (open) { st.shutChats.add(s.id); st.openChats.delete(s.id); }
        else { st.openChats.add(s.id); st.shutChats.delete(s.id); }
        renderSidebar();
      };
      b.append(t);
    } else b.append(el("span", "twisty-space"));
    b.insertAdjacentHTML("beforeend", picked ? ICON.checkBox : ICON.chat);
    b.dataset.sid = s.id;
    const label = el("span", "label", s.title || "New chat");
    label.ondblclick = (e) => { e.stopPropagation(); rename(ws, s); };
    b.append(label);
    b.title = s.title || "New chat";
    onMenu(b, () => chatMenu(ws, s));
    if (kids.length) {
      const c = el("span", "count", String(kids.length));
      c.title = kids.length + (kids.length > 1 ? " subagents" : " subagent");
      b.append(c);
    }
    const dot = el("span", "dot" + (s.is_busy ? " busy" : st.unread.has(keyOf(ws, s.id)) ? " unread" : ""));
    if (dot.className !== "dot") b.append(dot);
    if (viewed.includes(s.id)) {
      const badge = el("span", "badge", "TUI");
      badge.title = "Open in a crush terminal";
      b.append(badge);
    }
    b.append(el("span", "meta", ago(s.updated_at)));
    b.onclick = (e) => chatClick(e, ws, s);
    b.addEventListener("mousedown", (e) => dragStart(e, ws, s));
    return b;
  }

  function subRow(ws, k) {
    const picked = sel.set.has(ws + "/" + k.id);
    const b = el("div", "tree-row sub-row state" + (isCur(ws, k.id) ? " active" : "") + (picked ? " selected" : ""));
    b.dataset.key = "s:" + k.id;
    b.tabIndex = -1;
    b.setAttribute("role", "treeitem");
    b.setAttribute("aria-selected", String(picked));
    b.insertAdjacentHTML("beforeend", picked ? ICON.checkBox : ICON.botSm);
    b.dataset.sid = k.id;
    const label = el("span", "label", k.title || "Subagent");
    label.ondblclick = (e) => { e.stopPropagation(); e.preventDefault(); rename(ws, k); };
    b.append(label);
    b.title = k.title || "Subagent";
    onMenu(b, () => subMenu(ws, k));
    if (k.is_busy) b.append(el("span", "spinner"));
    b.onclick = (e) => chatClick(e, ws, k);
    b.addEventListener("mousedown", (e) => dragStart(e, ws, k));
    return b;
  }

  // ---- Header, composer, empty states ---------------------------------
  function renderHeader() {
    const s = curSession();
    const w = st.cur && st.workspaces.find((x) => x.id === st.cur.ws);
    const title = $("title");
    title.textContent = s ? s.title || "New Session" : "mash";
    title.classList.toggle("editable", !!s);
    title.title = s ? (s.title || "New chat") + " (click or F2 to rename)" : "";
    renderModelChip();
    const sub = $("subtitle");
    sub.replaceChildren();
    const child = !!(s && s.parent_session_id);
    $("back").hidden = !child;
    $("menu").classList.toggle("gone", child);
    if (child) {
      const parent = (st.sessions[st.cur.ws] || []).find((x) => x.id === s.parent_session_id);
      sub.textContent = "Subagent of " + ((parent && parent.title) || "the main agent");
    } else if (w) {
      sub.textContent = w.path + (s && s.prompt_tokens ? `  ·  ${tokens(s.prompt_tokens + s.completion_tokens)} tokens` : "");
    }
    document.title = s ? `${s.title || "Session"} · crush` : "mash";
    const status = $("status");
    status.replaceChildren();
    if (s && s.is_busy) {
      const chip = el("span", "chip-status");
      chip.append(el("span", "spinner"), document.createTextNode("Working"));
      status.append(chip);
    }
    $("busybar").hidden = !(s && s.is_busy);
  }

  function renderComposer() {
    const s = curSession();
    const c = $("composer");
    c.hidden = !st.cur;
    if (!st.cur) return;
    const child = s && s.parent_session_id;
    $("readonly").hidden = !child;
    $("readonly").innerHTML = child ? ICON.eye + "<span>Watching a subagent. To steer it, ask the main agent.</span>" : "";
    if (child && running().length) {
      const b = el("button", "text-btn primary danger", "Stop it");
      b.type = "button";
      b.title = "Stop this subagent (Esc Esc)";
      b.onclick = stop;
      $("readonly").append(b);
    }
    c.querySelector(".composer-row").hidden = !!child;
    $("chips").hidden = !!child;
    const what = running();
    $("stop").hidden = !what.length || !!child;
    $("stop").title = stopTitle(what);
    $("input").placeholder = s && s.is_busy ? "Queue a message for the agent" : "Message the agent";
    updateSend();
  }

  function renderEmpty() {
    const e = $("empty");
    e.replaceChildren();
    let html = "";
    if (!st.running && !st.workspaces.length) {
      html = `<svg class="logo big" viewBox="0 0 32 32"><use href="/assets/icon.svg#mark"/></svg>
        <h2>No crush is running</h2>
        <p>Start <code>crush</code> in a project on the machine. Sessions show up here by themselves.</p>`;
    } else if (!st.workspaces.length) {
      html = `<h2>No project open</h2><p>Open crush in a project to see its sessions here.</p>`;
    } else if (!st.cur) {
      html = `<h2>Pick a session</h2><p>Or start one with <b>+</b> next to a project.</p>`;
    } else if (!st.msgs.size) {
      html = `<p>No messages yet. Say something, or attach a photo or a file.</p>`;
    }
    e.innerHTML = html;
    e.hidden = !html;
  }

  // ---- Messages -------------------------------------------------------
  function indexResults(m) {
    if (m.role !== "tool") return;
    for (const p of m.parts || []) if (p.type === "tool_result") st.results.set(p.data.tool_call_id, p.data);
  }

  let renderQueued = false;
  const dirty = new Set();
  function scheduleRender(id) {
    if (id) dirty.add(id); else dirty.add("*");
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      const all = dirty.has("*");
      const ids = [...dirty];
      dirty.clear();
      if (all) renderAll(false);
      else ids.forEach(renderOne);
    });
  }

  function ordered() {
    return [...st.msgs.values()]
      .filter((m) => m.role === "user" || m.role === "assistant")
      .sort((a, b) => a.created_at - b.created_at || 0);
  }

  function nearBottom() {
    const c = $("chat");
    return c.scrollHeight - c.scrollTop - c.clientHeight < 160;
  }
  function toBottom() {
    const c = $("chat");
    c.scrollTop = c.scrollHeight;
  }

  function renderAll(jump) {
    const stick = jump || nearBottom();
    const box = $("messages");
    const nodes = ordered().map(renderMessage);
    box.replaceChildren(...nodes);
    renderTyping();
    renderEmpty();
    if (stick) toBottom();
  }

  function renderOne(id) {
    const m = st.msgs.get(id);
    const box = $("messages");
    const old = box.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!m) { if (old) old.remove(); return; }
    if (m.role !== "user" && m.role !== "assistant") return renderAll(false);
    const stick = nearBottom();
    const node = renderMessage(m);
    if (old) old.replaceWith(node);
    else {
      // Insert in time order; new messages almost always go last.
      const after = ordered();
      const idx = after.findIndex((x) => x.id === id);
      const next = after[idx + 1] && box.querySelector(`[data-id="${CSS.escape(after[idx + 1].id)}"]`);
      box.insertBefore(node, next || $("typing"));
    }
    renderTyping();
    renderEmpty();
    if (stick) toBottom();
  }

  function renderTyping() {
    const box = $("messages");
    let t = $("typing");
    const s = curSession();
    const last = ordered().at(-1);
    const show = s && s.is_busy && !(last && last.role === "assistant" && isStreaming(last));
    if (!show) { if (t) t.remove(); return; }
    if (!t) {
      t = el("div", "msg assistant");
      t.id = "typing";
      t.innerHTML = '<div class="typing"><span></span><span></span><span></span></div>';
    }
    box.append(t);
  }
  const isStreaming = (m) => !(m.parts || []).some((p) => p.type === "finish");

  function partURL(m, i) {
    return `/api/ws/${st.cur.ws}/sessions/${encodeURIComponent(st.cur.sid)}/messages/${m.id}/parts/${i}`;
  }

  function renderMessage(m) {
    const wrap = el("div", "msg " + m.role);
    wrap.dataset.id = m.id;
    const parts = m.parts || [];
    if (m.role === "user") {
      const atts = el("div", "attachments");
      parts.forEach((p, i) => {
        if (p.type === "binary") atts.append(attachmentNode(p.data, partURL(m, i)));
        if (p.type === "image_url" && p.data.url) atts.append(imageNode(p.data.url));
      });
      if (atts.childElementCount) wrap.append(atts);
      if (st.cur && isChild(st.cur.sid)) {
        const text = parts.filter((p) => p.type === "text").map((p) => p.data.text).join("\n").trim();
        const card = el("div", "task-card");
        const over = el("div", "overline");
        over.innerHTML = ICON.assignment;
        over.append(document.createTextNode(ordered()[0] && ordered()[0].id === m.id ? "Task from the main agent" : "Message from the main agent"));
        card.append(over, mdNode(text));
        wrap.className = "msg task";
        wrap.append(card);
        return wrap;
      }
      // A subagent's report reaches the main agent as a message of its own.
      const reports = parts.filter((p) => p.type === "sub_agent_report");
      if (reports.length) {
        wrap.className = "msg assistant";
        for (const p of reports) wrap.append(reportNode(p.data));
        wrap.append(el("div", "msg-meta", timeOf(m.created_at)));
        return wrap;
      }
      for (const p of parts) {
        if (p.type === "text" && p.data.text) {
          const b = el("div", "bubble");
          b.append(mdNode(p.data.text));
          wrap.append(b);
        } else if (p.type === "shell_command") {
          wrap.append(shellNode(p.data));
        }
      }
      const um = el("div", "msg-meta");
      um.append(document.createTextNode(timeOf(m.created_at)));
      if (messageText(m)) um.append(copyButton(() => messageText(m), "Copy message"));
      wrap.append(um);
      return wrap;
    }

    // Assistant: thinking, text, tool calls (with their results), reports.
    let group = null;
    for (const [i, p] of parts.entries()) {
      if (p.type !== "tool_call") group = null;
      switch (p.type) {
        case "reasoning":
          if (p.data.thinking && p.data.thinking.trim()) wrap.append(thinkingNode(m, p.data));
          break;
        case "text":
          if (p.data.text) wrap.append(mdNode(p.data.text));
          break;
        case "tool_call":
          if (!group) { group = el("div", "tool-group"); wrap.append(group); }
          group.append(SUBAGENT_TOOLS.has(p.data.name) ? subNode(m, p.data) : toolNode(p.data));
          break;
        case "sub_agent_report":
          wrap.append(reportNode(p.data));
          break;
        case "shell_command":
          wrap.append(shellNode(p.data));
          break;
        case "binary":
          wrap.append(attachmentNode(p.data, partURL(m, i)));
          break;
        case "finish":
          if (p.data.reason === "error" || p.data.message) {
            const n = el("div", "notice error");
            n.innerHTML = ICON.alert;
            n.append(el("span", null, [p.data.message, p.data.details].filter(Boolean).join(": ") || "The run failed."));
            wrap.append(n);
          } else if (p.data.reason === "canceled") {
            wrap.append(el("div", "notice info", "Stopped."));
          }
          break;
      }
    }
    // Model and time once per turn: not after the steps that only call tools.
    const fin = parts.find((p) => p.type === "finish");
    if (!wrap.childElementCount && fin) { wrap.hidden = true; return wrap; } // An empty step.
    if (fin && fin.data.reason !== "tool_use") {
      const meta = [m.model_name || m.model, timeOf(m.updated_at || m.created_at)].filter(Boolean).join(" · ");
      const am = el("div", "msg-meta");
      am.append(document.createTextNode(meta));
      // The copy button copies the whole turn's text, not just this step.
      if (turnText(m)) am.append(copyButton(() => turnText(m), "Copy answer"));
      wrap.append(am);
    }
    return wrap;
  }

  // The text the agent wrote in the turn that ends with m: its steps since
  // the last user message, joined.
  function turnText(m) {
    const list = ordered();
    let i = list.findIndex((x) => x.id === m.id);
    const parts = [];
    for (; i >= 0 && list[i].role === "assistant"; i--) {
      const t = messageText(list[i]);
      if (t) parts.unshift(t);
    }
    return parts.join("\n\n");
  }

  function timeOf(ts) {
    if (!ts) return "";
    const d = new Date(ts * 1000);
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function details(key, cls, summary, body) {
    const d = el("details", cls);
    if (st.open.has(key)) d.open = true;
    d.ontoggle = () => (d.open ? st.open.add(key) : st.open.delete(key));
    const s = el("summary");
    s.append(...summary);
    d.append(s);
    if (body) d.append(body);
    return d;
  }

  function thinkingNode(m, r) {
    const secs = r.finished_at && r.started_at ? Math.max(1, Math.round((r.finished_at - r.started_at) / 1000)) : 0;
    const label = r.finished_at ? `Thought${secs ? ` for ${secs}s` : ""}` : "Thinking…";
    const chev = document.createElement("span");
    chev.innerHTML = ICON.chevDown;
    return details("think:" + m.id, "think", [chev.firstChild, document.createTextNode(label)], el("div", "think-body", r.thinking.trim()));
  }

  function parseJSON(s) {
    try { return JSON.parse(s); } catch { return null; }
  }

  // A short description of what a tool call works on.
  function toolArg(name, input) {
    const a = parseJSON(input) || {};
    const pick = (...ks) => { for (const k of ks) if (a[k]) return String(a[k]); return ""; };
    switch (name) {
      case "bash": return pick("command");
      case "view": case "write": case "edit": case "multiedit": return pick("file_path", "path");
      case "grep": return pick("pattern") + (a.path ? "  in " + a.path : "");
      case "glob": return pick("pattern");
      case "ls": return pick("path") || ".";
      case "fetch": case "web_fetch": case "download": case "agentic_fetch": return pick("url", "prompt");
      case "agent": case "agent_dispatch": return pick("label", "prompt").split("\n")[0];
      case "agent_send": case "agent_status": case "agent_stop": return pick("label", "message");
      case "todos": return Array.isArray(a.todos) ? a.todos.length + " items" : "";
      case "job_output": case "job_kill": return pick("shell_id", "id");
      default: {
        const v = Object.values(a).find((x) => typeof x === "string");
        return v ? v.split("\n")[0] : "";
      }
    }
  }

  function toolNode(call) {
    const r = st.results.get(call.id);
    const done = !!r;
    const node = details("tool:" + call.id, "tool" + (done ? (r.is_error ? " err" : " ok") : ""), [], null);
    node.dataset.call = call.id;
    const sum = node.querySelector("summary");
    const chevBox = document.createElement("span");
    chevBox.innerHTML = ICON.chevDown;
    const chev = chevBox.firstChild;
    const name = el("span", "t-name", call.name);
    const arg = el("span", "t-arg", toolArg(call.name, call.input));
    arg.title = arg.textContent;
    const state = el("span", "t-state");
    if (!done) state.append(el("span", "spinner"));
    else state.innerHTML = r.is_error ? ICON.err : ICON.ok;
    const ctl = el("span", "t-ctl");
    sum.append(chev, name, arg, ctl, state);
    fillCtl(node, call.id);

    const body = el("div", "tool-body");
    const input = parseJSON(call.input);
    const longInput = input && (input.content || input.new_string || input.prompt || input.command);
    if (longInput && String(longInput).length > 80) {
      const lab = el("div", "t-label", "input");
      lab.append(copyButton(() => String(longInput), "Copy input"));
      body.append(lab, el("pre", null, String(longInput)));
    }
    if (r) {
      if (r.data && r.mime_type && r.mime_type.startsWith("image/")) {
        const img = el("img");
        img.src = `data:${r.mime_type};base64,${r.data}`;
        body.append(img);
      }
      let out = r.content || "";
      if (call.name === "bash") {
        const meta = parseJSON(r.metadata);
        if (meta && typeof meta.output === "string") out = meta.output || out;
        out = out.replace(/\n*<cwd>[^<]*<\/cwd>\s*$/, "");
      }
      if (out.trim()) {
        const lab = el("div", "t-label", r.is_error ? "error" : "output");
        lab.append(copyButton(() => out, "Copy output"));
        body.append(lab, el("pre", null, out.length > 20000 ? out.slice(0, 20000) + "\n…" : out));
      }
    }
    if (body.childElementCount) node.append(body);
    return node;
  }

  // A subagent started by this message: its name, live state, what it is
  // doing right now, and a button to watch its whole session.
  function subNode(m, call) {
    const sid = childId(m, call);
    const input = parseJSON(call.input) || {};
    const box = el("div", "sub");
    box.dataset.child = sid;
    box.tabIndex = 0;
    box.setAttribute("role", "button");
    box.title = "Watch this subagent";
    box.onclick = () => select(st.cur.ws, sid);
    box.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(st.cur.ws, sid); } };
    const head = el("div", "sub-head");
    const av = el("span", "avatar");
    av.innerHTML = ICON.bot;
    const titles = el("div", "sub-titles");
    titles.append(
      el("div", "sub-name", input.label || "Subagent"),
      el("div", "sub-model", [input.model || "same model", input.access === "write" ? "can edit files" : "read only"].join(" · ")),
    );
    const chip = el("span", "sub-chip");
    head.append(av, titles, chip);
    head.insertAdjacentHTML("beforeend", ICON.chevRight);
    box.append(head);
    if (input.prompt) box.append(el("div", "sub-task", input.prompt));
    box.append(el("div", "sub-act"));
    const bar = el("div", "linear");
    bar.append(el("div"));
    box.append(bar);
    fillSubCard(box);
    return box;
  }

  function childSession(sid) {
    if (!st.cur) return null;
    const s = st.children.get(sid) || (st.sessions[st.cur.ws] || []).find((x) => x.id === sid);
    if (!s) fetchChild(sid);
    return s;
  }

  function fillSubCard(box) {
    const sid = box.dataset.child;
    const s = childSession(sid);
    const chip = box.querySelector(".sub-chip");
    const busy = !s || s.is_busy;
    chip.className = "sub-chip" + (busy ? "" : " done");
    chip.replaceChildren();
    if (!s) chip.append(el("span", "spinner"), document.createTextNode("Starting"));
    else if (s.is_busy) chip.append(el("span", "spinner"), document.createTextNode("Working"));
    else { chip.innerHTML = ICON.ok; chip.append(document.createTextNode("Done")); }
    box.querySelector(".linear").hidden = !busy;

    const act = box.querySelector(".sub-act");
    const a = st.activity.get(sid);
    act.replaceChildren();
    if (a && s && s.is_busy) {
      if (a.tool) act.append(el("b", null, a.tool), el("span", null, a.arg || ""));
      else if (a.text) act.append(el("span", null, a.text));
    }
    act.hidden = !act.childElementCount;
    if (s && s.is_busy && !a) fetchActivity(sid);
  }

  function updateSubCard(sid) {
    const box = document.querySelector(`.sub[data-child="${CSS.escape(sid)}"]`);
    if (box) fillSubCard(box);
  }

  // What a subagent message shows it doing: its last tool call, else its
  // latest line of text.
  function noteActivity(sid, msg) {
    if (msg.role !== "assistant") return;
    const parts = msg.parts || [];
    const call = [...parts].reverse().find((p) => p.type === "tool_call");
    if (call) {
      st.activity.set(sid, { tool: call.data.name, arg: toolArg(call.data.name, call.data.input) });
      return;
    }
    const text = parts.filter((p) => p.type === "text").map((p) => p.data.text).join("").trim();
    if (text) st.activity.set(sid, { text: text.split("\n").filter(Boolean).pop().slice(0, 200) });
  }

  // A subagent already running when the chat opened: read its session once.
  async function fetchActivity(sid) {
    if (st.fetchedActivity.has(sid) || !st.cur) return;
    st.fetchedActivity.add(sid);
    const ws = st.cur.ws;
    try {
      const list = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/messages`);
      for (const msg of list) noteActivity(sid, msg);
      if (st.cur && st.cur.ws === ws) updateSubCard(sid);
    } catch {}
  }

  function reportNode(r) {
    const d = el("div", "report" + (r.failed ? " failed" : ""));
    const head = el("div", "r-head");
    head.innerHTML = r.failed ? ICON.alert : ICON.botSm;
    head.append(document.createTextNode(`${r.label || "Subagent"} ${r.failed ? "failed" : "reported"}${r.model ? " · " + r.model : ""}`));
    d.append(head);
    d.append(mdNode(r.output || ""));
    return d;
  }

  function shellNode(s) {
    const d = el("div", "shell");
    d.append(el("span", "cmd", "$ " + (s.command || "")), document.createTextNode("\n" + (s.output || "")));
    if (s.exit_code) d.append(document.createTextNode(`\n[exit ${s.exit_code}]`));
    return d;
  }

  function attachmentNode(b, url) {
    if (/^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(b.mime)) return imageNode(url);
    const a = el("a", "assist-chip");
    a.href = url;
    a.innerHTML = ICON.file;
    a.append(el("span", null, `${base(b.path) || "file"} · ${size(b.size || 0)}`));
    return a;
  }

  function imageNode(src) {
    const img = el("img", "att-img");
    img.loading = "lazy";
    img.src = src;
    img.alt = "";
    img.onclick = () => openImage(src);
    return img;
  }

  function openImage(src) {
    const lb = $("tpl-lightbox").content.firstElementChild.cloneNode(true);
    lb.querySelector("img").src = src;
    lb.onclick = () => lb.remove();
    document.body.append(lb);
  }

  // ---- Composer -------------------------------------------------------
  function updateSend() {
    $("send").disabled = st.sending || (!$("input").value.trim() && !st.pending.length && !st.skills.length);
  }

  function autoGrow() {
    const t = $("input");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, window.innerHeight * 0.4) + "px";
  }

  function addFiles(list) {
    for (const f of list) {
      const isImg = /^image\//.test(f.type);
      st.pending.push({ file: f, url: isImg ? URL.createObjectURL(f) : null });
    }
    renderChips();
    updateSend();
  }

  function renderChips() {
    const box = $("chips");
    box.replaceChildren();
    st.skills.forEach((k, i) => {
      const c = el("div", "input-chip skill");
      const ic = el("div", "ficon");
      ic.innerHTML = ICON.puzzle;
      const x = el("button", "x");
      x.type = "button";
      x.title = "Remove";
      x.innerHTML = ICON.close;
      x.onclick = () => { st.skills.splice(i, 1); renderChips(); updateSend(); };
      c.append(ic, el("span", "c-name", "skill: " + k.name), x);
      box.append(c);
    });
    st.pending.forEach((p, i) => {
      const c = el("div", "input-chip");
      if (p.url) {
        const img = el("img");
        img.src = p.url;
        c.append(img);
      } else {
        const ic = el("div", "ficon");
        ic.innerHTML = ICON.file;
        c.append(ic);
      }
      const info = el("span", "c-name", p.file.name || "file");
      const sz = el("span", "c-size", size(p.file.size));
      const x = el("button", "x");
      x.innerHTML = ICON.close;
      x.type = "button";
      x.title = "Remove";
      x.onclick = () => {
        if (p.url) URL.revokeObjectURL(p.url);
        st.pending.splice(i, 1);
        renderChips();
        updateSend();
      };
      c.append(info, sz, x);
      box.append(c);
    });
  }

  // A copy of a photo small enough for the model: providers refuse images
  // over 2000px in requests with many images. The original is sent too and
  // saved on disk, untouched.
  async function visionCopy(file) {
    if (!/^image\//.test(file.type) || file.type === "image/svg+xml" || file.type === "image/gif") return null;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size < 3_000_000 && /^image\/(png|jpeg|webp)$/.test(file.type)) { bmp.close(); return null; }
      const cv = document.createElement("canvas");
      cv.width = Math.round(bmp.width * scale);
      cv.height = Math.round(bmp.height * scale);
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      bmp.close();
      return await new Promise((res) => cv.toBlob(res, "image/jpeg", 0.86));
    } catch {
      return null; // E.g. HEIC on a browser that cannot decode it.
    }
  }

  async function send(ev) {
    if (ev) ev.preventDefault();
    if (!st.cur || st.sending) return;
    const text = $("input").value.trim();
    if (!text && !st.pending.length && !st.skills.length) return;
    const { ws, sid } = st.cur;
    if (text.startsWith("!") && text.length > 1 && !st.pending.length && !st.skills.length) return runShell(ws, sid, text.slice(1).trim());
    st.sending = true;
    updateSend();
    const fd = new FormData();
    st.skills.forEach((k) => fd.append("skill", k.id));
    fd.append("text", text);
    const files = st.pending.slice();
    files.forEach((p) => fd.append("file", p.file, p.file.name || "file"));
    for (const [i, p] of files.entries()) {
      const v = await visionCopy(p.file);
      if (v) fd.append("vision-" + i, v, "vision.jpg");
    }
    const bar = $("progress");
    bar.hidden = !files.length;
    bar.firstElementChild.style.width = "0";
    try {
      await new Promise((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open("POST", `/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/send`);
        x.setRequestHeader("X-Mash", "1");
        x.upload.onprogress = (e) => { if (e.lengthComputable) bar.firstElementChild.style.width = (100 * e.loaded / e.total).toFixed(1) + "%"; };
        x.onload = () => {
          if (x.status === 401) { showLogin(); return reject(new Error("not signed in")); }
          if (x.status >= 200 && x.status < 300) return resolve();
          let msg = x.statusText;
          try { msg = JSON.parse(x.responseText).error || msg; } catch {}
          reject(new Error(msg));
        };
        x.onerror = () => reject(new Error("network error"));
        x.send(fd);
      });
      $("input").value = "";
      if (st.sendNowAfter) { st.sendNowAfter = false; sendNow(); } else setTimeout(loadQueue, 300);
      files.forEach((p) => p.url && URL.revokeObjectURL(p.url));
      st.pending = [];
      st.skills = [];
      renderChips();
      autoGrow();
      try { localStorage.removeItem("draft:" + keyOf(ws, sid)); } catch {}
    } catch (e) {
      toast("Not sent: " + e.message, true);
    } finally {
      st.sending = false;
      bar.hidden = true;
      updateSend();
    }
  }

  // What runs under a chat: its own turn, its subagents at any depth
  // (crush leaves them running when the chat's turn is cancelled), and a
  // "!" command started from this page.
  function busyTree(ws, sid) {
    const out = [];
    const s = sessionOf(ws, sid);
    if (s && s.is_busy) out.push(sid);
    const walk = (parent) => {
      for (const k of st.children.values()) {
        if (k.parent_session_id !== parent) continue;
        if (k.is_busy) out.push(k.id);
        walk(k.id);
      }
    };
    walk(sid);
    return out;
  }

  function running(ws = st.cur && st.cur.ws, sid = st.cur && st.cur.sid) {
    if (!ws || !sid) return [];
    const out = busyTree(ws, sid);
    if (st.shell && st.shell.ws === ws && st.shell.sid === sid) out.push("shell");
    return out;
  }

  function stopTitle(what) {
    const subs = what.filter((x) => x !== "shell" && x !== (st.cur && st.cur.sid)).length;
    const parts = [];
    if (what.includes("shell")) parts.push("the shell command");
    if (st.cur && what.includes(st.cur.sid)) parts.push("the agent");
    if (subs) parts.push(subs === 1 ? "1 subagent" : `${subs} subagents`);
    return "Stop " + (parts.join(", ") || "the agent") + " (Esc Esc)";
  }

  // stopAll stops everything running under a chat.
  async function stopAll(ws, sid) {
    const what = running(ws, sid);
    if (!what.length) return;
    if (what.includes("shell") && st.shell) st.shell.abort.abort();
    const ids = what.filter((x) => x !== "shell");
    const res = await Promise.allSettled(ids.map((id) =>
      api(`/api/ws/${ws}/sessions/${encodeURIComponent(id)}/cancel`, { method: "POST" })));
    const failed = res.filter((r) => r.status === "rejected");
    if (failed.length) toast("Could not stop: " + failed[0].reason.message, true);
    else toast(ids.length > 1 ? `Stopped ${ids.length} agents.` : "Stopped.");
    for (const t of [700, 2500, 6000]) setTimeout(() => ids.forEach((id) => refreshSession(ws, id)), t);
  }

  // refreshSession reads a session again and updates the page with it.
  async function refreshSession(ws, sid) {
    try {
      const s = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}`);
      if (isChild(sid)) st.children.set(sid, { ...st.children.get(sid), ...s });
      else upsertSession(ws, s);
    } catch { return; }
    if (!st.cur || st.cur.ws !== ws) return;
    if (isChild(sid)) updateSubCard(sid);
    renderSidebar();
    renderHeader();
    renderComposer();
    renderTyping();
  }

  // Subagents shown as working are read again now and then: crush does not
  // always say when one ends.
  setInterval(() => {
    if (!st.cur || document.visibilityState !== "visible") return;
    for (const k of st.children.values()) if (k.is_busy) refreshSession(st.cur.ws, k.id);
  }, 5000);

  // ---- Commands the agent runs ----------------------------------------
  // Crush runs each command as its own process group; mash lists those of
  // the open project, and each running bash call gets suspend, resume and
  // stop buttons for its processes.
  st.procs = [];
  st.procByCall = new Map();

  function attributeProcs() {
    const calls = [];
    for (const m of st.msgs.values()) {
      const t0 = (m.created_at < 1e12 ? m.created_at * 1000 : m.created_at) - 2000;
      for (const p of m.parts || []) {
        if (p.type !== "tool_call" || p.data.name !== "bash") continue;
        const input = parseJSON(p.data.input) || {};
        const words = new Set(String(input.command || "").split(/[^\w./+@-]+/).filter(Boolean).map((w) => w.split("/").pop()));
        calls.push({ id: p.data.id, t0, words });
      }
    }
    calls.sort((a, b) => b.t0 - a.t0);
    const map = new Map();
    for (const pr of st.procs) {
      const names = pr.argv.slice(0, 3).map((a) => a.split("/").pop());
      const c = calls.find((c) => c.t0 <= pr.start && names.some((n) => c.words.has(n)));
      if (!c) continue;
      if (!map.has(c.id)) map.set(c.id, []);
      map.get(c.id).push(pr);
    }
    st.procByCall = map;
    for (const node of document.querySelectorAll("#messages .tool[data-call]")) fillCtl(node, node.dataset.call);
  }

  function fillCtl(node, id) {
    const ctl = node.querySelector(":scope > summary .t-ctl");
    if (!ctl) return;
    const ps = st.procByCall.get(id) || [];
    ctl.replaceChildren();
    node.classList.toggle("suspended", ps.some((p) => p.suspended));
    if (!ps.length) return;
    const suspended = ps.some((p) => p.suspended);
    const desc = ps.map((p) => `${p.argv.join(" ").slice(0, 80)} (pid ${p.pid}${p.count > 1 ? `, ${p.count} processes` : ""})`).join("\n");
    if (suspended) ctl.append(el("span", "t-badge", "suspended"));
    const btn = (icon, label, action, cls = "") => {
      const b = el("button", "icon-btn small " + cls);
      b.type = "button";
      b.innerHTML = ICON[icon];
      b.title = label + "\n" + desc;
      b.setAttribute("aria-label", label);
      b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); procAction(id, action); };
      return b;
    };
    ctl.append(suspended ? btn("play", "Resume", "resume") : btn("pause", "Suspend", "suspend"), btn("stop", "Stop this command", "stop", "danger"));
  }

  // Crush's shell runs inside crush: a script's loops and builtins have no
  // process of their own, only the programs it starts, one after another.
  // An action applies to the call's current processes, looked up again
  // when they ended meanwhile; stopping keeps killing what the call starts
  // for a few seconds, so a loop runs out instead of carrying on.
  st.stopping = new Map(); // call id -> until when its new processes die

  function signalProcs(ws, ps, action) {
    return Promise.allSettled(ps.map((p) => api(`/api/ws/${ws}/procs/${p.pid}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
    })));
  }

  async function procAction(id, action) {
    if (!st.cur) return;
    const ws = st.cur.ws;
    if (action === "stop") st.stopping.set(id, Date.now() + 5000);
    let bad = null;
    for (let i = 0; i < 3; i++) {
      const ps = st.procByCall.get(id) || [];
      if (!ps.length) { bad = null; break; }
      const res = await signalProcs(ws, ps, action);
      bad = res.find((r) => r.status === "rejected");
      if (!bad) break;
      await loadProcs(); // It moved on to its next program: catch that one.
    }
    if (bad && action !== "stop") toast(bad.reason.message, true);
    else toast({ suspend: "Suspended.", resume: "Resumed.", stop: "Stopped the command." }[action]);
    setTimeout(loadProcs, 200);
    if (action === "stop") stopSweep();
  }

  async function stopSweep() {
    while (st.cur && [...st.stopping.values()].some((t) => t > Date.now())) {
      await new Promise((r) => setTimeout(r, 300));
      await loadProcs();
    }
    st.stopping.clear();
    setTimeout(loadProcs, 1000);
  }

  async function loadProcs() {
    if (!st.cur) return;
    const ws = st.cur.ws;
    try {
      const l = await api(`/api/ws/${ws}/procs`);
      if (!st.cur || st.cur.ws !== ws) return;
      st.procs = l;
    } catch { st.procs = []; }
    attributeProcs();
    for (const [id, until] of st.stopping) {
      const ps = st.procByCall.get(id);
      if (until > Date.now() && ps && ps.length) signalProcs(st.cur.ws, ps, "stop");
    }
  }
  setInterval(() => {
    if (!st.cur || document.visibilityState !== "visible") return;
    if (running().length || st.procs.length) loadProcs();
  }, 2000);

  function stop() {
    if (st.cur) stopAll(st.cur.ws, st.cur.sid);
  }

  // ---- "/" commands, "!" shell ----------------------------------------
  const KIND = { builtin: "Chat", custom: "Your commands", skill: "Skills (attached to your message)", mcp: "MCP prompts" };
  const KIND_ICON = { builtin: "bolt", custom: "terminal", skill: "puzzle", mcp: "open" };
  let slash = { items: [], sel: 0, open: false };

  async function commandsFor(ws) {
    const c = st.commands[ws];
    if (c && Date.now() - c.at < 60000) return c.list;
    const list = await api(`/api/ws/${ws}/commands`);
    list.splice(1, 0, { kind: "builtin", id: "rename", name: "rename", description: "Rename this chat" });
    st.commands[ws] = { at: Date.now(), list };
    return list;
  }

  async function updateSlash() {
    const v = $("input").value;
    const m = /^\/([\w:.\-]*)$/.exec(v);
    if (!m || !st.cur || isChild(st.cur.sid)) return closeSlash();
    let list;
    try { list = await commandsFor(st.cur.ws); } catch { return closeSlash(); }
    if ($("input").value !== v) return; // Typed on meanwhile.
    const q = m[1].toLowerCase();
    const score = (c) => { const n = c.name.toLowerCase(); return n.startsWith(q) ? 0 : n.includes(q) ? 1 : (c.description || "").toLowerCase().includes(q) ? 2 : 9; };
    slash.items = list.filter((c) => score(c) < 9).sort((a, b) => score(a) - score(b));
    slash.sel = 0;
    slash.open = true;
    renderSlash();
  }

  function renderSlash() {
    const box = $("slash");
    box.replaceChildren();
    box.hidden = !slash.open;
    if (!slash.open) return;
    if (!slash.items.length) { box.append(el("div", "slash-empty", "No matching command")); return; }
    let group = "";
    slash.items.forEach((c, i) => {
      if (c.kind !== group) { group = c.kind; box.append(el("div", "slash-group", KIND[c.kind] || c.kind)); }
      const b = el("button", "slash-item" + (i === slash.sel ? " sel" : ""));
      b.type = "button";
      b.setAttribute("role", "option");
      b.innerHTML = ICON[KIND_ICON[c.kind]] || "";
      const t = el("div", "s-text");
      t.append(el("div", "s-name", "/" + c.name), el("div", "s-desc", c.description || (c.args && c.args.length ? "asks for " + c.args.map((a) => a.id).join(", ") : "")));
      b.append(t);
      b.onmousedown = (e) => e.preventDefault(); // Keep the focus in the field.
      b.onclick = () => pickCommand(c);
      box.append(b);
    });
    const sel = box.querySelector(".slash-item.sel");
    if (sel) sel.scrollIntoView({ block: "nearest" });
  }

  function closeSlash() {
    if (!slash.open) return;
    slash.open = false;
    renderSlash();
  }

  function slashKey(e) {
    if (!slash.open || !slash.items.length) {
      if (slash.open && e.key === "Escape") { closeSlash(); return true; }
      return false;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      slash.sel = (slash.sel + (e.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length;
      renderSlash();
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pickCommand(slash.items[slash.sel]);
      return true;
    }
    if (e.key === "Escape") { e.preventDefault(); closeSlash(); return true; }
    return false;
  }

  function pickCommand(c) {
    closeSlash();
    $("input").value = "";
    autoGrow();
    updateSend();
    if (c.kind === "builtin") {
      if (c.id === "new") return newSession(st.cur.ws);
      if (c.id === "model") return setTimeout(openModelDialog, 0);
      if (c.id === "rename") return startRename();
      return runCommand(c, {});
    }
    if (c.kind === "skill") {
      if (!st.skills.some((k) => k.id === c.id)) st.skills.push({ id: c.id, name: c.name });
      renderChips();
      updateSend();
      $("input").focus();
      return;
    }
    if (c.args && c.args.length) return openArgsDialog(c);
    runCommand(c, {});
  }

  async function runCommand(c, args) {
    if (!st.cur) return;
    const { ws, sid } = st.cur;
    try {
      await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/command`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: c.kind, id: c.id, client_id: c.client_id, args }),
      });
      if (c.id === "compact") toast("Compacting this chat…");
    } catch (e) {
      toast(`/${c.name} failed: ${e.message}`, true);
    }
  }

  async function runShell(ws, sid, command) {
    st.sending = true;
    const abort = new AbortController();
    st.shell = { ws, sid, abort };
    updateSend();
    renderComposer();
    try {
      const r = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/shell`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
        signal: abort.signal,
      });
      $("input").value = "";
      autoGrow();
      try { localStorage.removeItem("draft:" + keyOf(ws, sid)); } catch {}
      if (r && r.exit_code) toast(`Exited with ${r.exit_code}`);
    } catch (e) {
      if (abort.signal.aborted) {
        $("input").value = "";
        autoGrow();
        toast("Shell command stopped.");
      } else toast("Shell command failed: " + e.message, true);
    } finally {
      st.shell = null;
      st.sending = false;
      updateSend();
      renderComposer();
    }
  }

  // ---- Dialogs: command arguments, plain prompts, model ---------------
  function showDialog(id) {
    $("dialog-scrim").hidden = false;
    for (const d of $("dialog-scrim").children) d.hidden = d.id !== id;
  }
  function closeDialog() {
    $("dialog-scrim").hidden = true;
    const c = pendingCancel;
    pendingCancel = null;
    if (c && !$("confirm-dialog").hidden) c();
  }

  // A Material confirmation dialog in place of the browser's confirm().
  // Resolves true when confirmed.
  function confirmDialog({ title, text, ok, icon, danger }) {
    return new Promise((resolve) => {
      $("confirm-title").textContent = title;
      $("confirm-text").textContent = text;
      $("confirm-icon").innerHTML = icon ? ICON[icon] : "";
      $("confirm-icon").hidden = !icon;
      const okBtn = $("confirm-ok");
      okBtn.textContent = ok;
      okBtn.classList.toggle("danger", !!danger);
      $("confirm-dialog").classList.toggle("danger", !!danger);
      let settled = false;
      const done = (v) => {
        if (settled) return;
        settled = true;
        okBtn.onclick = $("confirm-cancel").onclick = null;
        document.removeEventListener("keydown", onKey, true);
        // Clear the cancel hook first: closeDialog would otherwise call it
        // and turn a confirmation into a cancel.
        pendingCancel = null;
        closeDialog();
        resolve(v);
      };
      const cancelBtn = $("confirm-cancel");
      // The keys stay in the dialog: arrows and Tab move between the two
      // buttons, Enter presses the focused one, Esc cancels.
      const onKey = (e) => {
        const other = document.activeElement === okBtn ? cancelBtn : okBtn;
        if (e.key === "Escape") done(false);
        else if (e.key === "Enter" || e.key === " ") done(document.activeElement !== cancelBtn);
        else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"].includes(e.key)) other.focus();
        else return;
        e.preventDefault();
        e.stopPropagation();
      };
      okBtn.onclick = () => done(true);
      cancelBtn.onclick = () => done(false);
      document.addEventListener("keydown", onKey, true);
      pendingCancel = () => done(false);
      showDialog("confirm-dialog");
      okBtn.focus(); // Del then Enter deletes.
    });
  }
  let pendingCancel = null;

  let argsDone = null;
  function openArgsDialog(c) {
    askFields(`/${c.name}`, c.description || "", c.args.map((a) => ({ id: a.id, label: a.title || a.id, hint: a.description, required: a.required })),
      (vals) => runCommand(c, vals));
  }
  function askFields(title, desc, fields, done) {
    $("args-title").textContent = title;
    $("args-desc").textContent = desc;
    $("args-desc").hidden = !desc;
    const box = $("args-fields");
    box.replaceChildren();
    for (const f of fields) {
      const wrap = el("div", "field-outlined");
      const lab = el("label", null, f.label + (f.required ? " *" : ""));
      const inp = el("input");
      inp.name = f.id;
      inp.value = f.value || "";
      inp.required = !!f.required;
      inp.id = "arg-" + f.id;
      lab.htmlFor = inp.id;
      wrap.append(lab, inp);
      if (f.hint) wrap.append(el("div", "hint", f.hint));
      box.append(wrap);
    }
    argsDone = done;
    showDialog("args-dialog");
    const first = box.querySelector("input");
    if (first) { first.focus(); first.select(); }
  }

  async function loadModel() {
    if (!st.cur || isChild(st.cur.sid)) { renderModelChip(); return; }
    const { ws, sid } = st.cur;
    try {
      const m = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/model`);
      if (isCur(ws, sid)) { st.model = m; renderModelChip(); }
    } catch { /* A chat that never ran may have none yet. */ }
  }

  function modelLabel(m) {
    if (!m) return "";
    return (m.name || m.model || "").split(" · ")[0] + (m.reasoning_effort ? " · " + m.reasoning_effort : "");
  }
  function renderModelChip() {
    const chip = $("model");
    const show = !!(st.cur && !isChild(st.cur.sid) && st.model);
    chip.hidden = !show;
    if (show) $("model-name").textContent = modelLabel(st.model);
  }

  async function openModelDialog() {
    if (!st.cur || isChild(st.cur.sid)) return;
    const pop = $("model-pop");
    if (!pop.hidden) return closeModelPop();
    const ws = st.cur.ws;
    let list;
    try {
      const c = st.models[ws];
      list = c && Date.now() - c.at < 60000 ? c.list : await api(`/api/ws/${ws}/models`);
      st.models[ws] = { at: Date.now(), list };
    } catch (e) { return toast("Could not list models: " + e.message, true); }
    const cur = st.model || {};
    pop.replaceChildren();
    for (const p of list) {
      if (list.length > 1) pop.append(el("div", "pop-group", p.name));
      for (const m of p.models) {
        const on = cur.provider === p.id && cur.model === m.id;
        const row = el("div", "pop-row" + (on ? " sel" : ""));
        const name = el("button", "pop-name");
        name.type = "button";
        name.append(el("span", "pop-check"), el("span", "pop-label", m.name.split(" · ")[0]));
        name.title = `${m.name}${m.context_window ? " · " + tokens(m.context_window) + " context" : ""}`;
        name.onclick = () => applyModel(p.id, m.id, on ? cur.reasoning_effort : (m.default_effort || ""));
        row.append(name);
        if (m.efforts && m.efforts.length) {
          const pills = el("div", "pills");
          for (const e of m.efforts) {
            const b = el("button", "pill" + (on && cur.reasoning_effort === e ? " sel" : ""), e);
            b.type = "button";
            b.title = `${m.name.split(" · ")[0]}, ${e} effort`;
            b.onclick = () => applyModel(p.id, m.id, e);
            pills.append(b);
          }
          row.append(pills);
        }
        pop.append(row);
      }
    }
    pop.hidden = false;
    $("model").classList.add("open");
    const sel = pop.querySelector(".pop-row.sel .pill.sel") || pop.querySelector(".pop-row.sel .pop-name") || pop.querySelector(".pop-name");
    if (sel) sel.focus();
  }

  function modelPopKey(e) {
    const pop = $("model-pop");
    const rows = [...pop.querySelectorAll(".pop-row")];
    const row = document.activeElement.closest(".pop-row");
    if (!row) return;
    const ctrls = [...row.querySelectorAll("button")];
    const ci = ctrls.indexOf(document.activeElement);
    const ri = rows.indexOf(row);
    const toRow = (j) => {
      const r = rows[(j + rows.length) % rows.length];
      const cs = [...r.querySelectorAll("button")];
      (cs[Math.min(ci, cs.length - 1)] || cs[0]).focus();
    };
    if (e.key === "ArrowDown") toRow(ri + 1);
    else if (e.key === "ArrowUp") toRow(ri - 1);
    else if (e.key === "ArrowRight") ctrls[Math.min(ci + 1, ctrls.length - 1)].focus();
    else if (e.key === "ArrowLeft") ctrls[Math.max(ci - 1, 0)].focus();
    else if (e.key === "Home") toRow(0);
    else if (e.key === "End") toRow(rows.length - 1);
    else if (e.key === "Escape") { closeModelPop(); $("model").focus(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  function closeModelPop() {
    $("model-pop").hidden = true;
    $("model").classList.remove("open");
  }

  async function applyModel(provider, model, effort) {
    if (!st.cur) return;
    const { ws, sid } = st.cur;
    closeModelPop();
    try {
      st.model = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/model`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, model, reasoning_effort: effort }),
      });
      renderModelChip();
    } catch (e) {
      toast("Could not switch: " + e.message, true);
    }
  }

  // ---- Context menus on the tree ---------------------------------------
  function onMenu(node, items) {
    node.addEventListener("contextmenu", (e) => { e.preventDefault(); openMenu(e.clientX, e.clientY, items()); });
    // Long press on touch screens.
    let t = null;
    node.addEventListener("touchstart", (e) => {
      const p = e.touches[0];
      t = setTimeout(() => { t = null; openMenu(p.clientX, p.clientY, items()); }, 550);
    }, { passive: true });
    const cancel = () => { if (t) clearTimeout(t); t = null; };
    node.addEventListener("touchend", (e) => { if (!t && document.querySelector(".ctx-menu")) e.preventDefault(); cancel(); });
    node.addEventListener("touchmove", cancel, { passive: true });
  }

  let menuOpener = null;
  function openMenu(x, y, items) {
    closeMenu();
    menuOpener = document.activeElement;
    const m = el("div", "ctx-menu");
    m.setAttribute("role", "menu");
    for (const it of items) {
      if (it === "-") { m.append(el("div", "ctx-sep")); continue; }
      const b = el("button", "ctx-item" + (it.danger ? " danger" : ""));
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.innerHTML = ICON[it.icon] || "";
      b.append(el("span", "ctx-label", it.label));
      if (it.kbd) b.append(el("kbd", null, it.kbd));
      b.onclick = () => { closeMenu(false); it.run(); };
      m.append(b);
    }
    m.addEventListener("keydown", (e) => {
      const items = [...m.querySelectorAll(".ctx-item")];
      const i = items.indexOf(document.activeElement);
      const go = (j) => items[(j + items.length) % items.length].focus();
      if (e.key === "ArrowDown") go(i + 1);
      else if (e.key === "ArrowUp") go(i - 1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(items.length - 1);
      else if (e.key === "Escape" || e.key === "Tab") closeMenu(true);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    document.body.append(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
    m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
    const first = m.querySelector(".ctx-item");
    if (first) first.focus();
  }
  function closeMenu(restore) {
    const had = document.querySelector(".ctx-menu");
    document.querySelectorAll(".ctx-menu").forEach((m) => m.remove());
    if (had && restore && menuOpener && menuOpener.isConnected) menuOpener.focus();
  }
  function menuAt(node, items) {
    const r = node.getBoundingClientRect();
    openMenu(r.left + Math.min(48, r.width / 3), r.bottom - 4, items);
  }

  function chatMenu(ws, s) {
    const key = ws + "/" + s.id;
    if (sel.set.size > 1 && sel.set.has(key)) return selectionMenu();
    const items = [
      { icon: "open", label: "Open", kbd: "Enter", run: () => select(ws, s.id) },
      { icon: "edit", label: "Rename…", kbd: "F2", run: () => renameSession(ws, s) },
      { icon: "tune", label: "Switch model…", kbd: "Alt+M", run: () => { if (!isCur(ws, s.id)) select(ws, s.id); setTimeout(openModelDialog, 0); } },
      { icon: "compress", label: "Compact (summarize)", run: () => api(`/api/ws/${ws}/sessions/${encodeURIComponent(s.id)}/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "builtin", id: "compact" }) }).then(() => toast("Compacting…"), (e) => toast(e.message, true)) },
    ];
    if (running(ws, s.id).length) items.push({ icon: "stop", label: busyTree(ws, s.id).length > 1 ? "Stop the agent and its subagents" : "Stop", kbd: "Esc Esc", run: () => stopAll(ws, s.id) });
    items.push("-", { icon: "selectIcon", label: sel.set.has(key) ? "Unselect" : "Select", kbd: "Ctrl+click", run: () => { toggleSel(key); sel.mode = matchMedia("(hover: none)").matches && sel.set.size > 0; renderSidebar(); } });
    items.push({ icon: "copy", label: "Copy title", run: () => copyText(s.title || "") });
    items.push({ icon: "del", label: "Delete chat…", kbd: "Del", danger: true, run: () => deleteSession(ws, s) });
    return items;
  }

  function subMenu(ws, k) {
    const key = ws + "/" + k.id;
    if (sel.set.size > 1 && sel.set.has(key)) return selectionMenu();
    const items = [{ icon: "open", label: "Watch", kbd: "Enter", run: () => select(ws, k.id) }];
    if (busyTree(ws, k.id).length) items.push({ icon: "stop", label: "Stop this subagent", run: () => stopAll(ws, k.id) });
    items.push({ icon: "edit", label: "Rename…", kbd: "F2", run: () => renameSession(ws, k) });
    items.push("-", { icon: "selectIcon", label: sel.set.has(key) ? "Unselect" : "Select", kbd: "Ctrl+click", run: () => { toggleSel(key); sel.mode = matchMedia("(hover: none)").matches && sel.set.size > 0; renderSidebar(); } });
    items.push({ icon: "copy", label: "Copy title", run: () => copyText(k.title || "") });
    items.push({ icon: "del", label: "Delete subagent chat…", kbd: "Del", danger: true, run: () => deleteSession(ws, k) });
    return items;
  }

  function selectionMenu() {
    return [
      { icon: "del", label: `Delete ${sel.set.size} selected…`, kbd: "Del", danger: true, run: deleteSelected },
      { icon: "close", label: "Clear selection", kbd: "Esc", run: clearSel },
    ];
  }

  function projectMenu(w) {
    const folded = st.folded.has(w.path);
    return [
      { icon: "edit", label: "New chat", kbd: "Alt+N", run: () => newSession(w.id) },
      { icon: "open", label: folded ? "Unfold" : "Fold", kbd: folded ? "→" : "←", run: () => toggleFold(w) },
      "-",
      { icon: "copy", label: "Copy path", run: () => copyText(w.path) },
    ];
  }

  function renameSession(ws, s) { rename(ws, s); }

  async function deleteSession(ws, s) {
    const child = !!s.parent_session_id;
    const yes = await confirmDialog({
      title: child ? "Delete this subagent chat?" : "Delete this chat?",
      text: `"${s.title || "New chat"}" and all its messages will be deleted. This cannot be undone.`,
      ok: "Delete", icon: "del", danger: true,
    });
    if (!yes) return;
    try {
      await api(`/api/ws/${ws}/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
      const parent = s.parent_session_id;
      const wasOpen = isCur(ws, s.id);
      forgetSession(ws, s.id);
      if (wasOpen) {
        // Deleting the subagent you watch takes you back to its chat.
        if (parent) select(ws, parent);
        else { renderHeader(); renderComposer(); renderEmpty(); pickDefault(); }
      }
      renderSidebar();
    } catch (e) { toast("Could not delete: " + e.message, true); }
  }

  // The clipboard API needs HTTPS; mash usually runs on plain HTTP on the
  // LAN, where the older copy command still works.
  function writeClipboard(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
    return new Promise((resolve, reject) => {
      const ta = document.createElement("textarea");
      ta.value = t;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
      const active = document.activeElement;
      document.body.append(ta);
      ta.select();
      ta.setSelectionRange(0, t.length);
      let ok = false;
      try { ok = document.execCommand("copy"); } catch {}
      ta.remove();
      if (active && active.focus) active.focus({ preventScroll: true });
      ok ? resolve() : reject(new Error("copy refused"));
    });
  }
  function copyText(t, what = "Copied") {
    writeClipboard(t).then(() => toast(what), () => toast("Could not copy; select the text instead", true));
  }

  // The text of a message, as markdown.
  function messageText(m) {
    return (m.parts || []).filter((p) => p.type === "text" && p.data.text).map((p) => p.data.text).join("\n\n").trim();
  }

  // Right click in the chat: copy what is under the pointer.
  function messageMenu(e) {
    const msgEl = e.target.closest(".msg");
    if (!msgEl || e.target.closest("a, input, textarea")) return;
    const m = st.msgs.get(msgEl.dataset.id);
    const items = [];
    const selText = String(getSelection() || "").trim();
    if (selText) items.push({ icon: "copy", label: "Copy selection", kbd: "Ctrl+C", run: () => copyText(selText) });
    const pre = e.target.closest("pre");
    if (pre) items.push({ icon: "copy", label: "Copy code", run: () => copyText((pre.querySelector("code") || pre).innerText.replace(/\nCopy$/, ""), "Code copied") });
    const tool = e.target.closest(".tool");
    if (tool && tool.dataset.call) {
      const r = st.results.get(tool.dataset.call);
      const call = findCall(tool.dataset.call);
      if (r && r.content) items.push({ icon: "copy", label: "Copy output", run: () => copyText(toolOutput(call, r), "Output copied") });
      if (call) {
        const arg = toolArg(call.name, call.input);
        if (arg) items.push({ icon: "copy", label: call.name === "bash" ? "Copy command" : "Copy argument", run: () => copyText(arg) });
      }
    }
    const img = e.target.closest("img");
    if (img && img.src) items.push({ icon: "open", label: "Open image", run: () => window.open(img.src, "_blank", "noopener") });
    const text = m && messageText(m);
    if (text) items.push({ icon: "copy", label: "Copy message", run: () => copyText(text, "Message copied") });
    if (!items.length) return;
    e.preventDefault();
    openMenu(e.clientX, e.clientY, items);
  }

  function findCall(id) {
    for (const m of st.msgs.values()) for (const p of m.parts || []) if (p.type === "tool_call" && p.data.id === id) return p.data;
    return null;
  }
  function toolOutput(call, r) {
    let out = r.content || "";
    if (call && call.name === "bash") {
      const meta = parseJSON(r.metadata);
      if (meta && typeof meta.output === "string") out = meta.output || out;
      out = out.replace(/\n*<cwd>[^<]*<\/cwd>\s*$/, "");
    }
    return out;
  }

  function copyButton(text, label = "Copy") {
    const b = el("button", "msg-act");
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.innerHTML = ICON.copy;
    b.onclick = (e) => { e.stopPropagation(); copyText(text(), "Copied"); };
    return b;
  }

  // ---- Keyboard ---------------------------------------------------------
  const SHORTCUTS = [
    ["Anywhere", [
      ["Type", "Start a message (type anywhere)"],
      ["/", "Commands"],
      ["Alt+↑  Alt+↓", "Previous / next chat"],
      ["Alt+N", "New chat in this project"],
      ["Alt+M", "Model and effort"],
      ["Alt+A", "Attach files"],
      ["F2", "Rename this chat"],
      ["Ctrl+K", "Go to the session tree"],
      ["Ctrl+B", "Show / hide the sidebar"],
      ["PgUp  PgDn  Home  End", "Scroll the chat"],
      ["Esc Esc", "Stop everything running in this chat: the agent, its subagents, a ! command"],
      ["?", "This help"],
    ]],
    ["Session tree", [
      ["↑  ↓  Home  End", "Move"],
      ["→  ←", "Unfold / fold, or go to the parent"],
      ["Enter", "Open, then write"],
      ["F2", "Rename"],
      ["Del", "Delete the chat"],
      ["Menu  Shift+F10", "More actions"],
      ["Ctrl+click  Shift+click", "Select chats (or drag over them)"],
      ["Space  Shift+↑  Shift+↓", "Select from the keyboard"],
      ["Ctrl+A", "Select every chat of the project"],
      ["Del", "Delete the selected chats"],
    ]],
    ["Message", [
      ["Enter", "Send"],
      ["Shift+Enter", "New line"],
      ["Ctrl+Enter", "While the agent works: stop it and send now"],
      ["↑  ↓", "Earlier messages (on an empty field)"],
      ["!command", "Run a shell command"],
    ]],
    ["Menus and dialogs", [
      ["↑  ↓  ←  →", "Move (← → pick the effort in the model menu)"],
      ["Enter", "Choose"],
      ["Esc", "Close"],
    ]],
  ];

  function openHelp() {
    const box = $("help-body");
    box.replaceChildren();
    for (const [group, rows] of SHORTCUTS) {
      box.append(el("div", "help-group", group));
      for (const [keys, what] of rows) {
        const r = el("div", "help-row");
        const k = el("div", "help-keys");
        for (const part of keys.split("  ")) k.append(el("kbd", null, part));
        r.append(k, el("div", "help-what", what));
        box.append(r);
      }
    }
    showDialog("help-dialog");
    $("help-close").focus();
  }

  function scrollChat(dir) {
    const c = $("chat");
    c.scrollBy({ top: dir * c.clientHeight * 0.85, behavior: "smooth" });
  }

  // The chats and subagents in the order the tree shows them.
  function stepChat(dir) {
    const rows = [...document.querySelectorAll("#projects .chat-row, #projects .sub-row")];
    if (!rows.length) return;
    const curKey = st.cur && (isChild(st.cur.sid) ? "s:" : "c:") + st.cur.sid;
    let i = rows.findIndex((r) => r.dataset.key === curKey);
    i = i < 0 ? (dir > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + dir));
    const info = treeIndex.get(rows[i].dataset.key);
    if (info && !isCur(info.ws, info.s.id)) select(info.ws, info.s.id, false);
  }

  function focusTree() {
    if (matchMedia("(max-width: 860px)").matches) setDrawer(true);
    $("app").classList.remove("sidebar-hidden");
    const r = document.querySelector("#projects .tree-row.active") || document.querySelector("#projects .tree-row");
    if (r) r.focus();
  }

  function toggleSidebar() {
    if (matchMedia("(max-width: 860px)").matches) return setDrawer(!$("app").classList.contains("drawer-open"));
    const hidden = $("app").classList.toggle("sidebar-hidden");
    try { localStorage.setItem("sidebar", hidden ? "hidden" : ""); } catch {}
  }

  function treeKey(e) {
    const row = e.target.closest(".tree-row");
    if (!row || e.target.closest("input")) return;
    const rows = [...$("projects").querySelectorAll(".tree-row")];
    const i = rows.indexOf(row);
    const info = treeIndex.get(row.dataset.key);
    if (!info) return;
    const focus = (r) => { if (r) { r.focus(); r.scrollIntoView({ block: "nearest" }); } };
    const byKey = (k) => $("projects").querySelector(`.tree-row[data-key="${CSS.escape(k)}"]`);
    const setOpen = (open) => {
      if (open) { st.openChats.add(info.s.id); st.shutChats.delete(info.s.id); }
      else { st.shutChats.add(info.s.id); st.openChats.delete(info.s.id); }
      renderSidebar();
    };
    const chatKey = info.kind === "c" || info.kind === "s" ? info.ws + "/" + info.s.id : null;
    if (e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      const step = e.key === "ArrowDown" ? 1 : -1;
      let j = i + step;
      while (rows[j] && !rows[j].matches(".chat-row, .sub-row")) j += step;
      const next = rows[j] && treeIndex.get(rows[j].dataset.key);
      if (next) {
        if (!sel.anchor && chatKey) sel.anchor = chatKey;
        const nextKey = next.ws + "/" + next.s.id;
        selectRange(sel.anchor, nextKey, false);
        renderSidebar();
        focus(byKey(rows[j].dataset.key));
      }
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "a") {
      const ws = info.kind === "p" ? info.w.id : info.ws;
      for (const s of st.sessions[ws] || []) if (!s.parent_session_id) sel.set.add(ws + "/" + s.id);
      for (const r of $("projects").querySelectorAll(".sub-row")) {
        const i2 = treeIndex.get(r.dataset.key);
        if (i2 && i2.ws === ws) sel.set.add(ws + "/" + i2.s.id);
      }
      renderSidebar();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    switch (e.key) {
      case "ArrowDown": focus(rows[i + 1]); break;
      case "ArrowUp": focus(rows[i - 1]); break;
      case "Home": focus(rows[0]); break;
      case "End": focus(rows[rows.length - 1]); break;
      case "ArrowRight":
        if (info.kind === "p" && info.folded) toggleFold(info.w);
        else if (info.kind === "c" && info.kids && !info.open) setOpen(true);
        else focus(rows[i + 1]);
        break;
      case "ArrowLeft":
        if (info.kind === "p" && !info.folded) toggleFold(info.w);
        else if (info.kind === "c" && info.open) setOpen(false);
        else if (info.kind === "s") focus(byKey("c:" + info.parent));
        else if (info.kind === "c") focus(byKey("p:" + info.ws));
        break;
      case " ":
        if (chatKey) { toggleSel(chatKey); renderSidebar(); break; }
        if (info.kind === "p") toggleFold(info.w);
        break;
      case "Enter":
        if (info.kind === "p") toggleFold(info.w);
        else { select(info.ws, info.s.id); if (!isChild(info.s.id)) $("input").focus(); }
        break;
      case "F2":
        if (info.kind !== "p") rename(info.ws, info.s);
        break;
      case "Delete":
      case "Backspace":
        if (sel.set.size && (!chatKey || sel.set.has(chatKey) || sel.set.size > 1)) deleteSelected();
        else if (info.kind === "c" || info.kind === "s") deleteSession(info.ws, info.s);
        break;
      case "ContextMenu":
        menuAt(row, info.kind === "p" ? projectMenu(info.w) : info.kind === "c" ? chatMenu(info.ws, info.s) : subMenu(info.ws, info.s));
        break;
      default:
        if (e.key === "F10" && e.shiftKey) {
          menuAt(row, info.kind === "p" ? projectMenu(info.w) : info.kind === "c" ? chatMenu(info.ws, info.s) : subMenu(info.ws, info.s));
          break;
        }
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  // Up and down on an empty message field go through what was sent here.
  const hist = { idx: -1, draft: "" };
  function sentTexts() {
    return ordered().filter((m) => m.role === "user").map((m) =>
      (m.parts || []).filter((p) => p.type === "text").map((p) => p.data.text).join("\n")
        .replace(/\n*Files sent from mash, saved on this machine:[\s\S]*$/, "").trim()).filter(Boolean);
  }
  function historyKey(e) {
    if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return false;
    const input = $("input");
    const v = input.value;
    const firstLine = input.selectionStart <= (v.includes("\n") ? v.indexOf("\n") : v.length);
    const lastLine = input.selectionEnd >= (v.includes("\n") ? v.lastIndexOf("\n") + 1 : 0);
    const texts = sentTexts();
    if (e.key === "ArrowUp") {
      if (!texts.length || !(v === "" || hist.idx >= 0) || !firstLine) return false;
      if (hist.idx < 0) { hist.draft = v; hist.idx = texts.length; }
      if (hist.idx > 0) hist.idx--;
      input.value = texts[hist.idx];
    } else {
      if (hist.idx < 0 || !lastLine) return false;
      hist.idx++;
      if (hist.idx >= texts.length) { input.value = hist.draft; hist.idx = -1; }
      else input.value = texts[hist.idx];
    }
    e.preventDefault();
    autoGrow();
    updateSend();
    input.setSelectionRange(input.value.length, input.value.length);
    return true;
  }

  let lastEsc = 0;
  function globalKey(e) {
    const inField = !!e.target.closest("input, textarea, select, [contenteditable]");
    if (e.key === "Escape") {
      if (document.querySelector(".ctx-menu")) { closeMenu(true); return; }
      if (!$("model-pop").hidden) { closeModelPop(); $("model").focus(); return; }
      if (!$("dialog-scrim").hidden) { closeDialog(); return; }
      if (slash.open) return; // The field closes it.
      if (clearSel()) return;
      if ($("app").classList.contains("drawer-open")) { setDrawer(false); return; }
      if (running().length && !e.repeat) {
        e.preventDefault();
        if (Date.now() - lastEsc < 1500) { lastEsc = 0; stop(); }
        else { lastEsc = Date.now(); toast("Press Esc again to " + stopTitle(running()).replace(/ \(Esc Esc\)$/, "").toLowerCase()); }
      }
      return;
    }
    if (!$("dialog-scrim").hidden) return; // Dialogs keep their keys.
    // Alt shortcuts work everywhere, even while typing.
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      switch (e.code) {
        case "ArrowUp": stepChat(-1); break;
        case "ArrowDown": stepChat(1); break;
        case "KeyN": if (st.cur) newSession(st.cur.ws); else if (st.workspaces[0]) newSession(st.workspaces[0].id); break;
        case "KeyM": closeSlash(); setTimeout(openModelDialog, 0); break;
        case "KeyA": if (st.cur) $("files").click(); break;
        default: return;
      }
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      if (e.key === "k") { e.preventDefault(); focusTree(); }
      else if (e.key === "b") { e.preventDefault(); toggleSidebar(); }
      return;
    }
    if (inField || document.querySelector(".ctx-menu") || !$("model-pop").hidden) return;
    if (e.target.closest("#projects .tree-row")) return; // The tree has its own keys.
    switch (e.key) {
      case "F2": if (st.cur) { e.preventDefault(); startRename(); } return;
      case "?": e.preventDefault(); openHelp(); return;
      case "/":
        if (!st.cur || !$("composer").querySelector(".composer-row") || $("composer").querySelector(".composer-row").hidden) return;
        e.preventDefault();
        $("input").focus();
        $("input").value = "/";
        updateSlash();
        return;
      case "PageUp": case "PageDown": e.preventDefault(); scrollChat(e.key === "PageUp" ? -1 : 1); return;
      case "Home": e.preventDefault(); $("chat").scrollTo({ top: 0, behavior: "smooth" }); return;
      case "End": e.preventDefault(); $("chat").scrollTo({ top: $("chat").scrollHeight, behavior: "smooth" }); return;
    }
    // Type anywhere: a printable key lands in the message field.
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && st.cur && !e.target.closest("button, a, .sub, [role=button]")) {
      const row = $("composer").querySelector(".composer-row");
      if (row && !row.hidden && !$("composer").hidden) $("input").focus();
    }
  }

  // ---- Queued messages ------------------------------------------------
  // Crush keeps messages sent while the agent works until its turn ends,
  // and sends no events about that queue: look while the agent is busy.
  async function loadQueue() {
    if (!st.cur) return;
    const { ws, sid } = st.cur;
    try {
      const q = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/queue`);
      if (!isCur(ws, sid)) return;
      if (JSON.stringify(q) !== JSON.stringify(st.queue)) { st.queue = q; renderQueue(); }
    } catch { /* A subagent or a closed project has no queue. */ }
  }
  setInterval(() => {
    const s = curSession();
    if (s && (s.is_busy || st.queue.length) && document.visibilityState === "visible") loadQueue();
  }, 2000);

  function renderQueue() {
    const box = $("queued");
    box.replaceChildren();
    box.hidden = !st.queue.length;
    if (!st.queue.length) return;
    const head = el("div", "queued-head");
    head.append(el("span", "queued-label", st.queue.length === 1 ? "Queued, sent when the agent finishes" : `${st.queue.length} queued, sent when the agent finishes`));
    const now = el("button", "text-btn primary", "Send now");
    now.type = "button";
    now.title = "Stop the agent and send now (Ctrl+Enter)";
    now.onclick = sendNow;
    const drop = el("button", "text-btn", "Discard");
    drop.type = "button";
    drop.onclick = clearQueue;
    head.append(drop, now);
    box.append(head);
    for (const t of st.queue) {
      const m = el("div", "msg user queued");
      const b = el("div", "bubble");
      b.append(mdNode(t));
      m.append(b);
      box.append(m);
    }
    if (nearBottom()) toBottom();
  }

  async function sendNow() {
    if (!st.cur) return;
    const { ws, sid } = st.cur;
    toast("Stopping the agent and sending…");
    try {
      await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/queue/send-now`, { method: "POST" });
      st.queue = [];
      renderQueue();
    } catch (e) { toast("Could not send now: " + e.message, true); loadQueue(); }
  }

  async function clearQueue() {
    if (!st.cur) return;
    const { ws, sid } = st.cur;
    try {
      await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}/queue/clear`, { method: "POST" });
      st.queue = [];
      renderQueue();
    } catch (e) { toast("Could not discard: " + e.message, true); }
  }

  // ---- Theme ----------------------------------------------------------
  function applyTheme(t) {
    const root = document.documentElement;
    if (t === "light" || t === "dark") root.dataset.theme = t; else delete root.dataset.theme;
    try { t === "light" || t === "dark" ? localStorage.setItem("theme", t) : localStorage.removeItem("theme"); } catch {}
    document.querySelectorAll("#theme button").forEach((b) => b.classList.toggle("sel", b.dataset.theme === (t || "auto")));
    // The browser's own bars follow the page.
    const dark = t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      if (t === "light" || t === "dark") { m.removeAttribute("media"); m.content = dark ? "#141218" : "#fef7ff"; }
    });
  }

  // ---- Drawer, login, wiring ------------------------------------------
  // Renaming happens in place: the name becomes a field where it is, in the
  // top bar or in the tree. Enter or leaving the field saves; Esc cancels.
  function inlineEdit(label, value, save) {
    if (label.dataset.editing) return;
    label.dataset.editing = "1";
    const input = el("input", "inline-edit");
    input.value = value;
    input.maxLength = 200;
    label.hidden = true;
    label.after(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      input.remove();
      label.hidden = false;
      delete label.dataset.editing;
      if (ok && v && v !== value) save(v);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("click", (e) => e.stopPropagation());
  }

  async function saveTitle(ws, sid, title) {
    try {
      const saved = await api(`/api/ws/${ws}/sessions/${encodeURIComponent(sid)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }),
      });
      if (isChild(sid)) st.children.set(sid, { ...st.children.get(sid), ...saved }); else upsertSession(ws, saved);
      renderSidebar();
      renderHeader();
    } catch (e) { toast("Could not rename: " + e.message, true); }
  }

  // Rename a chat or subagent: in the tree if its row is shown, else in the
  // top bar when it is the open one.
  function rename(ws, s) {
    const row = document.querySelector(`.tree-row[data-sid="${CSS.escape(s.id)}"] .label`);
    if (row) return inlineEdit(row, s.title || "", (v) => saveTitle(ws, s.id, v));
    if (isCur(ws, s.id)) startRename();
  }

  function startRename() {
    const s = curSession();
    if (!s) return;
    const { ws, sid } = st.cur;
    inlineEdit($("title"), s.title || "", (v) => saveTitle(ws, sid, v));
  }

  function setDrawer(open) {
    $("app").classList.toggle("drawer-open", open);
    $("scrim").hidden = !open;
  }

  function showLogin() {
    if (es) es.close();
    $("login").hidden = false;
  }

  function wire() {
    $("composer").addEventListener("submit", send);
    $("stop").onclick = stop;
    $("menu").onclick = () => setDrawer(true);
    $("back").onclick = () => {
      const s = curSession();
      if (s && s.parent_session_id) select(st.cur.ws, s.parent_session_id);
    };
    $("title").onclick = startRename;
    let saved = "auto";
    try { saved = localStorage.getItem("theme") || "auto"; } catch {}
    applyTheme(saved);
    $("theme").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-theme]");
      if (b) applyTheme(b.dataset.theme);
    });
    $("model").onclick = (e) => { e.stopPropagation(); openModelDialog(); };
    $("args-cancel").onclick = closeDialog;
    $("args-dialog").addEventListener("submit", (e) => {
      e.preventDefault();
      const vals = {};
      for (const i of $("args-fields").querySelectorAll("input")) vals[i.name] = i.value;
      closeDialog();
      if (argsDone) argsDone(vals);
    });
    $("dialog-scrim").addEventListener("click", (e) => { if (e.target === $("dialog-scrim")) closeDialog(); });
    addEventListener("keydown", globalKey);
    $("projects").addEventListener("keydown", treeKey);
    $("model-pop").addEventListener("keydown", modelPopKey);
    $("help-close").onclick = closeDialog;
    $("seldelete").onclick = deleteSelected;
    $("selclear").onclick = clearSel;
    $("help-open").onclick = openHelp;
    try { if (localStorage.getItem("sidebar") === "hidden" && !matchMedia("(max-width: 860px)").matches) $("app").classList.add("sidebar-hidden"); } catch {}
    $("input").addEventListener("input", () => { hist.idx = -1; });
    addEventListener("click", (e) => {
      if (!e.target.closest(".ctx-menu")) closeMenu(false);
      if (!e.target.closest("#model-pop, #model")) closeModelPop();
    });
    addEventListener("scroll", () => closeMenu(false), true);
    $("input").addEventListener("blur", () => setTimeout(closeSlash, 150));
    $("scrim").onclick = () => setDrawer(false);
    $("logout").onclick = async () => {
      const yes = await confirmDialog({
        title: "Sign out?",
        text: "This device will need a new login link (!mash in crush) to come back.",
        ok: "Sign out",
      });
      if (!yes) return;
      try { await api("/api/logout", { method: "POST" }); } catch {}
      showLogin();
    };
    const input = $("input");
    input.addEventListener("input", () => {
      autoGrow();
      updateSend();
      updateSlash();
      if (st.cur) try { localStorage.setItem("draft:" + keyOf(st.cur.ws, st.cur.sid), input.value); } catch {}
    });
    input.addEventListener("keydown", (e) => {
      if (slashKey(e)) return;
      if (historyKey(e)) return;
      if ((e.key === "PageUp" || e.key === "PageDown") && !input.value) {
        e.preventDefault();
        scrollChat(e.key === "PageUp" ? -1 : 1);
        return;
      }
      // Ctrl+Enter while the agent works: stop it and send this now.
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
        e.preventDefault();
        const s = curSession();
        if (s && s.is_busy) st.sendNowAfter = true;
        send();
        return;
      }
      // Enter sends on a keyboard; on touch screens it is a new line.
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(hover: hover)").matches) {
        e.preventDefault();
        send();
      }
    });
    input.addEventListener("paste", (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); addFiles(files); }
    });
    $("files").addEventListener("change", (e) => {
      addFiles([...e.target.files]);
      e.target.value = "";
    });

    // Drag and drop anywhere on the page.
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    addEventListener("dragenter", (e) => { if (hasFiles(e) && st.cur) { depth++; $("drop").hidden = false; } });
    addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; $("drop").hidden = true; } });
    addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
    addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      $("drop").hidden = true;
      if (st.cur) addFiles([...e.dataTransfer.files]);
    });

    // Copy buttons on code blocks.
    $("messages").addEventListener("click", (e) => {
      const b = e.target.closest(".copy");
      if (!b) return;
      const code = b.parentElement.querySelector("code") || b.parentElement;
      const text = code.innerText.replace(/\nCopy$/, "");
      writeClipboard(text).then(
        () => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1200); },
        () => toast("Could not copy; select the text instead", true),
      );
    });
    $("messages").addEventListener("contextmenu", messageMenu);

    // Keep the "5m ago" times fresh.
    setInterval(() => { if (st.workspaces.length) renderSidebar(); }, 60000);
  }

  async function start() {
    wire();
    try {
      const me = await (await fetch("/api/me")).json();
      if (!me.logged_in) return showLogin();
    } catch {}
    renderEmpty();
    connect();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
