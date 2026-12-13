/**
 * 请求拦截与计数（D-05 口子之三，离线证明）。
 *
 * 口径：只允许 file:// 与回环地址（127.0.0.1 / localhost / [::1]），
 * 外加浏览器内联用的 about: / data: / blob:。其余一律算外部请求：
 * 计数 + 拦截（abort），并把 URL 记下来，供报告逐条点名。
 */

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1', '0.0.0.0']);
const LOCAL_SCHEMES = new Set(['file:', 'about:', 'data:', 'blob:']);

/**
 * @param {string} rawUrl
 * @returns {{allowed:boolean, scheme:string, host:string, reason:string}}
 */
export function classifyRequest(rawUrl) {
  const text = String(rawUrl ?? '');
  let url;
  try {
    url = new URL(text);
  } catch {
    return { allowed: false, scheme: '', host: '', reason: 'UNPARSABLE' };
  }
  const scheme = url.protocol;
  const host = url.hostname;
  if (LOCAL_SCHEMES.has(scheme)) {
    return { allowed: true, scheme, host, reason: 'LOCAL_SCHEME' };
  }
  if ((scheme === 'http:' || scheme === 'https:') && LOOPBACK_HOSTS.has(host)) {
    return { allowed: true, scheme, host, reason: 'LOOPBACK' };
  }
  return { allowed: false, scheme, host, reason: 'EXTERNAL' };
}

export function createNetworkGuard() {
  let total = 0;
  let allowed = 0;
  const externalUrls = [];

  const guard = {
    kind: 'network-guard',

    /** 只判断不计数。 */
    inspect(rawUrl) {
      return classifyRequest(rawUrl);
    },

    /** 记录一次请求（外部请求同时入清单，同一 URL 只记一条，重复次数另计）。 */
    record(rawUrl) {
      total += 1;
      const verdict = classifyRequest(rawUrl);
      if (verdict.allowed) {
        allowed += 1;
      } else {
        externalUrls.push(String(rawUrl ?? ''));
      }
      return verdict;
    },

    /** 外部请求返回 false（调用方据此 abort），本地请求返回 true。 */
    shouldBlock(rawUrl) {
      return !classifyRequest(rawUrl).allowed;
    },

    /** 挂到 Playwright 的 page 上：request 计数 + route 拦截。 */
    attach(page) {
      page.on('request', (request) => {
        guard.record(request.url());
      });
      page.route('**/*', (route) => {
        const url = route.request().url();
        if (guard.shouldBlock(url)) {
          route.abort('blockedbyclient').catch(() => {});
          return;
        }
        route.continue().catch(() => {});
      });
    },

    summary() {
      return {
        total,
        allowed,
        external: externalUrls.length,
        externalUrls: [...new Set(externalUrls)],
      };
    },

    reset() {
      total = 0;
      allowed = 0;
      externalUrls.length = 0;
    },
  };

  return guard;
}
