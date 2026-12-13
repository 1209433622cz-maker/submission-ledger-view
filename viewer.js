"use strict";

(() => {
  const version = document.querySelector('meta[name="ledger-ui-version"]').content;
  const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Hong_Kong" });
  let snapshot;

  async function loadSnapshot() {
    const response = await fetch("./ledger.json", { cache: "no-cache", credentials: "omit" });
    if (!response.ok) throw new Error("暂时无法读取 GitHub 台账数据，请稍后重试。");
    const data = await response.json();
    if (!Array.isArray(data.state?.submissions) || !Array.isArray(data.state?.mail) || !data.events || !data.works) {
      throw new Error("台账数据不完整。");
    }
    return data;
  }

  window.githubLedger = Object.freeze({
    async api(path, data) {
      if (data !== undefined) throw new Error("请在本机台账保存更改。");
      if (path === "/api/state") {
        snapshot = await loadSnapshot();
        return {
          ...snapshot.state,
          ui_version: version,
          today: calendar.format(new Date()),
          online: { provider: "github", connected: false, synced_at: snapshot.synced_at },
        };
      }
      const events = path.match(/^\/api\/submissions\/(\d+)\/events$/);
      if (events && Object.hasOwn(snapshot.events, events[1])) return snapshot.events[events[1]];
      const work = path.match(/^\/api\/works\/([a-f0-9]{32})\/timeline$/);
      if (work && Object.hasOwn(snapshot.works, work[1])) return snapshot.works[work[1]];
      throw new Error("找不到对应记录。");
    },
  });
})();
