/**
 * 采集器：校验目标 → 取文件指纹 → 交给端口渲染并快照 → 复核指纹与请求计数。
 *
 * 只读纪律（红线 1）：这里只 readFile / stat，不写任何文件；采集前后各算一次 sha256，
 * 不相等就是缺陷，记进 meta 由调用方判定。
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classifyRequest } from '../ports/network-guard.mjs';

/** 四个错误码（R-A11Y-01），提示语给人话（红线 12）。 */
export const ERROR_MESSAGES = {
  PAGE_LOAD_FAILED: '路径不对或没有读权限',
  PAGE_TIMEOUT: '5 秒内没渲染完',
  PAGE_EMPTY: '文件是空的',
  PAGE_ENCODING: '编码不是 UTF-8，存成 UTF-8 再来',
};

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function failure(code, detail = '') {
  return {
    ok: false,
    code,
    message: ERROR_MESSAGES[code] ?? '未知错误',
    detail,
  };
}

/**
 * @param {object} options
 * @param {string} options.target 本地 .html 路径，或 127.0.0.1 上的地址
 * @param {object} options.port   BrowserPort（真 / 假两套）
 * @param {object} options.clock  Clock
 * @param {object} options.guard  NetworkGuard
 * @param {object} options.config rules.json 解析结果
 */
export async function collectPage({ target, port, clock, guard, config }) {
  const audit = config.audit;
  const meta = {
    target,
    url: '',
    byteSize: 0,
    sizeLimitBytes: audit.htmlMaxBytes,
    sizeLimitExceeded: false,
    encoding: 'utf-8',
    auditMs: 0,
    fileSha256Before: null,
    fileSha256After: null,
    fileUnchanged: null,
  };

  if (typeof target !== 'string' || !target.trim()) {
    return failure('PAGE_LOAD_FAILED', '没有给页面路径');
  }

  const isRemote = /^https?:\/\//i.test(target.trim());
  let url;
  let buffer = null;

  if (isRemote) {
    const verdict = classifyRequest(target.trim());
    if (!verdict.allowed) {
      return failure('PAGE_LOAD_FAILED', '只允许 127.0.0.1 上的页面');
    }
    url = target.trim();
  } else {
    const filePath = resolve(target.trim());
    if (!existsSync(filePath)) return failure('PAGE_LOAD_FAILED', filePath);

    try {
      const stat = statSync(filePath);
      meta.byteSize = stat.size;
      buffer = readFileSync(filePath);
      meta.byteSize = buffer.length;
    } catch (error) {
      return failure('PAGE_LOAD_FAILED', String(error?.message ?? error));
    }

    meta.fileSha256Before = sha256(buffer);

    if (buffer.length === 0) return failure('PAGE_EMPTY', '文件 0 字节');

    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return failure('PAGE_ENCODING', '非 UTF-8 且无法解码');
    }

    meta.sizeLimitExceeded = buffer.length > audit.htmlMaxBytes;
    url = pathToFileURL(filePath).href;
  }

  meta.url = url;

  const startedAt = clock.now();
  let snapshot;
  try {
    snapshot = await port.capture(url);
  } catch (error) {
    const code = error?.code === 'PAGE_TIMEOUT' ? 'PAGE_TIMEOUT' : 'PAGE_LOAD_FAILED';
    return failure(code, String(error?.message ?? error).split('\n')[0]);
  }
  meta.auditMs = clock.now() - startedAt;

  if (!snapshot || snapshot.elementCount <= 0) {
    return failure('PAGE_EMPTY', '渲染后 0 个元素');
  }

  // DOM 快照哈希：证明"高亮只画在父文档，没写进被测页面"——同页两次渲染必须同哈希。
  meta.snapshotHash = sha256(Buffer.from(JSON.stringify(snapshot), 'utf8'));

  if (buffer) {
    meta.fileSha256After = sha256(readFileSync(resolve(target.trim())));
    meta.fileUnchanged = meta.fileSha256Before === meta.fileSha256After;
  }

  return {
    ok: true,
    snapshot,
    url,
    meta: { ...meta, title: snapshot.title, lang: snapshot.lang, elementCount: snapshot.elementCount },
    requests: guard ? guard.summary() : { total: 0, allowed: 0, external: 0, externalUrls: [] },
  };
}
