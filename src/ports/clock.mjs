/**
 * 时钟接口（D-05 三个可测性口子之一）。
 *
 * 真时钟：Date.now + setTimeout。
 * 假时钟：手动 advance 推进，超时类判据在毫秒级验完，不用等满 5 秒。
 */

export function createSystemClock() {
  return {
    kind: 'system',
    now() {
      return Date.now();
    },
    sleep(ms) {
      return new Promise((resolve) => {
        setTimeout(resolve, Math.max(0, Number(ms) || 0));
      });
    },
  };
}

export function createFakeClock({ start = 0 } = {}) {
  let current = Number.isFinite(start) ? start : 0;
  /** @type {Array<{at:number, resolve:Function}>} */
  const pending = [];

  return {
    kind: 'fake',
    now() {
      return current;
    },
    sleep(ms) {
      const delay = Math.max(0, Number(ms) || 0);
      return new Promise((resolve) => {
        pending.push({ at: current + delay, resolve });
      });
    },
    /** 推进时间，并唤醒所有到期的 sleep。返回推进后的时刻。 */
    advance(ms) {
      current += Math.max(0, Number(ms) || 0);
      const due = pending
        .filter((item) => item.at <= current)
        .sort((a, b) => a.at - b.at);
      for (const item of due) {
        const index = pending.indexOf(item);
        if (index >= 0) pending.splice(index, 1);
        item.resolve();
      }
      return current;
    },
    /** 还有几个 sleep 在等。 */
    pendingCount() {
      return pending.length;
    },
  };
}
