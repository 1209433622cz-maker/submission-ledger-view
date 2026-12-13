"use strict";

(() => {
  const gate = document.querySelector("#github-unlock");
  const form = document.querySelector("#github-unlock-form");
  const input = document.querySelector("#github-key");
  const submit = document.querySelector("#github-unlock-button");
  const show = document.querySelector("#show-github-key");
  const feedback = document.querySelector("#github-unlock-status");
  const version = document.querySelector('meta[name="ledger-ui-version"]').content;
  const magic = new TextEncoder().encode("VMLEDG1\n");
  let resolveUnlock;
  const unlocked = new Promise(resolve => { resolveUnlock = resolve; });
  let key;
  let snapshot;
  let etag = "";
  let lastCheck = 0;

  async function loadSnapshot(secret) {
    const headers = etag ? { "If-None-Match": etag } : {};
    const response = await fetch("./ledger.enc", {
      cache: "no-cache", credentials: "omit", headers, referrerPolicy: "no-referrer",
    });
    if (response.status === 304 && snapshot) return snapshot;
    if (!response.ok) throw new Error("暂时无法读取 GitHub 台账数据，请稍后重试。");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length <= magic.length + 28 || !magic.every((value, index) => bytes[index] === value)) {
      throw new Error("台账数据格式无法识别。");
    }
    const metadataEnd = magic.length + 12;
    const plain = await crypto.subtle.decrypt({
      name: "AES-GCM", iv: bytes.slice(magic.length, metadataEnd), additionalData: magic,
    }, secret, bytes.slice(metadataEnd));
    const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream("gzip"));
    const result = await new Response(stream).json();
    if (!Array.isArray(result.state?.submissions)) throw new Error("台账数据不完整。");
    etag = response.headers.get("ETag") || "";
    lastCheck = Date.now();
    return result;
  }

  async function dataFor(path) {
    await unlocked;
    if (path === "/api/state" && Date.now() - lastCheck > 100_000) {
      lastCheck = Date.now();
      snapshot = await loadSnapshot(key).catch(() => snapshot);
    }
    if (path === "/api/state") return {
      ...snapshot.state, ui_version: version,
      today: new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Hong_Kong" }).format(new Date()),
      online: { provider: "github", connected: false, synced_at: snapshot.synced_at },
    };
    if (path === "/api/export.csv") return snapshot.csv;
    const events = path.match(/^\/api\/submissions\/(\d+)\/events$/);
    if (events && Object.hasOwn(snapshot.events, events[1])) return snapshot.events[events[1]];
    const work = path.match(/^\/api\/works\/([a-f0-9]{32})\/timeline$/);
    if (work && Object.hasOwn(snapshot.works, work[1])) return snapshot.works[work[1]];
    const archive = path.match(/^\/api\/submissions\/(\d+)\/archive\.md$/);
    if (archive && Object.hasOwn(snapshot.archives, archive[1])) return snapshot.archives[archive[1]];
    throw new Error("找不到对应记录。");
  }

  window.githubLedger = Object.freeze({
    async api(path, data) {
      if (data !== undefined) throw new Error("请在本机台账保存更改。");
      return await dataFor(path);
    },
    async download(path) {
      const text = await dataFor(path);
      const csv = path === "/api/export.csv";
      const archive = path.match(/\/submissions\/(\d+)\/archive\.md$/);
      if (!csv && !archive) throw new Error("这个文件可从本机台账下载。");
      const url = URL.createObjectURL(new Blob([text], { type: csv ? "text/csv" : "text/markdown" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = csv ? "submissions.csv" : "submission-" + archive[1].padStart(4, "0") + ".md";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    lock() { window.location.reload(); },
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(text)) {
      feedback.textContent = "请输入本机台账生成的 43 位解锁密钥。";
      return;
    }
    if (!crypto.subtle || !window.DecompressionStream) {
      feedback.textContent = "请用支持本地解密的新版浏览器打开。";
      return;
    }
    submit.disabled = true;
    feedback.textContent = "正在读取并解锁台账…";
    try {
      const bytes = Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/") + "="),
        char => char.charCodeAt(0));
      const secret = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["decrypt"]);
      bytes.fill(0);
      snapshot = await loadSnapshot(secret);
      key = secret;
      input.value = "";
      gate.hidden = true;
      document.body.classList.remove("github-locked");
      resolveUnlock();
    } catch (error) {
      feedback.textContent = error.name === "OperationError" ? "无法解锁，请核对密钥。" : error.message;
    } finally {
      submit.disabled = false;
    }
  });
  show.addEventListener("click", () => {
    const revealing = input.type === "password";
    input.type = revealing ? "text" : "password";
    show.textContent = revealing ? "隐藏" : "显示";
    show.setAttribute("aria-pressed", String(revealing));
  });
})();
